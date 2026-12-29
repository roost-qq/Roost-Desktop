import { createUi } from './ui.js'
import { createBackgroundPanel } from './background-panel.js'
import { createMemorySyncPanel } from './memory-sync-panel.js'
import { createMaintenancePanel } from './maintenance-panel.js'
import {
  PRODUCT_LEGACY_TAB_MAP,
  PRODUCT_PAGES,
} from './navigation.js'

const PAGE_LABELS = Object.freeze({
  overview: '设置概览',
  appearance: '外观与个性化',
  expression: '表达与媒体',
  advanced: '高级管理与接口',
  automation: '审核与自动化',
  'legacy-config': '完整配置',
  backup: '数据与备份',
  about: '关于与下载',
  extensions: '扩展',
})

const SECTION_LABELS = Object.freeze({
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

const LEGACY_ENTRY_LABELS = Object.freeze({
  overview: '概览',
  summary: '设置总览',
  personalize: '个性化',
  her: '人格',
  talk: '聊天',
  profile: '资料',
  mood: '心情',
  awake: '主动搭话',
  autotelic: '自驱引擎（实验）',
  memory: '记忆',
  people: '人物',
  express: '语音',
  stickers: '图库',
  memes: '用词',
  'ch-post': '发帖',
  groupchat: '群聊策略',
  groupadmin: '群管',
  'ch-home': '频道总览',
  'ch-policy': '频道策略',
  'ch-api': '频道接口',
  'ch-diag': '频道排障',
  'ch-channels': '频道',
  'ch-message': '消息',
  'ch-content': '内容',
  'ch-member': '成员',
  caps: '权限',
  security: '安全防护',
  model: '模型',
  deps: '功能包',
  ext: '已安装',
  'ext-market': '市场',
  'ext-api': '接口',
  account: '账号与数据迁移',
  review: '发送前审核',
  commands: '指令管理',
  'plugin-filters': '插件过滤',
  subscriptions: '订阅中心',
  db: '日记数据库',
  config: '设置',
  backup: '备份',
  about: '关于',
  connect: '接入',
  'bot-self': 'QQ 接口调试',
  setup: '接入向导',
  chats: '会话',
  sim: '模拟测试',
  logs: '排障',
  context: '上下文',
  mcp: 'MCP 服务',
})

function legacyEntryLabel(entry) {
  return LEGACY_ENTRY_LABELS[entry.id] || PAGE_LABELS[entry.page] || entry.page
}

export const SETTINGS_PAGES = Object.freeze(
  PRODUCT_PAGES.settings.map((id) => Object.freeze({
    id,
    label: PAGE_LABELS[id] || id,
  })),
)

export function legacyEntriesForPage(page) {
  return Object.entries(PRODUCT_LEGACY_TAB_MAP)
    .filter(([, target]) => target.section === 'settings' && target.page === page)
    .map(([id, target]) => Object.freeze({ id, ...target }))
}

export function createSettingsPanel(React, uiDeps = {}) {
  const ui = uiDeps.Page ? uiDeps : createUi(React)
  const MemorySyncPanel = createMemorySyncPanel(React, ui)
  const Maintenance = createMaintenancePanel(React, ui)
  const BackgroundPanel = createBackgroundPanel(React, ui)
  const {
    Page,
    Section,
    Status,
    Button,
    Search,
    Notice,
    Tabs,
    Empty,
  } = ui
  const h = React.createElement

  function LoginItem({ bridge }) {
    const [state, setState] = React.useState(bridge ? 'loading' : 'unsupported')
    const [saving, setSaving] = React.useState(false)
    const [error, setError] = React.useState('')
    const request = React.useRef(0)
    const writing = React.useRef(false)

    const sync = React.useCallback(async (enabled) => {
      if (writing.current) return
      const id = ++request.current
      const write = typeof enabled === 'boolean'
      writing.current = write
      if (write) setSaving(true)
      try {
        if (!bridge) { setState('unsupported'); return }
        const next = write ? await bridge.set(enabled) : await bridge.get()
        if (id !== request.current) return
        if (!['on', 'off', 'blocked', 'conflict', 'unsupported'].includes(next)) {
          throw new Error('Unknown login item state')
        }
        setState(next)
        setError(write && next !== (enabled ? 'on' : 'off') && (next === 'on' || next === 'off')
          ? '更改未生效，已显示 Windows 中的实际状态。请检查系统权限后重试。' : '')
      } catch {
        if (id !== request.current) return
        setState('unknown')
        setError(write ? '无法确认更改是否生效，请重新读取启动状态。' : '无法读取 Windows 启动状态，请重试。')
      } finally {
        if (id === request.current) {
          writing.current = false
          setSaving(false)
        }
      }
    }, [bridge])

    React.useEffect(() => {
      const refresh = () => void sync()
      refresh()
      if (bridge) window.addEventListener('focus', refresh)
      return () => {
        request.current++
        writing.current = false
        if (bridge) window.removeEventListener('focus', refresh)
      }
    }, [bridge, sync])

    if (state === 'unsupported') return null
    const on = state === 'on'
    const details = {
      loading: '正在读取 Windows 启动状态…',
      blocked: 'Windows 已禁用此启动项。可在「设置 → 应用 → 启动」中重新启用 Roost Desktop。',
      conflict: '检测到其他启动配置。请在 Windows「设置 → 应用 → 启动」中检查 Roost Desktop。',
    }
    return h('div', { className: 'rpp-surface rpp-card rpp-login-item' },
      h('div', null,
        h('h3', null, '开机自启动'),
        h('div', { className: 'rpp-note', 'aria-live': 'polite' },
          error || details[state] || '登录 Windows 后在系统托盘运行，不弹出主窗口。')),
      (on || state === 'off') && h('button', {
        type: 'button', role: 'switch', className: 'rpp-login-toggle', 'data-testid': 'roost-login-item',
        'aria-label': '开机自启动', 'aria-checked': on, 'aria-disabled': saving, 'aria-busy': saving,
        onClick: () => void sync(!on),
      }, saving ? '保存中' : on ? '已开启' : '已关闭', h('span', { 'aria-hidden': true })),
      state === 'blocked' && h(Button, { busy: saving, onClick: () => void sync(false) }, '移除启动项'),
      state === 'unknown' && h(Button, { onClick: () => void sync() }, '重新读取'))
  }

  function LegacyCapabilityIndex({ navigate }) {
    const [filter, setFilter] = React.useState('')
    const [expanded, setExpanded] = React.useState(false)
    const inputRef = React.useRef(null)
    React.useEffect(() => {
      const input = inputRef.current
      if (!input) return
      const doc = input.ownerDocument
      const focusSearch = event => {
        if (event.defaultPrevented || event.isComposing || event.repeat || !event.ctrlKey
          || event.altKey || event.shiftKey || event.metaKey || event.key?.toLowerCase() !== 'k') return
        if (input.checkVisibility?.() === false || input.closest('[hidden], [inert], [aria-hidden="true"]')
          || doc.querySelector('dialog[open], [role="dialog"][aria-modal="true"], .roost-scroll-body.is-locked')) return
        if (event.target !== input && (event.target?.isContentEditable
          || event.target?.closest?.('input, textarea, select, [role="textbox"]'))) return
        event.preventDefault()
        input.scrollIntoView?.({ block: 'nearest' })
        input.focus({ preventScroll: true })
        input.select()
      }
      doc.addEventListener('keydown', focusSearch)
      return () => doc.removeEventListener('keydown', focusSearch)
    }, [])
    const changeFilter = value => {
      setFilter(value)
      setExpanded(false)
    }
    const terms = filter.trim().toLowerCase().split(/\s+/).filter(Boolean)
    let count = 0
    const targets = { ...PRODUCT_LEGACY_TAB_MAP, mcp: { section: 'plugins', page: 'mcp' } }
    const groups = Object.entries(targets).reduce((result, [id, target]) => {
      const section = target.section || 'settings'
      const entry = { id, ...target }
      const keywords = id === 'personalize' ? '桌面背景 背景图 主题 壁纸库 动态 视频 wallpaper engine 轮播 预设 配色 玻璃 字体 字号 模糊 视差' : ''
      const label = [SECTION_LABELS[section], PAGE_LABELS[entry.page], legacyEntryLabel(entry), id, keywords].join(' ').toLowerCase()
      if (!terms.every(term => label.includes(term))) return result
      count++
      if (!result[section]) result[section] = []
      result[section].push(entry)
      return result
    }, {})
    const cards = Object.entries(groups).map(([section, entries]) => {
      const buttons = entries.map((entry) => h(Button, {
        key: entry.id,
        onClick: () => navigate?.({
          section: entry.section,
          page: entry.page,
          tab: entry.tab,
          subHint: entry.subHint,
        }),
      }, legacyEntryLabel(entry)))
      return h('div', {
        className: 'rpp-surface rpp-card rpp-stack',
        key: section,
      },
        h('div', { className: 'rpp-row-between' },
          h('h3', null, SECTION_LABELS[section] || section),
          h(Status, { tone: 'info' }, `${entries.length} 个入口`)),
        h('div', { className: 'rpp-row' }, buttons))
    })
    const searching = terms.length > 0
    return h('div', { className: 'rpp-settings-lookup', role: 'search', 'aria-label': '设置与功能' },
      h('div', { className: 'rpp-settings-searchbar' },
        h(Search, {
          label: '搜索功能入口', placeholder: '搜索设置与功能，例如审核、备份、MCP',
          inputRef, shortcut: 'Control+k', value: filter, onChange: changeFilter, count,
        }),
        !searching && h(Button, { icon: 'home', 'aria-expanded': expanded, onClick: () => setExpanded(!expanded) },
          expanded ? '收起入口' : '全部功能入口')),
      h('div', { hidden: !searching && !expanded },
        count ? h('div', { className: 'rpp-grid' }, cards)
          : h(Empty, { title: '没有匹配的入口' }, h(Button, { onClick: () => {
            changeFilter('')
            inputRef.current?.focus()
          } }, '清空搜索'))))
  }

  function SettingsPanel({ panelId, section, route, navigate, services, legacy }) {
    const page = PRODUCT_PAGES.settings.includes(route?.page)
      ? route.page
      : PRODUCT_PAGES.settings[0]
    const [appearance, setAppearance] = React.useState(page === 'appearance')
    const [opening, setOpening] = React.useState(false)
    const [modelError, setModelError] = React.useState(false)
    const inlineRef = React.useRef(null)
    const reveal = React.useRef(false)
    const focusAppearance = () => {
      inlineRef.current?.scrollIntoView?.({ block: 'start' })
      inlineRef.current?.focus?.({ preventScroll: true })
    }
    React.useEffect(() => { setAppearance(page === 'appearance') }, [page])
    React.useEffect(() => {
      if (appearance && reveal.current) {
        reveal.current = false
        focusAppearance()
      }
    }, [appearance])
    const revealAppearance = () => {
      if (appearance) focusAppearance()
      else { reveal.current = true; setAppearance(true) }
    }
    const collapseAppearance = () => {
      const tab = inlineRef.current?.previousElementSibling?.querySelector('[role=tab][aria-selected=true]')
      setAppearance(false)
      tab?.focus()
    }
    const entries = legacyEntriesForPage(page)
    const requestedTab = String(route?.tab || '')
    const selectedEntry = entries.find(item => item.tab === requestedTab && item.subHint === route?.subHint)
      || entries.find(item => item.tab === requestedTab) || entries[0] || null
    const openPage = (nextPage) => {
      if (nextPage === 'appearance') {
        setAppearance(true)
        return
      }
      if (nextPage === 'overview' && (page === 'overview' || page === 'appearance')) {
        setAppearance(false)
        return
      }
      const nextEntries = legacyEntriesForPage(nextPage)
      navigate?.({
        section: 'settings',
        page: nextPage,
        tab: nextEntries[0]?.tab || '',
        subHint: '',
        scope: route?.scope,
      })
    }
    const openModelSettings = async () => {
      const bridge = services?.navigation?.openModelSettings
      if (opening) return
      setModelError(false)
      if (typeof bridge !== 'function') { setModelError(true); return }
      setOpening(true)
      try {
        const result = await bridge(services?.navigationAdapters)
        if (result === false || result?.ok === false || (result?.kind && result.kind !== 'ok')) setModelError(true)
      } catch { setModelError(true) }
      finally { setOpening(false) }
    }
    const problem = modelError && h(Notice, { tone: 'warn', title: '暂时无法打开模型设置' }, '请从系统设置进入模型页。')

    if (page !== 'overview' && page !== 'appearance' && (selectedEntry || page === 'extensions')) {
      if (typeof legacy?.LegacyPage !== 'function') {
        return h(Page, {
          title: PAGE_LABELS[page] || page,
          description: '此设置页暂时无法打开。',
          actions: h(Button, { onClick: () => openPage('overview') }, '返回设置概览'),
        },
          h(Empty, { title: '设置页未加载' },
            '请返回设置概览，或从诊断页查看桌面组件状态。'))
      }
      const legacyTab = selectedEntry?.tab || route?.tab || (page === 'extensions' ? 'ext' : '')
      return h(Page, {
        title: PAGE_LABELS[page] || page,
        icon: 'settings',
        description: selectedEntry ? legacyEntryLabel(selectedEntry) : '管理本地扩展',
        actions: h(React.Fragment, null,
          h(Button, { icon: 'back', onClick: () => openPage('overview') }, '返回设置概览'),
          page === 'advanced'
            ? h(Button, { icon: 'models', busy: opening, onClick: openModelSettings }, '供应商与凭据设置')
            : null),
      },
        problem,
        entries.length > 1 && h(Tabs, {
          label: PAGE_LABELS[page],
          items: entries.map(item => ({ id: item.id, label: legacyEntryLabel(item) })),
          value: selectedEntry?.id,
          onChange: id => navigate?.({ ...PRODUCT_LEGACY_TAB_MAP[id], scope: route?.scope }),
        }),
        h('div', { className: 'rpp-settings-legacy' },
          h(legacy.LegacyPage, {
            tab: legacyTab,
            subHint: selectedEntry?.subHint || route?.subHint,
            embedded: true,
            navigate,
            title: '',
          })))
    }

    return h(Page, {
      title: '设置',
      icon: 'settings',
      description: '管理外观、消息审核、扩展和本地数据。',
      actions: h(Button, { icon: 'models', busy: opening, onClick: openModelSettings }, '模型设置'),
    },
      h(LegacyCapabilityIndex, { navigate: target => target.page === 'appearance'
        ? revealAppearance() : navigate?.(target) }),
      problem,
      h(Tabs, {
        items: SETTINGS_PAGES,
        value: appearance ? 'appearance' : 'overview',
        onChange: openPage,
        label: '设置页内导航',
      }),
      appearance && h('div', {
        ref: inlineRef, className: 'rpp-settings-legacy rpp-appearance',
        role: 'tabpanel', tabIndex: -1, 'aria-label': PAGE_LABELS.appearance,
      },
        h('div', { className: 'rpp-row-between' },
          h('h3', null, PAGE_LABELS.appearance),
          h(Button, { variant: 'quiet', onClick: collapseAppearance }, '收起')),
        services?.desktopTheme && h(BackgroundPanel, { theme: services.desktopTheme }),
        typeof legacy?.LegacyPage === 'function'
          ? services?.desktopTheme
            ? h('details', { className: 'rpp-bg-more rpp-surface' },
              h('summary', null, '更多设置 · 旧版面板与菜单'),
              h(legacy.LegacyPage, { tab: 'personalize', embedded: true, navigate }))
            : h(legacy.LegacyPage, { tab: 'personalize', embedded: true, navigate })
          : h(Notice, { tone: 'warn', title: '外观设置暂时无法加载' }, '请重新打开设置。')),
      h('div', { className: 'rpp-settings-quick' },
        h(MemorySyncPanel, { api: services?.api }),
        h(LoginItem, { bridge: services?.desktopLoginItem }),
        h(Maintenance, { api: services?.api })),
      h(Section, {
        title: '按类别浏览',
      },
        h('div', { className: 'rpp-grid-3 rpp-catalog' },
          SETTINGS_PAGES.filter((item) => item.id !== 'overview').map((item) => {
            const itemEntries = legacyEntriesForPage(item.id)
            return h('article', { className: 'rpp-surface rpp-card rpp-stack', key: item.id },
              h('div', { className: 'rpp-row-between' },
                h('h3', null, item.label),
                h(Status, { tone: itemEntries.length ? 'info' : 'unknown' },
                  itemEntries.length ? `${itemEntries.length} 个入口` : '动态扩展入口')),
              h('div', { className: 'rpp-note' },
                itemEntries.map(legacyEntryLabel).join('、') || '安装扩展后可在此进入'),
              h(Button, { variant: 'quiet', trailingIcon: 'arrow', 'aria-label': `打开${item.label}`,
                onClick: item.id === 'appearance' ? revealAppearance : () => openPage(item.id) }, '打开'))
          }))))
  }

  return {
    SettingsPanel,
    LegacyCapabilityIndex,
  }
}
