import { createUi, formatterDate, messageOf, outcomeOf, payloadOf } from './ui.js'
import { createConnectionPanels, createQqService } from './connection-panels.js'
import { createReconnectButton } from './qq-reconnect.js'

export const CONNECTION_PAGES = Object.freeze([
  Object.freeze({ id: 'overview', label: '连接概览' }),
  Object.freeze({ id: 'registration', label: '账号注册' }),
  Object.freeze({ id: 'pairing', label: '直连与主人' }),
  Object.freeze({ id: 'management', label: '生命周期与管理' }),
])

export function createConnectionView(React, uiDeps = {}) {
  const ui = uiDeps.Page ? uiDeps : createUi(React)
  const {
    Page,
    Section,
    Status,
    StatusCard,
    Button,
    Notice,
    Tabs,
    KeyValue,
    Empty,
    formatterDate: formatDate,
  } = ui
  const h = React.createElement
  const ReconnectButton = createReconnectButton(React, Button)
  const panels = createConnectionPanels(React, ui)

  function LifecycleControls({ services }) {
    const [snapshot, setSnapshot] = React.useState({ value: null, status: 'loading', checkedAt: 0, error: '' })
    const [busy, setBusy] = React.useState('')
    const [result, setResult] = React.useState(null)
    const generation = React.useRef(0)

    const load = React.useCallback(async () => {
      const current = ++generation.current
      try {
        const value = await services?.desktopStatus?.read({ key: 'connections:lifecycle-status' })
        if (current !== generation.current) return
        setSnapshot({
          value,
          status: 'ready',
          checkedAt: Number(value?.checkedAt) || Date.now(),
          error: '',
        })
      } catch (error) {
        if (current !== generation.current) return
        setSnapshot((previous) => ({
          value: previous.value,
          status: previous.value ? 'stale' : 'error',
          checkedAt: previous.checkedAt,
          error: String(error?.message || error),
        }))
      }
    }, [services])

    React.useEffect(() => {
      void load()
      return () => {
        generation.current += 1
      }
    }, [load])

    const run = async (action, path) => {
      if (typeof services?.api?.post !== 'function') {
        setResult({ tone: 'bad', label: '暂时无法启动或停止服务' })
        return
      }
      setBusy(action)
      setResult({ tone: 'info', label: `${action === 'start' ? '启动' : '停止'}请求中` })
      try {
        const outcome = await services.api.post(path, {}, {
          write: true,
          key: `connections:lifecycle:${action}`,
          timeoutMs: 30000,
        })
        if (outcomeOf(outcome).kind !== 'ok') {
          const uncertain = outcome.mayHaveCommitted === true || outcome.code === 'timeout'
          setResult({
            tone: 'bad',
            label: uncertain ? '结果待确认' : '操作失败',
            message: `${messageOf(outcome, '生命周期操作失败')}`
              + (uncertain ? '。不自动重放，请重新读取状态核对。' : ''),
          })
          return
        }
        setResult({
          tone: 'good',
          label: action === 'start' ? '启动请求已完成' : '停止请求已完成',
          value: payloadOf(outcome),
        })
        await load()
      } catch (error) {
        setResult({ tone: 'bad', label: '结果待确认', message: String(error?.message || error) })
      } finally {
        setBusy('')
      }
    }

    const service = snapshot.value?.service
    const running = service?.running === true
    const installed = service?.installed === true
    return h('div', { className: 'rpp-stack' },
      h(StatusCard, {
        title: '桌面服务生命周期',
        status: {
          tone: snapshot.status === 'stale' ? 'stale' : running ? 'good' : installed ? 'warn' : 'unknown',
          label: snapshot.status === 'stale'
            ? '状态已过期'
            : running ? '运行中' : installed ? '已安装，未运行' : service ? '未确认是否安装' : '暂未读取',
        },
        source: service?.source || '桌面服务状态',
        checkedAt: snapshot.checkedAt,
        action: h(Button, { onClick: load }, '重新读取'),
      },
        h(KeyValue, {
          rows: [
            ['服务安装', service?.installed === true ? '是' : service?.installed === false ? '否' : '暂未读取'],
            ['服务运行', service?.running === true ? '是' : service?.running === false ? '否' : '暂未读取'],
            ['监听端口', service?.port ? String(service.port) : '暂未读取'],
            ['错误', service?.reason || snapshot.error || '无已读取错误'],
          ],
        })),
      h('div', { className: 'rpp-row' },
        h(Button, {
          variant: 'primary',
          busy: busy === 'start',
          onClick: () => run('start', '/setup/start'),
        }, '启动服务'),
        h(Button, {
          variant: 'danger',
          busy: busy === 'stop',
          onClick: () => run('stop', '/setup/stop'),
        }, '停止服务')),
      result
        ? h(Notice, { tone: result.tone, title: result.label },
            result.message || (result.value ? '已完成；请以重新读取的状态为准。' : '操作结果已记录。'))
        : null,
      h('div', { className: 'rpp-note' },
        '启动或停止后请以重新读取的状态为准；结果超时会保留“待确认”，不会自动重试。'))
  }

  function RegistrationPanel({ services, onPair, onManage }) {
    const { api, requestScope, dirtyForms } = services
    const service = React.useMemo(() => createQqService(api, 'connections:registration'), [api])
    const [view, setView] = React.useState({ phase: 'reading' })
    const generation = React.useRef(0)
    const accountKey = 'connections:registration:account'

    // Open the page read-only. A default bot without an AppID ships with
    // Roost, so the mere presence of a 'main' entry does not imply setup.
    const inspect = React.useCallback(async ({ savedId = '', start = false, restartMissing = false } = {}) => {
      const current = ++generation.current
      const cancelled = () => current !== generation.current
      const show = (phase, extra) => {
        if (!cancelled()) setView({ phase, savedId, ...extra })
      }
      show(savedId ? 'checking' : 'reading')
      let state = await service.read()
      if (cancelled()) return
      if (state.kind === 'stopped' && start) {
        show('starting')
        state = (await service.startAndCheck(cancelled)).readback
        if (cancelled()) return
      }
      if (state.kind === 'uninstalled') return show('uninstalled')
      if (state.kind !== 'running' && state.kind !== 'stopped') return show('unavailable')
      const bots = state.value.bots
      const main = Array.isArray(bots) && bots.find(bot => bot?.id === 'main')
      const expected = savedId || String(main?.appId || '').trim()
      const stopped = state.kind === 'stopped'
      if (!expected) return show('form', { stopped })
      if (stopped) return show(start ? 'startFailed' : 'stopped')
      // A still-running process may be serving the previous credentials.
      if (restartMissing) return show('restart')
      show('checking')
      let result = 'unavailable'
      const attempts = savedId || start ? 5 : 1
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (attempt) await new Promise(resolve => setTimeout(resolve, 1200))
        if (cancelled()) return
        let value
        try {
          value = payloadOf(await api.get('/account/bots', { key: accountKey, timeoutMs: 4000 }))
        } catch {}
        if (cancelled()) return
        if (!Array.isArray(value?.bots) || value.stale || value.ok === false) {
          result = 'unavailable'
          continue
        }
        const bot = value.bots.find(item => item?.id === 'main')
        if (String(bot?.appId || '').trim() !== expected) {
          result = 'mismatch'
          continue
        }
        if (bot.online === true || (bot.online == null && bot.state === 'online')) return show('online')
        result = bot.takenOver ? 'takenOver' : bot.quotaWaiting ? 'quotaWaiting' : 'offline'
        if (result !== 'offline') break
      }
      show(result)
    }, [api, service])

    React.useEffect(() => {
      void inspect()
      return () => {
        generation.current++
        requestScope?.cancel?.(service.readKey)
        requestScope?.cancel?.(accountKey)
      }
    }, [inspect, service, requestScope])

    const { phase, savedId } = view
    if (phase === 'form') {
      return h(panels.RegistrationFlow, {
        api, requestScope, dirtyForms, service, onManage,
        stopped: view.stopped, replacing: view.replacing,
        onCancel: view.replacing ? () => inspect() : null,
        onSaved: (result, appId, startAfterSave) => inspect({
          savedId: appId,
          start: startAfterSave && result.restarted === false,
          restartMissing: !startAfterSave && result.restarted === false,
        }),
      })
    }

    const [title, detail] = {
      reading: ['正在检查本机配置', '已有机器人可以直接继续。'],
      starting: ['正在启动 Roost', '启动后会自动检查机器人是否在线。'],
      checking: [savedId ? '正在连接 QQ' : '正在检查机器人是否在线', '请稍候，无需重复接入。'],
      uninstalled: ['尚未安装 Roost', '请先在服务管理中确认安装情况，再回来接入机器人。'],
      unavailable: ['暂时无法确认机器人状态', '请检查 Roost 服务是否正常，再重新检查。'],
      stopped: ['Roost 服务未运行', '本机已保存机器人凭证。启动服务后会自动检查在线状态。'],
      startFailed: ['暂时无法确认服务已启动', '凭证已保存。请先重新检查服务状态，无需重复提交。'],
      restart: ['需要重启 Roost', '新凭证可能尚未生效。请前往服务管理，停止再启动 Roost 后返回这里。'],
      mismatch: ['服务尚未加载当前机器人', '请在服务管理中重启 Roost，再检查账号状态。'],
      offline: ['机器人暂未在线', '连接 QQ 可能需要一点时间。稍后重新检查，若仍离线，请核对网络和机器人凭证。'],
      takenOver: ['其他设备已接管', '点击“重新连接”即可在本机接收消息，另一台设备会下线。'],
      quotaWaiting: ['今日连接次数已用完', 'QQ 恢复连接额度后会自动重试。'],
      online: ['QQ 机器人已在线', '可以继续配置直连，主人可稍后绑定。请在 QQ 里发送一条消息验证实际收发。'],
    }[phase]
    const pending = ['reading', 'starting', 'checking'].includes(phase)
    const online = phase === 'online'
    const canChange = online || ['offline', 'takenOver', 'quotaWaiting', 'stopped', 'mismatch'].includes(phase)
    return h('div', { className: 'rpp-surface rpp-card rpp-stack' },
      h('div', { role: 'status', className: 'rpp-stack' },
        h('div', { className: 'rpp-card-title' },
          h('strong', null, pending && h('span', { className: 'rpp-spinner' }), title),
          (savedId || online || phase === 'offline') && h(Status, { tone: 'good' }, '凭证已保存')),
        h('div', { className: 'rpp-registration-copy' }, detail)),
      !pending && h('div', { className: 'rpp-row' },
        online && h(Button, { variant: 'primary', trailingIcon: 'arrow', onClick: onPair }, '前往直连与主人'),
        ['offline', 'takenOver'].includes(phase) && h(ReconnectButton, {
          api, refresh: () => inspect({ savedId, start: true }),
        }),
        phase === 'stopped' && h(Button, {
          variant: 'primary', onClick: () => inspect({ savedId, start: true }),
        }, '启动并检查'),
        phase !== 'stopped' && phase !== 'restart' && h(Button, {
          variant: online || ['uninstalled', 'offline', 'takenOver'].includes(phase) ? 'secondary' : 'primary',
          icon: 'refresh', onClick: () => inspect({ savedId }),
        }, '重新检查'),
        !online && h(Button, {
          variant: ['restart', 'uninstalled'].includes(phase) ? 'primary' : 'secondary', onClick: onManage,
        }, '前往服务管理'),
        canChange && h(Button, {
          variant: 'quiet', onClick: () => setView({ phase: 'form', stopped: phase === 'stopped', replacing: true }),
        }, '更换机器人凭证')))
  }

  function ConnectionPanel({ panelId, section, route, navigate, services, legacy }) {
    const page = CONNECTION_PAGES.some((item) => item.id === route?.page)
      ? route.page
      : 'overview'
    const setPage = (nextPage) => navigate?.({
      section: 'connections',
      page: nextPage,
      scope: route?.scope,
    })
    const body = page === 'registration'
      ? h(Section, {
          title: '接入 QQ 机器人',
          description: '这里连接的是 QQ 官方机器人，无需输入个人 QQ 密码。',
        },
        h(RegistrationPanel, {
          services,
          onPair: () => setPage('pairing'),
          onManage: () => setPage('management'),
        }))
      : page === 'pairing'
        ? h(Section, {
            index: '01',
            title: '直连配对、主人与自测',
            description: '直连配对、主人绑定和协议自测分别呈现；自测不推断 QQ 真实发送成功。',
          },
          h(panels.PairOwnerPanel, {
            api: services?.api,
            requestScope: services?.requestScope,
            dirtyForms: services?.dirtyForms,
            onManage: () => setPage('management'),
          }))
        : page === 'management'
          ? h(Section, {
              index: '01',
              title: '高级机器人与生命周期',
              description: '管理服务启停、机器人身份和高级能力；复杂机器人功能沿用现有设置页。',
            },
            h('div', { className: 'rpp-stack' },
              h(LifecycleControls, { services }),
              typeof legacy?.LegacyPage === 'function'
                ? h(legacy.LegacyPage, {
                    tab: route?.tab || 'bot-self',
                    subHint: route?.subHint,
                    embedded: true,
                    navigate,
                    title: '高级机器人管理',
                  })
                : h(Empty, { title: '高级机器人管理暂时不可用' },
                    '请先确认桌面服务已安装并运行，再从诊断页检查设置组件。')))
          : h('div', { className: 'rpp-stack' },
              h(Section, {
                index: '01',
                title: '账号与直连状态',
                description: 'QQ 账号、Roost 直连和主人绑定来自独立来源。',
              },
                h('div', { className: 'rpp-grid' },
                  h(panels.AccountStatus, {
                    api: services?.api,
                    requestScope: services?.requestScope,
                  }),
                  h('article', { className: 'rpp-card rpp-surface' },
                    h('h3', null, '接下来做什么'),
                    h('p', { className: 'rpp-note' },
                      '扫码创建机器人，或用已有凭证接入。机器人在线后即可配置直连，主人可稍后绑定。'),
                    h('div', { className: 'rpp-row' },
                      h(Button, { variant: 'primary', onClick: () => setPage('registration') }, '接入 QQ 机器人'),
                      h(Button, { onClick: () => setPage('pairing') }, '配置直连')))
                )),
              h(Section, {
                index: '02',
                title: '主人与配对',
                description: '绑定与检测分开执行。',
              },
                h(panels.PairOwnerPanel, {
                  api: services?.api,
                  requestScope: services?.requestScope,
                  dirtyForms: services?.dirtyForms,
                  onManage: () => setPage('management'),
                })),
              h(Section, {
                index: '03',
                title: '服务生命周期',
                description: '只在用户点击后启动或停止服务。',
              },
                h(LifecycleControls, { services })))

    return h(Page, {
      title: '连接',
      description: '接入 QQ 机器人，配置直连和主人，管理 Roost 服务。',
      actions: page !== 'registration' && h(Button, {
        onClick: () => setPage('registration'),
      }, '接入机器人'),
    },
      h(Tabs, {
        items: CONNECTION_PAGES,
        value: page,
        onChange: setPage,
        label: '连接页内导航',
      }),
      h('div', { style: { marginTop: 14 } }, body),
      page !== 'registration' && h('div', { className: 'rpp-footer-note' },
        `页面刷新于 ${formatDate(Date.now())}。每张状态卡片分别显示来源和自己的检查时间。`))
  }

  return {
    ConnectionPanel,
    LifecycleControls,
    panels,
  }
}

