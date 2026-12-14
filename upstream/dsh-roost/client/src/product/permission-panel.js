import {
  createUi,
  formatterDate,
  messageOf,
  payloadOf,
} from './ui.js'
import { PRODUCT_LEGACY_TAB_MAP } from '../app/product-routes.js'
import { glyph } from './artwork.js'

export const PERMISSION_PAGES = Object.freeze(['response', 'group', 'tools'])

export const PERMISSION_PAGE_COPY = Object.freeze({
  response: Object.freeze({
    label: '响应与主动发言',
    title: '响应、主动发言与发送授权',
  }),
  group: Object.freeze({
    label: '群会话例外',
    title: '群会话例外',
  }),
  tools: Object.freeze({
    label: '工具权限',
    title: '工具权限与发送授权',
  }),
})

export const PERMISSION_LEGACY_DEFAULTS = Object.freeze({
  response: 'awake',
  group: 'groupchat',
  tools: 'caps',
})

function cleanPermissionPage(page) {
  return PERMISSION_PAGES.includes(page) ? page : 'response'
}

function routeChatId(route, scopeContext) {
  if (route?.scope?.kind === 'global') return ''
  if (route?.scope && typeof route.scope === 'object') {
    return String(route.scope.id || '').trim()
  }
  try {
    const scope = scopeContext?.get?.()
    if (scope && scope.kind !== 'global') return String(scope.id || '').trim()
  } catch {}
  return ''
}

export function permissionPageOf(route = {}) {
  return cleanPermissionPage(String(route.page || ''))
}

export function permissionLegacyTabForPage(page, requestedTab = '') {
  const canonicalPage = cleanPermissionPage(page)
  const wanted = String(requestedTab || '').trim()
  const requestedRoute = PRODUCT_LEGACY_TAB_MAP[wanted]
  if (requestedRoute?.section === 'permissions'
    && requestedRoute?.page === canonicalPage) {
    return wanted
  }
  return PERMISSION_LEGACY_DEFAULTS[canonicalPage]
}

export function permissionFeaturesForPage(payload, page) {
  const canonicalPage = cleanPermissionPage(page)
  const homes = canonicalPage === 'response'
    ? new Set(['overview', 'talk', 'awake'])
    : canonicalPage === 'group'
      ? new Set(['groupchat'])
      : new Set(['caps'])
  const features = Array.isArray(payload?.features) ? payload.features : []
  return features.filter((feature) => homes.has(String(feature?.home || ''))
    && (canonicalPage !== 'response' || [
      'botEnabled',
      'dryRun',
      'speakUp',
      'awake',
      'sendFile',
      'qqTools',
    ].includes(String(feature?.id || '')) || feature.home === 'talk'))
}

export function permissionPreviewRows(payload) {
  return (Array.isArray(payload?.results) ? payload.results : []).map((row) => Object.freeze({
    bucket: String(row?.bucket || ''),
    ok: row?.ok !== false,
    allow: Array.isArray(row?.allow) ? [...row.allow] : [],
    deny: Array.isArray(row?.deny) ? [...row.deny] : [],
    pinned: Array.isArray(row?.pinned) ? [...row.pinned] : [],
    removed: Array.isArray(row?.removed) ? [...row.removed] : [],
    inheritedFrom: Array.isArray(row?.inheritedFrom) ? [...row.inheritedFrom] : [],
    warnings: Array.isArray(row?.warnings) ? [...row.warnings] : [],
    forced: Array.isArray(row?.forced) ? [...row.forced] : [],
  }))
}

export async function readPermissionFeatures(api, options = {}) {
  return api.quick('features.get', {}, {
    key: 'product-permission:features-get',
    ...options,
  })
}

export async function readCapabilityPreview(api, chatId = '', options = {}) {
  return api.quick('capabilities.preview', {
    chatId: String(chatId || ''),
  }, {
    key: 'product-permission:capabilities-preview',
    chatId: String(chatId || ''),
    ...options,
  })
}

export async function readPermissionChats(api, options = {}) {
  return api.get('/chats', {
    key: 'product-permission:chats',
    ...options,
  })
}

const BUCKET_LABELS = {
  owner: '主人', admin: '管理员', manager: '群管', helper: '助手', member: '群成员', unknown: '身份不明',
}
const MODE_LABELS = { chat: '正常接话', observe: '只旁听', off: '不接话' }
const CHAT_KINDS = { group: '群聊', c2c: '私聊', private: '私聊', dm: '频道私信', guild: '频道' }
const EDITOR_TITLES = {
  groupchat: '群聊策略设置', groupadmin: '群管理', 'ch-home': '频道总览', 'ch-policy': '频道策略',
  awake: '响应与主动发言设置', talk: '聊天设置', autotelic: '自驱引擎（实验）',
  caps: '工具与发送授权设置', security: '安全防护',
}

function chatKind(chat) {
  const id = String(chat?.chatId || '')
  if (/^guild:/i.test(id)) return 'guild'
  if (/^dm:/i.test(id)) return 'dm'
  return chat?.kind || ''
}

function bucketLabel(bucket) {
  return BUCKET_LABELS[bucket] || (bucket === 'global' ? '全局' : bucket)
}

function readTargetMode(api, { chatId, signal }) {
  return api.get('/group/response-mode?chatId=' + encodeURIComponent(chatId), {
    signal, key: 'product-permission:mode', write: false,
  })
}

function readGroupSettings(api, options) {
  return api.get('/config', { key: 'product-permission:settings', ...options })
}

function readGroupPersonas(api, options) {
  return api.get('/personas', { key: 'product-permission:personas', ...options })
}

async function readRecentDecisions(api, options) {
  // The server retains the last 40 decisions across all chats. Keep only
  // the current group's verdicts and omit message excerpts from UI state.
  const result = await api.get('/group/decisions?chatId=' + encodeURIComponent(options.chatId) + '&limit=5', {
    key: 'product-permission:decisions', signal: options.signal,
  })
  const value = payloadOf(result)
  if (!Array.isArray(value?.items)) return { ok: false, message: '暂时无法读取最近判定' }
  return {
    items: value.items.filter(item => value.chatId === options.chatId
      ? (!item.chatId || item.chatId === options.chatId) && (!item.kind || item.kind === 'group')
      : !value.chatId && item.chatId === options.chatId && item.kind === 'group')
      .slice(0, 5)
      .map(({ at, go, observe, reason }) => ({ at, go, observe, reason })),
  }
}

function readToolPreview(api, options) {
  return readCapabilityPreview(api, options.chatId, { signal: options.signal, write: false })
}

export function createPermissionPanel(React, uiDeps = {}) {
  const ui = uiDeps.Page ? uiDeps : createUi(React)
  const { Page, Status, Button, Notice, KeyValue, Tabs, AdvancedSettings } = ui
  const h = React.createElement

  // A different selection must never inherit the previous chat's preview,
  // even during the render before the next effect or on a failed refresh.
  function usePanelRead(api, loader, refresh, chatId = '') {
    const [state, setState] = React.useState(null)
    React.useEffect(() => {
      if (!api) return
      const controller = new AbortController()
      const { signal } = controller
      async function read() {
        let result
        try {
          result = await loader(api, { signal, chatId, write: false })
        } catch (error) {
          result = { ok: false, message: error?.message || '读取失败' }
        }
        if (signal.aborted) return
        const value = payloadOf(result)
        setState({ api, chatId, refresh, value, error: value ? '' : messageOf(result, '读取失败') })
      }
      void read()
      return () => controller.abort()
    }, [api, loader, chatId, refresh])
    if (!api) return { error: '服务暂不可用' }
    return state?.api === api && state.chatId === chatId && state.refresh === refresh
      ? state : { loading: true }
  }

  function ChatPicker({ chats, selected, state, choose, locked }) {
    const [search, setSearch] = React.useState('')
    const query = search.trim().toLowerCase()
    const matches = chats.filter((chat) =>
      [chat.title, chat.chatId].some((part) => String(part || '').toLowerCase().includes(query)))
    const option = (chat) => {
      const id = chat?.chatId || ''
      const label = chat ? chat.title || id : '全局默认'
      const kind = CHAT_KINDS[chatKind(chat)] || '会话'
      return h('button', {
        key: id, type: 'button', className: 'rpp-chat-option',
        'aria-pressed': id === selected, title: id ? label + ' · ' + id : label,
        disabled: locked, onClick: () => choose(chat),
      },
        glyph(h, chat ? 'sessions' : 'settings', 17),
        h('span', { className: 'rpp-chat-option-copy' },
          h('strong', null, label),
          chat ? h('small', null, kind, chat.title ? ' · ' + id : '') : null),
        id === selected ? glyph(h, 'next', 15) : null)
    }
    return h('aside', { className: 'rpp-chat-picker', 'aria-label': '选择预览会话' },
      h('input', {
        className: 'rpp-input', type: 'search', 'aria-label': '搜索会话名称或 ID',
        placeholder: '搜索会话名称或 ID', value: search,
        onChange: (event) => setSearch(event.target.value),
      }),
      h('div', { className: 'rpp-chat-options' },
        option(null),
        state.error ? h('p', { className: 'rpp-error', role: 'alert' }, state.error)
          : state.loading && !chats.length ? h('p', null, '正在读取会话…')
            : matches.length ? matches.map(option)
              : h('p', null, query ? '没有匹配的会话' : '机器人收到消息后，会话会显示在这里。')))
  }

  function DecisionList({ state, navigate, scope, locked }) {
    const items = state.value?.items || []
    return h('div', { className: 'rpp-decisions' },
      h('div', { className: 'rpp-row-between' },
        h('strong', null, '最近判定'),
        h(Button, { variant: 'quiet', icon: 'diagnostics', disabled: locked,
          onClick: () => navigate({ section: 'diagnostics', page: 'logs', tab: 'logs', subHint: null, scope }) }, '查看日志')),
      state.error ? h('p', { className: 'rpp-error' }, state.error)
        : items.length ? items.map((item, index) =>
          h('div', { key: index, className: 'rpp-decision-row' },
            h('time', null, item.at ? formatterDate(item.at) : '—'),
            h('span', { className: item.go ? 'rpp-decision-reply' : '' },
              item.observe ? '旁听' : item.go ? '进入回复流程' : '跳过'),
            h('span', null, item.reason || '未提供原因')))
          : h('p', { className: 'rpp-note' }, state.loading ? '正在读取…' : '近期没有这个群的判定记录。'))
  }

  function GroupOverview({ api, chatId, chats, list, selected, refresh, navigate, locked, choose, features }) {
    const settings = usePanelRead(api, readGroupSettings, refresh)
    const personas = usePanelRead(api, readGroupPersonas, refresh)
    const isGroup = chatKind(selected) === 'group'
    const decisions = usePanelRead(isGroup ? api : null, readRecentDecisions, refresh, chatId)
    const target = usePanelRead(isGroup ? api : null, readTargetMode, refresh, chatId)
    const policy = target.value?.chatId === chatId ? target.value : null
    const config = settings.value?.config
    const group = config?.group
    const override = isGroup && !Array.isArray(group?.responseModes) ? group?.responseModes?.[chatId] : null
    const inherited = policy ? policy.source === 'default' : !Object.hasOwn(MODE_LABELS, override)
    const mode = policy?.mode || (inherited ? group?.responseDefault : override)
    const modeLabel = Object.hasOwn(MODE_LABELS, mode) ? MODE_LABELS[mode] : MODE_LABELS.chat
    const boundId = chatId && personas.value?.byChat?.[chatId]
    const personaId = boundId || personas.value?.current
    const persona = personas.value?.personas?.find((entry) => entry.id === personaId)
    const title = chatId ? selected?.title || chatId : '全局默认'
    const kind = chatKind(selected)
    const botOff = policy ? !policy.enabled : features?.on?.botEnabled === false || config?.enabled === false
    const dryRun = policy?.dryRun ?? features?.on?.dryRun ?? config?.dryRun
    const scope = { kind: isGroup ? 'group' : 'chat', id: chatId }
    return h('div', { className: 'rpp-surface rpp-group-overview' },
      h(ChatPicker, { chats: list, selected: chatId, state: chats, choose, locked }),
      h('div', { className: 'rpp-chat-overview' },
        h('div', { className: 'rpp-row-between' },
          h('div', { className: 'rpp-chat-heading' },
            h('h2', { title }, title),
            chatId ? h('small', { title: chatId }, CHAT_KINDS[kind] || '会话', ' · ', chatId) : null),
          h('div', { className: 'rpp-row-between' },
            features?.on?.botEnabled === true && !botOff && !dryRun
              ? h(Status, { tone: 'good' }, '总开关已开启') : null,
            h(Button, { icon: 'persona-memory', disabled: locked || Boolean(chatId && !selected),
              onClick: () => navigate({ section: 'persona-memory', page: 'persona', tab: 'her', subHint: null,
                scope: chatId ? scope : { kind: 'global', id: '' } }) }, '管理人设'))),
        botOff || dryRun === true
          ? h(Notice, { tone: 'warn' }, botOff ? '机器人总开关已关闭，当前暂停响应。' : '试运行中，回复不会发送到 QQ。')
          : null,
        h('div', { className: 'rpp-group-facts' },
          h('div', null,
            h('small', null, chatId ? '响应模式' : '群聊默认响应'),
            h('strong', null, chatId && chats.loading ? '读取中…' : chatId && !isGroup ? '仅预览权限' : config
              ? modeLabel : settings.loading ? '读取中…' : '暂不可用'),
            isGroup && config ? h('small', null, inherited ? '跟随全局' : '本群单独设置') : null),
          h('div', null,
            h('small', null, '默认人设'),
            h('strong', null, persona?.name || persona?.label || personaId || (personas.loading ? '读取中…' : '暂不可用')),
            chatId && personaId ? h('small', null, boundId ? '会话绑定' : '跟随全局') : null)),
        isGroup ? h(DecisionList, { state: decisions, navigate, scope, locked })
          : h('p', { className: 'rpp-note' }, !chatId
            ? '选择一个群聊，查看该群的人设、响应模式和最近判定。'
            : chats.loading ? '正在读取会话…' : '单群响应设置仅适用于已识别的群聊。')))
  }

  function FeatureList({ state, page }) {
    const rows = permissionFeaturesForPage(state.value, page)
    if (state.value && !rows.length) return null
    const labels = new Map(rows.map((feature) => [feature.id, feature.label || feature.id]))
    return h('section', { className: 'rpp-surface rpp-permission-list' },
      h('h2', null, glyph(h, 'settings', 18), page === 'group' ? '群聊全局设置' : '功能设置'),
      rows.length ? rows.map((feature) => {
        const current = state.value?.on?.[feature.id]
        const setting = state.value?.settings?.[feature.id]
        const option = feature.options?.find((item) => String(item.value) === String(setting))
        const status = setting != null ? option?.label || String(setting) + (feature.id === 'quotePercent' ? '%' : '')
          : current === true ? '已开启' : current === false ? '已关闭' : '未知'
        return h('div', { key: feature.id, className: 'rpp-feature' },
          h('div', null,
            h('strong', null, feature.label || feature.id),
            feature.desc ? h('p', null, feature.desc) : null,
            feature.requires?.length ? h('small', null, '依赖 ', feature.requires.map((id) => labels.get(id) || id).join('、')) : null),
          h(Status, { tone: current === true ? 'good' : 'unknown' }, status))
      }) : h('p', { className: 'rpp-note' }, state.error || (state.loading ? '正在读取…' : '暂无相关开关')))
  }

  function ToolList({ state, chatId }) {
    const value = state.value
    const mismatch = value && String(value.chatId || '') !== chatId
    const rows = mismatch ? [] : permissionPreviewRows(value)
    return h('section', { className: 'rpp-surface rpp-permission-list' },
      h('h2', null, glyph(h, 'permissions', 18), '各身份的工具权限',
        value?.poolSource === 'seen' ? h('small', null, '上次记录') : null),
      rows.length ? rows.map((row) => {
        const fields = [
          ['允许工具', row.allow], ['继承来源', row.inheritedFrom.map(bucketLabel)],
          ['未获允许', row.deny], ['固定保留', row.pinned],
          ['功能限制', row.forced], ['已失效', row.removed], ['提示', row.warnings],
        ].filter(([, items]) => items.length)
        return h('details', { className: 'rpp-tool-row', key: row.bucket },
          h('summary', null, glyph(h, 'next', 15), h('strong', null, bucketLabel(row.bucket)),
            row.warnings.length ? h('small', null, row.warnings.length + ' 条提示') : null,
            h('span', null, row.ok ? '允许 ' + row.allow.length + ' 项' : '无法预览')),
          fields.length ? h(KeyValue, { rows: fields.map(([label, items]) =>
            [label, items.join(label === '继承来源' ? ' → ' : '、')]) })
            : h('p', { className: 'rpp-note' }, row.ok ? '该身份暂无可用工具。' : '请刷新权限预览。'))
      }) : h('p', { className: 'rpp-note' },
        mismatch ? '会话已切换，请重新读取权限。' : state.error || (state.loading ? '正在读取…' : '暂无可用的权限预览。')))
  }

  function PermissionPanel({ route = {}, navigate = () => {}, services = {}, legacy = {} }) {
    const api = services.api
    const page = permissionPageOf(route)
    const groupPage = page === 'group'
    const chatId = groupPage ? routeChatId(route, services.scopeContext) : ''
    const [refresh, setRefresh] = React.useState(0)
    const [chatRefresh, setChatRefresh] = React.useState(0)
    const [locked, setLocked] = React.useState(false)
    const reload = React.useCallback(() => setRefresh((n) => n + 1), [])
    // Saving an exception does not change the chat list. Keep the verified
    // target mounted while the summary and privileges are refreshed.
    const chats = usePanelRead(groupPage ? api : null, readPermissionChats, chatRefresh)
    const list = Array.isArray(chats.value?.chats) ? chats.value.chats : []
    const selected = list.find((chat) => chat.chatId === chatId)
    const features = usePanelRead(api, readPermissionFeatures, refresh)
    const preview = usePanelRead(api, readToolPreview, refresh, chatId)
    const legacyTab = permissionLegacyTabForPage(page, route.tab)
    const LegacyPage = legacy.LegacyPage
    const deepLink = legacyTab !== PERMISSION_LEGACY_DEFAULTS[page] || Boolean(route.subHint)
    const activeKey = legacyTab + ':' + (route.subHint || '')
    const choose = (chat) => {
      if (locked || (chat?.chatId || '') === chatId) return
      navigate({ ...route, section: 'permissions', page: 'group', tab: legacyTab,
        scope: chat ? { kind: chatKind(chat) === 'group' ? 'group' : 'chat', id: chat.chatId }
          : { kind: 'global', id: '' } })
    }

    return h(Page, {
      title: '响应与权限',
      actions: h(Button, { icon: 'refresh', disabled: locked, onClick: () => {
        setChatRefresh((n) => n + 1)
        reload()
      } }, '刷新'),
    },
      h('div', { className: 'rpp-permissions' },
        h(Tabs, { label: '响应与权限页内导航', value: page,
          items: PERMISSION_PAGES.map((id) => ({ id, label: PERMISSION_PAGE_COPY[id].label, disabled: locked && id !== page })),
          onChange: (next) => {
            if (!locked && next !== page) navigate({ section: 'permissions', page: next,
              tab: PERMISSION_LEGACY_DEFAULTS[next], subHint: null, scope: route.scope })
          } }),
        groupPage ? h(GroupOverview, { api, chatId, chats, list, selected, refresh, navigate, locked, choose, features: features.value }) : null,
        LegacyPage ? h(AdvancedSettings, {
          key: activeKey, className: 'rpp-permission-edit', expanded: deepLink, title: EDITOR_TITLES[legacyTab],
          description: locked ? '保存或放弃当前修改后即可切换会话。' : '',
        },
          h(LegacyPage, {
            tab: legacyTab, subHint: route.subHint || null, embedded: true, navigate, title: '',
            groupScope: legacyTab === 'groupchat' ? {
              chatId: chatKind(selected) === 'group' ? chatId : '',
              dirtyForms: services.dirtyForms, onSaved: reload, onDirtyChange: setLocked,
            } : undefined,
          }))
          : h(Notice, { tone: 'warn' }, '当前无法打开详细设置。'),
        h('div', { className: 'rpp-permission-columns' },
          h(FeatureList, { state: features, page }),
          h(ToolList, { state: preview, chatId }))))
  }

  return { PermissionPanel }
}

export function createPermissionPanels(React, uiDeps = {}) {
  return createPermissionPanel(React, uiDeps)
}
