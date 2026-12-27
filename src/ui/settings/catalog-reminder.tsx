import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Translator } from './locales.js'
import type { RuntimeRemote } from '../../settings/runtime-contract.js'
import type { CatalogMaintenanceStatus, CatalogProgressView } from '../../settings/catalog-contract.js'

// The optional conversation package supplies this slot on Web hosts.
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'conversation.hero.options': { kind: 'list'; scope: 'session' }
  }
}
interface Summary { blank: boolean; retainedBy: { mainView?: number }; projectionValues?: { agentPreset?: string } }
export interface SessionList { subscribe(listener: () => void): () => void; getSnapshot(): { byId: Record<string, Summary> } }
interface Props { sessionId: string; list: SessionList; api: RuntimeRemote; t: Translator }

const needsAttention = (value: CatalogMaintenanceStatus): boolean =>
  !!value.paused || value.failures.length > 0 || value.pending.length > 0

function formatTime(at: number): string {
  try { return new Date(at).toLocaleString() } catch { return String(at) }
}

function successLabel(kind: 'rebuild' | 'extend' | 'refresh', t: Translator): string {
  return kind === 'rebuild' ? t('catalogResultRebuild') : kind === 'extend' ? t('catalogResultExtend') : t('catalogResultRefresh')
}

function progressLabel(progress: CatalogProgressView, t: Translator): string {
  if (progress.phase === 'layout') return t('catalogPhaseLayout') + ' · ' + t('catalogProgressLayout', { tools: progress.total })
  const batch = t('catalogProgressBatch', { index: progress.batchIndex || 1, total: progress.batchTotal, size: progress.batchSize })
  if (progress.phase === 'rebuild') return t('catalogPhaseRebuild') + ' · ' + batch + ' · ' + t('catalogProgressSent', { processed: progress.processed, tools: progress.total })
  return t(progress.phase === 'extend' ? 'catalogPhaseExtend' : 'catalogPhaseRefresh') + ' · ' + t('catalogProgressSent', { processed: progress.processed, tools: progress.total })
}

export function CatalogReminder(props: Props) {
  const { list, sessionId } = props
  const active = useSyncExternalStore(listener => list.subscribe(listener), () => {
    const row = list.getSnapshot().byId[sessionId]
    return row?.blank && (row.retainedBy.mainView ?? 0) > 0 && row.projectionValues?.agentPreset === 'ops-ptc'
  })
  const [opening, setOpening] = useState(0)
  // New Session may retain the same blank before releasing its old main reference.
  // Observe that transition even when React batches the two notifications.
  useEffect(() => {
    const count = () => list.getSnapshot().byId[sessionId]?.retainedBy.mainView ?? 0
    let previous = count()
    return list.subscribe(() => {
      const next = count()
      if (next > previous) setOpening(value => value + 1)
      previous = next
    })
  }, [list, sessionId])
  return active ? <Reminder key={sessionId + ':' + opening} {...props} /> : null
}

function Reminder({ api, t }: Props) {
  const [status, setStatus] = useState<CatalogMaintenanceStatus>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const dialog = useRef<HTMLDialogElement>(null)
  const working = busy || !!status?.busy

  async function refresh(): Promise<CatalogMaintenanceStatus | undefined> {
    try { const reply = await api.catalogStatus(); if (reply.ok) { setStatus(reply.value); return reply.value } } catch { /* optional */ }
    return undefined
  }

  useEffect(() => {
    let stale = false
    const show = () => {
      if (stale || document.hidden) return
      document.removeEventListener('visibilitychange', show)
      dialog.current?.showModal()
    }
    void api.catalogStatus().then(reply => {
      if (stale || !reply.ok || !needsAttention(reply.value)) return
      setStatus(reply.value)
      if (document.hidden) document.addEventListener('visibilitychange', show); else show()
    }).catch(() => { /* optional reminder */ })
    return () => { stale = true; document.removeEventListener('visibilitychange', show) }
  }, [api])

  useEffect(() => {
    if (!working) return
    let cancelled = false
    const timer = setInterval(() => {
      void api.catalogStatus().then(reply => { if (!cancelled && reply.ok) setStatus(reply.value) }).catch(() => {})
    }, 1000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [api, working])

  async function rebuild() {
    if (working) return
    setBusy(true); setError(undefined)
    try {
      const reply = await api.catalogRebuild()
      if (!reply.ok) { setError(reply.error.message); return }
      const result = reply.value
      if (result.status !== 'written') { setError(result.message ?? t('catalogRebuildFailed')); return }
      const warning = result.message && result.stateError && !result.message.includes(result.stateError)
        ? result.message + ' (' + result.stateError + ')' : (result.message ?? result.stateError)
      if (warning) setError(warning)
      const next = await refresh()
      if (!warning && next && !needsAttention(next)) dialog.current?.close()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
      await refresh()
    }
  }

  function dismiss() { dialog.current?.close() }

  const last = status?.lastSuccess
  const problem = !!status?.paused || (status?.failures.length ?? 0) > 0 || !!error
  const title = problem ? t('reminderTitleFailure') : t('reminderTitle')
  return <dialog ref={dialog} className="ops-reminder" aria-label={title} onCancel={dismiss}>
    <strong>{title}</strong>
    {problem && <div className="ops-reminder-error" role="alert">
      {status?.paused && <div>{t('catalogPaused')} {status.paused}</div>}
      {!!status?.failures.length && <>
        <div>{t('reminderFailureHeading')}</div>
        <ul>{status.failures.map((failure, index) => <li key={index}>{failure.target ? failure.target + ': ' : ''}{failure.reason}</li>)}</ul>
      </>}
      {error && <div>{error}</div>}
    </div>}
    {status && <>
      <p>{last ? t('reminderUsable') : t('reminderNoSuccess')}</p>
      {status.pending.length > 0 && <p>{t('reminderPending', { count: status.pending.length })}</p>}
      {last && <div className="ops-reminder-section">
        <div>{t('reminderLastSuccess')}</div>
        <div>{formatTime(last.at)} · {successLabel(last.kind, t)}{last.added !== undefined && last.changed !== undefined
          ? <> · {t('catalogNew')} {last.added} · {t('catalogUpdated')} {last.changed}</> : null}</div>
      </div>}
      {working && <p className="ops-note" role="status">{status.progress ? progressLabel(status.progress, t) : t('catalogBusy')}</p>}
    </>}
    <footer>
      <button type="button" className="ops-primary" disabled={working} onClick={() => void rebuild()}>{busy ? t('catalogBusy') : t('catalogRebuild')}</button>
      {last && <button type="button" className="ops-small" onClick={dismiss}>{t('reminderKeepPrevious')}</button>}
    </footer>
  </dialog>
}
