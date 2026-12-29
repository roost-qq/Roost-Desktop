import { createUi, messageOf, outcomeOf, payloadOf } from './ui.js'
import { glyph } from './artwork.js'
import { inspectWizardStep } from './wizard-checks.js'
import { createConnectionPanels, createQqService } from './connection-panels.js'
import { createModelPanel } from './model-panel.js'
import { receptionStatus, shapeDesktopStatus } from '../../../src/desktop-status.js'
import { createReconnectButton, createRetryCountdown } from './qq-reconnect.js'
import { ReleaseNoticeFactory } from './maintenance-panel.js'

export const WIZARD_STEPS = Object.freeze([
  Object.freeze({ id: 'environment', label: '环境确认', summary: '检查本机安装' }),
  Object.freeze({ id: 'model', label: '模型', summary: '选择回复使用的模型' }),
  Object.freeze({ id: 'qq', label: 'QQ 账号', summary: '接入 QQ 官方机器人' }),
  Object.freeze({ id: 'directLink', label: '直连与主人', summary: '收消息需要直连，主人可选' }),
  Object.freeze({ id: 'permissions', label: '响应与权限', summary: '确认机器人可以做什么' }),
  Object.freeze({ id: 'completion', label: '完成确认', summary: '检查结果与待办' }),
])

const STEP_IDS = new Set(WIZARD_STEPS.map((step) => step.id))
const WIZARD_CHECK_SOURCES = Object.freeze({
  environment: '桌面服务与账号状态',
  model: '模型配置检查',
  qq: 'QQ 账号在线状态',
  directLink: '本机消息订阅检查',
  permissions: 'Roost 响应与权限配置',
  completion: '向导完成摘要',
})
const SENSITIVE_TARGET_KEY = /token|secret|password|passphrase|credential|authorization|cookie|private[_-]?key|openid|raw|content/i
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
    const checkStatus = details.checked === false ? 'failed' : details.localOnly ? 'checked' : 'passed'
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

// Only a successful check against the current target can turn a step green.
// Only compare configuration, never a version upgrade or a temporary disconnect.
export async function reviewWizardStep(api, stepId, options) {
  try {
    const check = await inspectWizardStep(api, stepId, options)
    const fingerprint = await wizardTargetFingerprint(check.target)
    let equivalent = ''
    if (stepId === 'qq' && check.transient && check.target.appId) {
      // Existing receipts include online=true. Compare identity separately during a disconnect.
      equivalent = await wizardTargetFingerprint({ ...check.target, online: true })
    } else if (stepId === 'model' && check.target.profileRevision) {
      const { profileRevision, ...legacy } = check.target
      equivalent = await wizardTargetFingerprint(legacy)
    }
    return {
      stepId, fingerprint, equivalent, passed: check.passed, transient: check.transient,
      test: check.test, message: check.message,
      target: ['permissions', 'environment'].includes(stepId) ? check.target : undefined,
    }
  } catch {
    return { stepId, unavailable: true }
  }
}

export async function inspectSavedSteps(api, progress, options = {}) {
  const steps = WIZARD_STEPS.filter(({ id }) => {
    const record = progress.steps[id]
    return id !== 'completion' && !record.skipped && id !== options.exclude
      && (record.check.status !== 'pending' || (record.saved && (progress.completed || id === 'model')))
  })
  const results = await Promise.all(steps.map(({ id }) => reviewWizardStep(api, id, options)))
  return Object.fromEntries(results.map(result => [result.stepId, result]))
}

export function wizardRows(progress, observed, modelRejected = false) {
  return WIZARD_STEPS.map(entry => {
    const id = entry.id
    const record = progress.steps[id]
    const live = observed[id]
    const row = (tone, status, reason) => ({ ...entry, tone, status, reason })
    if (id === 'model' && modelRejected) return row('bad', '待处理', '模型连接测试未通过。')
    if (record.skipped) return row('stale', '已跳过')
    if (id === 'completion') return row('unknown', '汇总')
    if (live?.unavailable) return row('stale', '暂不可用')
    if (id === 'qq' && live?.transient && live.equivalent && record.check.status === 'passed'
      && record.check.targetFingerprint && record.check.targetFingerprint !== live.equivalent) {
      return row('warn', '需复查', '机器人账号已更换，请确认当前账号。')
    }
    if (live?.transient) return row('stale', id === 'qq' ? '待上线' : '待连接')
    if (live && !live.passed) return row('bad', '待处理', live.message || '请检查当前设置。')
    if (record.check.status === 'failed' && !(id === 'model' && live?.test === 'passed')) {
      return row('bad', '待处理', '上次检查未通过，请重新检查。')
    }
    if (!record.saved) return row('unknown', '待设置')
    if (!live) return row('unknown', record.check.status === 'pending' ? '已保存' : '检查中')
    const changed = id !== 'environment' && record.check.targetFingerprint
      && live.fingerprint !== record.check.targetFingerprint && live.equivalent !== record.check.targetFingerprint
    if (changed) {
      return row('warn', '需复查', {
        model: '模型或凭据有变动，需确认当前设置。',
        qq: '机器人账号已更换，请确认当前账号。',
        directLink: '配对设置有变动，请重新检查直连。',
        permissions: '响应或权限规则已更改，请确认当前规则。',
      }[id])
    }
    if (id === 'model' && live.test !== 'passed') {
      return row('info', '待测试', record.check.status === 'checked'
        ? undefined : '旧记录无法确认当前模型是否可用，请测试连接。')
    }
    if (id === 'permissions' && live.target?.enabled === false) return row('warn', '响应已暂停')
    if (id === 'model' || record.check.status === 'passed') {
      const status = { environment: '已安装', model: '已验证', qq: '当前在线', directLink: '已订阅', permissions: '响应已开启' }
      return { ...row('good', status[id]), verified: true }
    }
    return row('info', '已保存')
  })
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

// Only keep a short projection. Pairing codes, device addresses and history
// belong in the settings page, never in workbench state.
export function phoneLinkSummary(link) {
  if (!link || typeof link.paired !== 'boolean') return '联动状态待确认'
  if (!link.paired) return link.inviting ? '等待手机扫码' : '配对手机，同步记忆与人设'
  if (link.paused) return '同步已暂停'
  if (link.enabled === false) return '联动未启动，检查网络设置'
  if (!link.online) return link.role === 'desktop' ? '电脑接收 QQ · 等待手机连接' : '等待手机连接'
  const role = { desktop: '电脑接收 QQ', phone: '手机接收 QQ', both: '两端均在线', offline: 'QQ 离线' }
  const hint = Object.hasOwn(role, link.role) ? role[link.role] : '手机在线'
  const pending = Number.isSafeInteger(link.phonePending) && link.phonePending > 0
  const action = link.switching ? '交接中' : link.personaConflict ? '人设待确认'
    : pending ? link.phonePending + ' 条待同步' : link.pending ? '等待同步'
      : link.handoffReady ? '可接回电脑' : link.phoneMode === 'manual' ? '手机手动同步' : ''
  return action ? hint + ' · ' + action : hint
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
  if (!part?.stale && part?.tested === 'failed') return { tone: 'bad', label: '连接测试未通过' }
  if (!part?.stale && part?.state === 'configured' && part.tested === 'untested') {
    return { tone: 'info', label: '已配置，待验证' }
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
  const ReconnectButton = createReconnectButton(React, Button)
  const RetryCountdown = createRetryCountdown(React)
  const ReleaseNotice = ReleaseNoticeFactory(React, ui)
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
    const [showOwnerTip, setShowOwnerTip] = React.useState(false)
    const [reminders, setReminders] = React.useState([])
    const [linkSummary, setLinkSummary] = React.useState('查看配对与同步状态')
    const scan = React.useRef(null)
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
    const chatPending = React.useRef(false)

    const readStatus = React.useCallback(async () => {
      const current = ++generation.current
      scan.current?.abort()
      const controller = new AbortController()
      scan.current = controller
      setSnapshot((previous) => ({
        ...previous,
        status: previous.value ? 'stale-loading' : 'loading',
        error: '',
      }))
      try {
        if (typeof services?.desktopStatus?.read !== 'function') {
          throw new Error('暂时无法读取桌面状态')
        }
        let sources
        const value = await services.desktopStatus.read({ key: 'home:desktop-status', signal: controller.signal }, input => { sources = input })
        if (current !== generation.current) return
        setSnapshot({
          status: 'ready',
          value,
          checkedAt: Number(value?.checkedAt) || Date.now(),
          error: '',
        })
        if (services.onboarding?.read) {
          const signal = controller.signal
          try {
            const saved = payloadOf(await services.onboarding.read({ key: 'home:progress', timeoutMs: 10000, signal }))
            if (signal.aborted) return
            const raw = saved?.progress || saved?.onboarding
            if (!raw?.steps) throw new Error('unavailable')
            const progress = normalizeWizardProgress(raw)
            const live = await inspectSavedSteps(services.api, progress, { signal, sources })
            if (signal.aborted) return
            const rows = wizardRows(progress, live).filter(row => row.reason)
            if (value?.model?.tested === 'failed' && !rows.some(row => row.id === 'model')) {
              rows.push({ id: 'model', label: '模型', reason: '上次模型连接测试未通过，请检查凭据后重试。' })
            }
            setReminders(rows)
          } catch {
            if (!signal.aborted) setReminders([{ id: 'summary', label: '配置向导', reason: '暂时无法核对配置，请稍后重新检查。' }])
          }
        }
      } catch (error) {
        if (current !== generation.current) return
        setSnapshot((previous) => ({
          status: previous.value ? 'stale' : 'error',
          value: previous.value && {
            ...previous.value,
            ...Object.fromEntries(['service', 'qq', 'directLink', 'model', 'response']
              .map(key => [key, { ...previous.value[key], stale: true }])),
          },
          checkedAt: previous.checkedAt,
          error: String(error?.message || error),
        }))
      }
    }, [services])

    React.useEffect(() => {
      void readStatus()
      return () => {
        generation.current += 1
        scan.current?.abort()
      }
    }, [readStatus])

    const readRecentChats = React.useCallback(async (background = false, signal) => {
      if (background === true && chatPending.current) return
      chatPending.current = true
      const current = ++chatGeneration.current
      if (background !== true) setRecentChats((previous) => ({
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
          signal,
        })
        if (current !== chatGeneration.current || signal?.aborted) return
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
        if (current !== chatGeneration.current || signal?.aborted) return
        setRecentChats((previous) => ({
          ...previous,
          status: previous.value.length ? 'stale' : 'error',
          error: String(error?.message || error),
        }))
      } finally {
        if (current === chatGeneration.current) chatPending.current = false
      }
    }, [route?.scope, services])

    React.useEffect(() => {
      void readRecentChats()
      return () => {
        chatGeneration.current += 1
        chatPending.current = false
        services?.requestScope?.cancel?.('home:recent-chats-request')
      }
    }, [readRecentChats, services])

    const value = snapshot.value
    // A healthy QQ connection does not imply this process is still subscribed.
    // Refresh only live sources, without rechecking credentials or replaying
    // onboarding. Skip suspended windows and avoid overlapping slow requests.
    const live = React.useRef(null)
    React.useEffect(() => { live.current = value }, [value])
    React.useEffect(() => {
      if (!services?.api?.get || typeof window === 'undefined' || snapshot.status.includes('loading')) return
      let closed = false, active, linkRead, timer, attempts = 0
      let lastChats = Date.now(), lastSync = 0
      const read = async (path, key, signal) => {
        try {
          const data = payloadOf(await services.api.get(path, { key: 'home:' + key, timeoutMs: 5000, signal }))
          return data?.ok === false || data?.stale ? null : data
        } catch { return null }
      }
      const refreshLink = async () => {
        linkRead?.abort()
        linkRead = new AbortController()
        const { signal } = linkRead
        lastSync = Date.now()
        const link = await read('/desktop/memory-sync', 'link', signal)
        if (!closed && !signal.aborted) setLinkSummary(phoneLinkSummary(link))
      }
      const schedule = (next) => {
        const waiting = next?.qq?.state === 'checking' || (next?.qq?.online && !next.directLink?.connected)
        if (!waiting) attempts = 0
        const delay = waiting && attempts++ < 4 ? 1500 : next?.service?.running ? 8000 : 20000
        timer = window.setTimeout(() => refresh(), delay)
      }
      const refresh = async (foreground = false) => {
        if (closed || active || document.hidden) return
        window.clearTimeout(timer)
        if (snapshot.status !== 'ready') { void readStatus(); return }
        const controller = new AbortController()
        active = controller
        const { signal } = controller
        const seq = generation.current
        const previous = live.current
        if (foreground || Date.now() - lastSync >= 15000) void refreshLink()
        const [status, setup, qqHealth] = await Promise.all([
          read('/status', 'direct', signal), read('/setup', 'setup', signal), read('/account/bots', 'qq', signal),
        ])
        if (closed || signal.aborted || seq !== generation.current) return
        const { qq, directLink, service, reception } = shapeDesktopStatus({ status, setup, qqHealth, previous })
        const next = { ...previous, qq, directLink, service, reception }
        setSnapshot(prev => prev.status === 'ready' ? { ...prev, value: next } : prev)
        if (foreground || Date.now() - lastChats >= 15000 || directLink.lastAt > (previous?.directLink?.lastAt || 0)) {
          lastChats = Date.now()
          await readRecentChats(true, signal)
        }
        if (closed || signal.aborted || seq !== generation.current) return
        active = null
        schedule(next)
      }
      const visibility = () => {
        if (!document.hidden) { void refresh(true); return }
        window.clearTimeout(timer)
        linkRead?.abort()
        active?.abort()
        active = null
      }
      if (!document.hidden) {
        void refreshLink()
        schedule(live.current)
      }
      window.addEventListener('focus', visibility)
      document.addEventListener('visibilitychange', visibility)
      return () => {
        closed = true
        window.clearTimeout(timer)
        linkRead?.abort()
        active?.abort()
        window.removeEventListener('focus', visibility)
        document.removeEventListener('visibilitychange', visibility)
      }
    }, [services, readStatus, readRecentChats, snapshot.status])
    const qq = value?.qq
    const reception = snapshot.status === 'ready'
      ? value?.reception ?? receptionStatus(value || {})
      : { state: snapshot.status === 'stale' ? 'stale' : 'unknown', ready: false }
    const receptionLabel = {
      ready: '可以接收消息', stopped: '服务已停，点「重新连接」接收消息', unconfigured: '请先添加账号',
      takenOver: '可在本机接回', connecting: '等待连接', offline: '等待连接',
      retrying: '自动重连中', quotaWaiting: '等待额度恢复',
      subscriptionPending: '订阅待确认', disconnected: '等待直连接通',
    }[reception.state] || '待确认'
    const botLabel = [qq?.botId, qq?.appIdSuffix && `尾号 ${qq.appIdSuffix}`].filter(Boolean).join(' · ')
    const reconnect = qq?.configured && !qq.quotaWaiting && (qq.stale || !qq.online)
      && (qq.state !== 'checking' || qq.retrying)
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
    const checkedAtLabel = snapshot.checkedAt ? `上次完整检查 · ${formatterDate(snapshot.checkedAt)}` : '等待检查结果'
    const subscriptionUnknown = snapshot.status !== 'ready' || value?.directLink?.stale
      || value?.directLink?.subscribed === null || value?.directLink?.state === 'unknown'
    const shortcuts = [
      ['connections', 'pairing', '直连与主人', '管理配对与主人权限'],
      ['diagnostics', 'sources', '一键诊断', '检查 QQ、直连、模型及发送前审核'],
      ['settings', 'overview', '手机联动', linkSummary, 'phone'],
      ['settings', 'overview', '打开设置', '管理偏好、扩展与备份'],
    ]
    return h(Page, {
      title: '工作台',
      icon: 'home',
      dashboard: true,
      description: checkedAtLabel,
      actions: h(React.Fragment, null,
        h(Button, { icon: 'refresh', busy: snapshot.status.includes('loading'), onClick: readStatus, title: '只读检查，不调用模型或发送消息' }, '重新检查'),
        h(Button, { variant: 'primary', trailingIcon: 'arrow', onClick: () => go('home', 'wizard') }, '配置向导')),
    },
      h(ReleaseNotice, { api: services?.api }),
      reminders.length > 0 && h(Notice, { tone: 'warn', title: '以下设置需要确认' },
        reminders.map(row => h('div', { key: row.id, className: 'rpp-row-between' },
          h('span', null, row.reason),
          h(Button, { trailingIcon: 'next', onClick: () => go('home', 'wizard', { scope: { repair: row.id } }) },
            '检查' + row.label)))),
      showOwnerTip && h('div', { className: 'rpp-owner-reminder rpp-row-between', role: 'status' },
        h('div', null, h('strong', null, '尚未绑定主人'), h('span', null, '稍后可在「连接 → 直连与主人」中设置。')),
        h('div', { className: 'rpp-actions' },
          h(Button, { variant: 'quiet', onClick: () => setShowOwnerTip(false) }, '知道了'),
          h(Button, { trailingIcon: 'next', onClick: () => go('connections', 'pairing') }, '去绑定'))),
      snapshot.error
        ? h(Notice, { tone: snapshot.status === 'stale' ? 'warn' : 'bad', title: '部分状态未读取' },
            `${snapshot.error}。暂时无法更新的项目会标记“已过期”，并继续显示上次结果；不能据此判断成功或失败。`)
        : null,
      h('div', { className: 'rpp-dashboard-layout', 'data-testid': 'home-dashboard' },
      h(Section, {
        title: '运行状态',
        description: '连接状态自动刷新，不调用模型或发送消息。',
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
                ['内置服务', value?.service?.installed === true ? '可用' : value?.service?.installed === false ? '未找到' : '暂未读取'],
                ['本地连接', value?.service?.listening === true ? (value?.service?.port ? `端口 ${value.service.port}` : '已监听') : value?.service?.listening === false ? '未监听' : '暂未读取'],
              ],
            })),
          h(StatusCard, {
            compact: true,
            title: 'QQ 账号',
            icon: 'account',
            source: qq?.source || '机器人账号状态',
            checkedAt: qq?.checkedAt,
            status: {
              tone: statusTone(value?.qq),
              label: qq?.stale ? '待确认' : statusLabel(qq, {
                online: '在线',
                offline: qq?.takenOver ? '其他设备已接管' : '离线',
                checking: qq?.quotaWaiting ? '等待额度恢复' : qq?.retrying ? '自动重连中' : '连接中',
                unconfigured: '未设置',
                unknown: '待确认',
              }),
            },
            action: h(React.Fragment, null,
              reconnect && h(ReconnectButton, { api: services.api, refresh: readStatus, retrying: qq.retrying }),
              h(Button, { variant: 'quiet', trailingIcon: 'next', onClick: () => go('connections', 'registration') }, '管理账号')),
          },
            h(KeyValue, {
              rows: [
                ['机器人', botLabel || (qq?.bots == null ? '—' : `${qq.bots} 个`)],
                ...(value?.service?.roostPort ? [['服务端口', value.service.roostPort]] : []),
                ['主人', qq?.owners == null ? '—' : qq.owners > 0 ? `${qq.owners} 人` : '未绑定'],
                ['消息', h('span', { 'data-testid': 'qq-reception', 'data-reception-state': reception.state,
                  'data-reception-ready': String(reception.ready) }, receptionLabel)],
                ...(['retrying', 'quotaWaiting'].includes(reception.state) && qq?.nextRetryAt
                  ? [['下次重试', h(RetryCountdown, { nextRetryAt: qq.nextRetryAt })]] : []),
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
                ['订阅', subscriptionUnknown || !value?.directLink ? '待确认'
                  : value.directLink.connected ? '已接通' : '未接通'],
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
                ['凭据与调用', value?.model?.stale ? '待确认' : value?.model?.credentials === 'missing'
                  ? '请补充凭据或更换模型'
                  : value?.model?.tested === 'failed' ? '上次连接测试未通过'
                    : value?.model?.tested === 'passed' ? '上次连接测试通过'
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
            action: h(React.Fragment, null,
              h(Button, { variant: 'quiet', onClick: () => go('settings', 'automation', { tab: 'review' }) }, '发送前审核'),
              h(Button, { trailingIcon: 'next', onClick: () => go('permissions', 'response') }, '查看权限')),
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
          onClick: () => readRecentChats(),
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
          shortcuts.map(([section, page, label, hint, icon]) => h('button', {
            type: 'button', key: label, onClick: () => go(section, page),
          }, glyph(h, icon || section, 18),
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
      value && ['qq', 'directLink', 'service', 'model', 'response'].some(key => value[key]?.stale || value[key]?.state === 'unknown') &&
      h('div', { className: 'rpp-footer-note' },
        '“暂未读取”表示尚无结果。“已过期”显示上次结果，请重新检查。'))
  }

  function WizardQqGate({ api, requestScope, children, onReadyChange }) {
    const [state, setState] = React.useState({
      phase: 'checking',
      tone: 'info',
      title: '正在确认 Roost 服务',
      message: '服务就绪后会自动检查 QQ 账号。',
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

    const service = React.useMemo(() => createQqService(api, 'wizard:qq-gate'), [api])

    const runGate = React.useCallback(async () => {
      const current = ++generation.current
      const missingService = () => setState({
        phase: 'failed',
        tone: 'bad',
        title: '未找到内置服务',
        message: '请重新安装 Roost Desktop，再重新检查。',
      })
      notifyReady(false)
      setState({
        phase: 'checking',
        tone: 'info',
        title: '正在确认 Roost 服务',
        message: '服务就绪后会自动检查 QQ 账号。',
      })
      try {
        const initial = await service.read()
        if (current !== generation.current || initial.kind === 'cancelled') return
        if (initial.kind === 'running') {
          notifyReady(true)
          setState({
            phase: 'ready',
            tone: 'good',
            title: 'Roost 已运行',
          })
          return
        }
        if (initial.kind === 'uninstalled') return missingService()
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
          message: '服务就绪后会自动检查 QQ 账号。',
        })
        const { started, readback } = await service.startAndCheck(() => current !== generation.current)
        if (current !== generation.current || readback.kind === 'cancelled') return
        if (readback.kind === 'uninstalled') return missingService()
        if (readback.kind === 'running') {
          notifyReady(true)
          const outcome = outcomeOf(started)
          const startMessage = outcome.kind === 'ok' ? '' : messageOf(started, '启动结果未确认')
          setState({
            phase: 'ready',
            tone: outcome.kind === 'ok' ? 'good' : 'warn',
            title: outcome.kind === 'ok' ? 'Roost 已自动启动' : 'Roost 已运行，可以继续注册',
            message: startMessage
              ? `启动结果提示：${startMessage}。服务已恢复，账号离线不代表本次启动失败。`
              : '',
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
          title: 'Roost 没有确认启动',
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
    }, [notifyReady, service])

    React.useEffect(() => {
      void runGate()
      return () => {
        generation.current += 1
        requestScope?.cancel?.(service.readKey)
      }
    }, [requestScope, runGate, service])


    const retry = () => {
      if (retrying.current) return
      retrying.current = true
      void runGate().finally(() => {
        retrying.current = false
      })
    }

    return h('div', { className: 'rpp-stack', 'data-wizard-qq-gate': state.phase },
      state.phase === 'ready' && !state.message
        ? h('div', null, h(Status, { tone: state.tone }, state.title))
        : h(Notice, { tone: state.tone, title: state.title }, state.message),
      state.phase === 'ready'
        ? children
        : state.phase === 'failed'
          ? h(Button, {
              variant: 'primary',
              onClick: retry,
            }, '重新检查并启动')
          : null)
  }

  function WizardPanel({ services, navigate, route }) {
    const repair = STEP_IDS.has(route?.scope?.repair) ? route.scope.repair : null
    const resume = React.useRef(null)
    const [progress, setProgress] = React.useState(() => emptyWizardProgress())
    const [revision, setRevision] = React.useState('')
    const [loadState, setLoadState] = React.useState('loading')
    const [busy, setBusy] = React.useState('')
    const [error, setError] = React.useState('')
    const [blocked, setBlocked] = React.useState(false)
    const [discard, setDiscard] = React.useState(null)
    const [qqGateReady, setQqGateReady] = React.useState(false)
    const [formBusy, setFormBusy] = React.useState(false)
    const [modelRejected, setModelRejected] = React.useState(false)
    const [manualDraft, setManualDraft] = React.useState(false)
    const [replaceQq, setReplaceQq] = React.useState(false)
    const [observed, setObserved] = React.useState({})
    const [testSequence, setTestSequence] = React.useState(0)
    const inspection = React.useRef(null)
    const scan = React.useRef(null)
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
    const repairing = stepId === repair
    const hasDraft = () => Boolean(services.dirtyForms?.hasDirty?.())

    const readProgress = async (initial = false) => {
      if (active.current) return
      const id = ++generation.current
      scan.current?.abort()
      const controller = new AbortController()
      scan.current = controller
      setLoadState('loading')
      setError('')
      setDiscard(null)
      try {
        const result = await services.onboarding.read({ key: 'wizard:onboarding-read', timeoutMs: 10000, signal: controller.signal })
        if (id !== generation.current) return
        const value = payloadOf(result)
        const data = value?.progress || value?.onboarding
        if (!STEP_IDS.has(data?.currentStep) || !data.steps || typeof data.steps !== 'object'
          || Array.isArray(data.steps) || !value.revision) throw new Error('无法确认向导进度，请重新读取。')
        const next = normalizeWizardProgress(data)
        if (repair && (initial || repairing)) {
          resume.current = next.currentStep
          next.currentStep = repair
        }
        // Resume exactly where the user left off. Returning via Back must
        // never bounce the user forward again.
        initialEnvironment.current = initial && !repair && next.currentStep === 'environment'
          && !next.steps.environment.saved && !next.steps.environment.skipped
        if (!initial && hasDraft()) next.currentStep = stepId
        setProgress(next)
        setRevision(String(value.revision))
        setObserved({})
        setBlocked(false)
        setLoadState('ready')
        // Never let a slow opening scan replace a newer inspection or test.
        if (next.currentStep !== 'completion') {
          const results = await inspectSavedSteps(services.api, next, {
            signal: controller.signal, exclude: next.currentStep,
          })
          if (!controller.signal.aborted) setObserved(latest => ({ ...results, ...latest }))
        }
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
        scan.current?.abort()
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
        setModelRejected(false)
        setManualDraft(false)
        setReplaceQq(false)
        setQqGateReady(false)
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
        const returnHome = repairing && ['next', 'registered'].includes(action)
        const targetStep = returnHome ? resume.current : WIZARD_STEPS[index]?.id || stepId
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
          setObserved(previous => ({ ...previous, [stepId]: {
            stepId, fingerprint, passed: check.passed, message: check.message, test: check.test,
            target: stepId === 'permissions' || stepId === 'environment' ? check.target : undefined,
          } }))
          if (check.passed || savedConfiguration) next = updateWizardProgress(next, stepId, 'saved')
          else if (item.skipped) next = updateWizardProgress(next, stepId, 'reopened')
          next = updateWizardProgress(next, stepId, 'checked', {
            checked: check.passed, localOnly: check.test === 'untested', targetFingerprint: fingerprint,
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
        if (!issue && (returnHome || (complete && action === 'next'))) {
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
      if (loadState !== 'ready') return undefined
      if (initialEnvironment.current) {
        initialEnvironment.current = false
        void run('next')
        return undefined
      }
      // Back and side navigation inspect without writing or changing pages.
      if (stepId === 'qq' && !qqGateReady) return undefined
      if (!complete && !item.check?.targetFingerprint && !['permissions', 'environment', 'qq', 'model'].includes(stepId)) return undefined
      const controller = new AbortController()
      inspection.current = controller
      void (async () => {
        const options = { signal: controller.signal }
        const results = complete ? await inspectSavedSteps(services.api, progress, options)
          : { [stepId]: await reviewWizardStep(services.api, stepId, options) }
        if (!controller.signal.aborted && !active.current) setObserved(previous => ({ ...previous, ...results }))
      })()
      return () => controller.abort()
    }, [loadState, stepId, qqGateReady, services, testSequence])

    const stepRows = wizardRows(progress, observed, modelRejected)
    const currentReview = observed[stepId]
    const currentRow = stepRows[currentIndex]
    const directLinkIndex = WIZARD_STEPS.findIndex(step => step.id === 'directLink')
    const linkVerified = stepRows[directLinkIndex].verified === true
    const responsePaused = observed.permissions?.target?.enabled === false
    const canTryReply = linkVerified && !responsePaused && stepRows.slice(0, -1).every(
      row => row.verified || (row.id === 'model' && row.status === '待测试' && !row.reason))
    const checkLabel = currentReview?.unavailable ? '暂时无法读取当前状态'
      : currentRow.status === '需复查' ? '设置已变更，保存时会重新检查'
        : currentRow.verified ? (stepId === 'model' ? '上次连接测试通过' : currentRow.status)
          : currentRow.tone === 'bad' ? '检测未通过' : item.saved ? currentRow.status : ''
    const [title, description] = {
      environment: ['检查 Roost 安装', '向导会自动检查内置服务，接入 QQ 时再启动。'],
      model: ['选择回复模型', '保存时只检查本机配置。要确认 API Key 可用，请测试连接。'],
      qq: ['接入 QQ 机器人', '用手机 QQ 扫码，或填写机器人的 AppID 和 AppSecret。无需个人 QQ 密码。'],
      directLink: ['连接机器人与桌面端', '桌面端需要直连才能收到 QQ 消息。无需绑定主人，点「下一步」即可自动检查直连。'],
      permissions: ['确认响应与权限', '向导会沿用当前规则。你可以先调整哪些消息需要回复、允许使用哪些工具。'],
      completion: ['核对设置', '已配置表示设置已保存。模型已验证表示上次测试收到了回复。实际收发请在 QQ 中确认。'],
    }[stepId]
    const changeModelTest = React.useCallback(testing => {
      setFormBusy(testing)
      if (testing) setError('')
    }, [])
    const qqOnline = currentReview?.passed && !replaceQq && !manualDraft && !formBusy
    const handleStep = index => {
      if (index !== currentIndex) void run('visit', index)
    }
    const buttonLabel = complete ? '完成并返回工作台'
      : repairing ? '保存并返回工作台'
      : stepId === 'qq' && manualDraft ? '保存凭证并继续'
        : stepId === 'permissions' ? '确认规则并继续' : '下一步'

    return h(Page, {
      title: '配置向导',
      icon: 'wizard',
      description: repairing ? '只需确认当前设置，其他步骤会保留。' : '下一步会自动保存并检查。退出后可接着配置。',
      actions: h(Button, {
        disabled: Boolean(busy || formBusy),
        onClick: () => navigate?.({ section: 'home', page: 'dashboard' }),
      }, '返回工作台'),
    },
      h('div', { className: 'rpp-split rpp-wizard', 'data-wizard-step': stepId },
        h('div', { className: 'rpp-sticky rpp-stack' },
          h('div', { className: 'rpp-wizard-progress' },
            h('div', { className: 'rpp-row-between' },
              h('strong', null, '配置步骤'),
              h('span', null, '第 ' + (currentIndex + 1) + ' 步，共 ' + WIZARD_STEPS.length + ' 步')),
            h(Meter, { current: currentIndex, total: WIZARD_STEPS.length })),
          h(StepList, {
            steps: stepRows, current: currentIndex, disabled: locked || blocked,
            onSelect: handleStep,
          })),
        h('div', { className: 'rpp-wizard-content rpp-surface rpp-stack' },
          h(Section, {
            title, description,
          },
            h('div', { className: 'rpp-stack' },
              loadState === 'loading' ? h('div', { role: 'status' }, '正在读取进度…') : null,
              loadState === 'error' && !revision ? null : h('div', {
                className: 'rpp-stack', inert: busy || blocked || loadState !== 'ready' ? true : undefined,
              },
                stepId === 'environment' && h(KeyValue, {
                  rows: [
                    ['检查范围', '桌面版内置服务'],
                    ['安装状态', currentReview?.passed ? '已就绪'
                      : busy || loadState === 'loading' ? '检查中…' : currentReview?.message || '待确认'],
                  ],
                }),
                stepId === 'model' && h(models.ModelSelectionPanel, {
                  services, api: services.api, requestScope: services.requestScope,
                  compact: true, wizardSaveRef: modelSaveRef, onTestingChange: changeModelTest,
                  onRejectionChange: setModelRejected,
                  onModelTestResult: () => setTestSequence(n => n + 1),
                }),
                stepId === 'qq' && h(WizardQqGate, {
                  api: services.api, requestScope: services.requestScope, onReadyChange: setQqGateReady,
                },
                  !currentReview ? h('div', { role: 'status' }, '正在检查机器人是否在线…')
                  : qqOnline ? h('div', { className: 'rpp-stack' },
                    h(Notice, { tone: 'good', title: '已有账号在线' }, '可以直接点「下一步」配置直连，无需重新注册。'),
                    h('div', null, h(Button, { variant: 'quiet', onClick: () => setReplaceQq(true) }, '更换机器人凭证')))
                  : h(React.Fragment, null,
                  replaceQq && h(Notice, { tone: 'warn', title: '正在更换机器人' },
                    '扫码确认或手动保存会替换默认机器人的凭证，连接将短暂中断。'),
                  h(connections.RegistrationFlow, {
                    api: services.api, requestScope: services.requestScope, dirtyForms: services.dirtyForms,
                    compact: true, wizardSaveRef: credentialsRef, onDraftChange: setManualDraft,
                    onCancel: replaceQq ? () => setReplaceQq(false) : null,
                    onBusyChange: setFormBusy, onSaved: () => run('registered'),
                  }))),
                stepId === 'directLink' && h(connections.PairOwnerPanel, {
                  api: services.api, requestScope: services.requestScope, dirtyForms: services.dirtyForms,
                  compact: true, onBusyChange: setFormBusy,
                  verificationFailed: item.check?.status === 'failed',
                  onPairSaved: () => {
                    inspection.current?.abort()
                    setObserved(previous => ({ ...previous, directLink: undefined }))
                    setError('')
                    setProgress(previous => updateWizardProgress(previous, 'directLink', 'reopened'))
                  },
                  onManage: () => navigate?.({ section: 'connections', page: 'overview', subHint: 'service' }),
                }),
                stepId === 'permissions' && h(React.Fragment, null,
                  currentReview?.passed
                    ? h(KeyValue, { rows: [
                        ['响应', currentReview.target.enabled ? '已开启' : '已暂停'],
                        ['权限规则', Object.keys(currentReview.target.permissions).length + ' 项'],
                      ] })
                    : h('div', { className: 'rpp-note' }, currentReview?.unavailable ? '暂时无法读取当前规则' : '正在读取响应规则…'),
                  h('div', null, h(Button, { icon: 'settings', onClick: () => navigate?.({ section: 'permissions', page: 'response', tab: 'awake' }) }, '调整响应与权限'))),
                complete && h(React.Fragment, null,
                  h('div', { className: 'rpp-wizard-summary' }, stepRows.slice(0, -1).map((row, index) =>
                    h('button', { key: row.id, type: 'button', disabled: locked || blocked, onClick: () => handleStep(index) },
                      h('span', null, row.label), h(Status, { tone: row.tone }, row.status), glyph(h, 'next')))),
                  stepRows.some(row => row.reason) && h(Notice, { tone: 'warn', title: '请检查标记的设置' },
                    stepRows.filter(row => row.reason).map(row => h('div', { key: row.id }, row.label + ' · ' + row.reason))),
                  responsePaused && h(Notice, { tone: 'warn', title: '自动回复已暂停' },
                    '请在「响应与权限」中开启响应，再通过 QQ 测试回复。'),
                  canTryReply &&
                    h(Notice, { tone: 'info', title: '最后，发一条 QQ 消息试试' },
                      '请私聊机器人，再到群里 @ 它，确认两处都能收到回复。实际调用模型可能计费。'),
                  linkVerified && !responsePaused && !canTryReply && !stepRows.some(row => row.reason) &&
                    h(Notice, { tone: 'info', title: '回复条件尚未确认' }, '请检查上方未完成的项目，确认 QQ 已在线且响应已开启。'),
                  !linkVerified && h(Notice, { tone: 'warn', title: '还没有验证直连' },
                      h('div', { className: 'rpp-stack' },
                        h('span', null, '即使机器人已在线，直连未接通时，QQ 消息也不会进入桌面会话。主人可以稍后绑定。'),
                        h('div', null, h(Button, { disabled: locked || blocked, onClick: () => handleStep(directLinkIndex) }, '返回检查直连')))))),
              !complete && !modelRejected && (item.saved || checkLabel) ? h('div', { className: 'rpp-row' },
                item.saved && currentRow.status !== '需复查' && h(Status, { tone: 'info' }, '已配置'),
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
          h('div', { className: 'rpp-row-between rpp-wizard-actions' },
            h(Button, { icon: 'back', disabled: locked || blocked || currentIndex === 0, onClick: () => run('visit', currentIndex - 1) }, '上一步'),
            h('div', { className: 'rpp-actions' },
              !complete && !repairing && h(Button, { disabled: locked || blocked, variant: 'quiet', onClick: () => run('skip') },
                stepId === 'directLink' ? '暂时跳过直连' : '暂时跳过'),
              h(Button, {
                variant: 'primary', busy: Boolean(busy), trailingIcon: 'arrow',
                disabled: locked || blocked || modelRejected || (stepId === 'qq' && (!qqGateReady || !currentReview)),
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

