/** Build the operator-facing model route view from the host's model catalog. */
import type { CatalogModelOption, CatalogModelsView, HostModelCatalog, ResolvedCatalog } from './catalog-maintainer-types.js'
import type { ModelRoute } from './catalog-route.js'
import { modelKey } from './catalog-maintainer-utils.js'

/** Model choices plus the supplied remembered route, if any. */
export function catalogModelsView(catalog: HostModelCatalog, cfg: ResolvedCatalog, last?: ModelRoute): CatalogModelsView {
  const models: CatalogModelOption[] = []
  for (const group of catalog.groups) for (const model of group.models) {
    models.push({ key: modelKey({ provider: group.id, model: model.id }), provider: group.id, model: model.id, label: group.id + ' · ' + (model.name ?? model.id) })
  }
  const failures = (catalog.failures ?? []).map(failure => (failure.id ? failure.id + ': ' : '') + failure.message)
  const lastKey = last === undefined ? undefined : modelKey(last)
  const selected = lastKey !== undefined && models.some(option => option.key === lastKey) ? lastKey : undefined
  const target = cfg.target?.relative
  return {
    status: models.length ? 'completed' : 'unavailable', models,
    ...(models.length === 0 ? { note: failures.length ? failures.join('; ') : 'no configured provider offers a model' } : {}),
    ...(selected ? { selected } : {}), ...(target ? { target } : {}),
    ...(cfg.reason && !cfg.enabled ? { problem: cfg.reason } : {}),
  }
}
