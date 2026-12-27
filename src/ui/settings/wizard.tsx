import { useState } from 'react'
import type { RuntimeRemote } from '../../settings/runtime-contract.js'
import type { Translator } from './locales.js'
import { CatalogMaintenance } from './maintenance.js'
import { PinEditor } from './pins.js'

/** Detail-page catalog maintenance card. */
export function WizardCard({ api, t }: { api: RuntimeRemote; t: Translator }) {
  const [pinsOpen, setPinsOpen] = useState(false)
  return <section className="ops-detail" aria-label={t('catalogMaintenanceTitle')}>
    <div className="ops-status-card"><CatalogMaintenance api={api} t={t} /></div>
    <div className="ops-status-card">
      <button type="button" className="ops-small" aria-expanded={pinsOpen}
        onClick={() => setPinsOpen(open => !open)}>{pinsOpen ? t('pinClose') : t('pinOpen')}</button>
      {pinsOpen && <PinEditor api={api} t={t} />}
    </div>
  </section>
}
