import { createUi, messageOf, outcomeOf, payloadOf } from './ui.js'
import { glyph } from './artwork.js'
import { inspectWizardStep } from './wizard-checks.js'
import { createUpdateNotice } from './update-notice.js'
import { createConnectionPanels } from './connection-panels.js'
import { createModelPanel } from './model-panel.js'

export const WIZARD_STEPS = Object.freeze([
  Object.freeze({ id: 'environment', label: '环境确认', summary: '读取桌面服务、安装与运行状态' }),
  Object.freeze({ id: 'model', label: '模型', summary: '配置 DSH 供应商、Roost 选择和思考强度' }),
  Object.freeze({ id: 'qq', label: 'QQ 账号', summary: '扫码或录入机器人凭证并确认在线状态' }),
  Object.freeze({ id: 'directLink', label: '直连与主人', summary: '建立直连，可稍后绑定主人' }),
  Object.freeze({ id: 'permissions', label: '响应与权限', summary: '确认响应、主动发言、工具与发送授权' }),
  Object.freeze({ id: 'completion', label: '完成确认', summary: '复核保存、检测与跳过状态' }),
])

const STEP_IDS = new Set(WIZARD_STEPS.map((step) => step.id))
const WIZARD_CHECK_SOURCES = Object.freeze({
  environment: '桌面服务与账号状态',
  model: 'Roost 与 DSH 模型设置',
  qq: 'QQ 账号在线状态',
  directLink: '直连协议自测',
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
      const skipped = item.skipped === true || item.status === 'skipped'
      const saved = !skipped && (typeof item.saved === 'boolean'
        ? item.saved
        : ['saved', 'checked', 'passed', 'failed'].includes(item.status))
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
      status: 'skipped',
      saved: false,
      savedAt: 0,
      skipped: true,
      checkedAt: 0,
      targetFingerprint: '',
      check: { status: 'pending', checkedAt: 0, targetFingerprint: '' },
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
  const completed = WIZARD_STEPS.every((step) =>
    steps[step.id]?.saved === true && steps[step.id].check?.status !== 'failed')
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
  if (!part?.stale && part?.credentials === 'missing') {
    return { tone: 'warn', label: part.provider === 'deepseek-account' ? 'DeepSeek 账号未登录' : 'DeepSeek 官方 API 缺少密钥' }
  }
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

// Store only a one-shot UI preference. No account identifiers or credentials.
const OWNER_TIP_PREFERENCE = 'roost.ownerTip.v1'
let ownerTipFallback = ''
function ownerTip() {
  try { return window.localStorage.getItem(OWNER_TIP_PREFERENCE) || ownerTipFallback }
  catch { return ownerTipFallback }
}
function setOwnerTip(value) {
  ownerTipFallback = value
  try { window.localStorage.setItem(OWNER_TIP_PREFERENCE, value) } catch {}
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
  const UpdateNotice = createUpdateNotice(React)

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
    const [showOwnerTip, setShowOwnerTip] = React.useState(false)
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
    const owners = value?.qq?.owners
    React.useEffect(() => {
      if (snapshot.status !== 'ready' || value?.qq?.stale || !Number.isSafeInteger(owners)) return
      if (owners > 0) setShowOwnerTip(false)
      if (ownerTip() !== 'pending') return
      setOwnerTip('seen')
      if (owners === 0) setShowOwnerTip(true)
    }, [snapshot.status, value])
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
    const checkedAtLabel = snapshot.checkedAt ? `上次检查 · ${formatterDate(snapshot.checkedAt)}` : '等待检查结果'
    const shortcuts = [
      ['connections', 'pairing', '直连与主人', '管理配对与主人权限'],
      ['diagnostics', 'sources', '打开诊断', '查找连接问题，导出脱敏报告'],
      ['settings', 'overview', '打开设置', '管理偏好、扩展与备份'],
    ]
    return h(Page, {
      title: '工作台',
      dashboard: true,
      description: checkedAtLabel,
      actions: h(React.Fragment, null,
        h(Button, { icon: 'refresh', busy: snapshot.status.includes('loading'), onClick: readStatus, title: '只读检查，不调用模型或发送消息' }, '重新检查'),
        h(Button, { variant: 'primary', trailingIcon: 'arrow', onClick: () => go('home', 'wizard') }, '配置向导')),
    },
      showOwnerTip && h('aside', { className: 'rpp-owner-reminder rpp-row-between', role: 'status' },
        h('div', null, h('strong', null, '尚未绑定主人'), h('span', null, '稍后可在「连接 → 直连与主人」中设置。')),
        h('div', { className: 'rpp-actions' },
          h(Button, { variant: 'quiet', onClick: () => setShowOwnerTip(false) }, '知道了'),
          h(Button, { trailingIcon: 'next', onClick: () => go('connections', 'pairing') }, '去绑定'))),
      h(UpdateNotice, { updates: services?.componentUpdates, navigate }),
      snapshot.error
        ? h(Notice, { tone: snapshot.status === 'stale' ? 'warn' : 'bad', title: '部分状态未读取' },
            `${snapshot.error}。暂时无法更新的项目会标记“已过期”，并继续显示上次结果；不能据此判断成功或失败。`)
        : null,
      h('div', { className: 'rpp-dashboard-layout' },
      h(Section, {
        title: '运行状态',
        description: '只读检查，不调用模型或发送消息。',
      },
        h('div', { className: 'rpp-report-grid' },
          h(StatusCard, {
            compact: true,
            title: 'Roost 服务',
            icon: 'service',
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
            action: h(Button, { trailingIcon: 'next', onClick: () => go('connections', 'overview') }, '管理连接'),
          },
            h(KeyValue, {
              rows: [
                ['安装状态', value?.service?.installed === true ? '已安装' : value?.service?.installed === false ? '未安装' : '暂未读取'],
                ['宿主监听', value?.service?.listening === true ? (value?.service?.port ? `端口 ${value.service.port}` : '已监听') : value?.service?.listening === false ? '未监听' : '暂未读取'],
                ['内核版本', value?.service?.version || '暂未读取'],
              ],
            })),
          h(StatusCard, {
            compact: true,
            title: 'QQ 账号',
            icon: 'account',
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
            action: h(Button, { trailingIcon: 'next', onClick: () => go('connections', 'registration') }, '管理账号'),
          },
            h(KeyValue, {
              rows: [
                ['机器人', value?.qq?.bots == null ? '暂未读取' : String(value.qq.bots)],
                ['主人', value?.qq?.owners == null ? '暂未读取' : String(value.qq.owners)],
                ['消息收发', '需用真实账号验证'],
              ],
            })),
          h(StatusCard, {
            compact: true,
            title: 'Roost 直连',
            icon: 'connections',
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
            action: h(Button, { trailingIcon: 'next', onClick: () => go('connections', 'pairing') }, '查看配对'),
          },
            h(KeyValue, {
              rows: [
                ['传输', value?.directLink?.transport || '暂未读取'],
                ['最近事件', value?.directLink?.lastAt ? formatterDate(value.directLink.lastAt) : '暂未读取'],
                ['协议自测', '仅检查直连链路'],
              ],
            })),
          h(StatusCard, {
            compact: true,
            title: '模型选择',
            icon: 'models',
            status: modelStatusSummary(value?.model),
            source: value?.model?.source || 'Roost 模型选择',
            checkedAt: value?.model?.checkedAt,
            action: h(Button, { trailingIcon: 'next', onClick: () => go('models', 'selection') }, '查看模型'),
          },
            h(KeyValue, {
              rows: [
                ['模型', value?.model?.model || '暂未读取'],
                ['思考强度', value?.model?.effort || '模型默认或暂未读取'],
                ['凭据与调用', value?.model?.credentials === 'missing'
                  ? '请补充凭据或更换模型'
                  : value?.model?.credentials === 'configured' ? '凭据已配置，调用需单独测试' : '需单独测试'],
              ],
            })),
          h(StatusCard, {
            compact: true,
            title: '响应配置',
            icon: 'permissions',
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
            action: h(Button, { trailingIcon: 'next', onClick: () => go('permissions', 'response') }, '查看权限'),
          },
            h(KeyValue, {
              rows: [
                ['响应开关', value?.response?.enabled === true ? '开启' : value?.response?.enabled === false ? '关闭' : '暂未读取'],
                ['规则', Array.isArray(value?.response?.permissionTiers) && value.response.permissionTiers.length
                  ? `已读取 ${value.response.permissionTiers.length} 类权限`
                  : value?.response?.permissionTiers ? '未配置权限分类' : '暂未读取'],
                ['主人别名', value?.response?.ownerAliases == null ? '暂未读取' : String(value.response.ownerAliases)],
              ],
            })))),
      h('div', { className: 'rpp-bottom' },
      h(Section, {
        title: '最近会话',
        description: recentChats.checkedAt ? formatterDate(recentChats.checkedAt) : '最多显示 6 个',
        actions: h(Button, {
          icon: 'refresh',
          variant: 'quiet',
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
          ? h('div', { className: 'rpp-surface' },
              recentChats.value.map((chat, index) => h('button', {
                key: chat?.chatId || chat?.id || index,
                type: 'button',
                className: 'rpp-list-row',
                title: '查看这个 QQ 会话与 DSH 会话的映射',
                'aria-label': `查看 ${chat?.title || chat?.chatId || chat?.id || `会话 ${index + 1}`} 的会话映射`,
                onClick: () => openChatMapping(chat),
              },
                h('span', { className: 'rpp-chat-glyph' }, glyph(h, chat?.kind === 'c2c' ? 'account' : 'sessions', 17)),
                h('div', { className: 'rpp-list-row-main' },
                  h('div', { className: 'rpp-list-row-title' }, chat?.title || chat?.name || chat?.chatId || chat?.id || `会话 ${index + 1}`),
                  h('div', { className: 'rpp-list-row-meta' },
                    `${chat?.kind === 'c2c' ? '私聊' : chat?.kind === 'c2g' || chat?.kind === 'group' ? '群聊' : '会话'}`
                    + (chat?.at ? ' · ' + formatterDate(chat.at) : ' · 查看会话映射'))),
                glyph(h, 'next'))))
          : h(Empty, {
              icon: 'sessions',
              title: recentChats.status === 'loading' ? '正在读取最近会话' : '还没有可显示的会话',
            },
              h(Button, { onClick: () => go('sessions', 'conversation', { tab: 'chats' }) }, '查看会话映射'))),
      h(Section, {
        title: '快捷操作',
      },
        h('div', { className: 'rpp-surface rpp-shortcuts' },
          shortcuts.map(([section, page, label, hint]) => h('button', {
            type: 'button', key: page, onClick: () => go(section, page),
          }, glyph(h, section, 18),
          h('span', null, label, h('span', { className: 'rpp-note' }, hint)),
          glyph(h, 'next'))))))),
      value?.errors?.length
        ? h(Section, {
            title: '状态读取提醒',
            description: '这里只显示本次只读检查返回的错误摘要，敏感内容会被隐藏。',
          },
            h('div', { className: 'rpp-surface rpp-card rpp-stack' },
              value.errors.map((item, index) => h('div', { key: index, className: 'rpp-error' }, String(item)))))
        : null,
      h('div', { className: 'rpp-footer-note' },
        '“暂未读取”表示尚无结果。“已过期”显示上次结果，请重新检查。'))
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

  function WizardPanel({ services, navigate }) {
    const [progress, setProgress] = React.useState(() => emptyWizardProgress())
    const [revision, setRevision] = React.useState('')
    const [loadState, setLoadState] = React.useState('loading')
    const [busy, setBusy] = React.useState('')
    const [error, setError] = React.useState('')
    const [blocked, setBlocked] = React.useState(false)
    const [discard, setDiscard] = React.useState(null)
    const [qqGateReady, setQqGateReady] = React.useState(false)
    const [formBusy, setFormBusy] = React.useState(false)
    const [manualDraft, setManualDraft] = React.useState(false)
    const [observed, setObserved] = React.useState({})
    const [review, setReview] = React.useState(null)
    const inspection = React.useRef(null)
    const generation = React.useRef(0)
    const active = React.useRef(null)
    const initialEnvironment = React.useRef(false)
    const modelSaveRef = React.useRef(null)
    const credentialsRef = React.useRef(null)
    const stepId = progress.currentStep
    const currentIndex = WIZARD_STEPS.findIndex((step) => step.id === stepId)
    const step = WIZARD_STEPS[currentIndex]
    const item = progress.steps[stepId]
    const locked = Boolean(busy || formBusy || loadState !== 'ready')
    const complete = stepId === 'completion'
    const hasDraft = () => Boolean(services.dirtyForms?.hasDirty?.())

    const readProgress = async (initial = false) => {
      if (active.current) return
      const id = ++generation.current
      setLoadState('loading')
      setError('')
      setDiscard(null)
      try {
        const result = await services.onboarding.read({ key: 'wizard:onboarding-read', timeoutMs: 10000 })
        if (id !== generation.current) return
        const value = payloadOf(result)
        const data = value?.progress || value?.onboarding
        if (!STEP_IDS.has(data?.currentStep) || !data.steps || typeof data.steps !== 'object'
          || Array.isArray(data.steps) || !value.revision) throw new Error('无法确认向导进度，请重新读取。')
        const next = normalizeWizardProgress(data)
        // Resume exactly where the user left off. Returning via Back must
        // never bounce the user forward again.
        initialEnvironment.current = initial && next.currentStep === 'environment'
          && !next.steps.environment.saved && !next.steps.environment.skipped
        if (!initial && hasDraft()) next.currentStep = stepId
        setProgress(next)
        setRevision(String(value.revision))
        setObserved({})
        setBlocked(false)
        setLoadState('ready')
      } catch {
        if (id !== generation.current) return
        setLoadState('error')
        setError('未能读取向导进度，请检查桌面服务后重新读取。')
      }
    }

    React.useEffect(() => {
      void readProgress(true)
      return () => {
        generation.current++
        active.current?.abort()
        active.current = null
      }
    }, [])

    const persist = async (next, operation) => {
      if (operation.signal.aborted) return false
      setBusy('正在保存进度')
      const result = await services.onboarding.save(next, revision, {
        key: 'wizard:onboarding-save', timeoutMs: 10000, write: true, signal: operation.signal,
      })
      if (operation.signal.aborted) return false
      const outcome = outcomeOf(result)
      const value = payloadOf(result)
      const data = value?.progress || value?.onboarding
      if (outcome.kind !== 'ok' || !data?.steps?.[stepId] || !value.revision || data.currentStep !== next.currentStep) {
        const conflict = outcome.kind === 'conflict'
        const uncertain = outcome.mayHaveCommitted || outcome.code === 'timeout' || outcome.kind === 'ok'
        setBlocked(Boolean(conflict || uncertain))
        setError(conflict
          ? '向导进度已在其他窗口更改，请重新读取进度后继续。'
          : uncertain ? '保存结果待确认，请重新读取进度。不会自动重复提交。'
            : '进度未保存，请重试。已经写入的设置会保留。')
        return false
      }
      setRevision(String(value.revision))
      setProgress(normalizeWizardProgress(data))
      if (next.currentStep !== stepId) {
        setFormBusy(false)
        setManualDraft(false)
        setQqGateReady(false)
        setReview(null)
      }
      return true
    }

    // One navigation intent owns every asynchronous stage, including the
    // revisioned write. Only a confirmed response changes the active step.
    const run = async (action, index = currentIndex + 1, confirmedDiscard = false) => {
      if (active.current || loadState !== 'ready' || blocked || !revision) return
      if (action === 'visit' && (!WIZARD_STEPS[index] || index === currentIndex)) return
      if (action !== 'registered' && formBusy) return
      if ((action === 'visit' || action === 'skip') && hasDraft() && !confirmedDiscard) {
        setDiscard({ action, index })
        return
      }
      const operation = new AbortController()
      inspection.current?.abort()
      active.current = operation
      setDiscard(null)
      setBusy('正在检查')
      setError('')
      let writing = false
      let savedConfiguration = action === 'registered'
      try {
        if (confirmedDiscard) {
          const result = await services.dirtyForms.requestLeave({ action: 'discard' })
          if (outcomeOf(result).kind !== 'ok' || hasDraft()) {
            setError('尚有未保存的输入，请先处理当前表单。')
            return
          }
        }
        if (operation.signal.aborted) return
        const targetStep = WIZARD_STEPS[index]?.id || stepId
        let next = progress
        let issue = ''
        if (action === 'visit' || action === 'skip') {
          next = updateWizardProgress(progress, stepId, action === 'skip' ? 'skipped' : 'current', { currentStep: targetStep })
        } else if (complete) {
          next = updateWizardProgress(progress, stepId, 'saved')
        } else {
          if (stepId === 'model') {
            setBusy('正在保存模型')
            const result = await modelSaveRef.current?.()
            if (operation.signal.aborted) return
            if (!result?.ok) {
              setError(result?.message || '模型设置暂不可用，请稍后重试。')
              return
            }
            savedConfiguration = true
          } else if (stepId === 'qq' && action !== 'registered' && manualDraft) {
            setBusy('正在保存凭证')
            const saved = await credentialsRef.current?.()
            if (operation.signal.aborted || !saved) return
            savedConfiguration = true
          } else if (stepId === 'directLink' && hasDraft()) {
            setError('已填写主人 ID，请先确认绑定，或清空输入后继续。')
            return
          }
          if (operation.signal.aborted) return
          setBusy(stepId === 'environment' ? '正在检测环境' : '正在检查')
          let check
          try {
            check = await inspectWizardStep(services.api, stepId, { verify: true, signal: operation.signal })
          } catch {
            check = { passed: false, message: '无法读取' + step.label + '状态，请检查服务后重试。' }
          }
          if (operation.signal.aborted) return
          const fingerprint = check.target ? await wizardTargetFingerprint(check.target) : ''
          if (operation.signal.aborted) return
          setObserved(previous => ({ ...previous, [stepId]: fingerprint }))
          setReview({ stepId, passed: check.passed, message: check.message,
            target: stepId === 'permissions' || stepId === 'environment' ? check.target : undefined })
          if (check.passed || savedConfiguration) next = updateWizardProgress(next, stepId, 'saved')
          else if (item.skipped) next = updateWizardProgress(next, stepId, 'reopened')
          next = updateWizardProgress(next, stepId, 'checked', {
            checked: check.passed, targetFingerprint: fingerprint,
            currentStep: check.passed ? targetStep : stepId,
          })
          if (!check.passed) issue = check.message
        }
        writing = true
        if (!await persist(next, operation) || operation.signal.aborted) return
        if (stepId === 'directLink' && (action === 'skip' || (action === 'next' && !issue)) && !ownerTip()) {
          setOwnerTip('pending')
        }
        if (issue) setError(issue)
        if (complete && action === 'next') {
          void services.desktopStatus?.refresh?.({ key: 'wizard:finish' })?.catch?.(() => {})
          navigate?.({ section: 'home', page: 'dashboard' })
        }
      } catch {
        if (!operation.signal.aborted) {
          setBlocked(writing)
          setError(writing ? '保存结果待确认，请先重新读取进度。' : '当前步骤未完成，请检查设置后再试。')
        }
      } finally {
        if (active.current === operation) {
          active.current = null
          setBusy('')
        }
      }
    }

    React.useEffect(() => {
      if (loadState !== 'ready' || complete) return undefined
      if (initialEnvironment.current) {
        initialEnvironment.current = false
        void run('next')
        return undefined
      }
      // Back and side navigation inspect without writing or changing pages.
      if (stepId === 'qq' && !qqGateReady) return undefined
      if (!item.check?.targetFingerprint && !['permissions', 'environment', 'qq'].includes(stepId)) return undefined
      const controller = new AbortController()
      inspection.current = controller
      void (async () => {
        try {
          const result = await inspectWizardStep(services.api, stepId, { signal: controller.signal })
          const fingerprint = await wizardTargetFingerprint(result.target)
          if (controller.signal.aborted || active.current) return
          setObserved(previous => ({ ...previous, [stepId]: fingerprint }))
          setReview({ stepId, passed: result.passed, message: result.message,
            target: stepId === 'permissions' || stepId === 'environment' ? result.target : undefined })
        } catch {
          if (!controller.signal.aborted && !active.current) setReview({ stepId, unavailable: true })
        }
      })()
      return () => controller.abort()
    }, [loadState, stepId, qqGateReady, services])

    const stepRows = WIZARD_STEPS.map((entry) => {
      const record = progress.steps[entry.id]
      const fingerprint = record.check?.targetFingerprint
      const changed = fingerprint && observed[entry.id] && observed[entry.id] !== fingerprint
      if (record.skipped) return { ...entry, tone: 'stale', status: '已跳过' }
      if (changed) return { ...entry, tone: 'stale', status: '需复查' }
      if (record.check?.status === 'failed') return { ...entry, tone: 'bad', status: '待处理' }
      if (record.check?.status === 'passed' && record.saved) return { ...entry, tone: 'good', status: '已通过' }
      return { ...entry, tone: record.saved ? 'info' : 'unknown', status: record.saved ? '已保存' : '未完成' }
    })
    const currentReview = review?.stepId === stepId ? review : null
    const checkLabel = currentReview?.unavailable ? '暂时无法读取当前状态'
      : stepRows[currentIndex].status === '需复查' ? '设置已变更，继续时会重新检查'
        : item.check?.status === 'passed' ? '检测通过'
          : item.check?.status === 'failed' ? '检测未通过' : ''
    const description = {
      environment: '自动检查本机安装状态，不启动服务。',
      model: '选好模型后点下一步。只有主动测试才会请求模型并可能消耗额度。',
      qq: '自动检测账号在线状态。真实收发需要在 QQ 会话中验证。',
      directLink: '下一步只自测直连。默认跳过主人绑定，稍后可在连接页设置。',
      permissions: '确认沿用当前规则，或先打开权限页修改。向导不会自动授权。',
      completion: '查看各步结果，点击左侧步骤即可返回修改。',
    }
    const buttonLabel = complete ? '完成并返回工作台'
      : stepId === 'qq' && manualDraft ? '保存凭证并继续'
        : stepId === 'permissions' ? '确认规则并继续' : '下一步'

    return h(Page, {
      title: '配置向导',
      description: '每步自动保存并检查。退出后可从上次进度继续。',
      actions: h(Button, {
        disabled: Boolean(busy || formBusy),
        onClick: () => navigate?.({ section: 'home', page: 'dashboard' }),
      }, '返回工作台'),
    },
      h('div', { className: 'rpp-split' },
        h('div', { className: 'rpp-sticky rpp-stack' },
          h(StepList, {
            steps: stepRows, current: currentIndex, disabled: locked || blocked,
            onSelect: index => run('visit', index),
          }),
          h(Meter, { current: currentIndex, total: WIZARD_STEPS.length })),
        h('div', { className: 'rpp-stack' },
          h(Section, {
            index: String(currentIndex + 1).padStart(2, '0'),
            title: step.label, description: description[stepId],
          },
            h('div', { className: 'rpp-surface rpp-card rpp-stack' },
              loadState === 'loading' ? h('div', { role: 'status' }, '正在读取进度…') : null,
              loadState === 'error' && !revision ? null : h('div', {
                className: 'rpp-stack', inert: busy || blocked || loadState !== 'ready' ? true : undefined,
              },
                stepId === 'environment' && h(KeyValue, {
                  rows: [
                    ['检查范围', '本机 Roost 内核与安装版本'],
                    ['安装状态', currentReview?.passed ? '已安装 ' + (currentReview.target.version || '')
                      : busy || loadState === 'loading' ? '检查中…' : currentReview?.message || (item.saved ? '已确认安装' : '待确认')],
                  ],
                }),
                stepId === 'model' && h(models.ModelSelectionPanel, {
                  services, api: services.api, requestScope: services.requestScope,
                  compact: true, wizardSaveRef: modelSaveRef,
                }),
                stepId === 'qq' && h(WizardQqGate, {
                  api: services.api, requestScope: services.requestScope, onReadyChange: setQqGateReady,
                },
                  currentReview?.passed && h(Notice, { tone: 'good', title: '已有账号在线' }, '可以直接点下一步，无需重新注册。'),
                  h(connections.RegistrationFlow, {
                    api: services.api, requestScope: services.requestScope, dirtyForms: services.dirtyForms,
                    compact: true, wizardSaveRef: credentialsRef, onDraftChange: setManualDraft,
                    onBusyChange: setFormBusy, onSaved: () => run('registered'),
                  })),
                stepId === 'directLink' && h(connections.PairOwnerPanel, {
                  api: services.api, requestScope: services.requestScope, dirtyForms: services.dirtyForms,
                  compact: true, onBusyChange: setFormBusy,
                  onManage: () => navigate?.({ section: 'connections', page: 'management', tab: 'bot-self' }),
                }),
                stepId === 'permissions' && h(React.Fragment, null,
                  currentReview?.passed
                    ? h(KeyValue, { rows: [
                        ['响应', currentReview.target.enabled ? '已开启' : '已暂停'],
                        ['权限规则', Object.keys(currentReview.target.permissions).length + ' 项'],
                      ] })
                    : h('div', { className: 'rpp-note' }, currentReview?.unavailable ? '暂时无法读取当前规则' : '正在读取响应规则…'),
                  h(Button, { onClick: () => navigate?.({ section: 'permissions', page: 'response', tab: 'awake' }) }, '打开响应与权限单页')),
                complete && h(React.Fragment, null,
                  h(KeyValue, { rows: stepRows.slice(0, -1).map(row => [row.label,
                    row.status === '待处理' && progress.steps[row.id]?.saved ? '已保存，检测未通过' : row.status]) }),
                  h(Notice, { tone: 'info', title: '完成向导不等于全功能验收' },
                    '跳过的步骤可稍后补齐。模型调用和 QQ 收发需要单独验证。'))),
              !complete && (item.saved || checkLabel) ? h('div', { className: 'rpp-row' },
                item.saved && h(Status, { tone: 'good' }, '保存：已完成'),
                checkLabel && h(Status, { tone: stepRows[currentIndex].tone }, checkLabel),
                item.check?.checkedAt > 0 && h('span', { className: 'rpp-note' },
                  WIZARD_CHECK_SOURCES[stepId] + ' · ' + formatterDate(item.check.checkedAt))) : null)),
          error && h(Notice, { tone: 'bad', title: '本步需要处理' }, error),
          (blocked || loadState === 'error') && h(Button, {
            disabled: loadState === 'loading', onClick: () => readProgress(),
          }, '重新读取进度'),
          discard && h(Notice, { tone: 'warn', title: '当前步骤还有未保存的修改' },
            h('div', { className: 'rpp-row' },
              h(Button, { onClick: () => setDiscard(null) }, '继续编辑'),
              h(Button, { variant: 'danger', onClick: () => run(discard.action, discard.index, true) }, '放弃修改并继续'))),
          h('div', { className: 'rpp-row-between' },
            h(Button, { disabled: locked || blocked || currentIndex === 0, onClick: () => run('visit', currentIndex - 1) }, '上一步'),
            h('div', { className: 'rpp-actions' },
              !complete && h(Button, { disabled: locked || blocked, variant: 'quiet', onClick: () => run('skip') }, '暂时跳过'),
              h(Button, {
                variant: 'primary', busy: Boolean(busy),
                disabled: locked || blocked || (stepId === 'qq' && !qqGateReady),
                onClick: () => run('next'),
              }, busy || buttonLabel))))))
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

