/** Catalog maintenance card renders status/notices and drives rebuild, undo and route selection. */
import { JSDOM } from 'jsdom'
import { assert, test, report } from './lib/harness.mjs'
import { en, zh } from '../lib/ui/settings/locales.js'
import { CatalogMaintenance } from '../lib/ui/settings/maintenance.js'
import { CatalogReminder } from '../lib/ui/settings/catalog-reminder.js'
const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://localhost/' })
for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'MouseEvent']) globalThis[name] = dom.window[name]
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const ok = value => ({ ok: true, value })
const translate = (locale, key, params) => String(locale[key] ?? key).replace(/\{(\w+)\}/gu, (_, name) => String(params?.[name] ?? ''))
const status = {
  pending: ['a'], stale: ['b'], orphaned: ['c'], failures: [], autoMaintenance: true,
  counts: { tools: 40, groups: 11 }, lastSuccess: { at: Date.parse('2026-12-26T08:32:05Z'), kind: 'rebuild', added: 16, changed: 4 },
  records: [
    { type: 'version', id: 'v1', at: Date.parse('2026-12-26T08:32:05Z'), kind: 'rebuild', added: 16, changed: 4, current: true, restorable: false },
    { type: 'version', id: 'v0', at: Date.parse('2026-12-25T05:11:36Z'), kind: 'rebuild', added: 13, changed: 2, current: false, restorable: true },
    { type: 'failure', id: 'f1', at: Date.parse('2026-12-24T12:19:19Z'), key: 'extend', reason: 'invalid label' },
    { type: 'switch', id: 's1', at: Date.parse('2026-12-24T10:00:00Z'), toVersionId: 'v0', toAt: Date.parse('2026-12-23T08:00:00Z'), toKind: 'rebuild' },
  ],
}
const models = { status: 'completed', models: [{ key: 'p\0m', provider: 'p', model: 'm', label: 'p · m' }], selected: 'p\0m' }

async function mount(locale, statusValue = status, replies = {}) {
  const calls = []
  const current = () => typeof statusValue === 'function' ? statusValue() : statusValue
  const api = {
    catalogStatus: async () => ok(current()),
    catalogModels: async () => ok(typeof replies.models === 'function' ? replies.models() : replies.models ?? models),
    catalogRebuild: async () => { calls.push(['rebuild']); const reply = typeof replies.rebuild === 'function' ? await replies.rebuild() : replies.rebuild ?? { status: 'written' }; return ok(reply) },
    catalogRetryFailed: async () => { calls.push(['retry']); return ok(replies.retry ?? { ...current(), pending: [], stale: [], orphaned: [], failures: [] }) },
    catalogRememberRoute: async route => { calls.push(['route', route]); return ok(replies.remember ?? models) },
    catalogSetAutoMaintenance: async enabled => { calls.push(['auto', enabled]); const reply = typeof replies.auto === 'function' ? await replies.auto(enabled) : replies.auto ?? { ...current(), autoMaintenance: enabled }; return ok(reply) },
    catalogRestoreVersion: async id => { calls.push(['restore', id]); return ok(replies.restore ?? { status: 'written' }) },
    catalogUndoRebuild: async () => { calls.push(['undo']); const reply = typeof replies.undo === 'function' ? await replies.undo() : replies.undo ?? { status: 'written' }; return ok(reply) },
  }
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(h(CatalogMaintenance, { api, t: (key, params) => translate(locale, key, params) })); await Promise.resolve() })
  await act(async () => { await Promise.resolve() })
  return { container, calls, close: async () => { await act(async () => root.unmount()); container.remove() } }
}

await test('maintenance card shows summary, attention and chronological history with rebuild, switch and route actions', async () => {
  for (const locale of [en, zh]) {
    const card = await mount(locale)
    try {
      const html = card.container.textContent
      assert.ok(html.includes(locale.catalogMaintenanceTitle), html)
      assert.ok(html.includes(translate(locale, 'catalogSummary', { tools: 40, groups: 11, added: 16, changed: 4 })), html)
      assert.ok(html.includes(locale.catalogPending + ' 1'), html)
      assert.ok(html.includes(locale.catalogStale + ' 1'), html)
      assert.ok(html.includes(locale.catalogOrphaned + ' 1'), html)
      const records = [...card.container.querySelectorAll('.ops-catalog-records > li')].map(item => item.textContent)
      assert.equal(records.length, 4)
      assert.ok(records[0].includes(locale.catalogCurrentVersion), records[0])
      assert.ok(records[1].includes(locale.catalogRestoreVersion), records[1])
      assert.ok(records[2].includes(locale.catalogFailureCount) && records[2].includes('extend: invalid label'), records[2])
      const switched = locale.catalogSwitchedTo.split('{time}')
      assert.ok(records[3].includes(switched[0].trim()) && records[3].includes((switched[1] ?? '').trim()), records[3])
      const button = label => [...card.container.querySelectorAll('button')].find(item => item.textContent === label)
      await act(async () => { button(locale.catalogRebuild).click(); await Promise.resolve() })
      await act(async () => { button(locale.catalogRemember).click(); await Promise.resolve() })
      assert.deepEqual(card.calls, [['rebuild'], ['route', { provider: 'p', model: 'm' }]])
    } finally { await card.close() }
  }
})

await test('auto-maintenance switch defaults off and explains both states', async () => {
  let current = { ...status, autoMaintenance: false }
  const card = await mount(en, () => current, { auto: enabled => (current = { ...current, autoMaintenance: enabled }) })
  try {
    let text = card.container.textContent
    assert.ok(text.includes(en.catalogAutoSwitch), text)
    assert.ok(text.includes(en.catalogAutoOffHint), text)
    assert.equal(text.includes(en.catalogAutoOnHint), false)
    const toggle = card.container.querySelector('input[role="switch"]')
    assert.equal(toggle.checked, false)
    await act(async () => { toggle.click(); await Promise.resolve(); await Promise.resolve() })
    assert.deepEqual(card.calls, [['auto', true]])
    await act(async () => { await Promise.resolve() })
    text = card.container.textContent
    assert.ok(text.includes(en.catalogAutoOnHint), text)
    assert.equal(card.container.querySelector('input[role="switch"]').checked, true)
  } finally { await card.close() }
})

await test('failed items expose a retry action only while auto-maintenance is on', async () => {
  const failedOn = { ...status, pending: [], failures: [{ target: 'verify:read_docs', reason: 'invalid label' }], records: [] }
  const on = await mount(en, failedOn)
  try {
    assert.ok([...on.container.querySelectorAll('button')].find(item => item.textContent === en.catalogRetryFailed))
  } finally { await on.close() }
  const off = await mount(en, { ...failedOn, autoMaintenance: false })
  try {
    assert.equal([...off.container.querySelectorAll('button')].some(item => item.textContent === en.catalogRetryFailed), false)
    assert.ok(off.container.textContent.includes(en.catalogAutoOffHint))
  } finally { await off.close() }
})

await test('history versions require confirmation before restoring; current, failed and switched rows have no restore action', async () => {
  let current = status
  const card = await mount(en, () => current, { restore: () => { current = { ...current, records: current.records.map(record => record.type === 'version' ? { ...record, current: record.id === 'v0', restorable: false } : record) }; return { status: 'written' } } })
  try {
    const list = () => [...card.container.querySelectorAll('.ops-catalog-records > li')]
    const versionButtons = () => [...card.container.querySelectorAll('.ops-catalog-records button')].filter(button => button.textContent === en.catalogRestoreVersion)
    assert.equal(versionButtons().length, 1)
    assert.equal(list()[0].querySelector('button'), null)
    assert.equal(list()[2].querySelector('button'), null)
    assert.equal(list()[3].querySelector('button'), null)
    await act(async () => { versionButtons()[0].click(); await Promise.resolve() })
    const confirm = card.container.querySelector('.ops-catalog-confirm')
    assert.ok(confirm && confirm.textContent.includes(translate(en, 'catalogRestoreConfirm', { time: new Date(Date.parse('2026-12-25T05:11:36Z')).toLocaleString() })), confirm?.textContent ?? 'missing confirm')
    const cancel = [...confirm.querySelectorAll('button')].find(button => button.textContent === en.catalogRestoreCancel)
    await act(async () => { cancel.click(); await Promise.resolve() })
    assert.equal(card.container.querySelector('.ops-catalog-confirm'), null)
    assert.equal(card.calls.length, 0)
    await act(async () => { versionButtons()[0].click(); await Promise.resolve() })
    const confirmButton = [...card.container.querySelectorAll('.ops-catalog-confirm button')].find(button => button.textContent === en.catalogRestoreConfirmAction)
    await act(async () => { confirmButton.click(); await Promise.resolve(); await Promise.resolve() })
    assert.deepEqual(card.calls, [['restore', 'v0']])
    assert.ok(card.container.textContent.includes(en.catalogCurrentVersion), card.container.textContent)
  } finally { await card.close() }
})

await test('the rebuild button is disabled during any background catalog operation', async () => {
  const card = await mount(en, { ...status, busy: 'reconcile' })
  try {
    const button = [...card.container.querySelectorAll('button')].find(item => item.textContent === en.catalogRebuild)
    assert.equal(button.disabled, true)
  } finally { await card.close() }
})

await test('rebuild progress shows the batch and sent counts and clears after a poll', async () => {
  let current = { ...status, busy: 'rebuild', progress: { phase: 'rebuild', batchIndex: 2, batchTotal: 6, batchSize: 50, processed: 50, total: 288, startedAt: Date.now() - 5000 } }
  const card = await mount(en, () => current)
  try {
    let text = card.container.textContent
    assert.ok(text.includes(en.catalogPhaseRebuild), text)
    assert.ok(text.includes('Batch 2/6'), text)
    assert.ok(text.includes('50 tools'), text)
    assert.ok(text.includes('sent 50/288'), text)
    assert.match(text, /\d+s elapsed/u)
    current = { ...status, busy: undefined }
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1100)) })
    text = card.container.textContent
    assert.equal(text.includes(en.catalogPhaseRebuild), false, text)
  } finally { await card.close() }
})

await test('layout progress shows the organizing phase instead of finished batch counts', async () => {
  const current = { ...status, busy: 'rebuild', progress: { phase: 'layout', batchIndex: 2, batchTotal: 6, batchSize: 50, processed: 288, total: 288, startedAt: Date.now() - 4000 } }
  const card = await mount(en, current)
  try {
    const text = card.container.textContent
    assert.ok(text.includes(en.catalogPhaseLayout), text)
    assert.ok(text.includes('organizing 288 tools'), text)
    assert.equal(text.includes('Batch '), false, text)
    assert.equal(text.includes('sent '), false, text)
    assert.match(text, /\d+s elapsed/u)
  } finally { await card.close() }
})

await test('failed items expose a retry action that calls the dedicated RPC', async () => {
  const failed = { ...status, pending: ['a'], failures: [{ target: 'a', reason: 'invalid label' }], notices: [] }
  const cleared = { ...status, pending: [], stale: [], orphaned: [], failures: [], notices: [] }
  const card = await mount(en, failed, { retry: cleared })
  try {
    const button = [...card.container.querySelectorAll('button')].find(item => item.textContent === en.catalogRetryFailed)
    assert.ok(button, card.container.textContent ?? '')
    await act(async () => { button.click(); await Promise.resolve(); await Promise.resolve() })
    assert.deepEqual(card.calls, [['retry']])
    assert.ok(card.container.textContent.includes(en.catalogSaved))
  } finally { await card.close() }
})

await test('a written reply with a state persistence error shows success and the warning', async () => {
  const failure = { status: 'written', message: 'catalog saved but maintenance state could not be recorded: disk full', stateError: 'disk full' }
  const card = await mount(en, status, { rebuild: failure })
  try {
    const button = [...card.container.querySelectorAll('button')].find(item => item.textContent === en.catalogRebuild)
    await act(async () => { button.click(); await Promise.resolve() })
    const text = card.container.textContent
    assert.ok(text.includes(en.catalogSaved), text)
    assert.ok(text.includes('disk full'), text)
    const alert = card.container.querySelector('[role="alert"]')
    assert.ok(alert && alert.textContent.includes('disk full'), alert?.textContent ?? 'missing alert')
  } finally { await card.close() }
})

await test('a rejected remember route shows the unavailable note instead of saved', async () => {
  const unavailable = { status: 'unavailable', models: [], note: 'the host does not offer p · other right now; choose another model route' }
  const card = await mount(en, status, { remember: unavailable })
  try {
    const button = [...card.container.querySelectorAll('button')].find(item => item.textContent === en.catalogRemember)
    await act(async () => { button.click(); await Promise.resolve(); await Promise.resolve() })
    const text = card.container.textContent
    assert.equal(text.includes(en.catalogSaved), false, text)
    const alert = card.container.querySelector('[role="alert"]')
    assert.ok(alert && alert.textContent.includes('the host does not offer'), alert?.textContent ?? 'missing alert')
  } finally { await card.close() }
})

const reminderStatus = (overrides = {}) => ({
  pending: [], stale: [], orphaned: [], failures: [], notices: [], autoMaintenance: false, counts: { tools: 40, groups: 11 }, records: [],
  lastSuccess: { at: Date.parse('2026-12-26T08:32:05Z'), kind: 'rebuild', added: 16, changed: 4 },
  ...overrides,
})
function installDialogMock() {
  const dialog = window.HTMLDialogElement.prototype
  dialog.showModal = function () { this.open = true }
  dialog.close = function () { this.open = false }
  Object.defineProperty(document, 'hidden', { value: false, configurable: true })
}
async function mountReminder(locale, ref, extra = {}) {
  installDialogMock()
  const calls = []
  const api = {
    catalogStatus: async () => { calls.push('status'); return ok(ref.value) },
    catalogRebuild: async () => { calls.push('rebuild'); return extra.rebuild ? extra.rebuild() : ok({ status: 'written' }) },
  }
  const row = { blank: true, retainedBy: { mainView: 1 }, projectionValues: { agentPreset: 'ops-ptc' } }
  const list = { subscribe: () => () => {}, getSnapshot: () => ({ byId: { s1: row } }) }
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(h(CatalogReminder, { sessionId: 's1', list, api, t: (key, params) => translate(locale, key, params) }))
    await Promise.resolve()
  })
  return { container, calls, dialog: () => container.querySelector('dialog[open]'),
    close: async () => { await act(async () => root.unmount()); container.remove() } }
}

await test('reminder opens only for active blank ops-ptc sessions that need attention; notices and stale alone do not trigger', async () => {
  installDialogMock()
  const calls = []
  let current = reminderStatus({ pending: ['new_tool'], notices: [{ id: 'n1', at: 1, kind: 'rebuild', summary: 'old success', undoable: true, backup: '/tmp/x' }] })
  const api = { catalogStatus: async () => { calls.push('status'); return ok(current) } }
  const rows = {
    a: { blank: false, retainedBy: { mainView: 1 }, projectionValues: { agentPreset: 'ops-ptc' } },
    b: { blank: true, retainedBy: { mainView: 0 }, projectionValues: { agentPreset: 'ops-ptc' } },
    c: { blank: true, retainedBy: { mainView: 1 }, projectionValues: { agentPreset: 'ptc' } },
  }
  const list = { subscribe: () => () => {}, getSnapshot: () => ({ byId: rows }) }
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container)
  const render = async id => { await act(async () => { root.render(h(CatalogReminder, { sessionId: id, list, api, t: key => en[key] })); await Promise.resolve() }) }
  try {
    await render('a'); await render('b'); await render('c')
    assert.equal(calls.length, 0)
    assert.equal(container.querySelector('dialog[open]'), null)
    current = reminderStatus({ stale: ['old'], orphaned: ['gone'], notices: [{ id: 'n1', at: 1, kind: 'rebuild', summary: 'old success', undoable: true, backup: '/tmp/x' }] })
    rows.d = { blank: true, retainedBy: { mainView: 1 }, projectionValues: { agentPreset: 'ops-ptc' } }
    await render('d')
    assert.equal(calls.length, 1)
    assert.equal(container.querySelector('dialog[open]'), null)
    current = { ...current, pending: ['new_tool'] }
    rows.e = { ...rows.d }
    await render('e')
    const dialog = container.querySelector('dialog[open]')
    assert.ok(dialog)
    assert.equal(dialog.textContent.includes('old success'), false)
    assert.equal([...dialog.querySelectorAll('button')].some(button => button.textContent === en.catalogUndo), false)
  } finally { await act(async () => root.unmount()); container.remove() }
})

await test('pending reminder shows the usable previous catalog, informational last success and both buttons', async () => {
  for (const locale of [en, zh]) {
    const ref = { value: reminderStatus({ pending: ['new_tool', 'other_tool'], notices: [{ id: 'n1', at: 1, kind: 'rebuild', summary: 'Rebuilt catalog', undoable: true, backup: '/tmp/x' }] }) }
    const reminder = await mountReminder(locale, ref)
    try {
      const dialog = reminder.dialog()
      assert.ok(dialog)
      const text = dialog.textContent
      assert.ok(text.includes(locale.reminderTitle), text)
      assert.ok(text.includes(locale.reminderUsable), text)
      assert.ok(text.includes(translate(locale, 'reminderPending', { count: 2 })), text)
      assert.ok(text.includes(locale.reminderLastSuccess), text)
      assert.ok(text.includes(locale.catalogResultRebuild), text)
      assert.ok(text.includes(locale.catalogNew + ' 16'), text)
      assert.ok(text.includes(locale.catalogUpdated + ' 4'), text)
      assert.equal(text.includes('Rebuilt catalog'), false)
      const buttons = [...dialog.querySelectorAll('button')]
      assert.deepEqual(buttons.map(button => button.textContent), [locale.catalogRebuild, locale.reminderKeepPrevious])
      assert.equal(buttons.some(button => button.textContent === locale.catalogUndo), false)
      await act(async () => { buttons[1].click(); await Promise.resolve() })
      assert.equal(reminder.dialog(), null)
      assert.deepEqual(reminder.calls, ['status'])
    } finally { await reminder.close() }
  }
})

await test('without a successful maintenance record the reminder hides keep-previous and asks for a rebuild', async () => {
  const ref = { value: reminderStatus({ pending: ['new_tool'], lastSuccess: undefined }) }
  const reminder = await mountReminder(zh, ref)
  try {
    const dialog = reminder.dialog()
    assert.ok(dialog)
    assert.ok(dialog.textContent.includes(zh.reminderNoSuccess), dialog.textContent)
    assert.equal(dialog.textContent.includes(zh.reminderKeepPrevious), false)
    assert.deepEqual([...dialog.querySelectorAll('button')].map(button => button.textContent), [zh.catalogRebuild])
  } finally { await reminder.close() }
})

await test('failures and pause are explicit alerts and never reveal undo in the reminder', async () => {
  const ref = { value: reminderStatus({ pending: [], paused: 'no model route has been selected yet',
    failures: [{ target: 'rebuild', reason: 'model request timed out' }, { reason: 'host registry offline' }],
    notices: [{ id: 'n1', at: 1, kind: 'rebuild', summary: 'Rebuilt catalog', undoable: true, backup: '/tmp/x' }] }) }
  const reminder = await mountReminder(en, ref)
  try {
    const dialog = reminder.dialog()
    assert.ok(dialog)
    const alert = dialog.querySelector('[role="alert"]')
    assert.ok(alert)
    const text = alert.textContent
    assert.ok(text.includes(en.catalogPaused), text)
    assert.ok(text.includes('no model route has been selected yet'), text)
    assert.ok(text.includes(en.reminderFailureHeading), text)
    assert.ok(text.includes('rebuild: model request timed out'), text)
    assert.ok(text.includes('host registry offline'), text)
    assert.ok(dialog.textContent.includes(en.reminderTitleFailure), dialog.textContent)
    assert.ok(dialog.textContent.includes(en.reminderUsable), dialog.textContent)
    assert.deepEqual([...dialog.querySelectorAll('button')].map(button => button.textContent), [en.catalogRebuild, en.reminderKeepPrevious])
    assert.equal(dialog.textContent.includes('Rebuilt catalog'), false)
  } finally { await reminder.close() }
})

await test('rebuilding from the reminder calls catalogRebuild once and closes after a clean refresh', async () => {
  const clean = reminderStatus({ pending: [], lastSuccess: { at: Date.parse('2026-12-27T00:00:00Z'), kind: 'rebuild', added: 2, changed: 1 } })
  const ref = { value: reminderStatus({ pending: ['new_tool'] }) }
  const reminder = await mountReminder(en, ref, { rebuild: async () => { ref.value = clean; return ok({ status: 'written' }) } })
  try {
    const dialog = reminder.dialog()
    assert.ok(dialog)
    const rebuild = [...dialog.querySelectorAll('button')].find(button => button.textContent === en.catalogRebuild)
    await act(async () => { rebuild.click(); await Promise.resolve(); await Promise.resolve() })
    assert.equal(reminder.calls.filter(call => call === 'rebuild').length, 1)
    assert.equal(reminder.dialog(), null)
  } finally { await reminder.close() }
})

await test('a written rebuild with a warning stays open with the alert even after a clean refresh', async () => {
  const clean = reminderStatus({ pending: [] })
  const ref = { value: reminderStatus({ pending: ['new_tool'] }) }
  const warning = { status: 'written', message: 'catalog saved but maintenance state could not be recorded: disk full', stateError: 'disk full' }
  const reminder = await mountReminder(en, ref, { rebuild: async () => { ref.value = clean; return ok(warning) } })
  try {
    const dialog = reminder.dialog()
    assert.ok(dialog)
    const rebuild = [...dialog.querySelectorAll('button')].find(button => button.textContent === en.catalogRebuild)
    await act(async () => { rebuild.click(); await Promise.resolve(); await Promise.resolve() })
    const open = reminder.dialog()
    assert.ok(open)
    const alert = open.querySelector('[role="alert"]')
    assert.ok(alert && alert.textContent.includes('disk full'), alert?.textContent ?? 'missing alert')
    assert.ok(open.textContent.includes(en.reminderTitleFailure), open.textContent)
    assert.deepEqual([...open.querySelectorAll('button')].map(button => button.textContent), [en.catalogRebuild, en.reminderKeepPrevious])
  } finally { await reminder.close() }
})

await test('a reused blank session rechecks once on re-retain and defers the reminder until visible', async () => {
  installDialogMock()
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container)
  const listeners = new Set()
  const row = { blank: true, retainedBy: { mainView: 1 }, projectionValues: { agentPreset: 'ops-ptc' } }
  const list = { subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) }, getSnapshot: () => ({ byId: { blank: row } }) }
  const notify = count => { row.retainedBy.mainView = count; for (const fn of [...listeners]) fn() }
  let reads = 0
  const api = { catalogStatus: async () => { reads++; return ok(reminderStatus({ pending: ['new_tool'] })) } }
  const show = () => container.querySelector('dialog[open]')
  try {
    await act(async () => { root.render(h(CatalogReminder, { sessionId: 'blank', list, api, t: key => en[key] })); await Promise.resolve() })
    assert.ok(show())
    await act(async () => { show().querySelectorAll('button')[1].click(); await Promise.resolve() })
    assert.equal(show(), null)
    await act(async () => notify(1))
    assert.equal(show(), null)
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    await act(async () => { notify(2); notify(1) })
    assert.equal(reads, 2)
    assert.equal(show(), null)
    Object.defineProperty(document, 'hidden', { value: false, configurable: true })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve() })
    assert.ok(show())
  } finally {
    await act(async () => root.unmount()); container.remove()
    Object.defineProperty(document, 'hidden', { value: false, configurable: true })
    assert.equal(listeners.size, 0)
  }
})

await test('turning auto maintenance off shows the stopping state until the RPC settles', async () => {
  let release
  const wait = new Promise(resolve => { release = resolve })
  let current = status
  const card = await mount(en, () => current, { auto: async enabled => { await wait; current = { ...current, autoMaintenance: enabled }; return current } })
  try {
    const toggle = card.container.querySelector('input[role="switch"]')
    await act(async () => { toggle.click(); await Promise.resolve() })
    assert.ok(card.container.textContent.includes(en.catalogStopping), card.container.textContent)
    assert.equal(card.container.querySelector('input[role="switch"]').disabled, true)
    await act(async () => { release(); await Promise.resolve(); await Promise.resolve() })
    assert.equal(card.container.textContent.includes(en.catalogStopping), false)
    assert.deepEqual(card.calls, [['auto', false]])
    assert.ok(card.container.textContent.includes(en.catalogAutoOffHint), card.container.textContent)
  } finally { await card.close() }
})

await test('maintenance summary shows collected counts, combined changes and last successful maintenance', async () => {
  for (const locale of [en, zh]) {
    const latest = { ...status, pending: [], stale: [], orphaned: [], failures: [], notices: [],
      lastSuccess: { at: Date.parse('2026-12-26T08:32:05Z'), kind: 'rebuild', added: 16, changed: 4 } }
    const card = await mount(locale, latest)
    try {
      const text = card.container.textContent
      assert.ok(text.includes(translate(locale, 'catalogSummary', { tools: 40, groups: 11, added: 16, changed: 4 })), text)
      assert.ok(text.includes(translate(locale, 'catalogResultRebuild') + ' · ' + locale.catalogLastMaintenance), text)
      assert.equal(text.includes(locale.catalogAttention), false)
      assert.equal(card.container.querySelector('details'), null)
    } finally { await card.close() }
  }
})

await test('missing collected counts and successful history render placeholders instead of fabricated values', async () => {
  const empty = { ...status, counts: undefined, pending: [], stale: [], orphaned: [], failures: [], notices: [], lastSuccess: undefined }
  const card = await mount(en, empty)
  try {
    const text = card.container.textContent
    assert.ok(text.includes(translate(en, 'catalogSummary', { tools: '—', groups: '—', added: '—', changed: '—' })), text)
    assert.ok(text.includes(en.catalogNoSuccess), text)
    assert.equal(text.includes(en.catalogAttention), false)
  } finally { await card.close() }
})

await test('backlog attention line keeps zero counts and stays plain when there are no failures', async () => {
  const backlog = { ...status, pending: ['new_tool'], stale: [], orphaned: [], failures: [], notices: [] }
  const card = await mount(en, backlog)
  try {
    const attention = card.container.querySelector('.ops-catalog-attention').textContent
    assert.ok(attention.includes(en.catalogAttention), attention)
    assert.ok(attention.includes(en.catalogPending + ' 1 · ' + en.catalogStale + ' 0 · ' + en.catalogOrphaned + ' 0'), attention)
    assert.equal(attention.includes(en.catalogFailureCount), false, attention)
    assert.equal(card.container.querySelector('details'), null)
  } finally { await card.close() }
})

await test('failure attention expands to the failure list and paused maintenance explains itself', async () => {
  const failed = { ...status, pending: [], stale: [], orphaned: [],
    failures: [{ target: 'rebuild', reason: 'model timeout' }, { target: 'refresh', reason: 'bad json' }], notices: [] }
  const card = await mount(en, failed)
  try {
    const details = card.container.querySelector('details')
    assert.ok(details)
    assert.equal(details.open, false)
    const summary = details.querySelector('summary').textContent
    assert.ok(summary.includes(en.catalogAttention), summary)
    assert.ok(summary.includes(en.catalogPending + ' 0 · ' + en.catalogStale + ' 0 · ' + en.catalogOrphaned + ' 0 · ' + en.catalogFailureCount + ' 2'), summary)
    assert.deepEqual([...details.querySelectorAll('li')].map(item => item.textContent), ['rebuild: model timeout', 'refresh: bad json'])
    assert.equal(card.container.querySelectorAll('details').length, 1)
  } finally { await card.close() }
  const paused = { ...status, pending: [], stale: [], orphaned: [], failures: [], notices: [], paused: 'no model route has been selected yet' }
  const pausedCard = await mount(en, paused)
  try {
    const text = pausedCard.container.textContent
    assert.ok(text.includes(en.catalogAttention), text)
    assert.ok(text.includes(en.catalogPaused + ' no model route has been selected yet'), text)
    assert.ok(text.includes(en.catalogPending + ' 0 · ' + en.catalogStale + ' 0 · ' + en.catalogOrphaned + ' 0'), text)
  } finally { await pausedCard.close() }
})

await test('rebuild history shows manual-edit and backup details and Undo restores through the remote', async () => {
  for (const locale of [en, zh]) {
    let current = { ...status, records: [
      { type: 'notice', id: 'n1', at: Date.parse('2026-12-26T08:32:05Z'), kind: 'rebuild', summary: 'rebuilt catalog: 2 flat entries, 1 groups', manualEdits: true, backup: 'catalog.json.bak-20261226T083205000Z-abcd', undoable: true },
      { type: 'notice', id: 'n0', at: Date.parse('2026-12-25T05:11:36Z'), kind: 'rebuild', summary: 'rebuilt catalog: 1 flat entries, 0 groups', manualEdits: false, undoable: false },
    ] }
    const card = await mount(locale, () => current, { undo: () => { current = { ...current, records: current.records.map(record => record.type === 'notice' && record.id === 'n1' ? { ...record, undoable: false, undoneAt: Date.parse('2026-12-26T09:00:00Z') } : record) }; return { status: 'written' } } })
    try {
      let text = card.container.textContent
      assert.ok(text.includes(locale.catalogManualEdits), text)
      assert.ok(text.includes(locale.catalogBackup + ': catalog.json.bak-20261226T083205000Z-abcd'), text)
      assert.ok(text.includes('rebuilt catalog: 2 flat entries, 1 groups'), text)
      const undoButtons = () => [...card.container.querySelectorAll('.ops-catalog-records button')].filter(button => button.textContent === locale.catalogUndo)
      assert.equal(undoButtons().length, 1)
      await act(async () => { undoButtons()[0].click(); await Promise.resolve(); await Promise.resolve() })
      assert.deepEqual(card.calls, [['undo']])
      text = card.container.textContent
      assert.ok(text.includes(translate(locale, 'catalogUndone', { time: new Date(Date.parse('2026-12-26T09:00:00Z')).toLocaleString() })), text)
      assert.equal(undoButtons().length, 0)
    } finally { await card.close() }
  }
})

await test('maintenance falls back when the remembered model route is removed', async () => {
  const firstModels = { status: 'completed', models: [{ key: 'm1', provider: 'p', model: 'm', label: 'p · m' }], selected: 'm1' }
  const secondModels = { status: 'completed', models: [{ key: 'n1', provider: 'p', model: 'n', label: 'p · n' }] }
  let currentModels = firstModels
  const card = await mount(en, status, { models: () => currentModels, rebuild: () => { currentModels = secondModels; return { status: 'written' } } })
  try {
    const select = () => card.container.querySelector('select')
    assert.equal(select().value, 'm1')
    const rebuild = [...card.container.querySelectorAll('button')].find(button => button.textContent === en.catalogRebuild)
    await act(async () => { rebuild.click(); await new Promise(resolve => setTimeout(resolve, 0)); await Promise.resolve() })
    assert.equal(select().value, 'n1')
    const remember = [...card.container.querySelectorAll('button')].find(button => button.textContent === en.catalogRemember)
    await act(async () => { remember.click(); await Promise.resolve(); await Promise.resolve() })
    assert.deepEqual(card.calls.filter(call => call[0] === 'route').at(-1), ['route', { provider: 'p', model: 'n' }])
  } finally { await card.close() }
})

await test('maintenance shows unavailable model catalog notes and configuration problems', async () => {
  const unavailable = { status: 'unavailable', models: [], note: 'catalog service offline', problem: 'no toolIndexFile is configured' }
  const card = await mount(en, status, { models: unavailable })
  try {
    const text = card.container.textContent
    assert.ok(text.includes('catalog service offline'), text)
    assert.ok(text.includes('no toolIndexFile is configured'), text)
  } finally { await card.close() }
})

report('catalog-ui')
