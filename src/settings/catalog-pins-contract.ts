/** Browser-safe wire contract for the always-visible host tool whitelist. */
import type { RemoteResult } from '../host/types.js'
import { isHostToolName } from '../ptc/host-name.js'

/** One cataloged host target that can be pinned in the organizer card. */
export interface WizardPinEntry { id: string; name: string; target: string }

/** The editable always-visible host list, scoped to the active catalog. */
export interface WizardPinsView {
  file: string
  configured: boolean
  entries: WizardPinEntry[]
  pinned: string[]
  /** Pins that no longer match a catalog host entry; they stay editable so they can be removed. */
  orphan: string[]
  /** Whether the row and its disclosure gates currently let a pin take effect. */
  active: boolean
  revision: string
}

/** A page-chosen subset of known host targets; the host still decides what is admissible. */
export interface WizardPinRequest { revision: string; pinned: string[] }

/**
 * Validate the organizer's pin request before it reaches the host.
 * @param value - the wire value.
 * @returns the current revision and a duplicate-free list of host targets.
 */
export function parseWizardPinRequest(value: unknown): WizardPinRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a pinned tools request')
  const { revision, pinned } = value as Record<string, unknown>
  if (Object.keys(value).some(key => key !== 'revision' && key !== 'pinned')
    || typeof revision !== 'string' || !/^[a-f0-9]{64}$/u.test(revision)
    || !Array.isArray(pinned) || pinned.length > 256
    || pinned.some(name => !isHostToolName(name))
    || new Set(pinned).size !== pinned.length) throw new Error('Invalid pinned tools request')
  return { revision, pinned: [...pinned] as string[] }
}

/** The pin actions exposed by the opsSettings remote. */
export interface CatalogPinsRemote {
  /** Read the always-visible host bindings available to the organizer card. */
  wizardPins(): Promise<RemoteResult<WizardPinsView>>
  /** Save the reviewed always-visible host list without calling a model. */
  wizardSetPins(request: WizardPinRequest): Promise<RemoteResult<WizardPinsView>>
}
