import { createUi, messageOf, outcomeOf } from './ui.js'
import { createModelPanel } from './model-panel.js'
import { createMcpPanel } from './mcp-panel.js'

export function createCoreViews(React, uiDeps = {}) {
  const ui = uiDeps.Page ? uiDeps : createUi(React)
  const { Page, Button, Notice, Empty } = ui
  const h = React.createElement
  const model = createModelPanel(React, ui)
  const McpPanel = createMcpPanel(React, ui)

  function ModelsPanel({ panelId, section, services, route }) {
    const [openState, setOpenState] = React.useState(null)
    const openDshSettings = async () => {
      const open = services?.navigation?.openModelSettings
      if (typeof open !== 'function') {
        setOpenState({
          tone: 'bad',
          title: '暂时无法打开 DSH 模型设置',
          message: '请从 DSH 的系统设置进入“模型”。',
        })
        return
      }
      setOpenState({ tone: 'info', title: '正在打开 DSH 模型设置', message: '' })
      try {
        const result = await open(services?.navigationAdapters)
        if (result === false || (result && typeof result === 'object' && outcomeOf(result).kind !== 'ok')) {
          setOpenState({
            tone: 'bad',
            title: '没有打开 DSH 模型设置',
            message: messageOf(result, '请从 DSH 的系统设置进入“模型”。'),
          })
          return
        }
        setOpenState({ tone: 'good', title: '已打开 DSH 模型设置', message: '' })
      } catch (error) {
        setOpenState({
          tone: 'bad',
          title: '没有打开 DSH 模型设置',
          message: String(error?.message || error),
        })
      }
    }

    return h(Page, {
      title: '模型',
      icon: 'models',
      description: '选择回复模型和思考强度，也可以按用途或会话单独设置。',
      actions: h(Button, {
        icon: 'settings', busy: openState?.tone === 'info',
        onClick: openDshSettings,
      }, '供应商与凭据设置'),
    },
      openState
        ? h(Notice, { tone: openState.tone, title: openState.title }, openState.message || '')
        : null,
      h(model.ModelSelectionPanel, {
        api: services?.api,
        requestScope: services?.requestScope,
        services,
      }))
  }

  function SessionsPanel({ panelId, section, route, navigate, services, legacy }) {
    const [bridge, setBridge] = React.useState(null)

    const openSessions = async () => {
      const open = services?.navigation?.openSessions
      if (typeof open !== 'function') {
        setBridge({ tone: 'bad', label: '当前无法打开 DSH 会话' })
        return
      }
      setBridge({ tone: 'info', label: '正在打开 DSH 会话' })
      try {
        const result = await open()
        if (result === false || (result && typeof result === 'object' && outcomeOf(result).kind !== 'ok')) {
          setBridge({
            tone: 'bad',
            label: '没有打开 DSH 会话',
            message: messageOf(result, '会话入口返回失败'),
          })
          return
        }
        setBridge({ tone: 'good', label: '已请求打开 DSH 会话' })
      } catch (error) {
        setBridge({
          tone: 'bad',
          label: '没有打开 DSH 会话',
          message: String(error?.message || error),
        })
      }
    }

    if (route?.tab === 'chats') {
      const LegacyPage = legacy?.LegacyPage
      return h(Page, {
        title: 'QQ 与 DSH 会话映射',
        icon: 'sessions',
        description: '解除映射后，下一条 QQ 消息会开启新会话。已有记录会保留。',
        actions: h(Button, { icon: 'back', busy: bridge?.tone === 'info', onClick: openSessions }, '回到 DSH 当前会话'),
      },
        h('div', { className: 'rpp-session-frame rpp-stack' },
            bridge && h(Notice, { tone: bridge.tone, title: bridge.label }, bridge.message || ''),
            route?.scope?.id && h('div', { className: 'rpp-note' },
              '来自 QQ 会话 ' + route.scope.id + '。下方显示全部映射，尚未切换当前会话。'),
            typeof LegacyPage === 'function'
              ? h(LegacyPage, {
                  tab: 'chats',
                  subHint: route?.subHint,
                  embedded: true,
                  navigate,
                  title: '',
                })
              : h(Empty, { title: '会话映射管理暂不可用' }, '请检查 Roost 服务状态。')))
    }

    const renderSessions = services?.sessionHost?.renderSessions
    const rendered = typeof renderSessions === 'function'
      ? renderSessions({ route, navigate })
      : null

    if (rendered !== null && rendered !== undefined && rendered !== false) {
      return h('div', { className: 'rpp-root', 'data-roost-product': 'true' },
        h('div', { className: 'rpp-shell' },
          h('main', { className: 'rpp-main', tabIndex: -1 },
            h('div', { className: 'rpp-content' }, rendered))))
    }

    return h(Page, {
      title: '会话',
      icon: 'sessions',
      description: '继续当前会话，或查看 QQ 消息对应的会话。',
      actions: h(Button, { variant: 'primary', busy: bridge?.tone === 'info', onClick: openSessions }, '回到 DSH 会话'),
    },
      bridge && h(Notice, { tone: bridge.tone, title: bridge.label }, bridge.message || ''),
      h('div', { className: 'rpp-surface rpp-card rpp-row-between' },
        h('div', null,
          h('h3', null, 'QQ 与 DSH 会话映射'),
          h('div', { className: 'rpp-note' }, route?.scope?.id
            ? '目标会话 ' + route.scope.id : '查看机器人会话和上下文的对应关系。')),
        h(Button, { trailingIcon: 'next', onClick: () => navigate?.({
          section: 'sessions', page: 'conversation', tab: 'chats', scope: route?.scope,
        }) }, '查看映射')))
  }

  function PluginsPanel({ legacy, navigate, services, route } = {}) {
    if (route?.page === 'mcp') return h(McpPanel, { services, navigate })
    const DesktopRoostPanel = legacy?.DesktopRoostPanel

    const renderPluginPage = (body, { authRequired, refresh, openExternal } = {}) => h(Page, {
      title: '插件管理',
      icon: 'plugins',
      description: authRequired ? '需要登录' : null,
      actions: h(React.Fragment, null,
        h('div', { className: 'rpp-plugin-tools', role: 'group', 'aria-label': '管理插件' },
          h(Button, { variant: 'quiet', onClick: () => navigate?.({ section: 'settings', page: 'automation', tab: 'plugin-filters' }) }, '插件过滤'),
          h(Button, { variant: 'quiet', onClick: () => navigate?.({ section: 'settings', page: 'automation', tab: 'commands' }) }, '指令管理'),
          h(Button, { 'data-testid': 'mcp-open', onClick: () => navigate?.({ section: 'plugins', page: 'mcp' }) }, 'MCP 服务'),
          h(Button, { variant: 'primary', onClick: () => navigate?.({ section: 'settings', page: 'advanced', tab: 'ext-market' }) }, '扩展市场')),
        (refresh || openExternal) && h('div', { className: 'rpp-plugin-tools', role: 'group', 'aria-label': '页面操作' },
          refresh ? h(Button, { icon: 'refresh', onClick: refresh }, '刷新') : null,
          openExternal ? h(Button, { trailingIcon: 'external', onClick: openExternal }, '在浏览器打开') : null)),
    },
      h('div', { className: 'roost-root', 'data-roost-native-frame': 'plugins' }, body))

    return typeof DesktopRoostPanel === 'function'
      ? h(DesktopRoostPanel, { initialTab: 'plugins', renderPluginPage })
      : renderPluginPage(h(Empty, { title: '插件管理暂不可用' },
          '请在连接页确认机器人服务正在运行。'))
  }

  return {
    ModelsPanel,
    SessionsPanel,
    PluginsPanel,
  }
}

