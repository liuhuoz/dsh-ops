/** Read and save the always-visible host tool list without touching the old catalog wizard. */
import { createHash } from 'node:crypto'
import type { Context } from '../host/types.js'
import { dshHome } from '../paths.js'
import { DEFAULT_CATALOG_FILE, loadToolIndex, parseToolIndex } from '../ptc/tool-index.js'
import { resolveModeConfig } from '../presets/config.js'
import { effectiveMode, resolveMergedConfig } from './merged.js'
import { readExisting, resolveCatalogTarget } from './wizard-file.js'
import { parseWizardPinRequest, type WizardPinRequest, type WizardPinsView } from './catalog-pins-contract.js'
import type { CatalogMaintainer } from './catalog-maintainer.js'

/** The settings service, narrowed to the one write the whitelist performs. */
export interface CatalogPinSettings { update(namespace: string, value: unknown): Promise<unknown> }

export interface CatalogPinOptions {
  context: Context
  /** The composed row configuration the mounted fiber owns. */
  config?: () => unknown
  env?: NodeJS.ProcessEnv
  /** Injected in tests; defaults to the host settings service. */
  settings?: () => CatalogPinSettings | undefined
  /** The shared catalog maintainer, used to serialize writes with maintenance. */
  catalog?: CatalogMaintainer
}

const text = (error: unknown): string => error instanceof Error ? error.message : String(error)

export class CatalogPins {
  private running = false
  private readonly options: CatalogPinOptions
  constructor(options: CatalogPinOptions) { this.options = options }
  private home(): string { return dshHome(this.options.env ?? process.env) }
  private settings(): CatalogPinSettings | undefined {
    return this.options.settings?.() ?? (this.options.context.get?.('settings') as unknown as CatalogPinSettings | undefined)
  }
  private targetState(): { configured?: string; error?: string } {
    try {
      const merged = resolveMergedConfig(this.options.config?.())
      const value = resolveModeConfig(effectiveMode(merged['ops-ptc'], merged.global, false), 'ops-ptc').toolIndexFile
      return value === undefined ? {} : { configured: value }
    } catch (error) { return { error: text(error) } }
  }
  /** Current always-visible host list and the catalog entries it can pin. No writes. */
  pins(): WizardPinsView { return this.pinsView() }
  /**
   * Save the organizer's always-visible host list.
   *
   * Only a cataloged host target, or a pin already in the settings, is accepted; the
   * page cannot invent a target. A changed catalog, pin-affecting configuration or
   * concurrent catalog operation invalidates the read revision so a stale tab cannot
   * overwrite a newer choice.
   */
  async setPins(input: WizardPinRequest): Promise<WizardPinsView> {
    const request = parseWizardPinRequest(input)
    if (this.legacyPtcRow()) throw new Error('This row still uses the legacy lean-ptc section. Migrate it to ops-ptc before changing pinned host tools.')
    if (this.running || this.options.catalog?.busyNow === true) throw new Error('another catalog operation is in progress')
    const current = this.pinsView()
    if (current.revision !== request.revision) throw new Error('Pinned tools or the catalog changed. Reopen the whitelist.')
    const allowed = new Set([...current.entries.map(entry => entry.target), ...current.pinned])
    if (request.pinned.some(name => !allowed.has(name))) throw new Error('Only cataloged or currently pinned host tools can be pinned')
    const pinned = [...request.pinned].sort()
    if (pinned.length && !current.configured) throw new Error('Set toolIndexFile before pinning host tools')
    const settings = this.settings()
    if (settings === undefined) throw new Error('The host settings service is unavailable, so the pinned list was not saved')
    this.running = true
    try {
      const write = async (): Promise<WizardPinsView> => {
        await settings.update('dsh-ops', { 'ops-ptc': { pinnedHostTools: pinned } })
        return this.pinsView(pinned)
      }
      const catalog = this.options.catalog
      if (catalog === undefined) return await write()
      const outcome = await catalog.exclusive(write)
      if (!outcome.ran) throw new Error('another catalog operation is in progress')
      return outcome.value as WizardPinsView
    } finally { this.running = false }
  }
  /** Whether the stored row still declares the retired lean-ptc section. */
  private legacyPtcRow(): boolean {
    const raw = this.options.config?.()
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw) && Object.hasOwn(raw, 'lean-ptc')) return true
    const editor = this.options.context.get?.('configEditor') as {
      entries?: () => readonly { options?: { id?: string; config?: unknown } }[]
    } | undefined
    const stored = editor?.entries?.()?.find?.(row => row.options?.id === 'dsh-ops')?.options?.config
    return stored !== null && typeof stored === 'object' && !Array.isArray(stored) && Object.hasOwn(stored, 'lean-ptc')
  }
  /** Build the pin view from the same validated row and catalog the session reads. */
  private pinsView(pinnedOverride?: string[]): WizardPinsView {
    const state = this.targetState()
    if (state.error !== undefined) throw new Error(state.error)
    const target = resolveCatalogTarget(state.configured ?? DEFAULT_CATALOG_FILE, this.home())
    if ('reason' in target) throw new Error(target.reason)
    const merged = resolveMergedConfig(this.options.config?.())
    const row = merged['ops-ptc']
    const cfg = resolveModeConfig(effectiveMode(row, merged.global, false), 'ops-ptc')
    const raw = readExisting(target.absolute, this.home())
    const entries = raw === undefined ? [] : parseToolIndex(JSON.parse(raw), 'existing catalog', 'user')
    const reserved = new Set(loadToolIndex().entries.map(entry => entry.id))
    if (entries.some(entry => reserved.has(entry.id))) throw new Error('The user catalog shadows a bundled tool ID')
    const hosts: WizardPinsView['entries'] = []
    const known = new Set<string>()
    for (const entry of entries) {
      if (entry.kind !== 'host' || known.has(entry.executor)) continue
      known.add(entry.executor)
      hosts.push({ id: entry.id, name: entry.name, target: entry.executor })
    }
    const pinned = [...new Set(pinnedOverride ?? cfg.pinnedHostTools ?? [])].sort()
    const active = row.enabled && cfg.toolIndexFile !== undefined && cfg.dynamicTools === true && cfg.residentTools !== false
    const revision = createHash('sha256').update(JSON.stringify([
      target.relative, state.configured, raw, pinned, row.enabled, cfg.dynamicTools, cfg.residentTools,
    ])).digest('hex')
    return { file: target.relative, configured: state.configured !== undefined, entries: hosts, pinned,
      orphan: pinned.filter(name => !known.has(name)), active, revision }
  }
}
