import { createUi, messageOf, outcomeOf, payloadOf } from './ui.js'
import { createConnectionPanels, createQqService } from './connection-panels.js'
import { createReconnectButton, createRetryCountdown } from './qq-reconnect.js'

export const CONNECTION_PAGES = Object.freeze([
  Object.freeze({ id: 'overview', label: '连接概览' }),
  Object.freeze({ id: 'registration', label: '账号注册' }),
  Object.freeze({ id: 'pairing', label: '直连与主人' }),
  Object.freeze({ id: 'management', label: '服务与管理' }),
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
  } = ui
  const h = React.createElement
  const ReconnectButton = createReconnectButton(React, Button)
  const RetryCountdown = createRetryCountdown(React)
  const panels = createConnectionPanels(React, ui)

  function LifecycleControls({ services }) {
    const [snapshot, setSnapshot] = React.useState({ value: null, status: 'loading', checkedAt: 0, error: '' })
    const [busy, setBusy] = React.useState('')
    const [result, setResult] = React.useState(null)
    const generation = React.useRef(0)
    const changing = React.useRef(false)

    const load = React.useCallback(async () => {
      const current = ++generation.current
      setSnapshot(previous => ({ ...previous, status: 'loading' }))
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
      if (changing.current) return
      if (typeof services?.api?.post !== 'function') {
        setResult({ tone: 'bad', label: '暂时无法启动或停止服务' })
        return
      }
      changing.current = true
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
        changing.current = false
        setBusy('')
      }
    }

    const service = snapshot.value?.service
    const running = service?.running === true
    const installed = service?.installed === true
    const stale = snapshot.status === 'stale' || service?.stale
    return h('div', { className: 'rpp-stack' },
      h(StatusCard, {
        title: '机器人服务',
        compact: true,
        icon: 'service',
        status: {
          tone: stale ? 'stale' : running ? 'good' : installed ? 'warn' : 'unknown',
          label: stale
            ? '状态已过期'
            : running ? '运行中' : installed ? '已停止' : service ? '服务不可用' : '暂未读取',
        },
        source: service?.source || '桌面服务状态',
        checkedAt: snapshot.checkedAt,
        action: h(Button, { icon: 'refresh', onClick: load, disabled: Boolean(busy), busy: snapshot.status === 'loading' }, '重新读取'),
      },
        h(KeyValue, {
          rows: [

            ['服务运行', service?.running === true ? '是' : service?.running === false ? '否' : '暂未读取'],
            ['监听端口', service?.port ? String(service.port) : '暂未读取'],
            ['错误', service?.reason || snapshot.error || '无'],
          ],
        })),
      h('div', { className: 'rpp-row' },
        h(Button, {
          variant: 'primary',
          busy: busy === 'start',
          disabled: Boolean(busy) || snapshot.status === 'loading',
          onClick: () => run('start', '/setup/start'),
        }, '启动服务'),
        h(Button, {
          variant: 'danger',
          busy: busy === 'stop',
          disabled: Boolean(busy) || snapshot.status === 'loading',
          onClick: () => run('stop', '/setup/stop'),
        }, '停止服务')),
      result
        ? h(Notice, { tone: result.tone, title: result.label },
            result.message || (result.value ? '请核对上方的服务状态。' : ''))
        : null)
  }

  function RegistrationPanel({ services, onPair, onManage }) {
    const { api, requestScope, dirtyForms } = services
    const service = React.useMemo(() => createQqService(api, 'connections:registration'), [api])
    const [view, setView] = React.useState({ phase: 'reading' })
    const generation = React.useRef(0)
    const accountKey = 'connections:registration:account'

    // Open the page read-only. A default bot without an AppID ships with
    // Roost, so the mere presence of a 'main' entry does not imply setup.
    const inspect = React.useCallback(async ({ savedId = '', start = false, restartMissing = false, silent = false } = {}) => {
      const current = ++generation.current
      const cancelled = () => current !== generation.current
      const show = (phase, extra) => {
        if (!cancelled()) setView({ phase, savedId, ...extra })
      }
      if (!silent) show(savedId ? 'checking' : 'reading')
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
      if (!silent) show('checking')
      let result = 'unavailable'
      const attempts = !silent && (savedId || start) ? 5 : 1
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
        const instance = { suffix: /^\d{5,}$/.test(expected) ? expected.slice(-4) : '', port: state.value.port }
        if (bot.online === true || (bot.online == null && bot.state === 'online')) return show('online', instance)
        if (bot.takenOver) return show('takenOver', instance)
        if (bot.quotaWaiting || bot.retrying) return show(bot.quotaWaiting ? 'quotaWaiting' : 'retrying',
          { ...instance, nextRetryAt: bot.nextRetryAt })
        if (attempt === attempts - 1) return show(bot.state === 'starting' ? 'connecting' : 'offline', instance)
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
    React.useEffect(() => {
      if (!['retrying', 'quotaWaiting', 'connecting'].includes(phase)) return
      let timer
      const schedule = () => {
        window.clearTimeout(timer)
        if (document.hidden) return
        const left = Number.isSafeInteger(view.nextRetryAt) ? view.nextRetryAt - Date.now() : 0
        const delay = left > 0 ? Math.min(left + 500, 30000) : 4000
        timer = window.setTimeout(() => inspect({ savedId, silent: true }), delay)
      }
      schedule()
      document.addEventListener('visibilitychange', schedule)
      return () => {
        window.clearTimeout(timer)
        document.removeEventListener('visibilitychange', schedule)
      }
    }, [phase, view, savedId, inspect])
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
      uninstalled: ['未找到内置服务', '请重新安装 Roost Desktop 后再接入机器人。'],
      unavailable: ['暂时无法确认机器人状态', '请检查 Roost 服务是否正常，再重新检查。'],
      stopped: ['Roost 服务未运行', '本机已保存机器人凭证。启动服务后会自动检查在线状态。'],
      startFailed: ['暂时无法确认服务已启动', '凭证已保存。请先重新检查服务状态，无需重复提交。'],
      restart: ['需要重启 Roost', '新凭证可能尚未生效。请前往服务管理，停止再启动 Roost 后返回这里。'],
      mismatch: ['服务尚未加载当前机器人', '请在服务管理中重启 Roost，再检查账号状态。'],
      offline: ['机器人暂未在线', '连接 QQ 可能需要一点时间。稍后重新检查，若仍离线，请核对网络和机器人凭证。'],
      connecting: ['正在连接 QQ', '连接后会自动更新在线状态。'],
      retrying: ['自动重连中', '网络恢复后会自动连接，也可立即重试。'],
      takenOver: ['其他设备已接管', '点击“重新连接”即可在本机接收消息，另一台设备会下线。'],
      quotaWaiting: ['连接次数已用完', 'QQ 恢复连接额度后会自动重试。'],
      online: ['QQ 机器人已在线', '可以继续配置直连，主人可稍后绑定。请在 QQ 里发送一条消息验证实际收发。'],
    }[phase]
    const pending = ['reading', 'starting', 'checking'].includes(phase)
    const online = phase === 'online'
    const canChange = online || ['offline', 'retrying', 'takenOver', 'quotaWaiting', 'stopped', 'mismatch'].includes(phase)
    return h('div', { className: 'rpp-surface rpp-card rpp-stack' },
      h('div', { role: 'status', className: 'rpp-stack' },
        h('div', { className: 'rpp-card-title' },
          h('strong', null, pending && h('span', { className: 'rpp-spinner' }), title),
          (savedId || online || phase === 'offline') && h(Status, { tone: 'good' }, '凭证已保存')),
        h('div', { className: 'rpp-registration-copy' }, detail),
        view.suffix && h('span', { className: 'rpp-note', 'data-testid': 'qq-instance' },
          `main · 尾号 ${view.suffix}`, view.port ? ` · 服务端口 ${view.port}` : '')),
      Boolean(view.nextRetryAt) && h(RetryCountdown, { nextRetryAt: view.nextRetryAt }),
      !pending && h('div', { className: 'rpp-row' },
        online && h(Button, { variant: 'primary', trailingIcon: 'arrow', onClick: onPair }, '前往直连与主人'),
        ['offline', 'takenOver', 'retrying'].includes(phase) && h(ReconnectButton, {
          api, retrying: phase === 'retrying', refresh: () => inspect({ savedId, start: true }),
        }),
        phase === 'stopped' && h(Button, {
          variant: 'primary', onClick: () => inspect({ savedId, start: true }),
        }, '启动并检查'),
        phase !== 'stopped' && phase !== 'restart' && h(Button, {
          variant: online || ['uninstalled', 'offline', 'takenOver', 'retrying'].includes(phase) ? 'secondary' : 'primary',
          icon: 'refresh', onClick: () => inspect({ savedId }),
        }, '重新检查'),
        !online && h(Button, {
          variant: ['restart', 'uninstalled'].includes(phase) ? 'primary' : 'secondary', onClick: onManage,
        }, '前往服务管理'),
        canChange && h(Button, {
          variant: 'quiet', onClick: () => {
            generation.current++
            setView({ phase: 'form', stopped: phase === 'stopped', replacing: true })
          },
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
            description: '主人可以稍后绑定。直连自测只检查订阅，实际收发请在 QQ 中验证。',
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
              title: '机器人服务',
              description: '启动或停止服务，管理机器人身份和高级功能。',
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
                    '请先启动机器人服务，再从诊断页查看详细信息。')))
          : h('div', { className: 'rpp-stack' },
              h(Section, {
                index: '01',
                title: '账号与直连状态',
                description: 'QQ 在线并接通直连后，电脑才能接收消息。',
              },
                h('div', { className: 'rpp-grid' },
                  h(panels.AccountStatus, {
                    api: services?.api,
                    requestScope: services?.requestScope,
                  }),
                  h('article', { className: 'rpp-card rpp-surface' },
                    h('h3', null, '接入机器人'),
                    h('p', { className: 'rpp-note' },
                      '扫码或填写已有凭证。机器人在线后配置直连，主人可稍后绑定。'),
                    h('div', { className: 'rpp-row' },
                      h(Button, { variant: 'primary', onClick: () => setPage('registration') }, '接入 QQ 机器人'),
                      h(Button, { onClick: () => setPage('pairing') }, '配置直连')))
                )),
              h(Section, {
                index: '02',
                title: '主人与配对',
              },
                h(panels.PairOwnerPanel, {
                  api: services?.api,
                  requestScope: services?.requestScope,
                  dirtyForms: services?.dirtyForms,
                  onManage: () => setPage('management'),
                })),
              h(Section, {
                index: '03',
                title: '服务启停',
              },
                h(LifecycleControls, { services })))

    return h(Page, {
      title: '连接',
      icon: 'connections',
      description: '管理 QQ 官方机器人、本机直连和服务。',
      actions: !['overview', 'registration'].includes(page) && h(Button, {
        onClick: () => setPage('registration'),
      }, '接入机器人'),
    },
      h(Tabs, {
        items: CONNECTION_PAGES,
        value: page,
        onChange: setPage,
        label: '连接页内导航',
      }),
      h('div', { style: { marginTop: 18 } }, body))
  }

  return {
    ConnectionPanel,
    LifecycleControls,
    panels,
  }
}

