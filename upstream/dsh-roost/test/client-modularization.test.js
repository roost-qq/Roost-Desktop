import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  PANEL_BY_SECTION,
  PRODUCT_LEGACY_TAB_MAP,
  PRODUCT_PAGES,
  PRODUCT_PANEL_ID_LIST,
  SECTION_ORDER,
  buildLegacyRoute,
  createProductLegacyRoute,
  legacyTabMap,
  normalizeProductRoute,
} from '../client/src/app/product-routes.js'
import * as productNavigation from '../client/src/product/navigation.js'
import { installProductPanels } from '../client/src/app/desktop-navigation.js'
import {
  FOOTER_STATUS_STALE_AFTER_MS,
  createObservableDesktopStatus,
  createProductIntegration,
  footerPresentation,
  setupValueOf,
} from '../client/src/app/product-runtime.js'
import { createLegacyClient } from '../client/src/legacy-client.js'
import { createClientServices } from '../client/src/shared/index.js'

const contract = JSON.parse(readFileSync(new URL('../client/legacy-contract.json', import.meta.url), 'utf8'))

const reactStub = {
  Fragment: {},
  createElement: (type, props, ...children) => ({ type, props, children }),
  useCallback: (fn) => fn,
  useEffect: () => {},
  useRef: (value) => ({ current: value }),
  useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
}

test('legacy module keeps the frozen public export surface', () => {
  const legacy = createLegacyClient((name) => {
    assert.equal(name, 'react')
    return reactStub
  })
  for (const name of contract.exports) {
    assert.ok(name in legacy, `missing legacy export ${name}`)
  }
  assert.equal(typeof legacy.LegacyPage, 'function')
  assert.equal(typeof legacy.isDesktopManaged, 'function')
})

test('embedded LegacyPage removes application navigation in the component tree', () => {
  const source = readFileSync(new URL('../client/src/legacy-client.js', import.meta.url), 'utf8')
  assert.match(source, /!embedded \? h\('div', \{ className: 'roost-nav' \}/)
  assert.match(source, /embedded && \(title \|\| typeof onClose === 'function'\)/)
})

test('configured desktop uses a single product wizard route', () => {
  const legacy = createLegacyClient(() => reactStub)
  assert.equal('SetupWizard' in legacy, false)
  const { section, page } = createProductLegacyRoute('setup')
  assert.deepEqual({ section, page }, { section: 'home', page: 'wizard' })
})

test('nine product panels have stable IDs and order', () => {
  assert.deepEqual(SECTION_ORDER, [
    'home',
    'sessions',
    'connections',
    'models',
    'plugins',
    'persona-memory',
    'permissions',
    'settings',
    'diagnostics',
  ])
  assert.equal(PANEL_BY_SECTION['persona-memory'], 'roost-product-persona-memory')
  assert.deepEqual(PRODUCT_PANEL_ID_LIST, SECTION_ORDER.map((section) => PANEL_BY_SECTION[section]))
  assert.equal(productNavigation.PRODUCT_ROUTE_OWNER, '../app/product-routes.js')
  assert.equal(productNavigation.PANEL_BY_SECTION, PANEL_BY_SECTION)
  assert.equal(productNavigation.PRODUCT_LEGACY_TAB_MAP, PRODUCT_LEGACY_TAB_MAP)
})

test('legacy tab routes retain every legacy key and canonical product page', () => {
  const expectedLegacyKeys = [
    'overview', 'summary', 'personalize', 'her', 'talk', 'profile', 'mood', 'awake',
    'autotelic', 'memory', 'people', 'express', 'stickers', 'memes', 'deps', 'ext',
    'ext-market', 'ext-api', 'groupchat', 'groupadmin', 'ch-home', 'ch-policy', 'ch-post',
    'ch-api', 'ch-diag', 'connect', 'bot-self', 'chats', 'account', 'sim', 'logs',
    'commands', 'plugin-filters', 'review', 'subscriptions', 'db', 'config', 'backup', 'security', 'about', 'context', 'setup',
    'ch-channels', 'ch-message', 'ch-content', 'ch-member',
    'plugins',
  ]
  for (const key of expectedLegacyKeys) assert.ok(PRODUCT_LEGACY_TAB_MAP[key], key)

  for (const [tab, route] of Object.entries(PRODUCT_LEGACY_TAB_MAP)) {
    assert.ok(SECTION_ORDER.includes(route.section), `${tab}: section`)
    assert.ok(PRODUCT_PAGES[route.section].includes(route.page), `${tab}: page`)
  }

  assert.deepEqual(createProductLegacyRoute('talk'), {
    section: 'permissions',
    page: 'response',
    tab: 'talk',
    subHint: undefined,
    scope: undefined,
  })
  assert.deepEqual(createProductLegacyRoute('account'), {
    section: 'settings',
    page: 'advanced',
    tab: 'account',
    subHint: undefined,
    scope: undefined,
  })
  assert.deepEqual(createProductLegacyRoute('plugins'), {
    section: 'plugins',
    page: 'management',
    tab: 'plugins',
    subHint: undefined,
    scope: undefined,
  })
  assert.deepEqual(createProductLegacyRoute('ch-message'), {
    section: 'settings',
    page: 'advanced',
    tab: 'ch-api',
    subHint: 'messages',
    scope: undefined,
  })
})

test('dynamic extension pages and unknown groups keep a safe route', () => {
  assert.deepEqual(buildLegacyRoute('ext:demo'), {
    section: 'settings',
    page: 'extensions',
    tab: 'ext:demo',
    subHint: undefined,
    scope: undefined,
    dynamic: true,
  })
  assert.equal(buildLegacyRoute({ tab: 'dynamic', group: 'group' }).section, 'permissions')
  assert.equal(buildLegacyRoute({ tab: 'dynamic', group: 'group' }).page, 'response')
  assert.equal(legacyTabMap([{ id: 'runtime' }]).get('ext:runtime').section, 'settings')
  assert.deepEqual(normalizeProductRoute({ section: 'models', page: 'selection', tab: 'model' }), {
    section: 'models',
    page: 'selection',
    tab: 'model',
    subHint: undefined,
    scope: undefined,
  })
})

test('desktop product navigation is gated, exact, and idempotent', () => {
  const calls = []
  const slots = {
    inject(slot, install) {
      calls.push(['inject', slot])
      return install()
    },
    register(options) {
      calls.push(['register', options.name, options.key || options.id])
      return { dispose() {} }
    },
  }

  const disabled = installProductPanels({
    slots,
    legacy: {},
    createPanelView: () => () => null,
    desktopManaged: false,
  })
  assert.equal(disabled.installed, false)
  assert.equal(calls.length, 0)

  const installed = installProductPanels({
    slots,
    legacy: { RoostIcon: () => null },
    createPanelView: () => () => null,
    desktopManaged: true,
  })
  assert.equal(installed.installed, true)
  assert.equal(calls.length, 36)
  assert.equal(installProductPanels({
    slots,
    legacy: {},
    createPanelView: () => () => null,
    desktopManaged: true,
  }), installed)
  assert.equal(calls.length, 36)
  installed.dispose()
})

const productViews = Object.freeze(Object.fromEntries(SECTION_ORDER.map((section) => [
  PANEL_BY_SECTION[section],
  () => null,
])))

function fixture({
  services,
  readSetup,
  layout,
  initialLocation,
} = {}) {
  const registrations = []
  const selected = []
  const slots = {
    inject(slot, install) {
      registrations.push(['inject', slot])
      return install()
    },
    register(options, component) {
      registrations.push(['register', options.name, options.key || options.id, component])
      return { dispose() {} }
    },
  }
  const legacy = {
    apply() {},
    RoostIcon: () => null,
    selectRoostPanel(id) {
      selected.push(id)
      layout?.selectPanel?.(id)
      return true
    },
  }
  const integration = createProductIntegration({
    React: reactStub,
    legacy,
    services,
    views: productViews,
    ...(readSetup ? { readSetup } : {}),
    ...(initialLocation ? { initialLocation } : {}),
  })
  const ctx = {
    get(name) {
      if (name === 'slots') return slots
      if (name === 'layout') return layout || null
      return null
    },
    effect() {},
  }
  return { integration, ctx, registrations, selected }
}

function observableLayout(initialPanelId = 'conversation') {
  let activePanelId = initialPanelId
  const listeners = new Set()
  return {
    get activePanelId() {
      return activePanelId
    },
    panelInfo: {
      getSnapshot: () => ({ activePanelId }),
      subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    selectPanel(panelId) {
      activePanelId = panelId
      for (const listener of listeners) listener({ activePanelId })
      return true
    },
    listenerCount: () => listeners.size,
  }
}

function userInputDocument() {
  const listeners = new Map()
  return {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(listener)
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener)
    },
    dispatch(type, event) {
      for (const listener of listeners.get(type) || []) listener(event)
    },
    sessionPointerDown() {
      this.dispatch('pointerdown', {
        target: {
          closest(selector) {
            return selector === '[data-row-key^="session:"]' ? {} : null
          },
        },
      })
    },
    listenerCount() {
      return [...listeners.values()].reduce((count, entries) => count + entries.size, 0)
    },
  }
}

function collectElements(node, predicate, found = []) {
  if (!node || typeof node !== 'object') return found
  if (predicate(node)) found.push(node)
  const children = node.children ?? node.props?.children
  for (const child of Array.isArray(children) ? children : [children]) {
    collectElements(child, predicate, found)
  }
  return found
}

function dirtyPromptTree(registrations) {
  const homeEntry = registrations.find(([
    kind,
    name,
    id,
  ]) => kind === 'register' && name === 'main' && id === PANEL_BY_SECTION.home)
  assert.equal(typeof homeEntry?.[3], 'function')
  const panelTree = homeEntry[3]()
  const prompt = panelTree.children[0]
  assert.equal(typeof prompt?.type, 'function')
  const promptTree = prompt.type(prompt.props)
  assert.equal(promptTree.props.role, 'alertdialog')
  return promptTree
}

function dirtyPromptLabels(registrations) {
  const promptTree = dirtyPromptTree(registrations)
  return collectElements(promptTree, (node) => node.type === 'button')
    .map((button) => button.children.flat(Infinity).join(''))
}

test('product apply unwraps shared UiOutcome setup and installs all nine panels', async () => {
  const services = createClientServices({
    fetch: async (url) => {
      assert.match(String(url), /\/roost\/api\/setup$/)
      return {
        status: 200,
        text: async () => JSON.stringify({ desktopManaged: true, installed: true }),
      }
    },
  })
  const { integration, ctx, registrations } = fixture({
    services,
    readSetup: async () => ({ desktopManaged: true }),
  })
  const handle = integration.apply(ctx)
  await handle.pendingSetup

  const mainIds = registrations
    .filter(([kind, name]) => kind === 'register' && name === 'main')
    .map(([, , id]) => id)
  assert.deepEqual(mainIds, PRODUCT_PANEL_ID_LIST)
  handle.dispose()
  services.dispose()
})

test('product apply also accepts raw setup and stays gated for non-desktop setup', async () => {
  const raw = fixture({ readSetup: async () => ({ desktopManaged: true }) })
  const rawHandle = raw.integration.apply(raw.ctx)
  await rawHandle.pendingSetup
  assert.equal(raw.registrations.filter(([kind, name]) => kind === 'register' && name === 'main').length, 9)
  rawHandle.dispose()

  const ordinary = fixture({ readSetup: async () => ({ desktopManaged: false }) })
  const ordinaryHandle = ordinary.integration.apply(ordinary.ctx)
  await ordinaryHandle.pendingSetup
  assert.equal(ordinary.registrations.length, 0)
  ordinaryHandle.dispose()
})

test('managed setup selects default dashboard once and never auto-opens the wizard', async () => {
  const layout = observableLayout()
  const managed = fixture({
    layout,
    readSetup: async () => ({ desktopManaged: true }),
  })
  const handle = managed.integration.apply(managed.ctx)
  await handle.pendingSetup

  assert.deepEqual(managed.selected, [PANEL_BY_SECTION.home])
  assert.equal(handle.routes.get().section, 'home')
  assert.equal(handle.routes.get().page, 'dashboard')
  assert.equal(handle.routes.get().tab, 'overview')
  assert.equal(layout.activePanelId, PANEL_BY_SECTION.home)
  assert.equal(layout.listenerCount(), 1)
  handle.dispose()
  assert.equal(layout.listenerCount(), 0)
})

test('deep link wins the initial managed selection without opening a default page first', async () => {
  const layout = observableLayout()
  const managed = fixture({
    layout,
    initialLocation: {
      search: '?section=settings&page=overview&tab=config',
      hash: '',
    },
    readSetup: async () => ({ desktopManaged: true }),
  })
  const handle = managed.integration.apply(managed.ctx)
  await handle.pendingSetup

  assert.deepEqual(managed.selected, [PANEL_BY_SECTION.settings])
  assert.equal(handle.routes.get().section, 'settings')
  assert.equal(handle.routes.get().page, 'overview')
  assert.equal(layout.activePanelId, PANEL_BY_SECTION.settings)
  handle.dispose()
})

test('late setup never steals a DSH conversation selected while setup was pending', async () => {
  let resolveSetup
  const layout = observableLayout()
  const managed = fixture({
    layout,
    readSetup: () => new Promise((resolve) => {
      resolveSetup = resolve
    }),
  })
  const handle = managed.integration.apply(managed.ctx)

  await Promise.resolve()
  layout.selectPanel('dsh-conversation')
  resolveSetup({ desktopManaged: true })
  await handle.pendingSetup

  assert.deepEqual(managed.selected, [])
  assert.equal(layout.activePanelId, 'dsh-conversation')
  assert.equal(managed.integration.panelIds.length, 9)
  handle.dispose()
})

test('late setup does not open home when a null-panel DSH session row is clicked', async () => {
  const previousDocument = globalThis.document
  const document = userInputDocument()
  globalThis.document = document
  let resolveSetup
  const layout = observableLayout(null)
  const managed = fixture({
    layout,
    readSetup: () => new Promise((resolve) => {
      resolveSetup = resolve
    }),
  })
  const handle = managed.integration.apply(managed.ctx)

  try {
    await Promise.resolve()
    assert.equal(layout.activePanelId, null)
    document.sessionPointerDown()
    assert.equal(layout.activePanelId, null)
    resolveSetup({ desktopManaged: true })
    await handle.pendingSetup

    assert.deepEqual(managed.selected, [])
    assert.equal(layout.activePanelId, null)
    assert.equal(document.listenerCount(), 0)
  } finally {
    handle.dispose()
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
})

test('clean page navigation commits without synthesizing a dirty failure', async () => {
  const services = createClientServices({ fetch: async () => ({ status: 200, text: async () => '{}' }) })
  const { integration, selected } = fixture({ services })

  const changed = await integration.navigate({
    section: 'settings',
    page: 'appearance',
    tab: 'personalize',
  })

  assert.equal(changed.committed, true)
  assert.equal(changed.outcome.kind, 'ok')
  assert.equal(integration.routes.get().section, 'settings')
  assert.deepEqual(selected, [PANEL_BY_SECTION.settings])
  services.dispose()
})

test('dirty prompt has accessible high-contrast copy, hierarchy, and narrow-layout actions', async () => {
  const services = createClientServices({ fetch: async () => ({ status: 200, text: async () => '{}' }) })
  services.dirtyForms.register({
    id: 'appearance-form',
    label: '外观设置',
    isDirty: () => true,
  })
  const { integration, ctx, registrations } = fixture({
    services,
    readSetup: async () => ({ desktopManaged: true }),
  })
  const handle = integration.apply(ctx)
  await handle.pendingSetup

  const blocked = await integration.navigate({
    section: 'settings',
    page: 'appearance',
    tab: 'personalize',
  })
  assert.equal(blocked.committed, false)

  const prompt = dirtyPromptTree(registrations)
  assert.equal(prompt.props['aria-labelledby'], 'roost-product-dirty-title')
  assert.equal(
    prompt.props['aria-describedby'],
    'roost-product-dirty-message roost-product-dirty-detail',
  )
  assert.equal(prompt.props['aria-live'], 'assertive')
  assert.equal(prompt.props.style.flexDirection, 'column')
  assert.equal(prompt.props.style.flex, 'none')
  assert.equal(prompt.props.style.overflowWrap, 'anywhere')
  assert.match(prompt.props.style.border, /state-warn-primary/)
  assert.match(prompt.props.style.borderLeft, /state-warn-primary/)
  assert.match(prompt.props.style.background, /state-warn-tertiary/)

  const title = collectElements(prompt, (node) => node.props?.id === 'roost-product-dirty-title')[0]
  const message = collectElements(prompt, (node) => node.props?.id === 'roost-product-dirty-message')[0]
  const detail = collectElements(prompt, (node) => node.props?.id === 'roost-product-dirty-detail')[0]
  assert.equal(title.children.flat(Infinity).join(''), '有未保存的修改')
  assert.match(message.children.flat(Infinity).join(''), /未保存修改/)
  assert.match(detail.children.flat(Infinity).join(''), /继续编辑/)

  const actions = collectElements(prompt, (node) => node.props?.role === 'group')[0]
  assert.equal(actions.props.style.flexWrap, 'wrap')
  assert.equal(actions.props.style.justifyContent, 'flex-end')
  const buttons = collectElements(prompt, (node) => node.type === 'button')
  assert.deepEqual(buttons.map((button) => button.children.flat(Infinity).join('')), [
    '保存并切换',
    '放弃并切换',
    '继续编辑',
  ])
  assert.match(buttons[0].props.className, /roost-primary/)
  assert.match(buttons[1].props.className, /roost-danger/)
  assert.match(buttons[2].props.className, /roost-product-dirty-continue/)
  for (const button of buttons) {
    assert.equal(button.props.style.flex, '1 1 144px')
    assert.equal(button.props.style.maxWidth, 144)
  }

  buttons[2].props.onClick()
  assert.equal(integration.navigation.getPending(), null)
  handle.dispose()
  services.dispose()
})

test('dirty prompt keeps conflict draft data and offers retry without leaving', async () => {
  const services = createClientServices({ fetch: async () => ({ status: 200, text: async () => '{}' }) })
  const draft = { theme: 'night', density: 'compact' }
  services.dirtyForms.register({
    id: 'appearance-form',
    label: '外观设置',
    isDirty: () => true,
    getValue: () => draft,
    async save() {
      return {
        kind: 'conflict',
        message: '设置已在另一个窗口更新，当前草稿仍保留',
        field: 'appearance',
      }
    },
  })
  const { integration, ctx, registrations, selected } = fixture({
    services,
    readSetup: async () => ({ desktopManaged: true }),
  })
  const handle = integration.apply(ctx)
  await handle.pendingSetup

  const blocked = await integration.navigate({
    section: 'settings',
    page: 'appearance',
    tab: 'personalize',
  })
  assert.equal(blocked.committed, false)
  const failedSave = await integration.navigation.approve('save')
  assert.equal(failedSave.committed, false)
  assert.equal(failedSave.outcome.kind, 'conflict')
  assert.equal(services.dirtyForms.hasDirty(), true)
  assert.equal(services.dirtyForms.list().length, 1)
  assert.deepEqual(draft, { theme: 'night', density: 'compact' })
  assert.equal(integration.routes.get().section, 'home')
  assert.deepEqual(selected, [])

  const prompt = dirtyPromptTree(registrations)
  assert.equal(prompt.props['data-kind'], 'save-failed')
  const title = collectElements(prompt, (node) => node.props?.id === 'roost-product-dirty-title')[0]
  const message = collectElements(prompt, (node) => node.props?.id === 'roost-product-dirty-message')[0]
  assert.equal(title.children.flat(Infinity).join(''), '保存失败，修改仍保留')
  assert.match(message.children.flat(Infinity).join(''), /当前草稿仍保留/)
  assert.deepEqual(dirtyPromptLabels(registrations), ['重试保存', '放弃修改', '继续编辑'])
  handle.dispose()
  services.dispose()
})

test('all product navigation waits for the dirty barrier before route or panel changes', async () => {
  const services = createClientServices({ fetch: async () => ({ status: 200, text: async () => '{}' }) })
  let dirty = true
  services.dirtyForms.register({
    id: 'model-form',
    label: '模型表单',
    isDirty: () => dirty,
    discard() {
      dirty = false
    },
  })
  const { integration, selected } = fixture({ services })

  const blocked = await integration.navigate({ section: 'models', page: 'selection', tab: 'model' })
  assert.equal(blocked.committed, false)
  assert.equal(blocked.outcome.value.dirty, true)
  assert.equal(integration.routes.get().section, 'home')
  assert.deepEqual(selected, [])

  const approved = await integration.navigation.approve('discard')
  assert.equal(approved.committed, true)
  assert.equal(integration.routes.get().section, 'models')
  assert.deepEqual(selected, [PANEL_BY_SECTION.models])
  services.dispose()
})

test('saving a draft locks navigation and ignores double submission until it settles', async () => {
  const save = Promise.withResolvers()
  let saves = 0
  const services = { dirtyForms: {
    hasDirty: () => true,
    requestLeave({ action }) {
      if (action !== 'save') return { kind: 'ok', value: { dirty: true } }
      saves++
      return save.promise
    },
  } }
  const { integration, ctx, selected, registrations } = fixture({
    services, readSetup: async () => ({ desktopManaged: true }),
  })
  const handle = integration.apply(ctx)
  await handle.pendingSetup
  try {
    await integration.navigate({ section: 'models' })
    const prompt = dirtyPromptTree(registrations)
    prompt.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
    assert.equal(integration.navigation.getPending(), null)
    await integration.navigate({ section: 'models' })
    const saving = integration.navigation.approve('save')
    const busy = dirtyPromptTree(registrations)
    assert.equal(busy.props['aria-busy'], true)
    assert.ok(collectElements(busy, n => n.type === 'button').every(b => b.props.disabled))
    assert.equal((await integration.navigation.approve('save')).committed, false)
    assert.equal((await integration.navigate({ section: 'settings' })).committed, false)
    integration.navigation.cancel()
    assert.equal(integration.navigation.getPending().busy, 'save')
    assert.equal(saves, 1)
    assert.deepEqual(selected, [])
    save.resolve({ kind: 'ok', value: { dirty: false } })
    assert.equal((await saving).committed, true)
    assert.deepEqual(selected, [PANEL_BY_SECTION.models])
  } finally {
    handle.dispose()
  }
})

test('managed readiness reports only fresh, confirmed reception and unhooks on disposal', async () => {
  let snapshot, reads = 0, listener
  const services = { desktopStatus: {
    read() { reads++; if (!snapshot) throw new Error('private-data'); return snapshot },
    subscribe(fn) { listener = fn; return () => { listener = null } },
  } }
  const { integration, ctx } = fixture({ services, readSetup: async () => ({ desktopManaged: true }) })
  const handle = integration.apply(ctx)
  await handle.pendingSetup
  const bridge = globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  try {
    assert.equal(bridge.getReadiness().panelReady, true)
    assert.equal(bridge.getReadiness().hostReady, false)
    assert.equal(reads, 0)
    snapshot = { checkedAt: Date.now(), service: { desktopManaged: true, state: 'ready' },
      response: { enabled: false }, reception: { ready: false, state: 'subscriptionPending' },
      errors: ['private-data'] }
    const [first, second] = await Promise.all([bridge.refreshReadiness(), bridge.refreshReadiness()])
    assert.equal(reads, 1)
    assert.equal(first, second)
    assert.equal(first.settingsReady, true)
    assert.equal(first.reason, 'subscriptionPending')
    assert.equal(first.firstReadyMs.receive, null)
    snapshot.reception = { ready: true, state: 'ready' }
    listener(snapshot)
    const ready = bridge.getReadiness()
    assert.equal(ready.receiveReady, true)
    assert.ok(Number.isFinite(ready.firstReadyMs.receive))
    assert.doesNotMatch(JSON.stringify(ready), /private-data/)
    listener({ ...snapshot, response: { enabled: true, stale: true } })
    assert.equal(bridge.getReadiness().settingsReady, false)
    listener({ ...snapshot, checkedAt: Date.now() - 600_000 })
    assert.equal(bridge.getReadiness().reason, 'stale')
    snapshot = null
    assert.equal((await bridge.refreshReadiness()).receiveReady, false)
  } finally {
    handle.dispose()
  }
  assert.equal(listener, null)
  assert.equal((await bridge.refreshReadiness()).panelReady, false)
  assert.equal(reads, 2)
})

test('sidebar bridge requests use the same dirty barrier and only commit after approval', async () => {
  const services = createClientServices({ fetch: async () => ({ status: 200, text: async () => '{}' }) })
  let dirty = true
  services.dirtyForms.register({
    id: 'permissions-form',
    isDirty: () => dirty,
    discard() {
      dirty = false
    },
  })
  const { integration, ctx, selected } = fixture({
    services,
    readSetup: async () => ({ desktopManaged: true }),
  })
  const handle = integration.apply(ctx)
  await handle.pendingSetup

  try {
    const bridge = globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
    assert.equal(typeof bridge?.requestPanel, 'function')
    const blocked = await bridge.requestPanel(PANEL_BY_SECTION.permissions)
    assert.equal(blocked.committed, false)
    assert.equal(integration.routes.get().section, 'home')
    assert.deepEqual(selected, [])

    const approved = await bridge.resolvePending('discard')
    assert.equal(approved.committed, true)
    assert.equal(integration.routes.get().section, 'permissions')
    assert.deepEqual(selected, [PANEL_BY_SECTION.permissions])
  } finally {
    handle.dispose()
    services.dispose()
  }
})

test('late desktop setup installs panels without overriding a user-selected route', async () => {
  let resolveSetup
  const { integration, ctx, selected, registrations } = fixture({
    readSetup: () => new Promise((resolve) => {
      resolveSetup = resolve
    }),
  })
  const handle = integration.apply(ctx)

  const userChoice = await integration.navigate({
    section: 'sessions',
    page: 'conversation',
    tab: 'chats',
  })
  assert.equal(userChoice.committed, true)
  resolveSetup({ desktopManaged: true })
  await handle.pendingSetup

  assert.equal(integration.routes.get().section, 'sessions')
  assert.deepEqual(selected, [PANEL_BY_SECTION.sessions])
  assert.equal(registrations.filter(([kind, name]) => kind === 'register' && name === 'main').length, 9)
  handle.dispose()
})

test('product panel uses an explicit flex frame so the dirty banner cannot clip page content', async () => {
  const { integration, ctx, registrations } = fixture({
    readSetup: async () => ({ desktopManaged: true }),
  })
  const handle = integration.apply(ctx)
  await handle.pendingSetup

  const homeEntry = registrations.find(([
    kind,
    name,
    id,
  ]) => kind === 'register' && name === 'main' && id === PANEL_BY_SECTION.home)
  assert.equal(typeof homeEntry?.[3], 'function')
  const tree = homeEntry[3]()
  assert.equal(tree.props.className, 'roost-product-panel-frame')
  assert.equal(tree.props.style.display, 'flex')
  assert.equal(tree.props.style.flexDirection, 'column')
  assert.equal(tree.props.style.height, '100%')
  const body = tree.children.find((child) => child?.props?.className === 'roost-product-panel-body')
  assert.equal(body.props.style.flex, '1 1 auto')
  assert.equal(body.props.style.minHeight, 0)
  handle.dispose()
})

test('managed footer status links route through the shared dirty barrier', async () => {
  let routeAdapter = null
  const services = createClientServices({
    fetch: async () => ({ status: 200, text: async () => '{}' }),
    navigationAdapters: {
      route(route) {
        return routeAdapter(route)
      },
    },
  })
  let dirty = true
  services.dirtyForms.register({
    id: 'footer-form',
    isDirty: () => dirty,
    discard() {
      dirty = false
    },
  })
  const { integration, ctx, registrations } = fixture({
    services,
    readSetup: async () => ({ desktopManaged: true }),
  })
  routeAdapter = integration.navigate
  const handle = integration.apply(ctx)
  await handle.pendingSetup

  try {
    const footerEntries = registrations.filter(([
      kind,
      name,
    ]) => kind === 'register' && name === 'sidebar.footer.status')
    assert.deepEqual(
      footerEntries.map(([, , id]) => id).sort(),
      ['models', 'service'],
    )
    const serviceEntry = footerEntries.find(([, , id]) => id === 'service')
    const wrapper = serviceEntry[3]({ wide: true, activePanelId: null })
    const link = wrapper.type(wrapper.props)
    assert.equal(link.props['data-tone'], 'attention')
    link.props.onClick()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(integration.routes.get().section, 'home')
    assert.equal(integration.navigation.getPending()?.outcome.value.dirty, true)
    assert.equal(integration.navigation.getPending()?.route.section, 'connections')

    await integration.navigation.approve('discard')
    assert.equal(integration.routes.get().section, 'connections')
  } finally {
    handle.dispose()
    services.dispose()
  }
})

test('footer status broadcasts fresh reads and marks stale timestamps in Chinese without polling network', async () => {
  let reads = 0
  const observed = createObservableDesktopStatus({
    async read() {
      reads += 1
      return {
        checkedAt: 1_000,
        service: { state: 'ready', source: '/setup', checkedAt: 1_000 },
        model: { state: 'configured', provider: 'p', model: `m${reads}`, checkedAt: 1_000 },
      }
    },
  })
  const snapshots = []
  observed.subscribe((snapshot) => snapshots.push(snapshot.model.model))
  await observed.read({ key: 'first' })
  await observed.refresh({ key: 'second' })

  assert.equal(reads, 2)
  assert.deepEqual(snapshots, ['m1', 'm2'])
  assert.equal(observed.getSnapshot().model.model, 'm2')

  const freshAt = 1_000 + FOOTER_STATUS_STALE_AFTER_MS
  const staleAt = freshAt + 1
  const fresh = {
    service: { state: 'ready', source: '/setup', checkedAt: 1_000 },
    model: { state: 'configured', provider: 'p', model: 'm', source: '/quick', checkedAt: 1_000 },
  }
  assert.equal(footerPresentation('service', fresh, freshAt).label, '服务正常')
  assert.equal(footerPresentation('model', fresh, freshAt).label, '模型 p/m')
  const staleService = footerPresentation('service', fresh, staleAt)
  const staleModel = footerPresentation('model', fresh, staleAt)
  assert.equal(staleService.label, '服务状态过期')
  assert.equal(staleModel.label, '模型状态过期 · p/m')
  assert.equal(staleService.tone, 'attention')
  assert.equal(staleModel.tone, 'attention')
  assert.match(staleService.detail, /已过期/)
  assert.match(staleModel.detail, /已过期/)
  assert.doesNotMatch(staleService.detail, /stale/i)
  assert.doesNotMatch(staleModel.detail, /stale/i)
})

test('footer shows connection and model blockers without leaking internal paths or claiming readiness', () => {
  const snapshot = {
    service: { state: 'ready', source: '/setup', checkedAt: 100 },
    qq: { online: true, state: 'online' },
    directLink: { state: 'ready', subscribed: false },
    model: { state: 'configured', provider: 'p', model: 'm', source: '/config.model+/quick model.get', credentials: 'missing' },
  }
  const service = () => footerPresentation('service', snapshot, 110)
  const model = () => footerPresentation('models', snapshot, 110)
  assert.match(service().label, /订阅未就绪/)
  assert.doesNotMatch(service().detail, /setup/)
  snapshot.directLink.subscribed = true
  assert.equal(service().tone, 'ready')
  snapshot.qq.takenOver = true
  assert.match(service().label, /接管/)
  snapshot.qq.stale = true
  assert.match(service().label, /过期/)
  assert.match(model().label, /缺少凭据/)
  snapshot.model.credentials = 'configured'
  snapshot.model.tested = 'failed'
  assert.equal(model().tone, 'error')
  snapshot.model.tested = 'untested'
  assert.equal(model().tone, 'neutral')
  snapshot.model.tested = 'passed'
  assert.doesNotMatch(model().detail, /config|quick/)
})

test('managed bridge is absent in ordinary mode and disposed with the product integration', async () => {
  const previousBridge = globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  delete globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  const ordinary = fixture({ readSetup: async () => ({ desktopManaged: false }) })
  const ordinaryHandle = ordinary.integration.apply(ordinary.ctx)
  await ordinaryHandle.pendingSetup
  assert.equal(globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__, undefined)
  ordinaryHandle.dispose()

  const managed = fixture({ readSetup: async () => ({ desktopManaged: true }) })
  const managedHandle = managed.integration.apply(managed.ctx)
  await managedHandle.pendingSetup
  assert.equal(typeof globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__?.requestPanel, 'function')
  managedHandle.dispose()
  assert.equal(globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__, undefined)
  if (previousBridge !== undefined) globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__ = previousBridge
})

test('true exit requests reuse the dirty prompt and only proceed after a successful barrier', async () => {
  const previousDesktop = globalThis.dshDesktop
  const responses = []
  let requestListener = null
  let leaveListenerDisposed = false
  globalThis.dshDesktop = {
    rendererLeave: {
      onRequest(listener) {
        requestListener = listener
        return () => {
          leaveListenerDisposed = true
          requestListener = null
        }
      },
      async respond(requestId, proceed) {
        responses.push([requestId, proceed])
        return true
      },
    },
  }

  const services = createClientServices({
    fetch: async () => ({ status: 200, text: async () => '{}' }),
  })
  let dirty = true
  const registration = services.dirtyForms.register({
    id: 'exit-form',
    isDirty: () => dirty,
    save: async () => ({
      kind: 'unavailable',
      message: 'offline',
      retryable: true,
    }),
    discard() {
      dirty = false
    },
  })
  const { integration, ctx, registrations } = fixture({
    services,
    readSetup: async () => ({ desktopManaged: true }),
  })
  const handle = integration.apply(ctx)
  assert.equal(typeof requestListener, 'function')

  const waitFor = async (predicate) => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (predicate()) return
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    assert.fail('exit request did not settle')
  }

  try {
    requestListener({ requestId: 'quit-dirty-save', reason: 'quit' })
    await waitFor(() => integration.navigation.getPending()?.exitRequestId === 'quit-dirty-save')
    assert.deepEqual(responses, [])
    assert.equal(dirtyPromptLabels(registrations)[0], '保存并退出')
    assert.equal(dirtyPromptLabels(registrations)[1], '放弃并退出')

    const failedSave = await integration.navigation.approve('save')
    assert.equal(failedSave.committed, false)
    assert.deepEqual(responses, [['quit-dirty-save', false]])
    assert.equal(services.dirtyForms.hasDirty(), true)
    assert.equal(integration.navigation.getPending()?.exitRequestId, null)
    assert.equal(integration.navigation.getPending()?.exitIntent, true)
    assert.equal(dirtyPromptLabels(registrations)[0], '重试保存')
    assert.equal(dirtyPromptLabels(registrations)[1], '放弃修改')

    const retriedDiscard = await integration.navigation.approve('discard')
    assert.equal(retriedDiscard.committed, true)
    assert.equal(services.dirtyForms.hasDirty(), false)

    dirty = true

    requestListener({ requestId: 'quit-dirty-discard', reason: 'quit' })
    await waitFor(() => integration.navigation.getPending()?.exitRequestId === 'quit-dirty-discard')
    const discarded = await integration.navigation.approve('discard')
    assert.equal(discarded.committed, true)
    assert.deepEqual(responses.at(-1), ['quit-dirty-discard', true])

    requestListener({ requestId: 'quit-clean', reason: 'quit' })
    await waitFor(() => responses.at(-1)?.[0] === 'quit-clean')
    assert.deepEqual(responses.at(-1), ['quit-clean', true])

    dirty = true
    requestListener({ requestId: 'quit-continue', reason: 'quit' })
    await waitFor(() => integration.navigation.getPending()?.exitRequestId === 'quit-continue')
    integration.navigation.cancel()
    await waitFor(() => responses.at(-1)?.[0] === 'quit-continue')
    assert.deepEqual(responses.at(-1), ['quit-continue', false])
    assert.equal(services.dirtyForms.hasDirty(), true)

    requestListener({ requestId: 'window-close', reason: 'close' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(responses.some(([requestId]) => requestId === 'window-close'), false)
  } finally {
    registration.dispose()
    handle.dispose()
    services.dispose()
    assert.equal(leaveListenerDisposed, true)
    if (previousDesktop === undefined) delete globalThis.dshDesktop
    else globalThis.dshDesktop = previousDesktop
  }
})

test('setup outcome helper distinguishes successful values from failures', () => {
  assert.deepEqual(setupValueOf({ kind: 'ok', value: { desktopManaged: true } }), { desktopManaged: true })
  assert.equal(setupValueOf({ kind: 'unavailable', message: 'offline' }), null)
  assert.deepEqual(setupValueOf({ desktopManaged: true }), { desktopManaged: true })
})
