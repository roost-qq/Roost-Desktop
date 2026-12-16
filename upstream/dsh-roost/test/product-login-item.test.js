import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { afterEach, test } from 'node:test'
import { createSettingsPanel } from '../client/src/product/settings-panel.js'

const upstream = createRequire(new URL('../../deepseek-harness/package.json', import.meta.url))
const React = upstream('./node_modules/.pnpm/react@19.3.1/node_modules/react/index.js')
const { JSDOM } = upstream('jsdom')
const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' })
Object.assign(globalThis, {
  window, document: window.document, HTMLElement: window.HTMLElement, Node: window.Node,
  getComputedStyle: window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true,
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: window.navigator })
const { act, cleanup, fireEvent, render } = upstream('@testing-library/react')
afterEach(cleanup)
const { SettingsPanel } = createSettingsPanel(React)
const toggle = () => document.querySelector('[role="switch"][aria-label="开机自启动"]')
const status = () => document.querySelector('.rpp-login-item')?.textContent
const focus = () => act(async () => { window.dispatchEvent(new window.Event('focus')) })

async function open(desktopLoginItem, metadata = null) {
  const services = { desktopLoginItem, desktopMetadata: { read: async () => metadata } }
  const root = render(React.createElement(SettingsPanel, { services, route: { page: 'overview' } }))
  await act(async () => {})
  return root
}

test('the switch waits for readback, guards repeated clicks and refreshes after Windows changes', async () => {
  const writes = []
  let state = 'off'
  let finish
  const root = await open({
    get: async () => state,
    set: enabled => {
      writes.push(enabled)
      return new Promise(resolve => { finish = resolve })
    },
  })
  assert.equal(toggle().getAttribute('aria-checked'), 'false')
  fireEvent.click(toggle())
  assert.equal(toggle().getAttribute('aria-busy'), 'true')
  assert.equal(toggle().getAttribute('aria-checked'), 'false')
  fireEvent.click(toggle())
  await focus()
  assert.deepEqual(writes, [true])
  await act(async () => finish('on'))
  assert.equal(toggle().getAttribute('aria-checked'), 'true')
  state = 'blocked'
  await focus()
  assert.equal(toggle(), null)
  assert.match(status(), /Windows 已禁用/)
  fireEvent.click(root.getByText('移除启动项'))
  await act(async () => finish('off'))
  assert.deepEqual(writes, [true, false])
  assert.equal(toggle().getAttribute('aria-checked'), 'false')
})

test('read and write failures never appear as an enabled switch', async () => {
  let result = 'invalid'
  const root = await open({
    get: async () => result,
    set: async () => { throw new Error('private path') },
  })
  assert.equal(toggle(), null)
  assert.match(status(), /无法读取/)
  result = 'off'
  await act(async () => { fireEvent.click(root.getByText('重新读取')) })
  await act(async () => { fireEvent.click(toggle()) })
  assert.match(status(), /无法确认/)
  assert.doesNotMatch(status(), /private path/)
  assert.equal(toggle(), null)
  await act(async () => { fireEvent.click(root.getByText('重新读取')) })
  assert.equal(toggle().getAttribute('aria-checked'), 'false')
})

test('stale focus reads cannot replace write results and unmount removes the listener', async () => {
  let count = 0
  let late
  const root = await open({
    get: () => ++count === 1 ? 'on' : new Promise(resolve => { late = resolve }),
    set: async () => 'on',
  })
  await focus()
  await act(async () => { fireEvent.click(toggle()) })
  await act(async () => late('off'))
  assert.match(status(), /更改未生效/)
  assert.equal(toggle().getAttribute('aria-checked'), 'true')
  root.unmount()
  await focus()
  assert.equal(count, 2)
})

test('ordinary web pages and development builds have no switch, old desktop shells get an upgrade hint', async () => {
  const web = await open()
  assert.equal(status(), undefined)
  web.unmount()
  const dev = await open({ get: async () => 'unsupported' })
  assert.equal(status(), undefined)
  dev.unmount()
  await open(undefined, { productRelease: '0.3.0-beta.1' })
  assert.match(status(), /安装 0\.3\.0-beta\.2/)
  assert.equal(toggle(), null)
})
