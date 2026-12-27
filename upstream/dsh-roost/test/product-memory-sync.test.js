import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { afterEach, test } from 'node:test'
import { createSettingsPanel } from '../client/src/product/settings-panel.js'
import { codeGeometry } from '../client/src/product/memory-sync-panel.js'
import { createApi } from '../client/src/shared/api.js'
import { createRequestScope } from '../client/src/shared/request-scope.js'

const upstream = createRequire(new URL('../../deepseek-harness/package.json', import.meta.url))
const React = upstream('./node_modules/.pnpm/react@19.3.1/node_modules/react/index.js')
const { JSDOM } = upstream('jsdom')
const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' })
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement, Node: window.Node,
  getComputedStyle: window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: window.navigator })
const { act, cleanup, fireEvent, render } = upstream('@testing-library/react')
afterEach(cleanup)
const { SettingsPanel } = createSettingsPanel(React)
const ip = '192.168.1.30'
const initial = { choices: [{ name: 'WiFi', ip }], masked: '•••• 5678', paired: false, enabled: false, inviting: false }
const sample = 'ROOST1:' + ip + ':19100:123456789ABCDEFGHJKM:999999'
async function open(handler) {
  const api = createApi({
    requestScope: createRequestScope(),
    fetch: async (url, init) => {
      assert.equal(url, '/roost/api/desktop/memory-sync')
      if (init.method === 'POST') assert.equal(init.headers['x-roost-link'], '1')
      const data = init.body ? JSON.parse(init.body) : { action: 'status' }
      const result = await handler(data)
      return new Response(JSON.stringify({ ok: true, ...result }), { status: 200 })
    },
  })
  const root = render(React.createElement(SettingsPanel, { services: { api }, route: { page: 'overview' } }))
  await act(async () => {})
  return root
}
const click = (root, label) => act(async () => { fireEvent.click(root.getByText(label)) })

test('personality is separately opt-in and can be revoked without pausing memory', async () => {
  let permission = false
  const calls = []
  const root = await open(({ action }) => {
    calls.push(action)
    if (action === 'persona-on') permission = true
    if (action === 'persona-off') permission = false
    return { ...initial, paired: true, personaSupported: true, personaAllowed: permission, enabled: true, ip }
  })
  const toggle = root.getByRole('switch', { name: '同步人格' })
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  await click(root, '允许同步人格')
  assert.equal(toggle.getAttribute('aria-checked'), 'true')
  await click(root, '关闭人格同步')
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  assert.ok(root.getByText('立即同步'))
  assert.deepEqual(calls, ['status', 'persona-on', 'persona-off'])
})

test('manual mode directs users to the phone and a moved IP can be verified without unlinking', async () => {
  const next = '10.0.1.5'
  const calls = []
  const state = { ...initial, paired: true, role: 'phone', phoneMode: 'manual', phonePending: 2,
    choices: [{ name: 'WiFi', ip: next }], enabled: true, ip, port: 36000 }
  const root = await open(data => {
    calls.push(data)
    if (data.action === 'relocate') Object.assign(state, { ip: data.ip, port: 37000, phoneMode: 'auto', handoffReady: true })
    return state
  })
  assert.equal(root.queryByText('立即同步'), null)
  assert.match(root.container.textContent, /已设为手动同步/)
  assert.match(root.container.textContent, /2 项更改待同步/)
  await click(root, '更新电脑地址')
  assert.equal(calls[1].ip, next)
  assert.match(root.container.textContent, /10\.0\.1\.5:37000/)
  await click(root, '切换到电脑回复')
  assert.deepEqual(calls.map(c => c.action), ['status', 'relocate', 'takeover'])
})

test('local QR rendering creates only integer SVG geometry, with a four-module quiet zone', () => {
  const source = readFileSync(new URL('../../qq-bot-roost/web/vendor/qrcode.js', import.meta.url), 'utf8')
  const generate = runInNewContext(source + '\nqrcode')
  const code = codeGeometry(sample, generate)
  assert.match(code.box, /^-4 -4 \d+ \d+$/)
  assert.match(code.path, /^(M\d+ \d+h1v1h-1z)+$/)
  assert.equal(code.path.includes(sample), false)
  assert.ok(code.path.length > 3000)
})

test('pair, cancel and network failures never leave a reusable invitation on screen', async () => {
  const calls = []
  const root = await open(data => {
    calls.push(data)
    if (data.action === 'start') return { ...initial, inviting: true, ip, invitation: sample, expires: Date.now() + 100000 }
    return initial
  })
  await click(root, '配对手机')
  assert.equal(calls[1].ip, ip)
  assert.match(root.container.textContent, /1234 5678 9ABC DEFG HJKM · 999999/)
  await click(root, '取消配对')
  assert.doesNotMatch(root.container.textContent, /999999/)
  assert.deepEqual(calls.map(c => c.action), ['status', 'start', 'cancel'])
  root.unmount()
  const failure = await open(() => { throw new Error('private material') })
  assert.match(failure.container.textContent, /暂时/)
  assert.doesNotMatch(failure.container.textContent, /private material/)
})

test('recent phone questions are opt-in plain text and pause or confirmed unpair closes them', async () => {
  let state = { ...initial, paired: true, online: true, enabled: true, ip, received: 1, facts: 2, last: Date.now() }
  const calls = []
  const root = await open(({ action }) => {
    calls.push(action)
    if (action === 'history') return { ...state, history: [{ scene: 'DIRECT', label: 'ABCDE', at: Date.now(),
      user: '<img src=x onerror=alert(1)>', answer: '手机上的答复' }] }
    if (action === 'pause') state = { ...state, paused: true, enabled: false }
    if (action === 'resume') state = { ...state, paused: false, enabled: true }
    if (action === 'unpair') state = initial
    return state
  })
  assert.deepEqual(calls, ['status'])
  await click(root, '立即同步')
  await click(root, '查看手机问答')
  assert.match(root.container.textContent, /手机上的答复/)
  assert.equal(root.container.querySelector('.rpp-link-history img'), null)
  await click(root, '暂停')
  assert.doesNotMatch(root.container.textContent, /手机上的答复/)
  await click(root, '恢复联动')
  await click(root, '解除配对')
  assert.equal(calls.includes('unpair'), false)
  await click(root, '确认解除')
  assert.match(root.container.textContent, /配对手机/)
  assert.deepEqual(calls, ['status', 'sync', 'history', 'pause', 'resume', 'unpair'])
})
