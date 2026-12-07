import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
