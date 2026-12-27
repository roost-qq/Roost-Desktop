import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { after, afterEach, test } from 'node:test'
import { createApi } from '../client/src/shared/api.js'
import { createRequestScope } from '../client/src/shared/request-scope.js'
import { createMaintenancePanel, ReleaseNoticeFactory } from '../client/src/product/maintenance-panel.js'
import { createUi } from '../client/src/product/ui.js'

const upstream = createRequire(new URL('../../deepseek-harness/package.json', import.meta.url))
const React = upstream('./node_modules/.pnpm/react@19.3.1/node_modules/react/index.js')
const { JSDOM } = upstream('jsdom')
const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' })
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement,
  Node: window.Node, getComputedStyle: window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: window.navigator })
const { act, cleanup, fireEvent, render } = upstream('@testing-library/react')
const ui = createUi(React)
const Panel = createMaintenancePanel(React, ui)
const Notice = ReleaseNoticeFactory(React, ui)
const releases = 'https://github.com/roost-qq/Roost-Desktop/releases'
const metadata = { kind: 'roost', productRelease: '0.4.0-beta.6' }
const latest = { automatic: true, tag: 'v0.4.0-beta.7', checked: 1, failed: false }
afterEach(() => { cleanup(); delete globalThis.dshDesktop })
after(() => window.close())

async function open(component, handler, meta = metadata) {
  if (meta) globalThis.dshDesktop = { productMetadata: async () => meta }
  const calls = []
  const api = createApi({
    requestScope: createRequestScope(),
    fetch: async (url, init) => {
      const body = JSON.parse(init.body)
      calls.push({ url, method: init.method, header: init.headers['x-roost-maintenance'], body })
      const result = await handler(body)
      return new Response(JSON.stringify({ ok: true, ...result }))
    },
  })
  const root = render(React.createElement(component, { api }))
  await act(async () => {})
  assert.ok(calls.every(c => c.url === '/roost/api/desktop/maintenance' && c.method === 'POST' && c.header === '1'))
  return { root, calls }
}
const click = (root, label) => act(async () => { fireEvent.click(root.getByRole('button', { name: label })) })

test('workbench notice requires genuine desktop metadata and a valid newer public tag', async () => {
  for (const meta of [null, { ...metadata, kind: 'other' }, { ...metadata, productRelease: '?' }]) {
    const { root, calls } = await open(Notice, () => latest, meta)
    assert.equal(calls.length, 0)
    assert.equal(root.container.textContent, '')
    root.unmount()
    delete globalThis.dshDesktop
  }
  for (const overrides of [{ automatic: false }, { failed: true }, { tag: '0.4.0-beta.6' },
    { tag: 'v9.9.9/../../other' }, { tag: 'https://invalid.example/' }]) {
    const { root } = await open(Notice, () => ({ ...latest, ...overrides }))
    assert.equal(root.container.textContent, '')
    root.unmount()
  }
  const { root, calls } = await open(Notice, () => ({ ...latest, html_url: 'https://invalid.example/' }))
  assert.deepEqual(calls.map(c => c.body), [{ action: 'recent' }])
  const link = root.getByRole('link')
  assert.equal(link.href, releases + '/tag/' + latest.tag)
  assert.equal(link.target, '_blank')
  assert.match(link.rel, /noopener/)
  assert.match(link.rel, /noreferrer/)
  assert.doesNotMatch(root.container.innerHTML, /invalid\.example/)
})

test('manual checks remain available after opt-out and failures do not claim the installed version is current', async () => {
  const { root, calls } = await open(Panel, ({ action }) => {
    if (action === 'recent') return latest
    if (action === 'automatic') return { ...latest, automatic: false }
    return { ...latest, automatic: false, failed: true, tag: 'bad/url' }
  })
  assert.ok(root.getByText('发现新版 ' + latest.tag))
  const box = root.getByRole('checkbox')
  assert.equal(box.checked, true)
  await act(async () => { fireEvent.click(box) })
  assert.equal(box.checked, false)
  await click(root, '检查新版')
  assert.ok(root.getByText(/未能检查版本/))
  assert.equal(root.queryByText(/已是最新/), null)
  assert.equal(root.getByRole('link').href, releases)
  assert.deepEqual(calls.map(c => c.body), [{ action: 'recent' }, { action: 'automatic', enabled: false }, { action: 'check' }])
})

test('storage is opt-in, requires confirmation, allows cancel and reflects partial cleanup without replay', async () => {
  const { root, calls } = await open(Panel, ({ action }) => {
    if (action === 'recent') return latest
    return { work: 2048, chats: 128, cache: action === 'inspect' ? 1048576 : 0,
      partial: action === 'inspect', skipped: action === 'clear' }
  })
  assert.equal(calls.length, 1)
  assert.equal(root.queryByText('清理缓存'), null)
  await click(root, '统计占用')
  assert.ok(root.getByText(/媒体与头像缓存.*1.0 MB/))
  assert.ok(root.getByText(/仅显示已统计/))
  await click(root, '清理缓存')
  assert.ok(root.getByText(/工作区和聊天文字都会保留/))
  await click(root, '取消')
  assert.equal(calls.length, 2)
  await click(root, '清理缓存')
  await click(root, '确认清理缓存')
  assert.ok(root.getByText(/部分缓存无法安全清理/))
  assert.equal(root.getByRole('button', { name: '清理缓存' }).disabled, true)
  assert.deepEqual(calls.map(c => c.body), [{ action: 'recent' }, { action: 'inspect' },
    { action: 'clear', confirm: 'cache-only' }])
})
