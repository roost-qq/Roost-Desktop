import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { afterEach, test } from 'node:test'

import { createProductIntegration } from '../client/src/app/product-runtime.js'
import { createProductViews } from '../client/src/product/index.js'
import { createUpdateNotice } from '../client/src/product/update-notice.js'
import { createComponentUpdates } from '../client/src/shared/component-updates.js'
import { createClientServices } from '../client/src/shared/index.js'
import { readDesktopComponentUpdates } from '../src/desktop-component-updates.js'

const upstream = createRequire(new URL('../../deepseek-harness/package.json', import.meta.url))
const React = upstream('./node_modules/.pnpm/react@19.3.1/node_modules/react/index.js')
const { JSDOM } = upstream('jsdom')
const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
Object.assign(globalThis, {
  window, document: window.document, HTMLElement: window.HTMLElement, Node: window.Node,
  getComputedStyle: window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true,
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: window.navigator })
const { act, cleanup, fireEvent, render, screen } = upstream('@testing-library/react')
afterEach(cleanup)
const h = React.createElement
const UpdateNotice = createUpdateNotice(React)
const path = '/desktop/component-updates'

function result(running = true, framework = 'current', plugins = 'current') {
  return { kind: 'ok', value: {
    managed: true, running, framework: { state: framework, current: '1.0.0' },
    plugins: { state: plugins, updates: [] },
  } }
}

function fixture(get = async () => result(), post) {
  const calls = []
  const scheduled = new Map()
  const listeners = new Set()
  const updates = createComponentUpdates({
    post,
    get(url, options) {
      calls.push({ url, ...options })
      return get(url, options)
    },
  }, {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }, {
    setTimeout(fn, delay) { scheduled.set(fn, delay); return fn },
    clearTimeout(fn) { scheduled.delete(fn) },
  })
  return {
    updates, calls, listeners,
    delays: () => [...scheduled.values()],
    emit(running, stale = false) {
      for (const listener of listeners) listener({ service: { running, stale } })
    },
    async tick(delay) {
      assert.deepEqual([...scheduled.values()], [delay])
      const [fn] = scheduled.keys()
      scheduled.delete(fn)
      await fn()
    },
  }
}

test('a kernel download requires a click, retries a failure and waits for restart', async () => {
  const current = { plugin: '1.4.13', framework: '1.2.7', build: 101 }
  const latest = { ...current, build: 102 }
  const writes = []
  const rig = fixture(() => {
    const response = result()
    response.value.kernel = writes.length < 2
      ? { current, latest, state: 'update' }
      : { current, latest, state: 'pending', pending: latest }
    return response
  }, async (url, body, options) => {
    writes.push({ url, body, write: options.write })
    if (writes.length === 1) throw new Error('private test detail')
    return { kind: 'ok', value: { ok: true, build: body.build } }
  })
  const { updates } = rig
  updates.start()
  await updates.refresh()
  await rig.tick(3600000)
  assert.equal(writes.length, 0)
  render(h(UpdateNotice, { updates, expanded: true }))
  const button = screen.getByText('下载内核更新')
  await act(async () => { fireEvent.click(button); await updates.install() })
  assert.equal(writes.length, 1)
  assert.match(screen.getByRole('alert').textContent, /未能确认/)
  assert.doesNotMatch(document.body.textContent, /private test detail/)
  await act(async () => { fireEvent.click(screen.getByText('下载内核更新')); await updates.install() })
  assert.deepEqual(writes, Array(2).fill({ url: '/desktop/kernel', body: { build: 102 }, write: true }))
  assert.match(document.body.textContent, /102 已下载/)
  assert.equal(screen.queryByText('下载内核更新'), null)
  assert.equal(updates.install(), undefined)
  updates.stop()
})

test('only a managed desktop starts a shared version check and disposal cancels its timer', async () => {
  for (const managed of [false, true]) {
    const rig = fixture()
    const slots = { inject(_, install) { return install() }, register() {} }
    const runtime = createProductIntegration({
      React, legacy: { apply() {} }, services: { componentUpdates: rig.updates },
      readSetup: () => ({ kind: 'ok', value: { desktopManaged: managed } }),
    })
    const ctx = { get: key => key === 'slots' ? slots : undefined }
    const handle = runtime.apply(ctx)
    assert.equal(runtime.apply(ctx), handle)
    await handle.pendingSetup
    assert.equal(rig.calls.length, managed ? 1 : 0)
    assert.deepEqual(rig.delays(), managed ? [3600000] : [])
    handle.dispose()
    assert.deepEqual(rig.delays(), [])
    assert.equal(rig.listeners.size, 0)
  }
})

test('one timer and one in-flight check serve all listeners, including manual refresh', async () => {
  const rig = fixture()
  const { updates } = rig
  const changes = []
  const unsubscribe = updates.subscribe(s => changes.push(s.loading))
  updates.start()
  updates.start()
  assert.equal(rig.listeners.size, 1)
  const first = updates.refresh()
  assert.equal(updates.refresh(true), first)
  await first
  assert.equal(rig.calls[0].timeoutMs, 18000)
  assert.deepEqual(changes, [true, false])
  unsubscribe()
  await rig.tick(3600000)
  await updates.refresh(true)
  assert.deepEqual(rig.calls.map(c => c.url), [path, path, path + '?force=1'])
  assert.deepEqual(changes, [true, false])
  assert.deepEqual(rig.delays(), [3600000])
  updates.stop()
  await updates.refresh(true)
  assert.equal(rig.calls.length, 3)
  assert.deepEqual(rig.delays(), [])
})

test('stale status is ignored, stopped services poll slowly, partial results retry and recovery triggers a check', async () => {
  const responses = [
    result(false), result(false), result(true, 'current', 'partial'), result(true, 'unavailable'),
    result(false), { kind: 'unavailable' }, result(),
  ]
  const rig = fixture(() => responses.shift())
  rig.updates.start()
  await rig.updates.refresh()
  rig.emit(true, true)
  rig.emit(false)
  await rig.tick(60000)
  rig.emit(true)
  assert.equal(rig.updates.getSnapshot().loading, true)
  await rig.updates.refresh()
  await rig.tick(180000)
  rig.emit(false)
  await rig.updates.refresh()
  await rig.tick(60000)
  assert.ok(rig.updates.getSnapshot().error)
  rig.emit(true)
  assert.equal(rig.updates.getSnapshot().loading, true)
  await rig.updates.refresh()
  assert.deepEqual(rig.delays(), [3600000])
  assert.equal(responses.length, 0)
  rig.updates.stop()
})

test('a service transition during a pending request supersedes its obsolete running result', async () => {
  const delayed = Promise.withResolvers()
  const responses = [result(), delayed.promise, result(false)]
  const rig = fixture(() => responses.shift())
  rig.updates.start()
  await rig.updates.refresh()
  const completed = []
  rig.updates.subscribe(s => { if (!s.loading) completed.push(s.data?.running) })
  const pending = rig.updates.refresh(true)
  await Promise.resolve()
  rig.emit(false)
  delayed.resolve(result())
  await pending
  assert.deepEqual(completed, [false])
  assert.equal(rig.calls.length, 3)
  assert.deepEqual(rig.delays(), [60000])
  rig.updates.stop()
})

test('stop aborts in-flight work and a late response cannot replace the next session', async () => {
  const delayed = Promise.withResolvers()
  const responses = [delayed.promise, result(false)]
  const rig = fixture(() => responses.shift())
  rig.updates.start()
  const pending = rig.updates.refresh()
  await Promise.resolve()
  rig.updates.stop()
  assert.equal(rig.calls[0].signal.aborted, true)
  rig.updates.start()
  await rig.updates.refresh()
  delayed.resolve(result())
  await pending
  assert.equal(rig.updates.getSnapshot().data.running, false)
  assert.deepEqual(rig.delays(), [60000])
  rig.updates.stop()
})

test('failed, malformed and stopped responses never claim the framework is current', async () => {
  const responses = [
    () => { throw new Error('private error') },
    () => ({ kind: 'ok', value: { managed: true, framework: {} } }),
    () => ({ kind: 'ok', value: { ...result().value, managed: false } }),
    () => result(false),
  ]
  const rig = fixture(() => responses.shift()())
  rig.updates.start()
  const view = render(h(UpdateNotice, { updates: rig.updates }))
  assert.equal(screen.getByRole('button', { name: '检查更新' }).disabled, true)
  for (let i = 0; i < 3; i++) {
    await act(async () => { await rig.updates.refresh() })
    assert.match(view.container.textContent, /暂时无法读取版本信息/)
    assert.doesNotMatch(view.container.textContent, /private error|已是最新|有可用更新/)
    assert.deepEqual(rig.delays(), [180000])
  }
  await act(async () => { await rig.tick(180000) })
  assert.match(view.container.textContent, /服务未运行/)
  assert.doesNotMatch(view.container.textContent, /已是最新|有可用更新/)
  rig.updates.stop()
})

test('a framework-only update is visible in the plugin header and distinct from ahead or unknown versions', async () => {
  const newer = result(true, 'update', 'empty')
  newer.value.framework.latest = '1.2.0'
  const responses = [newer, result(true, 'ahead', 'partial'), result(true, 'unavailable', 'unavailable'), result()]
  const { updates } = fixture(() => responses.shift())
  updates.start()
  await updates.refresh()
  const view = render(h(UpdateNotice, { updates, header: true }))
  assert.match(screen.getByRole('button', { name: '框架有新版' }).title, /1\.0\.0 → 1\.2\.0.*尚未安装/)
  view.rerender(h(UpdateNotice, { updates }))
  await act(async () => { await updates.refresh() })
  assert.match(view.container.textContent, /高于发布版本.*部分未确认/)
  await act(async () => { await updates.refresh() })
  assert.match(view.container.textContent, /框架.*未确认.*插件.*未确认/)
  assert.doesNotMatch(view.container.textContent, /已是最新|有可用更新/)
  await act(async () => { await updates.refresh() })
  assert.match(view.container.textContent, /已是最新.*未发现更新/)
  updates.stop()
})

test('dashboard, update settings and plugin header share the real read-only API response and route correctly', async () => {
  const calls = []
  const data = await readDesktopComponentUpdates({
    componentStatus: async () => ({ running: true, version: '1.0.0' }),
    api: async () => ({
      framework: { state: 'update', latest: '1.2.0' },
      plugins: { state: 'update', installed: 2, compared: 1, updates: [
        { id: 'example', name: '示例插件', current: '2.1.0', latest: '2.2.0' },
      ] },
    }),
  })
  const base = createClientServices({
    fetch: async (url, { method }) => {
      calls.push([method, url])
      return { status: 200, text: async () => JSON.stringify(url.endsWith('/chats') ? { ok: true, chats: [] } : data) }
    },
  })
  const { updates } = fixture(base.api.get)
  const routes = []
  const views = createProductViews({
    React, services: { ...base, componentUpdates: updates, desktopStatus: { read: async () => ({}) } },
    legacy: { LegacyPage: () => null, DesktopRoostPanel: () => null },
    navigate: route => routes.push(route),
  })
  const updateRoute = { section: 'settings', page: 'upgrade', tab: 'update' }
  const click = name => fireEvent.click(screen.getByRole('button', { name }))
  updates.start()
  await updates.refresh()
  try {
    let view
    await act(async () => { view = render(h(views['roost-product-home'])) })
    assert.match(view.container.textContent, /框架 1\.0\.0 → 1\.2\.0/)
    assert.match(view.container.textContent, /1 个插件有新版/)
    click('查看详情')
    assert.deepEqual(routes.at(-1), updateRoute)
    view.rerender(h(views['roost-product-settings'], { route: routes.at(-1) }))
    assert.match(view.container.textContent, /已安装 2 个插件，已比对 1 个/)
    assert.match(view.container.textContent, /另有 1 个无法确认/)
    assert.match(view.container.textContent, /示例插件2\.1\.0 → 2\.2\.0/)
    assert.match(view.container.textContent, /不会安装/)
    await act(async () => { click('检查更新') })
    click('前往插件管理')
    assert.deepEqual(routes.at(-1), { section: 'plugins', page: 'management' })
    view.rerender(h(views['roost-product-plugins'], { route: routes.at(-1) }))
    click('1 个插件有新版')
    assert.deepEqual(routes.at(-1), updateRoute)
    assert.deepEqual(calls, [
      ['GET', '/roost/api' + path],
      ['GET', '/roost/api/chats'],
      ['GET', '/roost/api' + path + '?force=1'],
    ])
    view.unmount()
  } finally {
    updates.stop()
    base.dispose()
  }
})
