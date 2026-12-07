import { createUi, formatterDate, messageOf, outcomeOf, payloadOf } from './ui.js'
import { createConnectionPanels } from './connection-panels.js'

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
          index: '01',
          title: '真实账号注册',
          description: '选择宿主提供的接入方式；扫码或手动录入的凭据都会保存到现有机器人配置。',
        },
        h(panels.RegistrationFlow, {
          api: services?.api,
          requestScope: services?.requestScope,
          dirtyForms: services?.dirtyForms,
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
                      '先注册机器人凭据，再检查账号在线；然后绑定主人并配置直连。'),
                    h('div', { className: 'rpp-row' },
                      h(Button, { variant: 'primary', onClick: () => setPage('registration') }, '注册账号'),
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
      description: '管理 QQ 账号、主人、直连和桌面服务生命周期。注册成功、账号在线、协议自测与真实消息发送是四种独立状态。',
      actions: h(Button, {
        variant: page === 'registration' ? 'primary' : 'secondary',
        onClick: () => setPage('registration'),
      }, '注册 / 重新接入'),
    },
      h(Tabs, {
        items: CONNECTION_PAGES,
        value: page,
        onChange: setPage,
        label: '连接页内导航',
      }),
      h('div', { style: { marginTop: 14 } }, body),
      h('div', { className: 'rpp-footer-note' },
        `页面刷新于 ${formatDate(Date.now())}。每张状态卡片分别显示来源和自己的检查时间。`))
  }

  return {
    ConnectionPanel,
    LifecycleControls,
    panels,
  }
}

