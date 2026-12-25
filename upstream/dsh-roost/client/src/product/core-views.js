import { createUi, messageOf, outcomeOf } from './ui.js'
import { createModelPanel } from './model-panel.js'

export function createCoreViews(React, uiDeps = {}) {
  const ui = uiDeps.Page ? uiDeps : createUi(React)
  const { Page, Section, Button, Notice, Empty, Status } = ui
  const h = React.createElement
  const model = createModelPanel(React, ui)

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
      description: '供应商、凭据和能力目录由 DSH 管理；这里设置 Roost 的默认模型、用途、会话例外和思考强度。',
      actions: h(Button, {
        onClick: openDshSettings,
      }, '打开 DSH 供应商设置'),
    },
      openState
        ? h(Notice, { tone: openState.tone, title: openState.title }, openState.message || '')
        : null,
      h(model.ModelSelectionPanel, {
        api: services?.api,
        requestScope: services?.requestScope,
        services,
      }),
      h('div', { className: 'rpp-footer-note' },
        '模型能力未知时，Roost 会保留已有设置。目录读取和选择不会自动探测；只有点击测试才会真实请求模型，并可能消耗额度。'))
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
        description: '查看 QQ 会话与 DSH 会话的对应关系，并可按映射解除上下文。这里不会自动切换、创建或改写 DSH 当前会话。',
        actions: h(Button, { variant: 'primary', onClick: openSessions }, '回到 DSH 当前会话'),
      },
        h(Section, {
          index: '01',
          title: '会话映射管理',
          description: route?.scope?.id
            ? `你从 QQ 会话 ${route.scope.id} 进入。映射列表显示全部记录，不会冒充选中该 DSH 会话。`
            : '查看全部 QQ 会话到 DSH 会话的映射。',
        },
          h('div', { className: 'rpp-surface rpp-card rpp-stack' },
            h(Status, { tone: 'info' }, '解除映射只会让下一条消息新建 DSH 会话'),
            typeof LegacyPage === 'function'
              ? h(LegacyPage, {
                  tab: 'chats',
                  subHint: route?.subHint,
                  embedded: true,
                  navigate,
                  title: 'QQ 与 DSH 会话映射',
                })
              : h(Empty, { title: '会话映射管理暂不可用' },
                  '请确认完整 Roost 组件已经加载。这里不会用当前 DSH 会话冒充目标映射。'))),
        h('div', { className: 'rpp-footer-note' },
          '映射管理与 DSH 当前会话是两种不同操作；返回 DSH 会话不会自动打开映射中的指定会话。'))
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
      description: '在 DSH 中查看并继续现有会话。这个页面不会自动创建会话、发送消息或调用模型。',
      actions: h(Button, { variant: 'primary', onClick: openSessions }, '回到 DSH 会话'),
    },
      h(Section, {
        index: '01',
        title: '打开现有会话',
        description: '回到 DSH 当前会话继续处理；进入这里不会切换或改写会话内容。',
      },
        h('div', { className: 'rpp-surface rpp-card rpp-stack' },
          h('div', { className: 'rpp-row' },
            h(Status, {
              tone: typeof renderSessions === 'function'
                ? 'good'
                : typeof services?.navigation?.openSessions === 'function' ? 'info' : 'unknown',
            }, typeof renderSessions === 'function'
              ? '可以在当前页面查看会话'
              : typeof services?.navigation?.openSessions === 'function' ? '可以回到 DSH 会话' : '会话入口暂不可用'),
            route?.scope?.id ? h(Status, { tone: 'info' }, `目标会话：${route.scope.id}`) : null),
          bridge
            ? h(Notice, { tone: bridge.tone, title: bridge.label }, bridge.message || '')
            : null,
          h(Button, { onClick: openSessions }, '打开原会话'),
          h('div', { className: 'rpp-note' },
            '返回原会话只是切换界面位置，不会发送消息。'))),
      h('div', { className: 'rpp-footer-note' },
        '会话内容与模型调用仍由 DSH 和你的明确操作控制。'))
  }

  function PluginsPanel({ legacy, navigate } = {}) {
    const DesktopRoostPanel = legacy?.DesktopRoostPanel

    const renderPluginPage = (body, { authRequired, refresh, openExternal } = {}) => h(Page, {
      title: '插件管理',
      description: authRequired ? '需要登录' : null,
      actions: h(React.Fragment, null,
        h(Button, { variant: 'quiet', onClick: () => navigate?.({ section: 'settings', page: 'automation', tab: 'plugin-filters' }) }, '插件过滤'),
        h(Button, { variant: 'quiet', onClick: () => navigate?.({ section: 'settings', page: 'automation', tab: 'commands' }) }, '指令管理'),
        h(Button, { variant: 'quiet', onClick: () => navigate?.({ section: 'settings', page: 'advanced', tab: 'ext-market' }) }, '扩展市场'),
        refresh ? h(Button, { icon: 'refresh', onClick: refresh }, '刷新') : null,
        openExternal ? h(Button, { onClick: openExternal }, '在浏览器打开') : null),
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

