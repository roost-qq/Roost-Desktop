import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { after, afterEach, test } from 'node:test'
import { createCoreViews } from '../client/src/product/core-views.js'
import { createSettingsPanel } from '../client/src/product/settings-panel.js'
import { createApi } from '../client/src/shared/api.js'
import { createRequestScope } from '../client/src/shared/request-scope.js'
import { createDirtyForms } from '../client/src/shared/dirty-forms.js'
import { PRODUCT_PAGES } from '../client/src/app/product-routes.js'

const upstream = createRequire(new URL('../../deepseek-harness/package.json', import.meta.url))
const React = upstream('./node_modules/.pnpm/react@19.3.1/node_modules/react/index.js')
const { JSDOM } = upstream('jsdom')
const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' })
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement,
  Node: window.Node, getComputedStyle: window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: window.navigator })
const { act, cleanup, fireEvent, render } = upstream('@testing-library/react')
const { PluginsPanel } = createCoreViews(React)
afterEach(cleanup)
after(() => window.close())

const saved = {
  name: 'notes', source: 'user', editable: true, enabled: true, transport: 'streamable-http',
  state: 'connected', toolCount: 1, tools: ['lookup'],
  config: { transport: 'streamable-http', url: 'https://example.com/mcp', secretKeys: ['Authorization'] },
}

async function open(servers = [], change) {
  const history = []
  const requests = []
  const dirtyForms = createDirtyForms()
  const services = { dirtyForms, api: {
    async post(path, body, options) {
      requests.push({ path, body: structuredClone(body), options })
      const response = await change?.(body)
      if (response) return response
      if (body.action === 'list') return { kind: 'ok', value: { ok: true, revision: 7, servers, forced: true } }
      return { kind: 'ok', value: { ok: true, message: '已完成', tools: ['read_notes'], toolCount: 1 } }
    },
  } }
  const view = render(React.createElement(PluginsPanel, { services, route: { section: 'plugins', page: 'mcp' },
    navigate: route => history.push(route) }))
  await act(async () => {})
  const item = id => view.getByTestId('mcp-' + id)
  const click = id => act(async () => { fireEvent.click(item(id)) })
  const fill = (id, value) => fireEvent.change(item(id), { target: { value } })
  return { view, item, click, fill, history, requests, dirtyForms }
}

test('MCP opens from plugins with QQ offline and exposes tool permissions without starting a service', async () => {
  const history = []
  const plugins = render(React.createElement(PluginsPanel, { navigate: route => history.push(route) }))
  fireEvent.click(plugins.getByTestId('mcp-open'))
  assert.ok(PRODUCT_PAGES.plugins.includes('mcp'))
  assert.deepEqual(history, [{ section: 'plugins', page: 'mcp' }])
  plugins.unmount()
  const panel = await open(['plugin', 'extension', 'inherited'].map(source => ({ ...saved, source, name: source })))
  assert.equal(panel.view.queryByText('删除'), null)
  assert.match(panel.view.container.textContent, /强制委派/)
  await panel.click('permissions')
  await panel.click('back')
  assert.deepEqual(panel.history.map(route => route.page), ['tools', 'management'])
  assert.deepEqual(panel.requests, [{ path: '/desktop/mcp', body: { action: 'list' },
    options: { write: false, key: 'desktop:mcp:list', headers: { 'x-roost-mcp': '1' } } }])
})

test('settings search opens the MCP page under plugins without forcing a legacy tab', async () => {
  const { SettingsPanel } = createSettingsPanel(React)
  const history = []
  const view = render(React.createElement(SettingsPanel, { route: { page: 'overview' },
    navigate: route => history.push(route) }))
  fireEvent.change(view.getByRole('searchbox', { name: '搜索功能入口' }), { target: { value: 'mcp 服务' } })
  assert.ok(view.getByText('1 项匹配'))
  fireEvent.click(view.getByRole('button', { name: 'MCP 服务' }))
  assert.equal(history.length, 1)
  assert.equal(history[0].section, 'plugins')
  assert.equal(history[0].page, 'mcp')
  assert.equal(history[0].tab, undefined)
})

test('API adapter sends the desktop header on writes and preserves sanitized top-level conflict messages', async () => {
  const actions = []
  const api = createApi({ requestScope: createRequestScope(), fetch: async (url, init) => {
    assert.equal(url, '/roost/api/desktop/mcp')
    assert.equal(init.method, 'POST')
    assert.equal(init.headers['x-roost-mcp'], '1')
    assert.equal(init.headers['content-type'], 'application/json')
    const { action } = JSON.parse(init.body)
    actions.push(action)
    return action === 'list' ? Response.json({ ok: true, revision: 7, servers: [saved] })
      : Response.json({ ok: false, message: '请刷新服务配置。 Bearer private-test-only' }, { status: 409 })
  } })
  const view = render(React.createElement(PluginsPanel, { services: { api }, route: { section: 'plugins', page: 'mcp' } }))
  await act(async () => {})
  for (const id of ['restart-notes', 'edit-notes', 'save-enable']) {
    await act(async () => { fireEvent.click(view.getByTestId('mcp-' + id)) })
    if (id === 'edit-notes') continue
    assert.match(view.getByRole('alert').textContent, /请刷新服务配置/)
    assert.doesNotMatch(view.container.innerHTML, /private-test-only/)
  }
  assert.deepEqual(actions, ['list', 'restart', 'save'])
})

test('remote service validates names and URLs, keeps secrets out of markup and saves disabled by default', async () => {
  const { view, click, item, fill, requests, dirtyForms } = await open()
  await click('add')
  fill('name', 'bad__name')
  await click('save')
  assert.match(view.getByRole('alert').textContent, /下划线/)
  fill('name', 'notes')
  for (const url of ['http://example.com', 'https://user@example.com', 'https://example.com?key=test', 'https://example.com/#part']) {
    fill('url', url)
    await click('save')
    assert.ok(view.getByRole('alert'))
  }
  assert.equal(requests.length, 1)
  fill('url', 'http://127.0.0.1:8080/mcp')
  await click('add-secret')
  fill('secret-key-0', 'Authorization')
  fill('secret-value-0', 'Bearer private-test-only')
  assert.equal(item('secret-value-0').type, 'password')
  assert.doesNotMatch(view.container.innerHTML, /private-test-only/)
  assert.equal(dirtyForms.hasDirty(), true)
  await click('save')
  assert.deepEqual(requests[1].body, { action: 'save', name: 'notes', create: true, enabled: false, revision: 7,
    config: { transport: 'streamable-http', url: 'http://127.0.0.1:8080/mcp' },
    secrets: { Authorization: 'Bearer private-test-only' } })
  assert.equal(requests[2].body.action, 'list')
  assert.equal(dirtyForms.hasDirty(), false)
})

test('stdio arguments remain separate, and a failed save keeps the draft for a retry', async () => {
  let first = true
  const { view, fill, item, click, requests, dirtyForms } = await open([], body => {
    if (body.action === 'save' && first) {
      first = false
      return { kind: 'conflict', value: { ok: false, message: '已有同名服务或扩展，请换一个名称。' } }
    }
  })
  await click('add')
  fill('name', 'docs')
  fill('transport', 'stdio')
  fill('command', 'node')
  fill('args', 'C:\\tools with spaces\\docs.mjs\n--port\n8500')
  fill('cwd', 'C:\\tools')
  await click('save-enable')
  assert.equal(dirtyForms.hasDirty(), true)
  assert.match(view.getByRole('alert').textContent, /同名/)
  assert.equal(item('cwd').value, 'C:\\tools')
  fill('name', 'docs2')
  await click('save-enable')
  assert.deepEqual(requests[2].body, { action: 'save', name: 'docs2', create: true, enabled: true, revision: 7,
    config: { transport: 'stdio', command: 'node', args: ['C:\\tools with spaces\\docs.mjs', '--port', '8500'], cwd: 'C:\\tools' },
    secrets: {} })
  assert.equal(dirtyForms.hasDirty(), false)
})

test('editing preserves credential names without reading values and refuses forwarding to a new destination', async () => {
  const { view, fill, click, item, requests } = await open([saved])
  await click('edit-notes')
  assert.equal(item('name').readOnly, true)
  assert.equal(item('secret-value-0').value, '')
  await click('save-enable')
  assert.deepEqual(requests[1].body.secrets, { Authorization: null })
  await click('edit-notes')
  fill('secret-value-0', 'Bearer discarded')
  fill('url', 'https://example.org/mcp')
  assert.equal(item('secret-value-0').value, '')
  await click('save-enable')
  assert.match(view.getByRole('alert').textContent, /凭据值/)
  assert.equal(requests.length, 3)
  fill('secret-value-0', 'Bearer replaced')
  await click('save-enable')
  assert.deepEqual(requests[3].body.secrets, { Authorization: 'Bearer replaced' })
})

test('only explicit actions probe, toggle, restart or remove, and removal requires a second click', async () => {
  const { view, click, requests } = await open([saved])
  await click('probe-notes')
  assert.match(view.container.textContent, /read_notes/)
  assert.equal(requests.at(-1).options.write, true)
  assert.ok(requests.at(-1).options.timeoutMs > 10_000)
  await click('toggle-notes')
  await click('restart-notes')
  await click('remove-notes')
  await click('cancel-remove-notes')
  assert.ok(requests.every(r => r.body.action !== 'remove'))
  await click('remove-notes')
  await click('confirm-remove-notes')
  assert.deepEqual(requests.map(r => r.body).filter(b => b.action !== 'list'), [
    { action: 'probe', name: 'notes', revision: 7 },
    { action: 'toggle', name: 'notes', revision: 7, enabled: false },
    { action: 'restart', name: 'notes', revision: 7 },
    { action: 'remove', name: 'notes', revision: 7 },
  ])
})

test('returning to the desktop refreshes a pending connection once and stops on success', async t => {
  t.mock.getter(window.Document.prototype, 'hidden', () => true)
  const servers = [{ ...saved, state: 'unknown' }]
  const { item, requests } = await open(servers)
  assert.equal(item('service-notes').dataset.state, 'unknown')
  const changeVisibility = () => act(async () => { document.dispatchEvent(new window.Event('visibilitychange')) })
  await changeVisibility()
  assert.equal(requests.length, 1)
  servers[0] = saved
  t.mock.getter(window.Document.prototype, 'hidden', () => false)
  await changeVisibility()
  assert.equal(item('service-notes').dataset.state, 'connected')
  await changeVisibility()
  assert.deepEqual(requests.map(r => r.body.action), ['list', 'list'])
})

test('dirty form blocks duplicate submissions, supports discard and never starts a server on navigation', async () => {
  const deferred = Promise.withResolvers()
  const { click, fill, item, dirtyForms, requests } = await open([], body => body.action === 'save' ? deferred.promise : undefined)
  await click('add')
  fill('name', 'demo')
  assert.equal((await dirtyForms.requestLeave({ action: 'continue' })).value.dirty, true)
  await act(async () => { await dirtyForms.requestLeave({ action: 'discard' }) })
  assert.equal(dirtyForms.hasDirty(), false)
  await click('add')
  fill('name', 'demo')
  fill('url', 'https://example.com/mcp')
  let saving
  await act(async () => { saving = dirtyForms.requestLeave({ action: 'save' }) })
  assert.equal(item('save-enable').disabled, true)
  await click('save-enable')
  assert.equal(requests.filter(r => r.body.action === 'save').length, 1)
  assert.equal(requests.at(-1).body.enabled, false)
  await act(async () => { deferred.resolve({ kind: 'ok', value: { ok: true } }); await saving })
  assert.equal((await saving).kind, 'ok')
  assert.equal(dirtyForms.hasDirty(), false)
})
