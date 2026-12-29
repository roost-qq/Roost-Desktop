export const SECTION_ORDER = Object.freeze([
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

export const LEGACY_PANEL_ID = 'roost'
export const LEGACY_DESKTOP_PANEL_ID = 'roost-desktop'
export const PRODUCT_PANEL_PREFIX = 'roost-product-'
export const panelIdForSection = (section) => `${PRODUCT_PANEL_PREFIX}${section}`

export const PANEL_BY_SECTION = Object.freeze(Object.fromEntries(
  SECTION_ORDER.map((section) => [section, panelIdForSection(section)]),
))

export const SECTION_BY_PANEL = Object.freeze(Object.fromEntries(
  Object.entries(PANEL_BY_SECTION).map(([section, panelId]) => [panelId, section]),
))

export const PRODUCT_PANEL_IDS = Object.freeze(Object.fromEntries(
  SECTION_ORDER.map((section) => [section, PANEL_BY_SECTION[section]]),
))

export const PRODUCT_PANEL_ID_LIST = Object.freeze(SECTION_ORDER.map((section) => PANEL_BY_SECTION[section]))
export const PRODUCT_SECTION_IDS = SECTION_ORDER
export const PRODUCT_SECTION_SET = new Set(SECTION_ORDER)

const sectionLabels = Object.freeze({
  home: '工作台',
  sessions: '会话',
  connections: '连接',
  models: '模型',
  plugins: '插件管理',
  'persona-memory': '人设与记忆',
  permissions: '响应与权限',
  settings: '设置',
  diagnostics: '诊断',
})

export const PRODUCT_PANEL_ITEMS = Object.freeze(SECTION_ORDER.map((section, index) => Object.freeze({
  id: PANEL_BY_SECTION[section],
  panelId: PANEL_BY_SECTION[section],
  section,
  label: sectionLabels[section],
  order: (index + 1) * 10,
})))

export const PRODUCT_SECTIONS = PRODUCT_PANEL_ITEMS
export const PRODUCT_PANEL_ITEM_BY_ID = new Map(PRODUCT_PANEL_ITEMS.map((item) => [item.id, item]))
export const PRODUCT_PANEL_ITEM_BY_SECTION = new Map(PRODUCT_PANEL_ITEMS.map((item) => [item.section, item]))

export const PRODUCT_PAGES = Object.freeze({
  home: Object.freeze(['dashboard', 'wizard']),
  sessions: Object.freeze(['conversation']),
  connections: Object.freeze(['overview', 'registration', 'pairing']),
  models: Object.freeze(['selection']),
  plugins: Object.freeze(['management', 'mcp']),
  'persona-memory': Object.freeze(['persona', 'memory']),
  permissions: Object.freeze(['response', 'group', 'tools']),
  settings: Object.freeze([
    'overview',
    'appearance',
    'expression',
    'advanced',
    'automation',
    'legacy-config',
    'backup',
    'about',
    'extensions',
  ]),
  diagnostics: Object.freeze(['sources', 'logs']),
})

const legacyTabRoute = (section, page, tab = page, extra = {}) => Object.freeze({
  section,
  page,
  tab,
  ...extra,
})

export const PRODUCT_LEGACY_TAB_MAP = Object.freeze({
  overview: legacyTabRoute('home', 'dashboard', 'overview'),
  summary: legacyTabRoute('home', 'dashboard', 'summary'),
  personalize: legacyTabRoute('settings', 'appearance', 'personalize'),

  her: legacyTabRoute('persona-memory', 'persona', 'her'),
  talk: legacyTabRoute('permissions', 'response', 'talk'),
  profile: legacyTabRoute('persona-memory', 'persona', 'profile'),
  mood: legacyTabRoute('persona-memory', 'persona', 'mood'),
  awake: legacyTabRoute('permissions', 'response', 'awake'),
  autotelic: legacyTabRoute('permissions', 'response', 'autotelic'),
  memory: legacyTabRoute('persona-memory', 'memory', 'memory'),
  people: legacyTabRoute('persona-memory', 'memory', 'people'),

  express: legacyTabRoute('settings', 'expression', 'express'),
  stickers: legacyTabRoute('settings', 'expression', 'stickers'),
  memes: legacyTabRoute('settings', 'expression', 'memes'),
  'ch-post': legacyTabRoute('settings', 'expression', 'ch-post'),

  groupchat: legacyTabRoute('permissions', 'group', 'groupchat'),
  groupadmin: legacyTabRoute('permissions', 'group', 'groupadmin'),
  'ch-home': legacyTabRoute('permissions', 'group', 'ch-home'),
  'ch-policy': legacyTabRoute('permissions', 'group', 'ch-policy'),
  'ch-api': legacyTabRoute('settings', 'advanced', 'ch-api'),
  'ch-diag': legacyTabRoute('diagnostics', 'sources', 'ch-diag'),
  'ch-channels': legacyTabRoute('settings', 'advanced', 'ch-api', { subHint: 'channels' }),
  'ch-message': legacyTabRoute('settings', 'advanced', 'ch-api', { subHint: 'messages' }),
  'ch-content': legacyTabRoute('settings', 'advanced', 'ch-api', { subHint: 'content' }),
  'ch-member': legacyTabRoute('settings', 'advanced', 'ch-api', { subHint: 'member' }),

  caps: legacyTabRoute('permissions', 'tools', 'caps'),
  security: legacyTabRoute('permissions', 'tools', 'security'),
  model: legacyTabRoute('models', 'selection', 'model'),
  plugins: legacyTabRoute('plugins', 'management', 'plugins'),

  deps: legacyTabRoute('settings', 'advanced', 'deps'),
  ext: legacyTabRoute('settings', 'advanced', 'ext'),
  'ext-market': legacyTabRoute('settings', 'advanced', 'ext-market'),
  'ext-api': legacyTabRoute('settings', 'advanced', 'ext-api'),
  account: legacyTabRoute('settings', 'advanced', 'account'),
  review: legacyTabRoute('settings', 'automation', 'review'),
  commands: legacyTabRoute('settings', 'automation', 'commands'),
  'plugin-filters': legacyTabRoute('settings', 'automation', 'plugin-filters'),
  subscriptions: legacyTabRoute('settings', 'automation', 'subscriptions'),
  db: legacyTabRoute('settings', 'backup', 'db'),
  config: legacyTabRoute('settings', 'legacy-config', 'config'),
  backup: legacyTabRoute('settings', 'backup', 'backup'),
  about: legacyTabRoute('settings', 'about', 'about'),

  connect: legacyTabRoute('connections', 'overview', 'connect'),
  'bot-self': legacyTabRoute('settings', 'advanced', 'bot-self'),
  setup: legacyTabRoute('home', 'wizard', 'setup'),

  chats: legacyTabRoute('sessions', 'conversation', 'chats'),
  sim: legacyTabRoute('diagnostics', 'sources', 'sim'),
  logs: legacyTabRoute('diagnostics', 'logs', 'logs'),
  context: legacyTabRoute('diagnostics', 'sources', 'context'),
})

export const LEGACY_GROUP_ALIASES = Object.freeze({ group: 'channel' })
const GROUP_FALLBACK_SECTION = Object.freeze({
  home: 'home',
  self: 'persona-memory',
  express: 'settings',
  channel: 'permissions',
  power: 'permissions',
  mods: 'settings',
  system: 'settings',
})

const DEFAULT_TAB_BY_SECTION = Object.freeze({
  home: 'overview',
  sessions: 'chats',
  connections: 'connect',
  models: 'model',
  plugins: 'plugins',
  'persona-memory': 'her',
  permissions: 'caps',
  settings: 'config',
  diagnostics: 'logs',
})

const cleanOptional = (value) => value === undefined || value === null || value === ''
  ? undefined
  : value

const normalizeScope = (scope) => {
  if (scope === undefined || scope === null || scope === '') return undefined
  if (typeof scope !== 'object' || Array.isArray(scope)) return scope
  return { ...scope }
}

export function normalizeGroup(group) {
  const value = String(group || '')
  return LEGACY_GROUP_ALIASES[value] || value
}

export function normalizeProductRoute(input = {}, fallbackSection = 'home') {
  if (typeof input === 'string') return createProductLegacyRoute(input, { section: fallbackSection })
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const requestedSection = String(source.section || '')
  const fallback = PRODUCT_SECTION_SET.has(requestedSection) ? requestedSection : fallbackSection

  // Old bookmarks pointed to either the service controls or the QQ developer tools.
  if (requestedSection === 'connections' && source.page === 'management') {
    if (source.tab === 'bot-self') return createProductLegacyRoute('bot-self', source)
    return createProductLegacyRoute('connect', { subHint: 'service', scope: source.scope })
  }

  if (PRODUCT_SECTION_SET.has(requestedSection)) {
    return Object.freeze({
      section: requestedSection,
      page: cleanOptional(source.page),
      tab: cleanOptional(source.tab),
      subHint: cleanOptional(source.subHint),
      scope: normalizeScope(source.scope),
    })
  }

  const tabOrPage = source.tab || source.page
  if (tabOrPage) return createProductLegacyRoute(tabOrPage, { ...source, section: fallback })

  const section = PRODUCT_SECTION_SET.has(fallback) ? fallback : 'home'
  return Object.freeze({
    section,
    page: PRODUCT_PAGES[section][0],
    tab: DEFAULT_TAB_BY_SECTION[section],
    subHint: cleanOptional(source.subHint),
    scope: normalizeScope(source.scope),
  })
}

export function createProductLegacyRoute(tabOrInput, extra = {}) {
  if (tabOrInput && typeof tabOrInput === 'object' && tabOrInput.section
    && PRODUCT_SECTION_SET.has(String(tabOrInput.section))) {
    return normalizeProductRoute(tabOrInput)
  }

  const source = tabOrInput && typeof tabOrInput === 'object' ? tabOrInput : extra
  const tab = String(
    typeof tabOrInput === 'string'
      ? tabOrInput
      : source.tab ?? tabOrInput?.id ?? tabOrInput?.key ?? '',
  ).trim()
  const mapped = PRODUCT_LEGACY_TAB_MAP[tab]
  if (mapped) {
    return Object.freeze({
      ...mapped,
      subHint: cleanOptional(source.subHint || mapped.subHint),
      scope: normalizeScope(source.scope),
    })
  }

  if (tab.startsWith('ext:')) {
    return Object.freeze({
      section: 'settings',
      page: 'extensions',
      tab,
      subHint: cleanOptional(source.subHint),
      scope: normalizeScope(source.scope),
      dynamic: true,
    })
  }

  const group = normalizeGroup(source.group ?? source.nav?.group)
  const section = PRODUCT_SECTION_SET.has(String(source.section))
    ? String(source.section)
    : GROUP_FALLBACK_SECTION[group] || 'home'
  return Object.freeze({
    section,
    page: cleanOptional(source.page) || PRODUCT_PAGES[section][0],
    tab: cleanOptional(tab) || DEFAULT_TAB_BY_SECTION[section],
    subHint: cleanOptional(source.subHint),
    scope: normalizeScope(source.scope),
  })
}

export function buildLegacyRoute(input) {
  return createProductLegacyRoute(input)
}

export const buildLegacyProductRoute = buildLegacyRoute

export function legacyTabMap(extPages = []) {
  const map = new Map(Object.entries(PRODUCT_LEGACY_TAB_MAP))
  for (const page of Array.isArray(extPages) ? extPages : []) {
    const id = String(page?.id || '').trim()
    if (!id) continue
    map.set(`ext:${id}`, Object.freeze({
      section: 'settings',
      page: 'extensions',
      tab: `ext:${id}`,
      dynamic: true,
    }))
  }
  return map
}

export function createProductRoutes() {
  return Object.freeze(Object.fromEntries(PRODUCT_PANEL_ITEMS.map((item) => [
    item.section,
    Object.freeze({
      section: item.section,
      panelId: item.id,
      page: PRODUCT_PAGES[item.section][0],
      label: item.label,
      order: item.order,
    }),
  ])))
}

export function routeForPanel(panelId, current = {}) {
  const section = SECTION_BY_PANEL[String(panelId ?? '')]
  if (!section) return normalizeProductRoute(current)
  if (current.section === section) return normalizeProductRoute(current)
  return normalizeProductRoute({
    section,
    page: PRODUCT_PAGES[section][0],
    tab: DEFAULT_TAB_BY_SECTION[section],
  })
}

export function initialLegacyTabForSection(section, fallback = 'overview') {
  return DEFAULT_TAB_BY_SECTION[section] || fallback
}

export function readInitialProductRoute(locationLike) {
  const fallback = { section: 'home', page: 'dashboard', tab: 'overview' }
  let location = locationLike
  if (!location && typeof globalThis !== 'undefined') location = globalThis.location
  if (!location) return normalizeProductRoute(fallback)

  try {
    const params = new URLSearchParams(String(location.search || ''))
    const requestedSection = String(params.get('section') || '').trim()
    if (PRODUCT_SECTION_SET.has(requestedSection)) {
      return normalizeProductRoute({
        section: requestedSection,
        page: params.get('page') || undefined,
        tab: params.get('tab') || undefined,
        subHint: params.get('subHint') || params.get('sub') || undefined,
        scope: params.get('scope') || undefined,
      })
    }

    const requestedTab = String(params.get('tab') || '').trim()
    if (requestedTab) {
      return createProductLegacyRoute(requestedTab, {
        subHint: params.get('subHint') || params.get('sub') || undefined,
        scope: params.get('scope') || undefined,
      })
    }

    const hash = String(location.hash || '').replace(/^#\/?/, '')
    if (SECTION_BY_PANEL[hash]) return routeForPanel(hash)
  } catch {
    return normalizeProductRoute(fallback)
  }

  return normalizeProductRoute(fallback)
}

export function hasExplicitProductRoute(locationLike) {
  let location = locationLike
  if (!location && typeof globalThis !== 'undefined') location = globalThis.location
  if (!location) return false

  try {
    const params = new URLSearchParams(String(location.search || ''))
    if (PRODUCT_SECTION_SET.has(String(params.get('section') || '').trim())) return true
    if (String(params.get('tab') || '').trim()) return true
    const hash = String(location.hash || '').replace(/^#\/?/, '')
    return Boolean(SECTION_BY_PANEL[hash])
  } catch {
    return false
  }
}

export function readInitialProductRouteIntent(locationLike) {
  return Object.freeze({
    explicit: hasExplicitProductRoute(locationLike),
    route: readInitialProductRoute(locationLike),
  })
}

export function mergeProductRoute(current, patch, { replace = false } = {}) {
  const base = normalizeProductRoute(current)
  const next = normalizeProductRoute({
    ...base,
    ...(patch && typeof patch === 'object' ? patch : {}),
  })
  return replace ? next : next
}

export function isProductPanelId(value) {
  return Boolean(SECTION_BY_PANEL[String(value ?? '')])
}
