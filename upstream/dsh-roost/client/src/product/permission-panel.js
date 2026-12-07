import {
  createUi,
  formatterDate,
  messageOf,
  outcomeOf,
  payloadOf,
} from './ui.js'
import { PRODUCT_LEGACY_TAB_MAP } from '../app/product-routes.js'

export const PERMISSION_PAGES = Object.freeze(['response', 'group', 'tools'])

export const PERMISSION_PAGE_COPY = Object.freeze({
  response: Object.freeze({
    label: '响应与主动发言',
    title: '响应、主动发言与发送授权',
    description: '查看总响应和主动发言的真实开关；发送授权与细调继续由原业务单页写入。',
  }),
  group: Object.freeze({
    label: '群会话例外',
    title: '群会话例外与服务器生效预览',
    description: '选择真实会话后，由服务端计算该会话的继承与例外结果；客户端只展示返回内容。',
  }),
  tools: Object.freeze({
    label: '工具权限',
    title: '工具权限与发送授权',
    description: '查看服务端按身份档位、人格收窄、功能开关和会话例外算出的最终工具清单。',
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
  if (route?.scope && typeof route.scope === 'object' && route.scope.kind !== 'global') {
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

export function createPermissionPanel(React, uiDeps = {}) {
  const ui = uiDeps.Page ? uiDeps : createUi(React)
  const {
    Page,
    Section,
    Status,
    StatusCard,
    Button,
    Field,
    Notice,
    Empty,
    KeyValue,
    Tabs,
  } = ui
  const h = React.createElement

  function PermissionPanel({
    route = {},
    navigate = () => {},
    services = {},
    legacy = {},
  }) {
    const api = services?.api
    const page = permissionPageOf(route)
    const copy = PERMISSION_PAGE_COPY[page]
    const [featureState, setFeatureState] = React.useState({
      status: 'loading',
      value: null,
      outcome: null,
    })
    const [previewState, setPreviewState] = React.useState({
      status: 'loading',
      value: null,
      outcome: null,
    })
    const [chatState, setChatState] = React.useState({
      status: 'loading',
      value: null,
      outcome: null,
    })
    const [chatId, setChatId] = React.useState(() => routeChatId(route, services?.scopeContext))
    const featureGeneration = React.useRef(0)
    const previewGeneration = React.useRef(0)
    const chatGeneration = React.useRef(0)
    const mounted = React.useRef(true)

    const loadFeatures = React.useCallback(async () => {
      if (!api) return
      const generation = ++featureGeneration.current
      setFeatureState((previous) => ({
        ...previous,
        status: previous.value ? 'stale' : 'loading',
      }))
      try {
        const result = await readPermissionFeatures(api)
        if (!mounted.current || generation !== featureGeneration.current) return
        const value = payloadOf(result)
        if (outcomeOf(result).kind === 'ok' && value) {
          setFeatureState({ status: 'ready', value, outcome: outcomeOf(result) })
        } else {
          setFeatureState((previous) => ({
            ...previous,
            status: previous.value ? 'stale' : 'error',
            outcome: outcomeOf(result),
          }))
        }
      } catch (error) {
        if (!mounted.current || generation !== featureGeneration.current) return
        setFeatureState((previous) => ({
          ...previous,
          status: previous.value ? 'stale' : 'error',
          outcome: { kind: 'unavailable', message: String(error?.message || error) },
        }))
      }
    }, [api])

    const loadPreview = React.useCallback(async () => {
      if (!api) return
      const generation = ++previewGeneration.current
      const scope = page === 'group' ? chatId : ''
      setPreviewState((previous) => ({
        ...previous,
        status: previous.value ? 'stale' : 'loading',
      }))
      try {
        const result = await readCapabilityPreview(api, scope)
        if (!mounted.current || generation !== previewGeneration.current) return
        const value = payloadOf(result)
        if (outcomeOf(result).kind === 'ok' && value) {
          setPreviewState({ status: 'ready', value, outcome: outcomeOf(result) })
        } else {
          setPreviewState((previous) => ({
            ...previous,
            status: previous.value ? 'stale' : 'error',
            outcome: outcomeOf(result),
          }))
        }
      } catch (error) {
        if (!mounted.current || generation !== previewGeneration.current) return
        setPreviewState((previous) => ({
          ...previous,
          status: previous.value ? 'stale' : 'error',
          outcome: { kind: 'unavailable', message: String(error?.message || error) },
        }))
      }
    }, [api, chatId, page])

    const loadChats = React.useCallback(async () => {
      if (!api || page !== 'group') return
      const generation = ++chatGeneration.current
      try {
        const result = await readPermissionChats(api)
        if (!mounted.current || generation !== chatGeneration.current) return
        const value = payloadOf(result)
        if (outcomeOf(result).kind === 'ok' && value) {
          setChatState({ status: 'ready', value, outcome: outcomeOf(result) })
        } else {
          setChatState((previous) => ({
            ...previous,
            status: previous.value ? 'stale' : 'error',
            outcome: outcomeOf(result),
          }))
        }
      } catch (error) {
        if (!mounted.current || generation !== chatGeneration.current) return
        setChatState((previous) => ({
          ...previous,
          status: previous.value ? 'stale' : 'error',
          outcome: { kind: 'unavailable', message: String(error?.message || error) },
        }))
      }
    }, [api, page])

    React.useEffect(() => {
      mounted.current = true
      void loadFeatures()
      void loadPreview()
      void loadChats()
      return () => {
        mounted.current = false
        featureGeneration.current += 1
        previewGeneration.current += 1
        chatGeneration.current += 1
        services?.requestScope?.cancel?.('product-permission:features-get')
        services?.requestScope?.cancel?.('product-permission:capabilities-preview')
        services?.requestScope?.cancel?.('product-permission:chats')
      }
    }, [loadChats, loadFeatures, loadPreview, services])

    const choosePage = (nextPage) => navigate({
      section: 'permissions',
      page: nextPage,
      tab: PERMISSION_LEGACY_DEFAULTS[nextPage],
    })

    const chooseChat = (nextChatId) => {
      setChatId(nextChatId)
      navigate({
        ...route,
        section: 'permissions',
        page: 'group',
        tab: permissionLegacyTabForPage('group', route.tab),
        scope: nextChatId ? { kind: 'group', id: nextChatId } : undefined,
      })
    }

    const featureRows = permissionFeaturesForPage(featureState.value, page)
    const previewRows = permissionPreviewRows(previewState.value)
    const chats = Array.isArray(chatState.value?.chats) ? chatState.value.chats : []
    const featureTone = featureState.status === 'ready'
      ? 'good'
      : featureState.status === 'stale' ? 'stale' : featureState.status === 'loading' ? 'info' : 'bad'
    const previewTone = previewState.status === 'ready'
      ? 'good'
      : previewState.status === 'stale' ? 'stale' : previewState.status === 'loading' ? 'info' : 'bad'
    const legacyTab = permissionLegacyTabForPage(page, route.tab)
    const LegacyPage = legacy?.LegacyPage

    return h(Page, {
      title: copy.title,
      description: '权限判断、继承和会话例外都由服务端计算。这里只读展示服务结果，真实写入继续由原业务单页完成。',
      actions: h('div', { className: 'rpp-row' },
        h(Status, { tone: featureTone }, `功能开关：${featureState.status === 'ready' ? '已读取' : '状态未知'}`),
        h(Status, { tone: previewTone }, `生效预览：${previewState.status === 'ready' ? '服务器已计算' : '状态未知'}`)),
    },
      h(Tabs, {
        label: '响应与权限页内导航',
        value: page,
        items: PERMISSION_PAGES.map((id) => ({
          id,
          label: PERMISSION_PAGE_COPY[id].label,
        })),
        onChange: choosePage,
      }),
      h(Section, {
        index: '01',
        title: copy.label,
        description: copy.description,
        actions: h(Button, {
          onClick: () => {
            void loadFeatures()
            void loadPreview()
            if (page === 'group') void loadChats()
          },
        }, '重新读取'),
      },
        page === 'group'
          ? h('div', { className: 'rpp-card rpp-surface' },
              h(Field, {
                label: '用于预览的会话',
                hint: chatState.outcome
                  ? `来源：/chats · 检查：${formatterDate(chatState.outcome.checkedAt || Date.now())}`
                  : '来源：/chats',
              },
                h('select', {
                  value: chatId,
                  onChange: (event) => chooseChat(String(event.target.value || '')),
                  style: { width: '100%' },
                },
                  h('option', { value: '' }, '不指定会话，由服务端默认范围计算'),
                  chats.map((chat) => h('option', {
                    key: chat.chatId,
                    value: chat.chatId,
                  }, `${chat.title || chat.chatId} · ${chat.kind || chat.relation || '会话'}`)))),
              chatState.status === 'error'
                ? h(Notice, { tone: 'bad', title: '会话例外候选读取失败' },
                    messageOf(chatState.outcome, '仍可在完整旧版单页里选择会话'))
                : null)
          : null,
        h('div', { className: 'rpp-grid', style: { alignItems: 'start' } },
          h(StatusCard, {
            title: page === 'response' ? '响应与主动发言开关' : page === 'group' ? '群聊功能开关' : '功能侧强制限制',
            status: {
              tone: featureTone,
              label: featureState.status === 'ready' ? '来自 features.get' : '未知或已过期',
            },
            source: 'POST /quick · features.get',
            checkedAt: featureState.outcome?.checkedAt,
          },
            featureRows.length
              ? h('div', { className: 'rpp-stack' },
                  featureRows.map((feature) => {
                    const current = featureState.value?.on?.[feature.id]
                    return h('div', {
                      key: feature.id,
                      className: 'rpp-list-row',
                    },
                      h('div', { className: 'rpp-row-between' },
                        h('strong', null, feature.label || feature.id),
                        h(Status, { tone: current === true ? 'good' : current === false ? 'warn' : 'unknown' },
                          current === true ? '已开启' : current === false ? '已关闭' : '未知')),
                      h('div', { className: 'rpp-list-row-meta' }, feature.desc || ''),
                      feature.requires?.length
                        ? h('div', { className: 'rpp-note' },
                            `服务端声明依赖：${feature.requires.join('、')}`)
                        : null)
                  }))
              : h(Empty, {
                  title: featureState.status === 'loading' ? '正在读取功能开关' : '服务端未返回本页开关',
                },
                  featureState.outcome ? messageOf(featureState.outcome) : null)),
          h(StatusCard, {
            title: page === 'group' ? '该会话的继承与例外预览' : '各身份档位的实际工具权限',
            status: {
              tone: previewTone,
              label: previewState.status === 'ready' ? '服务器已计算' : '未知或已过期',
            },
            source: 'POST /quick · capabilities.preview',
            checkedAt: previewState.outcome?.checkedAt,
          },
            previewRows.length
              ? h('div', { className: 'rpp-stack' },
                  page === 'group' && previewState.value?.chatId
                    ? h('div', { className: 'rpp-note' },
                        `服务端预览会话：${previewState.value.chatId}`)
                    : null,
                  previewRows.map((row) => h('div', {
                    key: row.bucket,
                    className: 'rpp-card',
                  },
                    h('div', { className: 'rpp-row-between' },
                      h('strong', null, `身份档位：${row.bucket}`),
                      h(Status, { tone: row.ok ? 'good' : 'bad' },
                        row.ok ? `允许 ${row.allow.length} 项` : '服务端无法预览')),
                    h(KeyValue, {
                      rows: [
                        ['允许工具', row.allow.join('、')],
                        ['继承来源', row.inheritedFrom.join(' → ')],
                        ['本档拒绝', row.deny.join('、')],
                        ['钉住保留', row.pinned.join('、')],
                        ['功能强制收走', row.forced.join('、')],
                        ['失效工具', row.removed.join('、')],
                        ['警告', row.warnings.join('；')],
                      ],
                    }))))
              : h(Empty, {
                  title: previewState.status === 'loading' ? '正在等待服务器预览' : '服务端没有返回生效结果',
                },
                  previewState.outcome ? messageOf(previewState.outcome) : null)),
        ),
        h(Notice, { tone: 'info', title: '生效口径' },
          '本页不把多个客户端规则拼成“优先级”。允许清单、继承来源、本档拒绝、功能强制收走和群会话例外均使用 capabilities.preview 的原样结果。')),
      h(Section, {
        index: '02',
        title: page === 'group' ? '完整群会话例外单页' : page === 'tools' ? '完整工具权限与发送授权单页' : '完整响应与主动发言单页',
        description: '写入、群管理、发送授权与低频细调由原业务单页承接；未在此另造接口或优先级。',
      },
        LegacyPage
          ? h('div', {
              className: 'rpp-surface',
              style: {
                padding: '2px 10px 12px',
                minWidth: 0,
              },
            }, h(LegacyPage, {
              tab: legacyTab,
              subHint: route?.subHint || null,
              embedded: true,
              navigate,
              title: '',
            }))
          : h(Notice, { tone: 'warn', title: '完整单页暂不可用' },
              '当前运行环境没有提供旧版权限业务单页；服务端只读预览仍已加载。')))
  }

  return { PermissionPanel }
}

export function createPermissionPanels(React, uiDeps = {}) {
  return createPermissionPanel(React, uiDeps)
}
