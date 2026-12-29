import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  createProductViews,
  PRODUCT_PANEL_IDS,
  PRODUCT_LEGACY_TAB_MAP,
  PRODUCT_PAGES,
} from '../client/src/product/index.js'
import {
  boundedRecentChats,
  createHomePages,
  modelStatusSummary,
  recentChatMappingRoute,
  wizardTargetFingerprint,
} from '../client/src/product/home-pages.js'
import {
  createProductLegacyRoute,
  normalizeProductRoute,
  readInitialProductRoute,
  PRODUCT_LEGACY_TAB_MAP as AUTHORITATIVE_LEGACY_TAB_MAP,
  PRODUCT_PANEL_IDS as AUTHORITATIVE_PANEL_IDS,
  PRODUCT_PAGES as AUTHORITATIVE_PAGES,
} from '../client/src/app/product-routes.js'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const harnessRoot = resolve(packageRoot, '../deepseek-harness')
const harnessRequire = createRequire(resolve(harnessRoot, 'package.json'))
const React = harnessRequire(resolve(
  harnessRoot,
  'node_modules/.pnpm/react@19.3.1/node_modules/react',
))
const ReactDOMServer = harnessRequire(resolve(
  harnessRoot,
  'node_modules/.pnpm/react-dom@19.3.1_react@19.3.1/node_modules/react-dom/server',
))

const fakeReact = {
  createElement: (type, props) => ({ type, props }),
}

function renderView(views, panelId, route, legacy, services) {
  const View = views[panelId]
  const props = {
    panelId,
    section: route.section,
    route,
    navigate: () => {},
    embedded: true,
    legacy,
  }
  if (services !== undefined) props.services = services
  return ReactDOMServer.renderToStaticMarkup(React.createElement(View, props))
}

test('product factory returns the complete canonical nine-panel map', () => {
  const views = createProductViews({
    React: fakeReact,
    services: {},
    legacy: {},
    navigate: () => {},
  })
  assert.deepEqual(Object.keys(views), [
    'roost-product-home',
    'roost-product-sessions',
    'roost-product-connections',
    'roost-product-models',
    'roost-product-plugins',
    'roost-product-persona-memory',
    'roost-product-permissions',
    'roost-product-settings',
    'roost-product-diagnostics',
  ])
  assert.ok(Object.isFrozen(views))
  for (const Component of Object.values(views)) assert.equal(typeof Component, 'function')
  assert.deepEqual(PRODUCT_PANEL_IDS, AUTHORITATIVE_PANEL_IDS)
  assert.deepEqual(PRODUCT_PAGES, AUTHORITATIVE_PAGES)
  assert.deepEqual(Object.keys(PRODUCT_PAGES).map((section) => PRODUCT_PANEL_IDS[section]), Object.keys(views))
  assert.deepEqual(
    Object.fromEntries(Object.entries(PRODUCT_PAGES.settings).map(([key, value]) => [key, value])),
    Object.fromEntries(Object.entries(AUTHORITATIVE_PAGES.settings).map(([key, value]) => [key, value])),
  )
  assert.equal(Object.keys(PRODUCT_LEGACY_TAB_MAP).length, Object.keys(AUTHORITATIVE_LEGACY_TAB_MAP).length)
})

test('retired connection management links retain their scope and reach the corresponding controls', () => {
  const scope = { kind: 'group', id: 'qq-group-1' }
  const former = { section: 'connections', page: 'management', scope }
  const service = normalizeProductRoute(former)
  assert.equal(service.section, 'connections')
  assert.equal(service.page, 'overview')
  assert.deepEqual(service.scope, scope)
  const debug = normalizeProductRoute({ ...former, tab: 'bot-self' })
  assert.equal(debug.section, 'settings')
  assert.equal(debug.page, 'advanced')
  assert.equal(debug.tab, 'bot-self')
  assert.deepEqual(debug.scope, scope)
  assert.deepEqual(createProductLegacyRoute('bot-self', { scope }), debug)
  const oldLink = readInitialProductRoute({ search: '?section=connections&page=management&tab=bot-self' })
  assert.deepEqual(oldLink, createProductLegacyRoute('bot-self'))
  const plugins = normalizeProductRoute({ section: 'plugins', page: 'management', tab: 'plugins' })
  assert.equal(plugins.section, 'plugins')
  assert.equal(plugins.page, 'management')
  assert.equal(plugins.tab, 'plugins')
})

test('connections keep service controls on overview and expose the QQ developer tools only in advanced settings', () => {
  const legacy = {
    LegacyPage: ({ tab }) => React.createElement('div', { 'data-legacy-tab': tab }),
  }
  const views = createProductViews({ React, services: {}, legacy, navigate: () => {} })
  assert.deepEqual(PRODUCT_PAGES.connections, ['overview', 'registration', 'pairing'])
  const overview = renderView(views, 'roost-product-connections', {
    section: 'connections', page: 'overview',
  }, legacy)
  for (const label of ['连接概览', '账号注册', '直连与主人', '服务启停', '启动服务', '停止服务']) {
    assert.ok(overview.includes(label), label)
  }
  assert.doesNotMatch(overview, /服务与管理|高级机器人管理|data-legacy-tab="bot-self"/)
  const settings = renderView(views, 'roost-product-settings', {
    section: 'settings', page: 'overview',
  }, legacy)
  assert.doesNotMatch(settings, /高级机器人管理|data-legacy-tab="bot-self"/)
  const debug = renderView(views, 'roost-product-settings', createProductLegacyRoute('bot-self'), legacy)
  assert.match(debug, /QQ 接口调试/)
  assert.match(debug, /data-legacy-tab="bot-self"/)
})

test('plugins panel reuses the native desktop panel with a fixed plugins tab', () => {
  const calls = []
  function DesktopRoostPanel(props) {
    calls.push(props.initialTab)
    return props.renderPluginPage(
      React.createElement('div', { 'data-native-plugin-panel': 'true' }),
      { authRequired: true, refresh() {}, openExternal() {} },
    )
  }
  const views = createProductViews({
    React,
    services: {},
    legacy: { DesktopRoostPanel },
    navigate: () => {},
  })
  const markup = renderView(views, 'roost-product-plugins', {
    section: 'plugins',
    page: 'management',
    tab: 'plugins',
  }, { DesktopRoostPanel }, {})

  for (const label of ['插件管理', '插件过滤', '指令管理', '扩展市场', '刷新', '在浏览器打开', '需要登录']) {
    assert.equal(markup.split('>' + label + '<').length, 2, label)
  }
  assert.match(markup, /data-roost-native-frame="plugins"/)
  assert.match(markup, /data-native-plugin-panel="true"/)
  assert.deepEqual(calls, ['plugins'])
})

test('home panel actually routes dashboard and wizard to different components', () => {
  const views = createProductViews({
    React: fakeReact,
    services: {},
    legacy: {},
    navigate: () => {},
  })
  const HomeRoute = views['roost-product-home']
  const dashboard = HomeRoute({
    panelId: 'roost-product-home',
    section: 'home',
    route: { section: 'home', page: 'dashboard' },
    services: {},
    legacy: {},
    navigate: () => {},
  })
  const wizard = HomeRoute({
    panelId: 'roost-product-home',
    section: 'home',
    route: { section: 'home', page: 'wizard' },
    services: {},
    legacy: {},
    navigate: () => {},
  })
  assert.equal(dashboard.type.name, 'HomeSection')
  assert.equal(wizard.type.name, 'HomeSection')
  assert.equal(dashboard.props.route.page, 'dashboard')
  assert.equal(wizard.props.route.page, 'wizard')
})

test('real factory renders summary as an embedded legacy single page and leaves dashboard alone', () => {
  const calls = []
  function LegacyPage(props) {
    calls.push(props)
    return React.createElement('div', { 'data-legacy-tab': props.tab }, `legacy:${props.tab}`)
  }
  const views = createProductViews({
    React,
    services: {},
    legacy: { LegacyPage },
    navigate: () => {},
  })
  const summary = renderView(views, 'roost-product-home', {
    section: 'home',
    page: 'dashboard',
    tab: 'summary',
  }, { LegacyPage })
  assert.match(summary, /data-legacy-tab="summary"/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].tab, 'summary')
  assert.equal(calls[0].embedded, true)

  calls.length = 0
  const dashboard = renderView(views, 'roost-product-home', {
    section: 'home',
    page: 'dashboard',
    tab: 'overview',
  }, { LegacyPage })
  assert.match(dashboard, />工作台</)
  assert.doesNotMatch(dashboard, /data-legacy-tab=/)
  assert.equal(calls.length, 0)

  const wizard = renderView(views, 'roost-product-home', {
    section: 'home',
    page: 'wizard',
    tab: 'setup',
  }, { LegacyPage })
  assert.match(wizard, />配置向导</)
  assert.equal(calls.length, 0)
})

test('real diagnostics factory renders every mapped source legacy tab as its own embedded page', () => {
  for (const tab of ['ch-diag', 'sim', 'context']) {
    const calls = []
    function LegacyPage(props) {
      calls.push(props)
      return React.createElement('div', { 'data-legacy-tab': props.tab }, `legacy:${props.tab}`)
    }
    const views = createProductViews({
      React,
      services: {},
      legacy: { LegacyPage },
      navigate: () => {},
    })
    const markup = renderView(views, 'roost-product-diagnostics', {
      section: 'diagnostics',
      page: 'sources',
      tab,
      subHint: `${tab}-detail`,
    }, { LegacyPage })
    assert.match(markup, new RegExp(`data-legacy-tab="${tab}"`))
    assert.equal(calls.length, 1)
    assert.equal(calls[0].tab, tab)
    assert.equal(calls[0].subHint, `${tab}-detail`)
    assert.equal(calls[0].embedded, true)
  }

  const calls = []
  function LegacyPage(props) {
    calls.push(props)
    return React.createElement('div', { 'data-legacy-tab': props.tab })
  }
  const views = createProductViews({
    React,
    services: {},
    legacy: { LegacyPage },
    navigate: () => {},
  })
  const markup = renderView(views, 'roost-product-diagnostics', {
    section: 'diagnostics',
    page: 'sources',
    tab: 'overview',
  }, { LegacyPage })
  assert.doesNotMatch(markup, /data-legacy-tab=/)
  assert.equal(calls.length, 0)
})

test('real sessions factory renders QQ mapping management instead of misusing the current DSH session', () => {
  const calls = []
  let renderSessionsCalls = 0
  function LegacyPage(props) {
    calls.push(props)
    return React.createElement('div', { 'data-legacy-tab': props.tab }, `legacy:${props.tab}`)
  }
  const views = createProductViews({
    React,
    services: {
      sessionHost: {
        renderSessions() {
          renderSessionsCalls += 1
          return React.createElement('div', null, 'DSH current session')
        },
      },
      navigation: {
        openSessions: () => true,
      },
    },
    legacy: { LegacyPage },
    navigate: () => {},
  })
  const markup = renderView(views, 'roost-product-sessions', {
    section: 'sessions',
    page: 'conversation',
    tab: 'chats',
    scope: { kind: 'group', id: 'qq-group-1' },
  }, { LegacyPage })
  assert.match(markup, /QQ 与 DSH 会话映射/)
  assert.match(markup, /data-legacy-tab="chats"/)
  assert.match(markup, /来自 QQ 会话 qq-group-1。下方显示全部映射，尚未切换当前会话/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].tab, 'chats')
  assert.equal(calls[0].embedded, true)
  assert.equal(renderSessionsCalls, 0)
})

test('recent chats are sorted, copied and limited without implying approval counts', () => {
  const source = {
    chats: Array.from({ length: 9 }, (_, index) => ({
      chatId: `chat-${index + 1}`,
      title: `会话 ${index + 1}`,
      at: index + 1,
    })),
  }
  const result = boundedRecentChats(source, 6)
  assert.equal(result.length, 6)
  assert.deepEqual(result.map((chat) => chat.chatId), [
    'chat-9',
    'chat-8',
    'chat-7',
    'chat-6',
    'chat-5',
    'chat-4',
  ])
  assert.equal(source.chats.length, 9)
  assert.notEqual(result[0], source.chats[8])
  assert.deepEqual(boundedRecentChats({ chats: [] }, 6), [])
  assert.deepEqual(boundedRecentChats(null, 6), [])
  assert.deepEqual(recentChatMappingRoute(result[0]), {
    section: 'sessions',
    page: 'conversation',
    tab: 'chats',
    scope: { kind: 'chat', id: 'chat-9' },
  })
})

test('factory rejects a missing external React implementation', () => {
  assert.throws(
    () => createProductViews({ services: {}, legacy: {}, navigate: () => {} }),
    /external React module/,
  )
})

test('wizard check fingerprints bind the real safe target and change with model or account target', async () => {
  const modelA = await wizardTargetFingerprint({
    provider: 'provider-a',
    model: 'model-a',
    effort: 'high',
  })
  const modelB = await wizardTargetFingerprint({
    provider: 'provider-a',
    model: 'model-b',
    effort: 'high',
  })
  const accountA = await wizardTargetFingerprint({
    bots: [{ id: 'bot-a', online: true, state: 'online' }],
  })
  const accountB = await wizardTargetFingerprint({
    bots: [{ id: 'bot-b', online: true, state: 'online' }],
  })
  assert.match(modelA, /^[0-9a-f]{64}$/)
  assert.notEqual(modelA, modelB)
  assert.notEqual(accountA, accountB)
  assert.doesNotMatch(modelA, /provider-a|model-a|high/)
})

test('home status distinguishes enabled response and explicit, inherited or stale model selection', () => {
  const home = createHomePages(fakeReact)
  assert.equal(home.statusTone({ state: 'enabled' }), 'good')
  assert.deepEqual(modelStatusSummary({
    state: 'configured', tested: 'untested',
  }), { tone: 'info', label: '已配置，待验证' })
  assert.deepEqual(modelStatusSummary({
    provider: 'deepseek-official', credentials: 'missing', state: 'unconfigured', selection: 'inherited',
  }), { tone: 'warn', label: 'DeepSeek 官方 API 缺少密钥' })
  assert.deepEqual(modelStatusSummary({
    provider: 'provider-a',
    model: 'model-a',
    selection: 'explicit',
    state: 'configured',
    stale: false,
  }), { tone: 'good', label: '已设置 Roost 默认' })
  assert.deepEqual(modelStatusSummary({
    provider: 'provider-a',
    model: 'model-a',
    selection: 'inherited',
    state: 'configured',
    stale: false,
  }), { tone: 'good', label: '跟随 DSH 当前模型' })
  assert.deepEqual(modelStatusSummary({
    provider: 'provider-a',
    model: 'model-a',
    selection: 'explicit',
    state: 'configured',
    stale: true,
  }), { tone: 'stale', label: '已过期 · 模型配置需要重新读取' })
})

