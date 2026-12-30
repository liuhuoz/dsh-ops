/** Always-visible host whitelist: wire contract, validation and persistence. */
import fs from 'node:fs'
import { assert, test, report, withTempDir } from './lib/harness.mjs'
import { RUNTIME_DESCRIPTORS } from '../lib/settings/runtime-contract.js'
import { CatalogPins } from '../lib/settings/catalog-pins.js'

const entry = (id, target) => ({ id, name: id, description: 'Fixture.', kind: 'host', target })
const seed = (home, tools) => fs.writeFileSync(home + '/ops-tools.user.json', JSON.stringify({ version: 2, tools }))
const host = (home, overrides = {}) => new CatalogPins({
  context: { get: () => undefined }, env: { DSH_HOME: home },
  config: () => ({ 'ops-ptc': { toolIndexFile: 'ops-tools.user.json' } }),
  ...overrides,
})

await test('pin RPCs keep the organizer wire contract and reject malformed lists', () => {
  for (const [name, wires] of Object.entries({ wizardPins: [], wizardSetPins: ['request'] })) {
    const descriptor = RUNTIME_DESCRIPTORS.find(row => row.method === name)
    assert.deepEqual(descriptor.parameters.map(parameter => parameter.wire), wires)
    assert.equal(descriptor.cancellation, undefined)
  }
  const pins = RUNTIME_DESCRIPTORS.find(row => row.method === 'wizardSetPins').parameters[0].codec.create()
  assert.deepEqual(pins.parse({ revision: 'a'.repeat(64), pinned: ['webctl_tools'] }), { revision: 'a'.repeat(64), pinned: ['webctl_tools'] })
  for (const pinned of [['webctl_tools', 'webctl_tools'], ['ops_bash'], ['run_code'], ['bad name']]) {
    assert.throws(() => pins.parse({ revision: 'a'.repeat(64), pinned }), /Invalid pinned tools request/)
  }
  assert.throws(() => pins.parse({ revision: 'a'.repeat(64), pinned: [], path: 'elsewhere' }), /Invalid pinned tools request/)
})

await test('organizer pins only known host targets and rejects a stale or invented list', () => withTempDir('pinned-list', async home => {
  seed(home, [entry('web', 'webctl_tools'), entry('office', 'office_tools')])
  let pins = ['office_tools', 'gone_tool']
  const config = () => ({ 'ops-ptc': { toolIndexFile: 'ops-tools.user.json', ...(pins.length ? { pinnedHostTools: pins } : {}) } })
  const written = []
  const store = { async update(namespace, value) { written.push({ namespace, value }); pins = value['ops-ptc'].pinnedHostTools } }
  const wizard = host(home, { config, settings: () => store })
  const first = wizard.pins()
  assert.deepEqual(first.entries.map(row => row.target), ['webctl_tools', 'office_tools'])
  assert.deepEqual(first.pinned, ['gone_tool', 'office_tools'])
  assert.deepEqual(first.orphan, ['gone_tool'])
  assert.equal(first.active, true)
  await assert.rejects(wizard.setPins({ revision: first.revision, pinned: ['invented'] }), /cataloged or currently pinned/)
  const saved = await wizard.setPins({ revision: first.revision, pinned: ['webctl_tools', 'gone_tool'] })
  assert.deepEqual(saved.pinned, ['gone_tool', 'webctl_tools'])
  assert.deepEqual(saved.orphan, ['gone_tool'])
  assert.deepEqual(written, [{ namespace: 'dsh-ops', value: { 'ops-ptc': { pinnedHostTools: ['gone_tool', 'webctl_tools'] } } }])
  await assert.rejects(wizard.setPins({ revision: first.revision, pinned: ['webctl_tools'] }), /changed\. Reopen/)
  const cleared = await wizard.setPins({ revision: saved.revision, pinned: [] })
  assert.deepEqual(cleared.pinned, []); assert.deepEqual(cleared.orphan, [])
  await assert.rejects(wizard.setPins({ revision: cleared.revision, pinned: ['gone_tool'] }), /cataloged or currently pinned/)
  assert.equal(pins.length, 0)
  const noIndex = host(home, { config: () => ({}), settings: assert.fail })
  assert.equal(noIndex.pins().configured, false)
  await assert.rejects(noIndex.setPins({ revision: noIndex.pins().revision, pinned: ['webctl_tools'] }), /toolIndexFile/)
  assert.deepEqual(wizard.pins().entries.length, 2, 'reads never rewrite the catalog')
}))

await test('pin saves reject a legacy lean-ptc row before shadowing it', () => withTempDir('pinned-legacy', async home => {
  seed(home, [entry('web', 'webctl_tools')])
  const wizard = host(home, { config: () => ({ 'lean-ptc': { toolIndexFile: 'ops-tools.user.json' } }),
    settings: () => { throw new Error('legacy row must not be written') } })
  const view = wizard.pins()
  assert.equal(view.configured, true)
  await assert.rejects(wizard.setPins({ revision: view.revision, pinned: ['webctl_tools'] }), /legacy lean-ptc/)
}))

await test('pin revisions cover pin-affecting gates and aliases share one target row', () => withTempDir('pinned-gates', async home => {
  seed(home, [entry('web', 'webctl_tools'), entry('web_alias', 'webctl_tools'), entry('office', 'office_tools')])
  let dynamic = true
  const wizard = host(home, {
    config: () => ({ 'ops-ptc': { toolIndexFile: 'ops-tools.user.json', dynamicTools: dynamic } }),
    settings: () => { throw new Error('stale revision must not be written') },
  })
  const view = wizard.pins()
  assert.deepEqual(view.entries.map(row => row.target), ['webctl_tools', 'office_tools'])
  assert.equal(view.active, true)
  dynamic = false
  const inactive = wizard.pins()
  assert.equal(inactive.active, false)
  assert.notEqual(inactive.revision, view.revision)
  await assert.rejects(wizard.setPins({ revision: view.revision, pinned: ['office_tools'] }), /changed\. Reopen/)
}))

await test('pin saves are refused while the catalog maintainer is busy', () => withTempDir('pinned-busy', async home => {
  seed(home, [entry('web', 'webctl_tools')])
  const view = host(home).pins()
  const busy = host(home, { catalog: { busyNow: true }, settings: () => ({ async update() {} }) })
  await assert.rejects(busy.setPins({ revision: view.revision, pinned: ['webctl_tools'] }), /another catalog operation is in progress/)
  const racing = host(home, { catalog: { busyNow: false, async exclusive() { return { ran: false } } }, settings: () => ({ async update() {} }) })
  await assert.rejects(racing.setPins({ revision: view.revision, pinned: ['webctl_tools'] }), /another catalog operation is in progress/)
}))

report('catalog-pins')
