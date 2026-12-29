/** Binding verification results stay scoped to targets across incremental and full catalog maintenance. */
import fs from 'node:fs'
import path from 'node:path'
import { assert, test, report, withTempDir } from './lib/harness.mjs'
import { CatalogMaintainer } from '../lib/settings/catalog-maintainer.js'
import { flatCheckName } from '../lib/settings/catalog-model.js'
import { writeLastRoute } from '../lib/settings/catalog-route.js'
import { writeAutoMaintenance } from '../lib/settings/catalog-policy.js'
import { candidate } from '../lib/settings/maintenance-batch.js'

const tools = (...names) => ({ getAll: () => names.map(name => ({ name, description: name + ' live tool' })) })
const context = events => ({ get: () => undefined, emit: (event, file) => events.push({ event, file }), on: () => () => {} })
const fakeLlm = responses => ({ calls: [], listProviders: () => [{ id: 'p' }], async listModels() { return [{ id: 'm' }] },
  stream(options) { this.calls.push(options); const text = options.messages[0].content[0].text
    const next = typeof responses === 'function' ? responses(text, this.calls.length, options) : responses.shift()
    const toolName = options.tools?.[0]?.name
    return (async function* () { if (next instanceof Error) throw next; if (next === undefined) throw new Error('no scripted response')
      if (!toolName) { yield { type: 'text-delta', text: typeof next === 'string' ? next : JSON.stringify(next) }; yield { type: 'finish', reason: { kind: 'stop' } } }
      else { yield { type: 'block-end', block: { type: 'tool-call', name: toolName, arguments: JSON.stringify(next) } }; yield { type: 'finish', reason: { kind: 'tool-calls' } } } })() } })
const cover = (text, prefix = '') => { const batch = JSON.parse(text.split('\n').at(-1)); return { entries: batch.map(tool => ({ index: tool.index, name: prefix + tool.name, description: prefix + 'description.' })) } }
const isFlatCall = options => options.tools?.[0]?.name === flatCheckName
const readDocsStamp = candidate({ name: 'read_docs', description: 'read_docs live tool' }, { name: 'read_docs', description: 'read_docs live tool' }).fingerprint
const doc = (extra = {}) => ({ version: 3, tools: [{ id: 'docs', name: 'Read docs', description: 'Reads docs.', kind: 'host', target: 'read_docs' }], groups: [{ id: 'srv', name: 'Server', description: 'Server tools.', prefixes: ['mcp__srv__'] }], opsToolRevisions: { read_docs: readDocsStamp }, ...extra })
const write = (home, file, value) => { const abs = path.join(home, file); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, JSON.stringify(value, null, 2) + '\n'); return abs }
class TestCatalogMaintainer extends CatalogMaintainer {
  constructor(options) {
    writeAutoMaintenance(options.env?.DSH_HOME, true)
    super({ bindingVerifier: async (_ctx, items, report) => { for (const item of items) report.success.push(item.executor) }, ...options })
  }
}

await test('partial verification keeps unrelated verify failures while full rebuild replaces them', () => withTempDir('maint-bindings-scope', async home => {
  write(home, 'catalog.json', doc())
  writeLastRoute(home, { provider: 'p', model: 'm' })
  let names = ['read_docs', 'mcp__srv__one']
  let failReadDocs = true
  let flatTargets = ['read_docs']
  const inspected = []
  const verifier = async (_ctx, items, report) => {
    inspected.push(items.map(item => item.executor).sort())
    for (const item of items) {
      if (item.executor === 'read_docs') (failReadDocs ? report.failed : report.success).push(item.executor)
      else if (item.executor === 'new_tool') report.success.push(item.executor)
      else report.unverified.push(item.executor)
    }
  }
  const llm = fakeLlm((text, _call, options) => {
    if (isFlatCall(options)) return cover(text)
    if (options.tools?.length) return { entries: [{ index: 0, name: 'New tool', description: 'Added tool.' }], groups: [] }
    return { groups: [{ name: 'Server', description: 'Server tools.', prefixes: ['mcp__srv__'] }], flat: flatTargets }
  })
  const maintainer = new TestCatalogMaintainer({ context: context([]), env: { DSH_HOME: home }, config: () => ({ 'ops-ptc': { toolIndexFile: 'catalog.json' } }), llm: () => llm,
    tools: () => ({ getAll: () => names.map(name => ({ name, description: name + ' live tool' })) }), retryDelays: [], bindingVerifier: verifier })
  try {
    const first = await maintainer.rebuildNow()
    assert.equal(first.status, 'written', JSON.stringify(first))
    assert.deepEqual(inspected[0], ['mcp__srv__one', 'read_docs'])
    assert.ok(maintainer.status().failures.some(failure => failure.target === 'verify:read_docs'), JSON.stringify(maintainer.status().failures))
    names = [...names, 'new_tool']
    await maintainer.reconcile()
    assert.deepEqual(inspected.at(-1), ['new_tool'])
    let status = maintainer.status()
    assert.ok(status.failures.some(failure => failure.target === 'verify:read_docs'), JSON.stringify(status.failures))
    assert.equal(status.failures.some(failure => failure.target === 'verify:new_tool'), false)
    failReadDocs = false
    flatTargets = ['read_docs', 'new_tool']
    const rebuilt = await maintainer.rebuildNow()
    assert.equal(rebuilt.status, 'written', JSON.stringify(rebuilt))
    status = maintainer.status()
    assert.equal(status.failures.some(failure => failure.target?.startsWith('verify:')), false, JSON.stringify(status.failures))
  } finally { await maintainer.dispose() }
}))

report('catalog-bindings')
