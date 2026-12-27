import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { after, afterEach, test } from 'node:test'
import { createDiagnosticsPanel } from '../client/src/product/diagnostics-panel.js'
import { createDiagnosticsServices } from '../client/src/shared/diagnostics.js'

const upstream = createRequire(new URL('../../deepseek-harness/package.json', import.meta.url))
const React = upstream('./node_modules/.pnpm/react@19.3.1/node_modules/react/index.js')
const { JSDOM } = upstream('jsdom')
const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' })
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement,
  Node: window.Node, getComputedStyle: window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: window.navigator })
const { act, cleanup, fireEvent, render } = upstream('@testing-library/react')
const { DiagnosticsPanel } = createDiagnosticsPanel(React)
afterEach(() => { cleanup(); delete window.navigator.clipboard })
after(() => window.close())

const click = (view, name) => act(async () => { fireEvent.click(view.getByTestId('diagnostics-' + name)) })

async function open() {
  const requests = []
  const nav = []
  const snapshot = {
    checkedAt: 111,
    service: { installed: true, running: true, listening: true, port: 1234 },
    qq: { online: true },
    directLink: { connected: true, subscribed: true },
    model: { state: 'configured', tested: 'failed' },
    response: { enabled: true, reviewEnabled: true },
    errors: ['TIMEOUT private-error'],
  }
  const services = {
    desktopStatus: { read: async () => structuredClone(snapshot) },
    diagnostics: createDiagnosticsServices(),
    desktopMetadata: { read: async () => ({ productRelease: '0.4.0-beta.8', dshCoreVersion: '1.1.0' }) },
    api: { get: async path => {
      requests.push(path)
      return { kind: 'ok', value: path === '/support/info' ? { version: '1.5.0' }
        : { items: [{ decision: 'blocked', text: 'private-review' }] } }
    } },
  }
  const view = render(React.createElement(DiagnosticsPanel, { services, navigate: route => nav.push(route) }))
  await act(async () => {})
  return { view, nav, requests, snapshot, services }
}

test('diagnosis copies only local labels, navigates to the first issue and invalidates old previews', async () => {
  let copied
  window.navigator.clipboard = { writeText: async value => { copied = value } }
  const { view, nav, requests, snapshot } = await open()
  await click(view, 'copy-summary')
  assert.match(view.container.textContent, /已复制脱敏摘要/)
  assert.match(copied, /下一步 · 请查看模型页/)
  assert.doesNotMatch(copied, /private-|拦截|审核记录/)
  assert.deepEqual(requests, ['/support/info', '/review/log?limit=1'])
  await click(view, 'next-action')
  assert.deepEqual(nav, [{ section: 'models', page: 'selection' }])
  assert.ok(view.getByTestId('diagnostics-export').disabled)
  await click(view, 'preview')
  assert.equal(view.getByTestId('diagnostics-export').disabled, false)
  assert.doesNotMatch(view.container.textContent, /private-/)
  snapshot.qq = { online: false, takenOver: true }
  await click(view, 'check')
  assert.ok(view.getByTestId('diagnostics-export').disabled)
  assert.doesNotMatch(view.container.textContent, /已复制脱敏摘要/)
  await click(view, 'next-action')
  assert.deepEqual(nav.at(-1), { section: 'settings', page: 'overview' })
})

test('a superseded clipboard failure cannot restore an old summary', async () => {
  let reject
  window.navigator.clipboard = { writeText: () => new Promise((_, fail) => { reject = fail }) }
  const { view, snapshot } = await open()
  await click(view, 'copy-summary')
  snapshot.service.port = 5678
  await click(view, 'check')
  await act(async () => { reject(Error('denied')) })
  assert.equal(view.queryByLabelText('脱敏诊断摘要'), null)
  assert.equal(view.getByTestId('diagnostics-copy-summary').disabled, false)
})

test('missing or denied clipboard selects a read-only fallback without exposing API errors', async () => {
  const { view, services } = await open()
  services.desktopMetadata.read = async () => { throw Error('private-metadata') }
  services.api.get = async () => { throw Error('private-api') }
  for (const clipboard of [undefined, { writeText: async () => { throw Error('private-clipboard') } }]) {
    window.navigator.clipboard = clipboard
    await click(view, 'check')
    assert.equal(view.queryByLabelText('脱敏诊断摘要'), null)
    await click(view, 'copy-summary')
    const field = view.getByLabelText('脱敏诊断摘要')
    assert.equal(field.readOnly, true)
    assert.equal(field.selectionStart, 0)
    assert.equal(field.selectionEnd, field.value.length)
    assert.match(field.value, /本地端口 1234/)
    assert.doesNotMatch(view.container.textContent + field.value, /private-|已复制脱敏摘要|0\.4\.0-beta\.8/)
  }
})
