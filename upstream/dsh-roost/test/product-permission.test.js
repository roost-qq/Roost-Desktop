import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import {
  PERMISSION_LEGACY_DEFAULTS,
  PERMISSION_PAGE_COPY,
  createPermissionPanel,
  createPermissionPanels,
  permissionFeaturesForPage,
  permissionLegacyTabForPage,
  permissionPageOf,
  permissionPreviewRows,
  readCapabilityPreview,
  readPermissionChats,
  readPermissionFeatures,
} from '../client/src/product/permission-panel.js'

const ReactStub = {
  Fragment: {},
  createElement() {},
  useCallback: (fn) => fn,
  useEffect() {},
  useRef(value) {
    return { current: value }
  },
  useState(value) {
    return [typeof value === 'function' ? value() : value, () => {}]
  },
}

const uiStub = Object.freeze({
  Page: () => null,
  Section: () => null,
  Status: () => null,
  StatusCard: () => null,
  Button: () => null,
  Field: () => null,
  Notice: () => null,
  Empty: () => null,
  KeyValue: () => null,
  Tabs: () => null,
})

test('permission factories export the agreed singular and plural forms', () => {
  const singular = createPermissionPanel(ReactStub, uiStub)
  const plural = createPermissionPanels(ReactStub, uiStub)
  assert.equal(typeof singular.PermissionPanel, 'function')
  assert.equal(typeof plural.PermissionPanel, 'function')
  assert.equal(singular.PermissionPanel.name, 'PermissionPanel')
  assert.equal(plural.PermissionPanel.name, 'PermissionPanel')
})

test('permission pages use canonical page names and exact legacy defaults', () => {
  assert.equal(permissionPageOf({ page: 'group' }), 'group')
  assert.equal(permissionPageOf({ page: 'bad' }), 'response')
  assert.deepEqual(PERMISSION_LEGACY_DEFAULTS, {
    response: 'awake',
    group: 'groupchat',
    tools: 'caps',
  })
  assert.equal(permissionLegacyTabForPage('response', 'talk'), 'talk')
  assert.equal(permissionLegacyTabForPage('group', 'groupadmin'), 'groupadmin')
  assert.equal(permissionLegacyTabForPage('tools', 'security'), 'security')
  assert.equal(permissionLegacyTabForPage('group', 'talk'), 'groupchat')
})

test('page copy distinguishes response, group exceptions, tools, and send authorization', () => {
  assert.match(PERMISSION_PAGE_COPY.response.title, /响应/)
  assert.match(PERMISSION_PAGE_COPY.response.title, /主动发言/)
  assert.match(PERMISSION_PAGE_COPY.response.title, /发送授权/)
  assert.match(PERMISSION_PAGE_COPY.group.title, /群会话例外/)
  assert.match(PERMISSION_PAGE_COPY.tools.title, /工具权限/)
  assert.match(PERMISSION_PAGE_COPY.tools.title, /发送授权/)
})

test('feature filtering uses server-provided home and keeps send authorization state', () => {
  const payload = {
    features: [
      { id: 'botEnabled', home: 'overview' },
      { id: 'dryRun', home: 'overview' },
      { id: 'speakUp', home: 'awake' },
      { id: 'sendFile', home: 'talk' },
      { id: 'qqRetract', home: 'groupchat' },
      { id: 'memory', home: 'memory' },
    ],
  }
  assert.deepEqual(
    permissionFeaturesForPage(payload, 'response').map((row) => row.id),
    ['botEnabled', 'dryRun', 'speakUp', 'sendFile'],
  )
  assert.deepEqual(
    permissionFeaturesForPage(payload, 'group').map((row) => row.id),
    ['qqRetract'],
  )
  assert.deepEqual(permissionFeaturesForPage(payload, 'tools'), [])
})

test('permission preview copies server results without recomputing priority', () => {
  const rows = permissionPreviewRows({
    results: [
      {
        bucket: 'member',
        ok: true,
        allow: ['qq_send'],
        deny: ['memory_note'],
        pinned: ['qq_send'],
        removed: ['old_tool'],
        inheritedFrom: ['unknown'],
        warnings: ['server warning'],
        forced: ['memory_search'],
      },
      {
        bucket: 'admin',
        ok: true,
        allow: ['qq_send', 'memory_note'],
        inheritedFrom: ['member', 'admin'],
      },
    ],
  })
  assert.deepEqual(rows[0], {
    bucket: 'member',
    ok: true,
    allow: ['qq_send'],
    deny: ['memory_note'],
    pinned: ['qq_send'],
    removed: ['old_tool'],
    inheritedFrom: ['unknown'],
    warnings: ['server warning'],
    forced: ['memory_search'],
  })
  assert.deepEqual(rows[1].inheritedFrom, ['member', 'admin'])
  assert.deepEqual(rows[1].deny, [])
})

test('permission adapters use quick operations and actual session list', async () => {
  const calls = []
  const api = {
    quick(op, arg, options) {
      calls.push(['quick', op, arg, options])
      return { kind: 'ok', value: { ok: true, results: [] } }
    },
    get(path, options) {
      calls.push(['get', path, options])
      return { kind: 'ok', value: { ok: true, chats: [] } }
    },
  }
  await readPermissionFeatures(api)
  await readCapabilityPreview(api, 'group-1')
  await readPermissionChats(api)

  assert.deepEqual(calls[0], [
    'quick',
    'features.get',
    {},
    { key: 'product-permission:features-get' },
  ])
  assert.deepEqual(calls[1], [
    'quick',
    'capabilities.preview',
    { chatId: 'group-1' },
    {
      key: 'product-permission:capabilities-preview',
      chatId: 'group-1',
    },
  ])
  assert.deepEqual(calls[2], [
    'get',
    '/chats',
    { key: 'product-permission:chats' },
  ])
})

test('permission implementation delegates writes and has no client-side precedence engine', () => {
  const source = readFileSync(
    new URL('../client/src/product/permission-panel.js', import.meta.url),
    'utf8',
  )
  assert.match(source, /LegacyPage/)
  assert.match(source, /embedded: true/)
  assert.match(source, /capabilities\.preview/)
  assert.match(source, /inheritedFrom/)
  assert.doesNotMatch(source, /accumulateAllow/)
  assert.doesNotMatch(source, /BUCKET_ORDER/)
  assert.doesNotMatch(source, /newTools\s*===/)
  assert.doesNotMatch(source, /window\./)
  assert.doesNotMatch(source, /display\s*:\s*['"]none['"]/)
  assert.doesNotMatch(source, /font-weight\s*:\s*(?:6|7|8|9)\d\d/)
})

const groupRoute = (id, kind = 'group') => ({
  section: 'permissions', page: 'group', tab: 'groupchat', subHint: 'single',
  scope: { kind, id },
})

function mountGroupPanel(t, {
  initial = groupRoute('a'),
  preview = (chatId) => ({ chatId, results: [] }),
  decisions = () => ({ items: [] }),
  navigate = () => {},
} = {}) {
  const require = createRequire(new URL('../../deepseek-harness/package.json', import.meta.url))
  const React = require('./node_modules/.pnpm/react@19.3.1/node_modules/react/index.js')
  const { JSDOM } = require('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' })
  const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node, getComputedStyle: dom.window.getComputedStyle, navigator: dom.window.navigator,
    IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const { render, cleanup, fireEvent, waitFor, act } = require('@testing-library/react')
  t.after(async () => {
    await act(async () => cleanup())
    dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  })
  const chats = [
    { chatId: 'a', title: '甲群', kind: 'group' },
    { chatId: 'b', title: '乙群', kind: 'group' },
    { chatId: 'friend', title: '联系人', kind: 'c2c' },
    { chatId: 'guild:club', title: '书友频道', kind: 'group' },
  ]
  const services = { api: {
    get(path) {
      if (path === '/chats') return { chats }
      if (path === '/config') return { config: { group: { responseDefault: 'chat' } } }
      if (path === '/personas') return { personas: [] }
      if (path.startsWith('/group/decisions?')) return decisions()
      throw new Error('Unexpected path ' + path)
    },
    quick(op, arg) {
      if (op === 'features.get') return { features: [] }
      if (op === 'capabilities.preview') return preview(arg.chatId)
      throw new Error('Unexpected operation ' + op)
    },
  } }
  const { PermissionPanel } = createPermissionPanel(React)
  const legacy = { LegacyPage: ({ groupScope }) => React.createElement('output', {
    'aria-label': '可写群目标',
  }, groupScope?.chatId || '') }
  const panel = (route) => React.createElement(PermissionPanel, { route, services, navigate, legacy })
  const view = render(panel(initial))
  return { view, fireEvent, waitFor, act, commit: (route) => view.rerender(panel(route)) }
}

test('failed reads for group B never display group A permissions or decisions, even when A finishes last', async (t) => {
  const pendingTools = []
  const pendingDecisions = []
  const { view, commit, waitFor, act } = mountGroupPanel(t, {
    preview: (chatId) => new Promise((resolve) => pendingTools.push({ chatId, resolve })),
    decisions: () => new Promise((resolve) => pendingDecisions.push(resolve)),
  })
  await waitFor(() => assert.equal(pendingDecisions.length, 1))
  assert.deepEqual(pendingTools.map((read) => read.chatId), ['a'])
  commit(groupRoute('b'))
  await waitFor(() => assert.equal(pendingDecisions.length, 2))
  assert.deepEqual(pendingTools.map((read) => read.chatId), ['a', 'b'])

  await act(async () => {
    pendingTools[1].resolve({ ok: false, message: '乙群权限暂不可用' })
    pendingDecisions[1]({ ok: false, message: '乙群判定暂不可用' })
  })
  assert.ok(view.getByText('乙群权限暂不可用'))
  assert.ok(view.getByText('暂时无法读取最近判定'))
  await act(async () => {
    pendingTools[0].resolve({ chatId: 'a', results: [{ bucket: 'member', allow: ['甲群专属工具'] }] })
    pendingDecisions[0]({ items: [{ chatId: 'a', kind: 'group', go: true, reason: '甲群专属判定' }] })
  })
  assert.doesNotMatch(view.container.textContent, /甲群专属工具|甲群专属判定/)
  assert.ok(view.getByText('乙群权限暂不可用'))
  assert.ok(view.getByText('暂时无法读取最近判定'))
  assert.ok(view.getByRole('heading', { name: '乙群' }))
})

test('a blocked group switch leaves selection, preview, writable target and persona link on the committed scope', async (t) => {
  const requests = []
  const reads = []
  const { view, fireEvent, waitFor } = mountGroupPanel(t, {
    navigate: (route) => { requests.push(route); return { kind: 'refused' } },
    preview: (chatId) => { reads.push(chatId); return { chatId, results: [] } },
  })
  const groupB = await view.findByRole('button', { name: /乙群/ })
  fireEvent.click(groupB)
  assert.deepEqual(requests[0].scope, { kind: 'group', id: 'b' })
  assert.equal(groupB.getAttribute('aria-pressed'), 'false')
  assert.equal(view.getByRole('button', { name: /甲群/ }).getAttribute('aria-pressed'), 'true')
  assert.equal(view.getByLabelText('可写群目标').textContent, 'a')
  assert.deepEqual(reads, ['a'])
  fireEvent.click(view.getByRole('button', { name: '管理人设' }))
  await waitFor(() => assert.deepEqual(requests[1], {
    section: 'persona-memory', page: 'persona', tab: 'her', subHint: null, scope: { kind: 'group', id: 'a' },
  }))
})

test('private chats and guild-prefixed legacy group records open only a read-only preview', async (t) => {
  const routes = []
  const { view, fireEvent, commit } = mountGroupPanel(t, { navigate: (route) => routes.push(route) })
  for (const [id, title] of [['friend', '联系人'], ['guild:club', '书友频道']]) {
    fireEvent.click(await view.findByRole('button', { name: new RegExp(title) }))
    const route = routes.at(-1)
    assert.deepEqual(route.scope, { kind: 'chat', id })
    commit(route)
    assert.ok(await view.findByRole('heading', { name: title }))
    assert.ok(view.getByText('仅预览权限'))
    assert.equal(view.getByLabelText('可写群目标').textContent, '')
    fireEvent.click(view.getByRole('button', { name: '管理人设' }))
    assert.deepEqual(routes.at(-1).scope, { kind: 'chat', id })
  }
  // An older deep link can carry kind=group even for a channel session.
  commit(groupRoute('guild:club', 'group'))
  assert.ok(view.getByText('仅预览权限'))
  assert.equal(view.getByLabelText('可写群目标').textContent, '')
})

test('chat deep link resolves a known group and filters decisions before taking five without message text', async (t) => {
  const { view } = mountGroupPanel(t, {
    initial: groupRoute('a', 'chat'),
    decisions: () => ({ items: [
      { chatId: 'b', kind: 'group', reason: '乙群消息' },
      { chatId: 'a', kind: 'c2c', reason: '私聊消息' },
      ...Array.from({ length: 6 }, (_, index) => ({
        chatId: 'a', kind: 'group', reason: '判断依据' + index, go: index === 0, text: '消息片段',
      })),
    ] }),
  })
  await view.findByText('判断依据4')
  assert.equal(view.getByLabelText('可写群目标').textContent, 'a')
  assert.equal(view.getAllByText(/判断依据/).length, 5)
  assert.ok(view.getByText('进入回复流程'))
  assert.doesNotMatch(view.container.textContent, /乙群消息|私聊消息|判断依据5|消息片段/)
})
