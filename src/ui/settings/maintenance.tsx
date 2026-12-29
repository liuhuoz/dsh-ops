import { useEffect, useState } from 'react'
import type { RuntimeRemote } from '../../settings/runtime-contract.js'
import type { CatalogActionResult, CatalogMaintenanceStatus, CatalogModelsView, CatalogRecordView } from '../../settings/catalog-contract.js'
import type { Translator } from './locales.js'

function formatTime(at: number): string { try { return new Date(at).toLocaleString() } catch { return String(at) } }
function successLabel(kind: 'rebuild' | 'extend' | 'refresh', t: Translator): string {
  return kind === 'rebuild' ? t('catalogResultRebuild') : kind === 'extend' ? t('catalogResultExtend') : t('catalogResultRefresh')
}

/** Catalog maintenance summary, auto-maintenance switch, historical versions and route selection. */
export function CatalogMaintenance({ api, t }: { api: RuntimeRemote; t: Translator }) {
  const [status, setStatus] = useState<CatalogMaintenanceStatus>()
  const [models, setModels] = useState<CatalogModelsView>()
  const [route, setRoute] = useState('')
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string>()
  const [message, setMessage] = useState<string>()
  const [confirmVersion, setConfirmVersion] = useState<string>()
  async function refresh() {
    try {
      const [statusReply, modelReply] = await Promise.all([api.catalogStatus(), api.catalogModels()])
      if (statusReply.ok) setStatus(statusReply.value); else setError(statusReply.error.message)
      if (modelReply.ok) {
        const modelView = modelReply.value
        setModels(modelView)
        const available = new Set(modelView.models.map(option => option.key))
        const fallback = modelView.selected && available.has(modelView.selected) ? modelView.selected : modelView.models[0]?.key ?? ''
        setRoute(current => available.has(current) ? current : fallback)
      } else setError(modelReply.error.message)
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
  }
  useEffect(() => { void refresh() }, [api])
  const working = busy || !!status?.busy
  useEffect(() => {
    if (!working) return
    let cancelled = false
    const timer = setInterval(() => {
      void api.catalogStatus().then(reply => { if (!cancelled && reply.ok) setStatus(reply.value) }).catch(() => {})
    }, 1000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [api, working])
  async function act(run: () => Promise<{ ok: true; value: CatalogActionResult } | { ok: false; error: { message: string } }>) {
    if (busy) return
    setBusy(true); setError(undefined); setMessage(undefined)
    try {
      const reply = await run()
      if (!reply.ok) { setError(reply.error.message); return }
      if (reply.value.status === 'written') {
        setMessage(t('catalogSaved'))
        const { message: detail, stateError } = reply.value
        const warning = detail && stateError && !detail.includes(stateError) ? detail + ' (' + stateError + ')' : detail ?? stateError
        if (warning) setError(warning)
      } else if (reply.value.message) setError(reply.value.message)
      await refresh()
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }
  async function rebuild() { await act(() => api.catalogRebuild()) }
  async function restore(versionId: string) { setConfirmVersion(undefined); await act(() => api.catalogRestoreVersion(versionId)) }
  async function undo() { await act(() => api.catalogUndoRebuild()) }
  async function toggleAuto(enabled: boolean) {
    if (busy) return
    setBusy(true); setStopping(!enabled); setError(undefined); setMessage(undefined)
    try {
      const reply = await api.catalogSetAutoMaintenance(enabled)
      if (!reply.ok) setError(reply.error.message)
      else setStatus(reply.value)
      await refresh()
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setStopping(false); setBusy(false) }
  }
  async function retryFailed() {
    if (busy) return
    setBusy(true); setError(undefined); setMessage(undefined)
    try {
      const reply = await api.catalogRetryFailed()
      if (!reply.ok) setError(reply.error.message)
      else {
        setStatus(reply.value)
        if (reply.value.failures.length === 0) setMessage(t('catalogSaved'))
      }
      await refresh()
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }
  async function remember() {
    const selected = models?.models.find(option => option.key === route)
    if (!selected || busy) return
    setBusy(true); setError(undefined); setMessage(undefined)
    try {
      const reply = await api.catalogRememberRoute({ provider: selected.provider, model: selected.model })
      if (!reply.ok) setError(reply.error.message)
      else {
        setModels(reply.value)
        if (reply.value.status === 'unavailable') setError(reply.value.note ?? 'the selected model route is unavailable')
        else setMessage(t('catalogSaved'))
      }
      await refresh()
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }
  const pending = status?.pending.length ?? 0, stale = status?.stale.length ?? 0, orphaned = status?.orphaned.length ?? 0
  const failures = status?.failures ?? []
  const progress = status?.progress
  const elapsed = progress ? Math.max(0, Math.floor((Date.now() - progress.startedAt) / 1000)) : 0
  const phase = progress ? t(progress.phase === 'rebuild' ? 'catalogPhaseRebuild' : progress.phase === 'layout' ? 'catalogPhaseLayout' : progress.phase === 'extend' ? 'catalogPhaseExtend' : 'catalogPhaseRefresh') : ''
  const lastSuccess = status?.lastSuccess
  const summary = t('catalogSummary', { tools: status?.counts?.tools ?? '—', groups: status?.counts?.groups ?? '—', added: lastSuccess?.added ?? '—', changed: lastSuccess?.changed ?? '—' })
  const successLine = lastSuccess ? `${successLabel(lastSuccess.kind, t)} · ${t('catalogLastMaintenance')} ${formatTime(lastSuccess.at)}` : t('catalogNoSuccess')
  const attention = !!status && (!!status.paused || pending > 0 || stale > 0 || orphaned > 0 || failures.length > 0)
  const attentionCounts = `${t('catalogPending')} ${pending} · ${t('catalogStale')} ${stale} · ${t('catalogOrphaned')} ${orphaned}${failures.length > 0 ? ` · ${t('catalogFailureCount')} ${failures.length}` : ''}`
  const autoEnabled = !!status?.autoMaintenance
  const records = status?.records ?? []
  const renderRecord = (record: CatalogRecordView) => {
    if (record.type === 'version') return <li key={record.id} className={record.current ? 'ops-catalog-record is-current' : 'ops-catalog-record'}>
      <div>
        {record.current && <strong>{t('catalogCurrentVersion')} </strong>}
        {formatTime(record.at)} · {successLabel(record.kind, t)}
        {record.added !== undefined && record.changed !== undefined ? <> · {t('catalogNew')} {record.added} · {t('catalogUpdated')} {record.changed}</> : null}
      </div>
      {!record.current && record.restorable && (confirmVersion === record.id
        ? <div className="ops-catalog-confirm">
            <div>{t('catalogRestoreConfirm', { time: formatTime(record.at) })}</div>
            <div className="ops-inline">
              <button type="button" className="ops-small" disabled={busy} onClick={() => setConfirmVersion(undefined)}>{t('catalogRestoreCancel')}</button>
              <button type="button" className="ops-primary" disabled={busy} onClick={() => void restore(record.id)}>{t('catalogRestoreConfirmAction')}</button>
            </div>
          </div>
        : <button type="button" className="ops-small" disabled={busy} onClick={() => setConfirmVersion(record.id)}>{t('catalogRestoreVersion')}</button>)}
    </li>
    if (record.type === 'notice') return <li key={record.id} className="ops-catalog-record">
      <div>{formatTime(record.at)} · {successLabel(record.kind, t)} · {record.summary}</div>
      {record.manualEdits && <div className="ops-field-hint">{t('catalogManualEdits')}</div>}
      {record.backup && <div className="ops-field-hint">{t('catalogBackup')}: {record.backup}</div>}
      {record.undoneAt !== undefined && <div className="ops-note">{t('catalogUndone', { time: formatTime(record.undoneAt) })}</div>}
      {record.undoable && <button type="button" className="ops-small" disabled={busy} onClick={() => void undo()}>{t('catalogUndo')}</button>}
    </li>
    if (record.type === 'failure') return <li key={record.id} className="ops-catalog-record">
      {formatTime(record.at)} · {t('catalogFailureCount')} · {record.key}: {record.reason}
    </li>
    return <li key={record.id} className="ops-catalog-record">
      {formatTime(record.at)} · {t('catalogSwitchedTo', { time: formatTime(record.toAt) })}
    </li>
  }
  return <section className="ops-settings" aria-busy={working}>
    <strong>{t('catalogMaintenanceTitle')}</strong>
    <p className="ops-field-hint">{t('catalogMaintenanceHint')}</p>
    {status && <div className="ops-catalog-review">
      <div>{summary}</div>
      <div className="ops-note">{successLine}</div>
      {attention && <div className="ops-catalog-attention">
        {failures.length > 0
          ? <details>
              <summary>{t('catalogAttention')} {attentionCounts}</summary>
              <ul>{failures.map((failure, index) => <li key={index}>{failure.target ? failure.target + ': ' : ''}{failure.reason}</li>)}</ul>
            </details>
          : <div>{t('catalogAttention')} {attentionCounts}</div>}
        {status.paused && <p className="ops-note" role="status">{t('catalogPaused')} {status.paused}</p>}
      </div>}
      {status.busy && !progress && <div role="status">{t('catalogBusy')} {status.busy}</div>}
      {progress && <div role="status">
        <strong>{phase}</strong>{' '}
        {progress.phase === 'layout'
          ? t('catalogProgressLayout', { tools: progress.total })
          : <>{t('catalogProgressBatch', { index: progress.batchIndex || 1, total: progress.batchTotal, size: progress.batchSize })}{' · '}{t('catalogProgressSent', { processed: progress.processed, tools: progress.total })}</>}
        {' · '}{t('catalogProgressElapsed', { seconds: elapsed })}
      </div>}
      {status.route && <div>{t('catalogRoute')}: {status.route.provider} · {status.route.model}</div>}
    </div>}
    <div className="ops-field-hint">{t('catalogRouteHint')}</div>
    {models?.problem && <p className="ops-field-error" role="alert">{models.problem}</p>}
    {models?.note && <p className={models.status === 'unavailable' ? 'ops-field-error' : 'ops-field-hint'} role={models.status === 'unavailable' ? 'alert' : undefined}>{models.note}</p>}
    <select aria-label={t('catalogRoute')} className="ops-input" value={route} disabled={busy || !models?.models.length} onChange={event => setRoute(event.currentTarget.value)}>
      {(models?.models ?? []).map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
    </select>
    <button type="button" className="ops-small" disabled={busy || !route} onClick={() => void remember()}>{t('catalogRemember')}</button>
    <div className="ops-catalog-actions">
      <button type="button" className="ops-primary" disabled={working} onClick={() => void rebuild()}>{busy && !stopping ? t('catalogBusy') : t('catalogRebuild')}</button>
      <label className="ops-catalog-switch">
        <input type="checkbox" role="switch" checked={autoEnabled} disabled={!status || busy} onChange={event => void toggleAuto(event.currentTarget.checked)} />
        <span>{t('catalogAutoSwitch')}</span>
      </label>
    </div>
    <p className={autoEnabled ? 'ops-note' : 'ops-field-hint'}>{stopping ? t('catalogStopping') : autoEnabled ? t('catalogAutoOnHint') : t('catalogAutoOffHint')}</p>
    {!!failures.length && autoEnabled && <button type="button" className="ops-small" disabled={working} onClick={() => void retryFailed()}>{t('catalogRetryFailed')}</button>}
    {message && <p className="ops-note" role="status">{message}</p>}
    {error && <p className="ops-field-error" role="alert">{error}</p>}
    <div>{t('catalogNotices')}</div>
    {records.length === 0 ? <p className="ops-field-hint">{t('catalogNoRecords')}</p> : <ul className="ops-catalog-records">{records.map(renderRecord)}</ul>}
  </section>
}
