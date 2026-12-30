/** The whitelist editor is lazy, saves only host targets and spends no model quota. */
import { JSDOM } from 'jsdom'
import { assert, test, report } from './lib/harness.mjs'
import { en, zh } from '../lib/ui/settings/locales.js'
import { WizardCard } from '../lib/ui/settings/wizard.js'
const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://localhost/' })
for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'MouseEvent']) globalThis[name] = dom.window[name]
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const ok = value => ({ ok: true, value })
const emptyStatus = { pending: [], stale: [], orphaned: [], autoMaintenance: false, failures: [], records: [], counts: { tools: 0, groups: 0 } }
async function mount(locale = en, extra = {}) {
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container)
  const api = {
    catalogStatus: async () => ok(emptyStatus),
    catalogModels: async () => ok({ status: 'completed', models: [] }),
    ...extra,
  }
  await act(async () => { root.render(h(WizardCard, { api, t: key => locale[key] })) })
  return { container, close: async () => { await act(async () => root.unmount()); container.remove() } }
}

await test('the whitelist editor is lazy, saves only host targets and spends no model quota', async () => {
  for (const locale of [en, zh]) {
    let reads = 0, wrote = []
    const initial = { file: 'extra/tools.json', configured: true, active: true, revision: 'b'.repeat(64),
      entries: [{ id: 'web', name: 'Web tools', target: 'webctl_tools' }, { id: 'office', name: 'Office tools', target: 'office_tools' }],
      pinned: ['office_tools', 'gone_tool'], orphan: ['gone_tool'] }
    let view = initial
    const card = await mount(locale, {
      wizardPins: async () => { reads++; return ok(view) },
      wizardSetPins: async request => {
        wrote.push(request)
        const pinned = [...request.pinned].sort(), known = new Set(view.entries.map(entry => entry.target))
        view = { ...view, pinned, orphan: pinned.filter(name => !known.has(name)), revision: 'c'.repeat(64) }
        return ok(view)
      },
    })
    try {
      assert.equal(reads, 0, 'mounting the card must not load the pin list')
      const button = label => [...card.container.querySelectorAll('button')].find(node => node.textContent === label)
      await act(async () => button(locale.pinOpen).click())
      assert.equal(reads, 1)
      const pinSection = () => card.container.querySelector('section[aria-label="' + locale.pinTitle + '"]')
      let boxes = [...pinSection().querySelectorAll('input[type=checkbox]')]
      assert.equal(boxes.length, 3)
      assert.deepEqual(boxes.map(box => box.checked), [false, true, true])
      assert.ok(card.container.textContent.includes(locale.pinOrphan))
      await act(async () => { boxes[0].click(); boxes[2].click() })
      assert.ok(card.container.textContent.includes(locale.pinCount.split('{count}')[0]))
      assert.deepEqual([...pinSection().querySelectorAll('input[type=checkbox]')].map(box => box.checked), [true, true, false])
      await act(async () => button(locale.pinSave).click())
      assert.equal(wrote.length, 1)
      assert.equal(wrote[0].revision, initial.revision)
      assert.deepEqual([...wrote[0].pinned].sort(), ['office_tools', 'webctl_tools'])
      assert.equal(button(locale.pinOpen), undefined, 'the open toggle is labelled Close whitelist')
      assert.ok(button(locale.pinClose))
      assert.ok(card.container.textContent.includes(locale.pinSaved.split('{count}')[0]))
      assert.equal(pinSection().querySelectorAll('input[type=checkbox]').length, 2, 'the removed orphan pin disappears')
      await act(async () => button(locale.pinClose).click())
      assert.equal(pinSection(), null)
    } finally { await card.close() }
  }
})

await test('whitelist without an index is read-only and reports a load error', async () => {
  const card = await mount(en, {
    wizardPins: async () => ok({ file: 'extra/tools.json', configured: false, active: false, revision: 'b'.repeat(64),
      entries: [{ id: 'web', name: 'Web tools', target: 'webctl_tools' }], pinned: [], orphan: [] }),
    wizardSetPins: assert.fail,
  })
  try {
    const button = label => [...card.container.querySelectorAll('button')].find(node => node.textContent === label)
    const pinSection = () => card.container.querySelector('section[aria-label="' + en.pinTitle + '"]')
    await act(async () => button(en.pinOpen).click())
    assert.ok(pinSection().querySelector('input[type=checkbox]').disabled)
    assert.ok(button(en.pinSave).disabled)
    assert.ok(card.container.textContent.includes(en.pinNoIndex))
  } finally { await card.close() }
  const failed = await mount(en, { wizardPins: async () => ({ ok: false, error: { message: 'catalog unreadable' } }) })
  try {
    const button = [...failed.container.querySelectorAll('button')].find(node => node.textContent === en.pinOpen)
    await act(async () => button.click())
    const pinSection = () => failed.container.querySelector('section[aria-label="' + en.pinTitle + '"]')
    assert.equal(pinSection().querySelector('[role=alert]').textContent, 'catalog unreadable')
  } finally { await failed.close() }
})

report('catalog-pins-ui')
