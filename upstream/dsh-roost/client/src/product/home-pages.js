import { createUi, messageOf, outcomeOf, payloadOf } from './ui.js'
import { createConnectionPanels } from './connection-panels.js'
import { createModelPanel } from './model-panel.js'

export const WIZARD_STEPS = Object.freeze([
  Object.freeze({ id: 'environment', label: '环境确认', summary: '读取桌面服务、安装与运行状态' }),
  Object.freeze({ id: 'model', label: '模型', summary: '配置 DSH 供应商、Roost 选择和思考强度' }),
  Object.freeze({ id: 'qq', label: 'QQ 账号', summary: '扫码或录入机器人凭证并确认在线状态' }),
  Object.freeze({ id: 'directLink', label: '直连与主人', summary: '建立直连、绑定主人并分别检测' }),
  Object.freeze({ id: 'permissions', label: '响应与权限', summary: '确认响应、主动发言、工具与发送授权' }),
  Object.freeze({ id: 'completion', label: '完成确认', summary: '复核保存、检测与跳过状态' }),
])

const STEP_IDS = new Set(WIZARD_STEPS.map((step) => step.id))
const WIZARD_CHECK_SOURCES = Object.freeze({
  environment: '桌面服务与账号状态',
  model: 'Roost 与 DSH 模型设置',
  qq: 'QQ 账号在线状态',
  directLink: '直连配对与主人状态',
  permissions: 'Roost 响应与权限配置',
  completion: '向导完成摘要',
})
const SENSITIVE_TARGET_KEY = /token|secret|password|passphrase|credential|authorization|cookie|private[_-]?key|openid|raw|content/i
const WIZARD_QQ_SETUP_KEYS = Object.freeze({
  read: 'wizard:qq-gate:setup-read',
  start: 'wizard:qq-gate:setup-start',
})
const WIZARD_QQ_START_TIMEOUT_MS = 30_000
const WIZARD_QQ_READBACK_ATTEMPTS = 6
const WIZARD_QQ_READBACK_DELAY_MS = 250
const WIZARD_QQ_INFLIGHT = new WeakMap()

function qqStartState(api) {
  if (!api || (typeof api !== 'object' && typeof api !== 'function')) return null
  let state = WIZARD_QQ_INFLIGHT.get(api)
  if (!state) {
    state = { inFlight: null }
    WIZARD_QQ_INFLIGHT.set(api, state)
  }
  return state
}

function qqSetupState(result) {
  const outcome = outcomeOf(result)
  if (outcome.kind !== 'ok') {
    return {
      kind: outcome.kind === 'cancelled' ? 'cancelled' : 'unavailable',
      message: messageOf(result, '无法读取 Roost 服务状态'),
      outcome,
    }
  }
  const value = payloadOf(result)
  if (!value || typeof value !== 'object') {
    return { kind: 'unknown', message: '没有读到可识别的 Roost 服务状态', outcome }
  }
  if (value.running === true) return { kind: 'running', value, outcome }
  if (value.installed === false) return { kind: 'uninstalled', value, outcome }
  if (value.running === false) return { kind: 'stopped', value, outcome }
  return {
    kind: 'unknown',
    message: '没有读到明确的服务运行状态',
    value,
    outcome,
  }
}

function stableTargetValue(value, depth = 0) {
  if (value === null || value === undefined) return null
  if (depth > 4) return null
  if (typeof value === 'string') return value.slice(0, 240)
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return value
  if (Array.isArray(value)) {
    return value.slice(0, 40).map((item) => stableTargetValue(item, depth + 1))
  }
  if (typeof value !== 'object') return null
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => !SENSITIVE_TARGET_KEY.test(key))
      .sort()
      .slice(0, 40)
      .map((key) => [key, stableTargetValue(value[key], depth + 1)]),
  )
}

export async function wizardTargetFingerprint(value) {
  const canonical = JSON.stringify(stableTargetValue(value))
  if (!globalThis.crypto?.subtle?.digest) {
    throw new Error('当前环境无法生成检查目标指纹')
  }
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonical),
  )
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

export function emptyWizardProgress(now = Date.now()) {
  const step = () => ({
    status: 'pending',
    checkedAt: 0,
    targetFingerprint: '',
    saved: false,
    savedAt: 0,
    skipped: false,
    check: {
      status: 'pending',
      checkedAt: 0,
      targetFingerprint: '',
    },
  })
  return {
    schemaVersion: 1,
    currentStep: 'environment',
    steps: Object.fromEntries(WIZARD_STEPS.map((item) => [item.id, step()])),
    completed: false,
    skipped: false,
    checkedAt: 0,
  }
}

export function normalizeWizardProgress(value, now = Date.now()) {
  const source = value && typeof value === 'object' ? value : {}
  const statuses = new Set(['pending', 'saved', 'checked', 'passed', 'failed', 'skipped'])
  const sourceSteps = source.steps && typeof source.steps === 'object' ? source.steps : {}
  return {
    schemaVersion: 1,
    currentStep: STEP_IDS.has(String(source.currentStep)) ? source.currentStep : 'environment',
    steps: Object.fromEntries(WIZARD_STEPS.map((step) => {
      const item = sourceSteps[step.id] && typeof sourceSteps[step.id] === 'object'
        ? sourceSteps[step.id]
        : {}
      const checked = item.check && typeof item.check === 'object' ? item.check : {}
      const legacyCheckedStatus = ['checked', 'passed', 'failed'].includes(item.status)
        ? item.status
        : 'pending'
      const saved = item.saved === true
        || ['saved', 'checked', 'passed', 'failed'].includes(item.status)
      const skipped = item.skipped === true || item.status === 'skipped'
      return [step.id, {
        status: statuses.has(item.status)
          ? item.status
          : skipped ? 'skipped' : saved ? 'saved' : 'pending',
        checkedAt: Number(item.checkedAt) || 0,
        targetFingerprint: typeof item.targetFingerprint === 'string'
          ? item.targetFingerprint.slice(0, 180)
          : '',
        saved,
        savedAt: Number(item.savedAt) || (saved ? Number(item.checkedAt) || 0 : 0),
        skipped,
        check: {
          status: ['pending', 'checked', 'passed', 'failed'].includes(checked.status)
            ? checked.status
            : legacyCheckedStatus,
          checkedAt: Number(checked.checkedAt) || (legacyCheckedStatus !== 'pending'
            ? Number(item.checkedAt) || 0
            : 0),
          targetFingerprint: typeof checked.targetFingerprint === 'string'
            ? checked.targetFingerprint.slice(0, 180)
            : legacyCheckedStatus !== 'pending' && typeof item.targetFingerprint === 'string'
              ? item.targetFingerprint.slice(0, 180)
              : '',
        },
      }]
    })),
    completed: source.completed === true,
    skipped: source.skipped === true,
    checkedAt: Number(source.checkedAt) || 0,
  }
}

export function updateWizardProgress(progress, stepId, action, details = {}, now = Date.now()) {
  const current = normalizeWizardProgress(progress, now)
  if (!STEP_IDS.has(stepId)) return current
  const steps = { ...current.steps }
  const previous = steps[stepId] || {
    status: 'pending',
    checkedAt: 0,
    targetFingerprint: '',
    saved: false,
    savedAt: 0,
    skipped: false,
    check: { status: 'pending', checkedAt: 0, targetFingerprint: '' },
  }
  if (action === 'saved') {
    steps[stepId] = {
      ...previous,
      saved: true,
      savedAt: now,
      skipped: false,
      status: previous.check?.status === 'failed'
        ? 'failed'
        : previous.check?.status === 'passed'
          ? 'passed'
          : 'saved',
    }
  } else if (action === 'checked') {
    const checkStatus = details.checked === false ? 'failed' : 'passed'
    steps[stepId] = {
      ...previous,
      status: checkStatus,
      checkedAt: now,
      targetFingerprint: String(details.targetFingerprint || '').slice(0, 180),
      check: {
        status: checkStatus,
        checkedAt: now,
        targetFingerprint: String(details.targetFingerprint || '').slice(0, 180),
      },
    }
  } else if (action === 'skipped') {
    steps[stepId] = {
      ...previous,
      status: 'skipped',
      saved: false,
      savedAt: 0,
      skipped: true,
    }
  } else if (action === 'reopened') {
    steps[stepId] = {
      status: 'pending',
      checkedAt: 0,
      targetFingerprint: '',
      saved: false,
      savedAt: 0,
      skipped: false,
      check: { status: 'pending', checkedAt: 0, targetFingerprint: '' },
    }
  }
  const completed = WIZARD_STEPS.every((step) => steps[step.id]?.saved === true)
  const skipped = WIZARD_STEPS.some((step) => steps[step.id]?.skipped === true)
  const checkedAt = Math.max(
    Number(current.checkedAt) || 0,
    ...WIZARD_STEPS.map((step) => Math.max(
      Number(steps[step.id]?.checkedAt) || 0,
      Number(steps[step.id]?.check?.checkedAt) || 0,
    )),
  )
  return {
    ...current,
    currentStep: STEP_IDS.has(String(details.currentStep))
      ? details.currentStep
      : current.currentStep,
    steps,
    completed,
    skipped,
    checkedAt,
  }
}

function statusTone(part) {
  if (!part || part.stale || part.state === 'stale') return 'stale'
  if (['ready', 'online', 'configured', 'enabled'].includes(part.state)) return 'good'
  if (['checking', 'loading'].includes(part.state)) return 'info'
  if (['error', 'unconfigured'].includes(part.state)) return 'bad'
  if (['offline', 'stopped', 'disabled', 'partial'].includes(part.state)) return 'warn'
  return 'unknown'
}

function statusLabel(part, labels = {}) {
  if (!part) return '暂未读取'
  const label = labels[part.state] || {
    ready: '可用',
    online: '在线',
    offline: '离线',
    stopped: '已停止',
    unavailable: '暂不可用',
    configured: '已配置',
    enabled: '已开启',
    unconfigured: '未配置',
    error: '读取失败',
    disabled: '已暂停',
    checking: '检查中',
  }[part.state] || '状态暂未读取'
  return part.stale ? `已过期 · ${label}` : label
}

export function boundedRecentChats(value, limit = 6) {
  const rows = Array.isArray(value?.chats) ? value.chats : Array.isArray(value) ? value : []
  return rows
    .filter((chat) => chat && typeof chat === 'object')
    .map((chat) => ({ ...chat }))
    .sort((a, b) => (Number(b?.at) || 0) - (Number(a?.at) || 0))
    .slice(0, Math.max(0, Math.min(20, Number(limit) || 6)))
}

export function recentChatMappingRoute(chat) {
  const chatId = String(chat?.chatId || chat?.id || '')
  return {
    section: 'sessions',
    page: 'conversation',
    tab: 'chats',
    ...(chatId ? {
      scope: {
        kind: chat?.kind === 'c2g' || chat?.kind === 'group'
          ? 'group'
          : chat?.kind === 'c2c' ? 'c2c' : 'chat',
        id: chatId,
      },
    } : {}),
  }
}

export function modelStatusSummary(part) {
  return {
    tone: statusTone(part),
    label: part?.stale
      ? '已过期 · 模型配置需要重新读取'
      : part?.selection === 'explicit'
        && part?.provider
        && part?.model
        ? '已设置 Roost 默认'
        : part?.selection === 'inherited'
          && part?.provider
          && part?.model
          ? '跟随 DSH 当前模型'
          : part?.state === 'partial'
            ? '只有部分模型例外'
            : '模型配置暂未确认',
  }
}

export function createHomePages(React, uiDeps = {}) {
  const ui = uiDeps.Page ? uiDeps : createUi(React)
  const {
    Page,
    Section,
    Status,
    StatusCard,
    Button,
    Field,
    Notice,
    KeyValue,
    StepList,
    Meter,
    Empty,
    formatterDate,
  } = ui
  const h = React.createElement
  const connections = createConnectionPanels(React, ui)
  const models = createModelPanel(React, ui)

  function HomeSummaryPanel({ navigate, legacy }) {
    if (typeof legacy?.LegacyPage !== 'function') {
      return h(Page, {
        title: '设置总览',
        description: '设置总览暂时无法打开。',
        actions: h(Button, {
          onClick: () => navigate?.({ section: 'home', page: 'dashboard', tab: 'overview' }),
        }, '返回工作台'),
      },
        h(Empty, { title: '设置总览暂不可用' },
          '请先确认桌面组件已加载，或从“设置”页进入其他配置。'))
    }
    return h(Page, {
      title: '设置总览',
      description: '集中查看各项功能状态，并进入对应设置。',
      actions: h(Button, {
        onClick: () => navigate?.({ section: 'home', page: 'dashboard', tab: 'overview' }),
      }, '返回工作台'),
    },
      h(legacy.LegacyPage, {
        tab: 'summary',
        embedded: true,
        navigate,
        title: '设置总览',
      }))
  }

  function HomePanel({ services, navigate, route }) {
    const [snapshot, setSnapshot] = React.useState({
      status: 'loading',
      value: null,
      checkedAt: 0,
      error: '',
    })
    const [recentChats, setRecentChats] = React.useState({
      status: 'loading',
      value: [],
      checkedAt: 0,
      error: '',
    })
    const generation = React.useRef(0)
    const chatGeneration = React.useRef(0)

    const readStatus = React.useCallback(async () => {
      const current = ++generation.current
      setSnapshot((previous) => ({
        ...previous,
        status: previous.value ? 'stale-loading' : 'loading',
        error: '',
      }))
      try {
        if (typeof services?.desktopStatus?.read !== 'function') {
          throw new Error('暂时无法读取桌面状态')
        }
        const value = await services.desktopStatus.read({ key: 'home:desktop-status' })
        if (current !== generation.current) return
        setSnapshot({
          status: 'ready',
          value,
          checkedAt: Number(value?.checkedAt) || Date.now(),
          error: '',
        })
      } catch (error) {
        if (current !== generation.current) return
        setSnapshot((previous) => ({
          status: previous.value ? 'stale' : 'error',
          value: previous.value,
          checkedAt: previous.checkedAt,
          error: String(error?.message || error),
        }))
      }
    }, [services])

    React.useEffect(() => {
      void readStatus()
      return () => {
        generation.current += 1
      }
    }, [readStatus])

    const readRecentChats = React.useCallback(async () => {
      const current = ++chatGeneration.current
      setRecentChats((previous) => ({
        ...previous,
        status: previous.value.length ? 'stale-loading' : 'loading',
        error: '',
      }))
      try {
        if (typeof services?.api?.get !== 'function') {
          throw new Error('暂时无法读取最近会话')
        }
        const result = await services.api.get('/chats', {
          key: 'home:recent-chats-request',
          timeoutMs: 10000,
          scope: route?.scope,
        })
        if (current !== chatGeneration.current) return
        const value = payloadOf(result)
        const outcome = outcomeOf(result)
        if (outcome.kind !== 'ok') {
          setRecentChats((previous) => ({
            ...previous,
            status: previous.value.length ? 'stale' : 'error',
            error: messageOf(result, '最近会话读取失败'),
          }))
          return
        }
        setRecentChats({
          status: 'ready',
          value: boundedRecentChats(value, 6),
          checkedAt: Number(outcome.checkedAt) || Date.now(),
          error: '',
        })
      } catch (error) {
        if (current !== chatGeneration.current) return
        setRecentChats((previous) => ({
          ...previous,
          status: previous.value.length ? 'stale' : 'error',
          error: String(error?.message || error),
        }))
      }
    }, [route?.scope, services])

    React.useEffect(() => {
      void readRecentChats()
      return () => {
        chatGeneration.current += 1
        services?.requestScope?.cancel?.('home:recent-chats-request')
      }
    }, [readRecentChats, services])

    const value = snapshot.value
    const go = (section, page, extra = {}) => {
      if (typeof navigate === 'function') {
        void navigate({ section, page, ...extra })
      }
    }
    const openChatMapping = (chat) => {
      const target = recentChatMappingRoute(chat)
      go(target.section, target.page, {
        tab: target.tab,
        scope: target.scope,
      })
    }
    const wizardProgress = services?.desktopStatus?.lastOnboarding
    const checkedAtLabel = snapshot.checkedAt ? formatterDate(snapshot.checkedAt) : '尚未完成只读检查'
    const wizardSummary = wizardProgress && typeof wizardProgress === 'object'
      ? (() => {
          const progress = normalizeWizardProgress(wizardProgress)
          const saved = WIZARD_STEPS.filter((step) => progress.steps[step.id]?.saved === true).length
          const skipped = WIZARD_STEPS.filter((step) => progress.steps[step.id]?.skipped === true).length
          return `${saved} / ${WIZARD_STEPS.length} 步已保存${skipped ? `，${skipped} 步已跳过` : ''}`
        })()
      : ''

    return h(Page, {
      title: '工作台',
      description: '分源查看桌面服务、QQ 账号、直连、模型选择和响应配置。每个状态都有独立来源与检查时间；一项正常不会推断另一项可用。',
      actions: h(React.Fragment, null,
        h(Button, { busy: snapshot.status === 'loading', onClick: readStatus }, '重新检查（只读）'),
        h(Button, { variant: 'primary', onClick: () => go('home', 'wizard') }, '继续配置向导')),
    },
      snapshot.error
        ? h(Notice, { tone: snapshot.status === 'stale' ? 'warn' : 'bad', title: '部分状态未读取' },
            `${snapshot.error}。暂时无法更新的项目会标记“已过期”，并继续显示上次结果；不能据此判断成功或失败。`)
        : null,
      h(Section, {
        index: '01',
        title: '运行状态',
        description: `只读检查：${checkedAtLabel}`,
      },
        h('div', { className: 'rpp-grid' },
          h(StatusCard, {
            title: '桌面服务',
            status: {
              tone: statusTone(value?.service),
              label: statusLabel(value?.service, {
                ready: '运行中',
                stopped: '已停止',
                unavailable: '不可用',
                unknown: '状态暂未读取',
              }),
            },
            source: value?.service?.source || '桌面服务状态',
            checkedAt: value?.service?.checkedAt,
            action: h(Button, { onClick: () => go('connections', 'overview') }, '管理连接'),
          },
            h(KeyValue, {
              rows: [
                ['安装', value?.service?.installed === true ? '已安装' : value?.service?.installed === false ? '未安装' : '暂未读取'],
                ['监听', value?.service?.listening === true ? `是${value?.service?.port ? ` · 端口 ${value.service.port}` : ''}` : value?.service?.listening === false ? '否' : '暂未读取'],
                ['版本', value?.service?.version || '暂未读取'],
              ],
            })),
          h(StatusCard, {
            title: 'QQ 账号',
            status: {
              tone: statusTone(value?.qq),
              label: statusLabel(value?.qq, {
                online: '在线',
                offline: '已配置但离线',
                unconfigured: '未配置',
                unknown: '状态暂未读取',
              }),
            },
            source: value?.qq?.source || 'QQ 账号与接入状态',
            checkedAt: value?.qq?.checkedAt,
            action: h(Button, { onClick: () => go('connections', 'registration') }, '管理账号'),
          },
            h(KeyValue, {
              rows: [
                ['机器人', value?.qq ? String(value.qq.bots || 0) : '暂未读取'],
                ['主人', value?.qq ? String(value.qq.owners || 0) : '暂未读取'],
                ['在线不等于可发送', '需另做真实 QQ 收发验证'],
              ],
            })),
          h(StatusCard, {
            title: 'Roost 直连',
            status: {
              tone: statusTone(value?.directLink),
              label: statusLabel(value?.directLink, {
                ready: '已连接',
                checking: '连接中',
                offline: '未连接',
                error: '连接错误',
                unknown: '状态暂未读取',
              }),
            },
            source: value?.directLink?.source || 'Roost 直连状态',
            checkedAt: value?.directLink?.checkedAt,
            action: h(Button, { onClick: () => go('connections', 'pairing') }, '查看配对'),
          },
            h(KeyValue, {
              rows: [
                ['传输', value?.directLink?.transport || '暂未读取'],
                ['最近事件', value?.directLink?.lastAt ? formatterDate(value.directLink.lastAt) : '暂未读取'],
                ['协议自测', '不推断 QQ 消息已成功发送'],
              ],
            })),
          h(StatusCard, {
            title: '模型选择',
            status: modelStatusSummary(value?.model),
            source: value?.model?.source || 'Roost 模型选择',
            checkedAt: value?.model?.checkedAt,
            action: h(Button, { onClick: () => go('models', 'selection') }, '查看模型'),
          },
            h(KeyValue, {
              rows: [
                ['模型', value?.model?.model || '暂未读取'],
                ['思考强度', value?.model?.effort || '模型默认或暂未读取'],
                ['选择来源', value?.model?.selection === 'explicit'
                  ? 'Roost 默认'
                  : value?.model?.selection === 'inherited' ? '继承 DSH 当前模型' : '暂未确认'],
                ['凭据', value?.model?.credentials === 'configured' ? '已配置' : '未知，不由本状态确认'],
                ['最近显式测试', '未从配置状态推断'],
              ],
            })),
          h(StatusCard, {
            title: '响应配置',
            status: {
              tone: statusTone(value?.response),
              label: statusLabel(value?.response, {
                configured: '已配置',
                enabled: '已开启',
                disabled: '已暂停',
                unknown: '状态暂未读取',
              }),
            },
            source: value?.response?.source || 'Roost 响应配置',
            checkedAt: value?.response?.checkedAt,
            action: h(Button, { onClick: () => go('permissions', 'response') }, '查看权限'),
          },
            h(KeyValue, {
              rows: [
                ['响应开关', value?.response?.enabled === true ? '开启' : value?.response?.enabled === false ? '关闭' : '暂未读取'],
                ['规则', Array.isArray(value?.response?.permissionTiers) && value.response.permissionTiers.length
                  ? `已读取 ${value.response.permissionTiers.length} 类权限`
                  : value?.response?.permissionTiers ? '未配置权限分类' : '暂未读取'],
                ['主人别名', value?.response ? String(value.response.ownerAliases || 0) : '暂未读取'],
              ],
            })))),
      h(Section, {
        index: '02',
        title: '最近会话',
        description: '最多显示 6 个会话；这里不推断审批数量，也不会自动调用模型或发送消息。',
        actions: h(Button, {
          busy: recentChats.status.includes('loading'),
          onClick: readRecentChats,
        }, '重新读取'),
      },
        recentChats.error
          ? h(Notice, {
              tone: recentChats.status === 'stale' ? 'warn' : 'bad',
              title: recentChats.status === 'stale' ? '显示上次读取的会话' : '最近会话读取失败',
            }, recentChats.error)
          : null,
        recentChats.value.length
          ? h('div', { className: 'rpp-list' },
              recentChats.value.map((chat, index) => h('button', {
                key: chat?.chatId || chat?.id || index,
                type: 'button',
                className: 'rpp-list-row',
                title: '查看这个 QQ 会话与 DSH 会话的映射',
                'aria-label': `查看 ${chat?.title || chat?.chatId || chat?.id || `会话 ${index + 1}`} 的会话映射`,
                onClick: () => openChatMapping(chat),
              },
                h('div', { className: 'rpp-list-row-main' },
                  h('div', { className: 'rpp-list-row-title' }, chat?.title || chat?.name || chat?.chatId || chat?.id || `会话 ${index + 1}`),
                  h('div', { className: 'rpp-list-row-meta' },
                    `${chat?.kind === 'c2c' ? '私聊' : chat?.kind === 'c2g' || chat?.kind === 'group' ? '群聊' : '会话'}`
                    + ` · 查看会话映射`
                    + ` · 会话列表${recentChats.checkedAt ? ` · ${formatterDate(recentChats.checkedAt)}` : ''}`)))))
          : h(Empty, {
              title: recentChats.status === 'loading' ? '正在读取最近会话' : '还没有可显示的会话',
            },
              h(Button, { onClick: () => go('sessions', 'conversation', { tab: 'chats' }) }, '查看会话映射'))),
      h(Section, {
        index: '03',
        title: '下一步',
        description: '这里只提供导航；不会在进入工作台时自动调用模型、发送 QQ 消息或启动直连测试。',
      },
        h('div', { className: 'rpp-grid-3' },
          h('article', { className: 'rpp-surface rpp-card' },
            h('h3', null, '完成六步向导'),
            h('p', { className: 'rpp-note' }, '步骤保存与检测分别记录，可退出后继续。'),
            h(Button, { variant: 'primary', onClick: () => go('home', 'wizard') }, '打开向导')),
          h('article', { className: 'rpp-surface rpp-card' },
            h('h3', null, '处理异常'),
            h('p', { className: 'rpp-note' }, '按桌面服务、QQ、直连、模型、响应的来源逐项定位。'),
            h(Button, { onClick: () => go('diagnostics', 'sources') }, '打开诊断')),
          h('article', { className: 'rpp-surface rpp-card' },
            h('h3', null, '设置与高级功能'),
            h('p', { className: 'rpp-note' }, '设置页汇总原有功能、高级管理和扩展入口。'),
            h(Button, { onClick: () => go('settings', 'overview') }, '打开设置')))),
      value?.errors?.length
        ? h(Section, {
            index: '04',
            title: '状态读取提醒',
            description: '这里只显示本次只读检查返回的错误摘要，敏感内容会被隐藏。',
          },
            h('div', { className: 'rpp-surface rpp-card rpp-stack' },
              value.errors.map((item, index) => h('div', { key: index, className: 'rpp-error' }, String(item)))))
        : null,
      wizardSummary
        ? h('div', { className: 'rpp-note' }, `向导进度：${wizardSummary}`)
        : null,
      h('div', { className: 'rpp-footer-note' },
        '“暂未读取”和“已过期”分别表示还没有可用结果、或已有结果需要更新；它们都不代表成功或失败。'))
  }

  function WizardQqGate({ api, requestScope, children, onReadyChange }) {
    const [state, setState] = React.useState({
      phase: 'checking',
      tone: 'info',
      title: '正在确认 Roost 服务',
      message: '确认服务已运行后才显示注册控件；这里不会自动扫码或写入凭证。',
    })
    const generation = React.useRef(0)
    const retrying = React.useRef(false)
    const readyNotified = React.useRef(false)

    const notifyReady = React.useCallback((ready) => {
      if (readyNotified.current === ready) return
      readyNotified.current = ready
      onReadyChange?.(ready)
    }, [onReadyChange])

    React.useEffect(() => () => {
      notifyReady(false)
    }, [notifyReady])

    const readSetup = React.useCallback(async () => {
      if (typeof api?.get !== 'function') {
        return {
          kind: 'unavailable',
          message: '暂时无法读取 Roost 服务状态',
          code: 'api_unavailable',
          retryable: true,
        }
      }
      try {
        return await api.get('/setup', {
          key: WIZARD_QQ_SETUP_KEYS.read,
          timeoutMs: 10_000,
        })
      } catch (error) {
        return {
          kind: 'unavailable',
          message: `读取 Roost 服务状态失败：${String(error?.message || error)}`,
          code: 'request_failed',
          retryable: true,
        }
      }
    }, [api])

    const startSetup = React.useCallback(async () => {
      if (typeof api?.post !== 'function') {
        return {
          kind: 'unavailable',
          message: '暂时无法启动 Roost',
          code: 'api_unavailable',
          retryable: true,
        }
      }
      const shared = qqStartState(api)
      if (shared?.inFlight) return shared.inFlight
      let inFlight
      inFlight = (async () => {
        try {
          return await api.post('/setup/start', {}, {
            write: true,
            key: WIZARD_QQ_SETUP_KEYS.start,
            timeoutMs: WIZARD_QQ_START_TIMEOUT_MS,
          })
        } catch (error) {
          return {
            kind: 'unavailable',
            message: `启动 Roost 失败：${String(error?.message || error)}`,
            code: 'request_failed',
            mayHaveCommitted: true,
            retryable: false,
          }
        }
      })().finally(() => {
        if (shared?.inFlight === inFlight) shared.inFlight = null
      })
      if (shared) shared.inFlight = inFlight
      return inFlight
    }, [api])

    const waitForRunning = React.useCallback(async (current) => {
      let last = null
      for (let attempt = 0; attempt < WIZARD_QQ_READBACK_ATTEMPTS; attempt += 1) {
        if (attempt > 0) {
          await new Promise((resolve) => setTimeout(resolve, WIZARD_QQ_READBACK_DELAY_MS))
        }
        if (current !== generation.current) return { kind: 'cancelled' }
        const result = await readSetup()
        if (current !== generation.current) return { kind: 'cancelled' }
        last = qqSetupState(result)
        if (['running', 'uninstalled', 'unknown', 'cancelled'].includes(last.kind)) {
          return last
        }
      }
      return last || {
        kind: 'unknown',
        message: '再次确认后仍没有得到明确结果',
      }
    }, [readSetup])

    const runGate = React.useCallback(async () => {
      const current = ++generation.current
      notifyReady(false)
      setState({
        phase: 'checking',
        tone: 'info',
        title: '正在确认 Roost 服务',
        message: '确认服务已运行后才显示注册控件；这里不会自动扫码或写入凭证。',
      })
      try {
        const initial = qqSetupState(await readSetup())
        if (current !== generation.current || initial.kind === 'cancelled') return
        if (initial.kind === 'running') {
          notifyReady(true)
          setState({
            phase: 'ready',
            tone: 'info',
            title: 'Roost 已运行',
            message: '可以继续注册。服务正在运行不代表 QQ 账号在线，后续仍需单独检测。',
          })
          return
        }
        if (initial.kind === 'uninstalled') {
          setState({
            phase: 'failed',
            tone: 'bad',
            title: 'Roost 尚未安装',
            message: '没有找到可运行的 Roost，因此没有自动启动。请先安装 Roost，再重新检查。',
          })
          return
        }
        if (initial.kind !== 'stopped') {
          setState({
            phase: 'failed',
            tone: 'warn',
            title: '暂时无法确认 Roost 状态',
            message: `${initial.message || '没有读到明确的状态'}。没有自动启动，请重新检查。`,
          })
          return
        }

        setState({
          phase: 'starting',
          tone: 'info',
          title: '正在自动启动 Roost',
          message: '正在启动 Roost，等待服务准备就绪。启动后仍会再次确认状态。',
        })
        const started = await startSetup()
        if (current !== generation.current) return
        const readback = await waitForRunning(current)
        if (current !== generation.current || readback.kind === 'cancelled') return
        if (readback.kind === 'running') {
          notifyReady(true)
          const outcome = outcomeOf(started)
          const startMessage = outcome.kind === 'ok' ? '' : messageOf(started, '启动结果未确认')
          setState({
            phase: 'ready',
            tone: outcome.kind === 'ok' ? 'good' : 'warn',
            title: outcome.kind === 'ok' ? 'Roost 已自动启动' : 'Roost 已运行，可以继续注册',
            message: startMessage
              ? `启动结果提示：${startMessage}。再次确认后服务已经可用；现有账号离线不代表本次启动失败，仍需继续扫码接入。`
              : '再次确认后 Roost 已经可用。服务就绪不代表 QQ 账号在线，仍要完成扫码并单独检测。',
          })
          return
        }
        const startOutcome = outcomeOf(started)
        const startDetail = startOutcome.kind === 'ok'
          ? ''
          : messageOf(started, '启动结果未确认')
        setState({
          phase: 'failed',
          tone: 'bad',
          title: readback.kind === 'uninstalled' ? 'Roost 尚未安装' : 'Roost 没有确认启动',
          message: [
            startDetail,
            readback.message || '再次确认后仍未看到服务就绪',
            '重新检查会先确认当前状态，不会直接重复启动。',
          ].filter(Boolean).join('。'),
        })
      } catch (error) {
        if (current !== generation.current) return
        setState({
          phase: 'failed',
          tone: 'bad',
          title: 'Roost 没有确认启动',
          message: `${String(error?.message || error)}。请重新检查，不会自动重复启动。`,
        })
      }
    }, [notifyReady, readSetup, startSetup, waitForRunning])

    React.useEffect(() => {
      void runGate()
      return () => {
        generation.current += 1
        requestScope?.cancel?.(WIZARD_QQ_SETUP_KEYS.read)
      }
    }, [requestScope, runGate])

    const retry = () => {
      if (retrying.current) return
      retrying.current = true
      void runGate().finally(() => {
        retrying.current = false
      })
    }

    return h('div', { className: 'rpp-stack', 'data-wizard-qq-gate': state.phase },
      h(Notice, {
        tone: state.tone,
        title: state.title,
      }, state.message),
      state.phase === 'ready'
        ? children
        : state.phase === 'failed'
          ? h(Button, {
              variant: 'primary',
              onClick: retry,
            }, '重新检查并启动')
          : null)
  }

  function WizardPanel({ services, navigate, legacy }) {
    const [progress, setProgress] = React.useState(() => emptyWizardProgress())
    const [revision, setRevision] = React.useState('')
    const [loadState, setLoadState] = React.useState('loading')
    const [saveState, setSaveState] = React.useState(null)
    const [checkState, setCheckState] = React.useState({})
    const [targetFingerprints, setTargetFingerprints] = React.useState({})
    const [conflict, setConflict] = React.useState(null)
    const [error, setError] = React.useState('')
    const [modelOpenState, setModelOpenState] = React.useState(null)
    const [qqGateReady, setQqGateReady] = React.useState(false)
    const generation = React.useRef(0)

    const applyOutcomeValue = (result, fallbackProgress) => {
      const value = payloadOf(result)
      const next = normalizeWizardProgress(value?.progress || value?.onboarding || fallbackProgress)
      setProgress(next)
      setRevision(String(value?.revision ?? result?.revision ?? revision))
      return next
    }

    const readProgress = React.useCallback(async () => {
      const current = ++generation.current
      setLoadState('loading')
      setError('')
      try {
        if (typeof services?.onboarding?.read !== 'function') {
          throw new Error('暂时无法读取向导进度')
        }
        const result = await services.onboarding.read({
          key: 'wizard:onboarding-read',
          timeoutMs: 10000,
        })
        if (current !== generation.current) return
        const outcome = outcomeOf(result)
        if (outcome.kind !== 'ok') {
          setLoadState('error')
          setError(messageOf(result, '读不到向导进度'))
          return
        }
        applyOutcomeValue(result, emptyWizardProgress())
        setLoadState('ready')
      } catch (readError) {
        if (current !== generation.current) return
        setLoadState('error')
        setError(String(readError?.message || readError))
      }
    }, [revision, services])

    React.useEffect(() => {
      void readProgress()
      return () => {
        generation.current += 1
      }
    }, [])

    const persist = async (next) => {
      setSaveState({ tone: 'info', label: '保存中' })
      setError('')
      try {
        if (typeof services?.onboarding?.save !== 'function') {
          throw new Error('暂时无法保存向导进度；本步没有保存')
        }
        if (!revision) {
          throw new Error('向导进度 revision 尚未读取；请先重新读取进度')
        }
        const result = await services.onboarding.save(next, revision, {
          key: 'wizard:onboarding-save',
          timeoutMs: 10000,
          write: true,
        })
        const outcome = outcomeOf(result)
        if (outcome.kind === 'conflict') {
          setConflict(outcome)
          setSaveState({ tone: 'bad', label: '保存冲突，草稿保留' })
          setError('向导进度已在别处更新。当前草稿未丢弃；请重新读取后再确认。')
          return null
        }
        if (outcome.kind !== 'ok') {
          const uncertain = outcome.mayHaveCommitted === true || outcome.code === 'timeout'
          setSaveState({
            tone: 'bad',
            label: uncertain ? '保存结果待确认' : '保存失败',
          })
          setError(uncertain
            ? `${messageOf(result, '保存结果未确认')}。不自动重放，请重新读取进度核对。`
            : messageOf(result, '向导进度没有保存'))
          return null
        }
        applyOutcomeValue(result, next)
        setConflict(null)
        setSaveState({ tone: 'good', label: '进度已保存' })
        if (typeof services?.desktopStatus?.refresh === 'function') {
          try {
            await services.desktopStatus.refresh({
              key: `wizard:after-save:${next.currentStep}`,
            })
          } catch {
            /* Saving the wizard is authoritative; the next status read can retry the footer refresh. */
          }
        }
        return payloadOf(result)
      } catch (saveError) {
        setSaveState({ tone: 'bad', label: '保存失败' })
        setError(String(saveError?.message || saveError))
        return null
      }
    }

    const mutate = async (stepId, action, details = {}) => {
      const next = updateWizardProgress(progress, stepId, action, details)
      setProgress(next)
      await persist(next)
      return next
    }

    const markChecked = async (stepId, checked, extra = {}) => {
      const targetFingerprint = await wizardTargetFingerprint(extra.target || {})
      setCheckState((current) => ({
        ...current,
        [stepId]: {
          tone: checked ? 'good' : 'bad',
          label: checked ? '检测通过' : '检测未通过',
          checkedAt: Date.now(),
          source: extra.source || WIZARD_CHECK_SOURCES[stepId],
          targetFingerprint,
          ...extra,
        },
      }))
      setTargetFingerprints((current) => ({
        ...current,
        [stepId]: targetFingerprint,
      }))
      return mutate(stepId, 'checked', {
        checked,
        targetFingerprint,
      })
    }

    const checkEnvironment = async () => {
      setCheckState((current) => ({ ...current, environment: { tone: 'info', label: '检测中' } }))
      try {
        const value = await services.desktopStatus.read({ key: 'wizard:environment-check' })
        const ok = value?.service?.available === true || value?.service?.installed === true
        await markChecked('environment', ok, {
          source: WIZARD_CHECK_SOURCES.environment,
          target: {
            service: {
              available: value?.service?.available,
              installed: value?.service?.installed,
              running: value?.service?.running,
              listening: value?.service?.listening,
              version: value?.service?.version,
            },
            qq: {
              configured: value?.qq?.configured,
              state: value?.qq?.state,
            },
          },
        })
      } catch (checkError) {
        await markChecked('environment', false, {
          source: WIZARD_CHECK_SOURCES.environment,
          target: { error: String(checkError?.message || checkError) },
        })
      }
    }

    const checkModels = async () => {
      setCheckState((current) => ({ ...current, models: { tone: 'info', label: '检测中' } }))
      try {
        const value = await services.desktopStatus.read({ key: 'wizard:model-config-check' })
        const ok = Boolean(value?.model?.provider && value?.model?.model)
        await markChecked('model', ok, {
          source: WIZARD_CHECK_SOURCES.model,
          target: {
            provider: value?.model?.provider,
            model: value?.model?.model,
            effort: value?.model?.effort,
            selection: value?.model?.selection,
            state: value?.model?.state,
          },
        })
      } catch (checkError) {
        await markChecked('model', false, {
          source: WIZARD_CHECK_SOURCES.model,
          target: { error: String(checkError?.message || checkError) },
        })
      }
    }

    const checkQq = async () => {
      setCheckState((current) => ({ ...current, qq: { tone: 'info', label: '检测中' } }))
      const result = await services.api.get('/account/bots', {
        key: 'wizard:qq-account-check',
        timeoutMs: 10000,
      })
      const value = payloadOf(result)
      const bots = Array.isArray(value?.bots) ? value.bots : []
      const online = bots.some((bot) => bot?.online === true || bot?.state === 'online')
      await markChecked('qq', outcomeOf(result).kind === 'ok' && online, {
        source: WIZARD_CHECK_SOURCES.qq,
        target: {
          online,
          bots: bots.map((bot) => ({
            id: bot?.id,
            name: bot?.name,
            online: bot?.online,
            state: bot?.state,
          })),
        },
      })
    }

    const checkPair = async () => {
      setCheckState((current) => ({ ...current, directLink: { tone: 'info', label: '检测中' } }))
      const result = await services.api.get('/roost/pair', {
        key: 'wizard:pair-check',
        timeoutMs: 10000,
      })
      const value = payloadOf(result)
      await markChecked('directLink', outcomeOf(result).kind === 'ok' && value?.step === 'ready', {
        source: WIZARD_CHECK_SOURCES.directLink,
        target: {
          step: value?.step,
          connected: value?.connected,
          enabled: value?.self?.enabled,
          botId: value?.bot?.id,
        },
      })
    }

    const checkResponse = async () => {
      setCheckState((current) => ({ ...current, permissions: { tone: 'info', label: '检测中' } }))
      const result = await services.api.get('/config', {
        key: 'wizard:response-config-check',
        timeoutMs: 10000,
      })
      const value = payloadOf(result)
      await markChecked('permissions', outcomeOf(result).kind === 'ok' && value?.config?.permissions !== undefined, {
        source: WIZARD_CHECK_SOURCES.permissions,
        target: {
          enabled: value?.config?.enabled,
          permissions: value?.config?.permissions,
        },
      })
    }

    const requestedIndex = WIZARD_STEPS.findIndex((step) => step.id === progress.currentStep)
    const currentIndex = requestedIndex >= 0 ? requestedIndex : 0
    const currentStep = WIZARD_STEPS[currentIndex]
    const currentSaved = progress.steps[currentStep.id]?.saved === true
    React.useEffect(() => {
      let current = true
      const stepId = currentStep.id
      if (stepId === 'completion') return undefined
      void (async () => {
        try {
          let target = null
          if (['environment', 'model', 'permissions'].includes(stepId)) {
            const value = await services?.desktopStatus?.read?.({
              key: `wizard:target:${stepId}`,
            })
            if (!value) return
            target = stepId === 'environment'
              ? {
                  service: {
                    available: value.service?.available,
                    installed: value.service?.installed,
                    running: value.service?.running,
                    listening: value.service?.listening,
                    version: value.service?.version,
                  },
                  qq: {
                    configured: value.qq?.configured,
                    state: value.qq?.state,
                  },
                }
              : stepId === 'model'
                ? {
                    provider: value.model?.provider,
                    model: value.model?.model,
                    effort: value.model?.effort,
                    selection: value.model?.selection,
                    state: value.model?.state,
                  }
                : {
                    enabled: value.response?.enabled,
                    permissions: value.response?.permissionTiers,
                    ownerAliases: value.response?.ownerAliases,
                  }
          } else if (stepId === 'qq' && qqGateReady) {
            const result = await services?.api?.get?.('/account/bots', {
              key: 'wizard:target:qq',
              timeoutMs: 10000,
            })
            const value = payloadOf(result)
            if (outcomeOf(result).kind !== 'ok') return
            const bots = Array.isArray(value?.bots) ? value.bots : []
            target = {
              bots: bots.map((bot) => ({
                id: bot?.id,
                name: bot?.name,
                online: bot?.online,
                state: bot?.state,
              })),
            }
          } else if (stepId === 'directLink') {
            const result = await services?.api?.get?.('/roost/pair', {
              key: 'wizard:target:directLink',
              timeoutMs: 10000,
            })
            const value = payloadOf(result)
            if (outcomeOf(result).kind !== 'ok') return
            target = {
              step: value?.step,
              connected: value?.connected,
              enabled: value?.self?.enabled,
              botId: value?.bot?.id,
            }
          }
          if (!current || !target) return
          const fingerprint = await wizardTargetFingerprint(target)
          if (current) {
            setTargetFingerprints((previous) => ({
              ...previous,
              [stepId]: fingerprint,
            }))
          }
        } catch {
          /* A failed read must not turn an old pass into a new pass. */
        }
      })()
      return () => {
        current = false
      }
    }, [currentStep.id, qqGateReady, services])
    const currentCheckTargetChanged = Boolean(
      targetFingerprints[currentStep.id]
      && progress.steps[currentStep.id]?.check?.targetFingerprint
      && targetFingerprints[currentStep.id]
        !== progress.steps[currentStep.id].check.targetFingerprint,
    )
    const stepRows = WIZARD_STEPS.map((step, index) => {
      const item = progress.steps[step.id]
      const saved = item?.saved === true
      const skipped = item?.skipped === true
      const checkStatus = item?.check?.status || 'pending'
      const knownTarget = targetFingerprints[step.id]
      const targetChanged = Boolean(
        knownTarget
        && item?.check?.targetFingerprint
        && knownTarget !== item.check.targetFingerprint,
      )
      return {
        ...step,
        tone: targetChanged
          ? 'stale'
          : checkStatus === 'failed'
          ? 'bad'
          : checkStatus === 'passed'
            ? 'good'
            : saved ? 'info' : skipped ? 'stale' : 'unknown',
        status: targetChanged
          ? '目标已变化，需要重新检测'
          : checkStatus === 'failed'
          ? saved ? '已保存，检测失败' : '检测失败'
          : checkStatus === 'passed'
            ? saved ? '已保存，检测通过' : '检测通过'
            : saved ? '已保存' : skipped ? '已跳过' : '未完成',
      }
    })
    const goStep = (index) => {
      const nextStep = WIZARD_STEPS[index]
      if (!nextStep) return
      const next = updateWizardProgress(progress, currentStep.id, 'current', {
        currentStep: nextStep.id,
      })
      setProgress(next)
      void persist(next)
    }
    const stepProps = { services, api: services?.api, requestScope: services?.requestScope, navigate, legacy }

    return h(Page, {
      title: '配置向导',
      description: '六步的保存和检测分别记录，退出后可从上次进度继续。本向导不会自动测试模型或发送 QQ 消息。',
      actions: h(React.Fragment, null,
        h(Button, { busy: loadState === 'loading', onClick: readProgress }, '重新读取进度'),
        h(Button, { onClick: () => navigate?.({ section: 'home', page: 'dashboard' }) }, '返回工作台')),
    },
      error ? h(Notice, { tone: saveState?.tone === 'bad' ? 'bad' : 'warn', title: '向导状态需要处理' }, error) : null,
      conflict
        ? h(Notice, { tone: 'warn', title: '进度版本冲突' },
            h('div', { className: 'rpp-row' },
              h('span', null, '向导进度已在另一处更新。当前草稿仍保留，请先读取最新进度再继续。'),
              h(Button, { onClick: readProgress }, '读取最新进度并继续')))
        : null,
      h('div', { className: 'rpp-split' },
        h('div', { className: 'rpp-sticky rpp-stack' },
          h(StepList, {
            steps: stepRows,
            current: currentIndex,
            onSelect: goStep,
          }),
          h(Meter, { current: currentIndex, total: WIZARD_STEPS.length }),
          h('div', { className: 'rpp-note' },
            '保存状态与检测结果分开记录；检测失败不会清除已经保存的步骤。')),
        h('div', { className: 'rpp-stack' },
          h(Section, {
            index: String(currentIndex + 1).padStart(2, '0'),
            title: currentStep.label,
            description: currentStep.summary,
            actions: h('div', { className: 'rpp-actions' },
              h(Button, {
                variant: 'primary',
                busy: saveState?.label === '保存中',
                onClick: () => mutate(currentStep.id, 'saved', { currentStep: currentStep.id }),
              }, '保存本步完成'),
              h(Button, {
                onClick: () => mutate(currentStep.id, 'skipped', { currentStep: currentStep.id }),
              }, '暂时跳过')),
          },
            h('div', { className: 'rpp-surface rpp-card rpp-stack' },
              h('div', { className: 'rpp-row' },
                h(Status, {
                  tone: progress.steps[currentStep.id]?.saved === true
                    ? 'good'
                    : progress.steps[currentStep.id]?.skipped === true ? 'stale' : 'unknown',
                }, progress.steps[currentStep.id]?.saved === true
                  ? '保存：已完成'
                  : progress.steps[currentStep.id]?.skipped === true ? '保存：已跳过' : '保存：未完成'),
                h(Status, {
                  tone: currentCheckTargetChanged
                    ? 'stale'
                    : checkState[currentStep.id]?.tone
                    || (Number(progress.steps[currentStep.id]?.check?.checkedAt) > 0
                      ? progress.steps[currentStep.id]?.check?.status === 'failed' ? 'bad' : 'good'
                      : 'unknown'),
                }, currentCheckTargetChanged
                  ? '检测：目标已变化，需要重新检测'
                  : checkState[currentStep.id]?.label
                  || (Number(progress.steps[currentStep.id]?.check?.checkedAt) > 0
                    ? progress.steps[currentStep.id]?.check?.status === 'failed' ? '检测：失败' : '检测：通过'
                    : '检测：未执行')),
                progress.steps[currentStep.id]?.check?.checkedAt
                  ? h('span', { className: 'rpp-note' },
                      `来源：${checkState[currentStep.id]?.source || WIZARD_CHECK_SOURCES[currentStep.id]}`
                      + ` · ${formatterDate(progress.steps[currentStep.id].check.checkedAt)}`)
                  : null),
              currentStep.id === 'environment'
                ? h('div', { className: 'rpp-stack' },
                    h(KeyValue, {
                      rows: [
                        ['读取范围', '桌面服务、接入方式、模型与响应状态'],
                        ['自动行为', '只读，不启动服务、不测试模型、不发 QQ'],
                      ],
                    }),
                    h(Button, {
                      disabled: !currentSaved,
                      onClick: checkEnvironment,
                    }, currentSaved ? '检测环境（只读）' : '先保存本步再检测'))
                : null,
              currentStep.id === 'model'
                ? h('div', { className: 'rpp-stack' },
                    h('div', { className: 'rpp-row-between' },
                      h('div', null,
                        h('strong', { style: { color: 'var(--rpp-text)' } }, '供应商与凭据'),
                        h('div', { className: 'rpp-note' }, '在 DSH 模型设置中管理供应商、连接和凭据。')),
                      h(Button, {
                        onClick: async () => {
                          const open = services?.navigation?.openModelSettings
                          if (typeof open !== 'function') {
                            setModelOpenState({
                              tone: 'warn',
                              title: '暂时无法打开 DSH 模型设置',
                              message: '请从 DSH 系统设置进入“模型”。',
                            })
                            return
                          }
                          try {
                            const opened = await open(services?.navigationAdapters)
                            setModelOpenState(opened === false
                              ? {
                                  tone: 'warn',
                                  title: 'DSH 没有打开模型设置',
                                  message: '请从 DSH 系统设置进入“模型”。',
                                }
                              : { tone: 'good', title: '已打开 DSH 模型设置', message: '' })
                          } catch (openError) {
                            setModelOpenState({
                              tone: 'warn',
                              title: '没有打开 DSH 模型设置',
                              message: String(openError?.message || openError),
                            })
                          }
                        },
                      }, '打开供应商与凭据设置')),
                    modelOpenState
                      ? h(Notice, {
                          tone: modelOpenState.tone,
                          title: modelOpenState.title,
                        }, modelOpenState.message || '')
                      : null,
                    h(Notice, { tone: 'warn', title: '模型测试可能消耗额度' },
                      '下方目录读取和模型选择不会自动 ping。只有你点击“测试（可能计费）”时才会真实请求模型。'),
                    h(Button, {
                      disabled: !currentSaved,
                      onClick: checkModels,
                    }, currentSaved ? '检测已保存的模型配置（只读）' : '先保存本步再检测'),
                    h(models.ModelSelectionPanel, {
                      ...stepProps,
                      compact: true,
                      onResult: async (_savedValue, refreshedStatus) => {
                        if (!refreshedStatus?.model) return
                        const fingerprint = await wizardTargetFingerprint({
                          provider: refreshedStatus.model.provider,
                          model: refreshedStatus.model.model,
                          effort: refreshedStatus.model.effort,
                          selection: refreshedStatus.model.selection,
                          state: refreshedStatus.model.state,
                        })
                        setTargetFingerprints((current) => ({
                          ...current,
                          model: fingerprint,
                        }))
                      },
                    }))
                : null,
              currentStep.id === 'qq'
                ? h('div', { className: 'rpp-stack' },
                    h(Notice, { tone: 'info', title: '注册成功、在线、可发送是三件事' },
                      '扫码结果只写凭证；完成后仍要分别检查账号在线与真实发送目标。'),
                    h(WizardQqGate, {
                      api: services?.api,
                      requestScope: services?.requestScope,
                      onReadyChange: setQqGateReady,
                    },
                      h(connections.RegistrationFlow, {
                        api: services?.api,
                        requestScope: services?.requestScope,
                        dirtyForms: services?.dirtyForms,
                        compact: true,
                        onSaved: () => mutate('qq', 'saved', {
                          currentStep: 'qq',
                        }),
                      }),
                      h(Button, {
                        disabled: !currentSaved,
                        onClick: checkQq,
                      }, currentSaved ? '检测账号在线（只读）' : '先保存本步再检测')))
                : null,
              currentStep.id === 'directLink'
                ? h('div', { className: 'rpp-stack' },
                    h(connections.PairOwnerPanel, {
                      api: services?.api,
                      requestScope: services?.requestScope,
                      dirtyForms: services?.dirtyForms,
                      compact: true,
                    }),
                    h(Button, {
                      disabled: !currentSaved,
                      onClick: checkPair,
                    }, currentSaved ? '检测直连状态（只读）' : '先保存本步再检测'))
                : null,
              currentStep.id === 'permissions'
                ? h('div', { className: 'rpp-stack' },
                    h(Notice, { tone: 'info', title: '在权限页中编辑并保存' },
                      '响应开关、主动发言、工具权限和发送授权沿用现有设置页；向导只记录保存和检测结果。'),
                    h(Button, { onClick: () => navigate?.({
                      section: 'permissions',
                      page: 'response',
                      tab: 'awake',
                    }) }, '打开响应与权限单页'),
                    h(Button, {
                      disabled: !currentSaved,
                      onClick: checkResponse,
                    }, currentSaved ? '检测响应配置（只读）' : '先保存本步再检测'))
                : null,
              currentStep.id === 'completion'
                ? h('div', { className: 'rpp-stack' },
                    h(KeyValue, {
                      rows: WIZARD_STEPS.slice(0, -1).map((step) => [
                        step.label,
                        progress.steps[step.id]?.saved === true
                          ? '已保存完成'
                          : progress.steps[step.id]?.skipped === true
                            ? '用户跳过'
                            : Number(progress.steps[step.id]?.check?.checkedAt) > 0
                              ? '已检测但尚未保存完成'
                              : '尚未完成',
                      ]),
                    }),
                    h(Notice, { tone: 'warn', title: '完成向导不等于全功能验收' },
                      '直连自测不代表 QQ 消息成功；模型测试必须显式点击且可能计费。'))
                : null)),
          h('div', { className: 'rpp-row' },
            h(Button, {
              disabled: currentIndex === 0,
              onClick: () => goStep(currentIndex - 1),
            }, '上一步'),
            h(Button, {
              variant: 'primary',
              disabled: currentIndex === WIZARD_STEPS.length - 1,
              onClick: () => goStep(currentIndex + 1),
            }, '下一步')))))
  }

  function HomeSection(props = {}) {
    const View = props.route?.page === 'wizard'
      ? WizardPanel
      : props.route?.tab === 'summary' ? HomeSummaryPanel : HomePanel
    return h(View, props)
  }

  return {
    HomePanel,
    HomeSummaryPanel,
    WizardPanel,
    HomeSection,
    boundedRecentChats,
    recentChatMappingRoute,
    statusTone,
    statusLabel,
  }
}

