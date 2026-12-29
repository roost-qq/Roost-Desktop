import { createUi, messageOf, outcomeOf, payloadOf } from './ui.js'
import { directLinkState, testDirectLink } from './wizard-checks.js'

export const CONNECTION_ACCOUNT_KEYS = Object.freeze({
  page: 'connections:account-page',
  request: 'connections:account-request',
})

export function ownerBindingCapability(setup) {
  if (!setup || typeof setup !== 'object') {
    return Object.freeze({
      kind: 'loading',
      title: '主人绑定能力待读取',
      message: '正在读取机器人状态。',
      canManage: true,
    })
  }
  if (setup.running === false) {
    return Object.freeze({
      kind: 'service-offline',
      title: 'Roost 服务未运行',
      message: '启动机器人服务后即可继续设置主人。',
      canManage: true,
    })
  }
  if (setup.running !== true) {
    return Object.freeze({
      kind: 'service-unknown',
      title: 'Roost 服务状态暂未确认',
      message: '请到连接概览查看服务状态。',
      canManage: true,
    })
  }
  if (setup.ownersApi === false) {
    return Object.freeze({
      kind: 'unsupported',
      title: '此处暂时无法绑定主人',
      message: '当前服务不支持绑定主人，可先跳过，更新桌面版后再试。',
      canManage: false,
    })
  }
  if (setup.ownersApi === true) {
    return Object.freeze({
      kind: 'available',
      title: '',
      message: '',
      canManage: false,
    })
  }
  return Object.freeze({
    kind: 'unknown',
    title: '主人绑定能力暂未确认',
    message: '请稍后重试，或到连接概览检查服务状态。',
    canManage: true,
  })
}

export async function readAccountBots({ api, requestScope } = {}) {
  const capture = requestScope?.capture?.(
    CONNECTION_ACCOUNT_KEYS.page,
    { timeoutMs: 10000 },
  )
  try {
    return await api.get('/account/bots', {
      signal: capture?.signal,
      key: CONNECTION_ACCOUNT_KEYS.request,
      timeoutMs: 10000,
    })
  } finally {
    capture?.complete?.()
  }
}

function sanitizeQrSvg(value) {
  const text = String(value || '').trim()
  const start = text.toLowerCase().indexOf('<svg')
  if (start < 0) return ''
  let out = text.slice(start)
  const strip = (part) => part
    .replace(/<\s*(script|foreignObject|iframe|object|embed|animate|set)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|foreignObject|iframe|object|embed|animate|set)\b[^>]*\/?>/gi, '')
    .replace(/[\s/]on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/[\s/](href|xlink:href)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  for (let round = 0; round < 16; round += 1) {
    const next = strip(out)
    if (next === out) break
    out = next
  }
  if (/<\s*(script|foreignObject|iframe|object|embed|animate|set)\b/i.test(out)) return ''
  if (/[\s/]on[a-z]+\s*=/i.test(out)) return ''
  // The bundled QQ renderer emits an SVG containing a white rect and a path.
  // Permit only its inert geometry, even when a custom service supplies markup.
  if (!/^<svg\b[^>]*>[\s\S]+<\/svg>$/i.test(out)
      || /<(?!\/?(?:svg|rect|path)\b)/i.test(out)
      || /\b(?:style|src|class|id)\s*=|url\s*\(/i.test(out)
      || !/<(?:rect|path)\b/i.test(out)) return ''
  return out
}

function officialQrLink(value, taskId) {
  try {
    const url = new URL(value)
    if (url.origin === 'https://q.qq.com' && !url.username && !url.password
        && url.pathname === '/qqbot/openclaw/connect.html'
        && url.searchParams.get('task_id') === taskId) return url.href
  } catch {}
  return ''
}

const pendingStarts = new WeakMap()

// The wizard and Connections can be opened in quick succession. Share the
// one start request, but let each view cancel its own read-only checks.
export function createQqService(api, prefix) {
  const readKey = prefix + ':setup-read'
  async function read() {
    try {
      const result = await api.get('/setup', { key: readKey, timeoutMs: 10000 })
      const outcome = outcomeOf(result)
      if (outcome.kind !== 'ok') {
        return {
          kind: outcome.kind === 'cancelled' ? 'cancelled' : 'unavailable',
          message: messageOf(result, '无法读取 Roost 服务状态'),
        }
      }
      const value = payloadOf(result)
      if (!value?.stale) {
        if (value?.running === true) return { kind: 'running', value }
        if (value?.installed === false) return { kind: 'uninstalled' }
        if (value?.running === false) return { kind: 'stopped', value }
      }
      return { kind: 'unknown', message: '没有读到明确的服务运行状态' }
    } catch {
      return { kind: 'unavailable', message: '暂时无法读取 Roost 服务状态' }
    }
  }

  async function start() {
    try {
      return await api.post('/setup/start', {}, {
        write: true, key: prefix + ':setup-start', timeoutMs: 30000,
      })
    } catch {
      return { kind: 'unavailable', message: '暂时无法确认 Roost 是否启动', mayHaveCommitted: true }
    }
  }

  async function startAndCheck(cancelled) {
    let shared = pendingStarts.get(api)
    if (!shared) {
      shared = start().finally(() => pendingStarts.delete(api))
      pendingStarts.set(api, shared)
    }
    const started = await shared
    let readback
    for (let attempt = 0; attempt < 6; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 250))
      if (cancelled()) return { started, readback: { kind: 'cancelled' } }
      readback = await read()
      if (cancelled() || !['stopped', 'unavailable'].includes(readback.kind)) break
    }
    return { started, readback }
  }

  return { readKey, read, startAndCheck }
}

function botSummary(payload) {
  const bots = Array.isArray(payload?.bots) ? payload.bots : []
  const online = bots.filter((bot) => bot?.online === true || bot?.state === 'online').length
  return {
    bots,
    online,
    total: bots.length,
  }
}


export function createConnectionPanels(React, uiDeps = {}) {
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
    formatterDate,
  } = uiDeps.Page ? uiDeps : createUi(React)
  const h = React.createElement

  function SaveCheck({ saved, checked }) {
    return h('div', { className: 'rpp-row' },
      h(Status, { tone: saved?.tone || 'unknown' },
        saved ? `保存：${saved.label}` : '保存：未保存'),
      h(Status, { tone: checked?.tone || 'unknown' },
        checked ? `检测：${checked.label}` : '检测：未检测'))
  }

  function RegistrationFlow({
    api,
    requestScope,
    dirtyForms = null,
    compact = false,
    onSaved = null,
    wizardSaveRef = null,
    onDraftChange = null,
    onBusyChange = null,
    service = null,
    stopped = false,
    replacing = false,
    onCancel = null,
    onManage = null,
  }) {
    const [options, setOptions] = React.useState(null)
    const [method, setMethod] = React.useState('')
    const [manual, setManual] = React.useState({ appId: '', appSecret: '' })
    const [task, setTask] = React.useState(null)
    const [busy, setBusy] = React.useState('')
    const [issue, setIssue] = React.useState(null)
    const [needsStart, setNeedsStart] = React.useState(stopped)
    const generation = React.useRef(0)
    const timer = React.useRef(null)
    const generating = React.useRef(false)
    const writing = React.useRef(false)
    const uncertain = React.useRef('')
    const manualDirtyRef = React.useRef(false)
    const manualActionsRef = React.useRef({})
    const manualHandleRef = React.useRef(null)
    const dirty = Boolean(manual.appId.trim() || manual.appSecret.trim())
    const manualSelected = method === 'manual'

    const stopPolling = React.useCallback(() => {
      generation.current++
      clearTimeout(timer.current)
      timer.current = null
      requestScope?.cancel?.('connections:qr-start')
      requestScope?.cancel?.('connections:qr-poll')
    }, [requestScope])

    const loadRegistrations = React.useCallback(async () => {
      const current = ++generation.current
      setOptions(null)
      let value
      try {
        value = payloadOf(await api.get('/registrations', { key: 'connections:registrations' }))
      } catch {}
      if (current !== generation.current) return
      const ways = Array.isArray(value?.list)
        ? value.list.filter(item => ['qr', 'manual'].includes(item?.name)) : []
      setMethod(ways.find(item => item.name === value.current)?.name || ways[0]?.name || '')
      setOptions(ways)
    }, [api])

    React.useEffect(() => {
      void loadRegistrations()
      return () => {
        stopPolling()
        requestScope?.cancel?.('connections:registrations')
        requestScope?.cancel?.('connections:registration:confirm')
      }
    }, [loadRegistrations, requestScope, stopPolling])

    const discardManual = () => {
      if (writing.current) return
      setManual({ appId: '', appSecret: '' })
      manualDirtyRef.current = false
      uncertain.current = ''
      setIssue(null)
    }

    // A completed QR poll yields the secret only once. Consume it directly
    // here, never in a render, wizard progress, request key or error message.
    const saveBot = async (id, secret, fromQr) => {
      if (writing.current || uncertain.current) return null
      const appId = String(id || '').trim()
      const appSecret = String(secret || '').trim()
      if (!appId || !appSecret) {
        setIssue(fromQr
          ? { title: '未获取到完整凭证', body: '请重新生成二维码，或使用已有凭证手动接入。' }
          : { title: '请填完两项凭证', body: 'AppID 和 AppSecret 需要来自同一个机器人。' })
        return null
      }
      writing.current = true
      const current = generation.current
      setBusy('正在保存凭证')
      setIssue(null)
      let result
      try {
        result = await api.post('/setup/bot', { name: 'main', appId, appSecret }, {
          write: true, key: 'connections:bot-save', timeoutMs: 60000,
        })
      } catch {
        result = { kind: 'unavailable', mayHaveCommitted: true }
      } finally {
        writing.current = false
        if (current === generation.current) setBusy('')
      }
      if (current !== generation.current) return null
      const outcome = outcomeOf(result)
      const saved = payloadOf(result)
      if (saved?.ok !== true) {
        if (outcome.mayHaveCommitted || outcome.code === 'timeout' || outcome.httpStatus >= 500
            || ['ok', 'cancelled', 'unavailable'].includes(outcome.kind)) {
          uncertain.current = appId
          setIssue({ title: '保存结果待确认', body: '请求可能已经生效。请先核对本机配置，不要重复提交。' })
        } else {
          setIssue({
            title: '凭证未保存',
            body: fromQr ? '请检查服务状态后重新扫码，或改用手动接入。'
              : '请核对 AppID 和 AppSecret 是否属于同一个机器人。已为你保留输入。',
          })
        }
        return null
      }
      discardManual()
      if (fromQr || !wizardSaveRef) onSaved?.(saved, appId, !fromQr && needsStart)
      return saved
    }

    const confirmWrite = async () => {
      const current = generation.current
      setBusy('正在核对配置')
      let value
      try {
        value = payloadOf(await api.get('/setup', { key: 'connections:registration:confirm' }))
      } catch {}
      if (current !== generation.current) return
      setBusy('')
      if (!Array.isArray(value?.bots) || value.stale) {
        setIssue({ title: '仍无法确认保存结果', body: '暂时读不到本机配置。请检查服务状态后再核对。' })
        return
      }
      const matches = value.bots.some(bot =>
        bot?.id === 'main' && String(bot.appId || '').trim() === uncertain.current)
      setIssue({
        title: matches ? '本机已配置相同的 AppID' : '尚未找到本次提交的 AppID',
        body: matches
          ? '无法确认本次密钥是否更新。请查看账号在线状态，确认需要更改后再提交。'
          : '本次保存尚未得到确认。可以稍后再核对，或继续接入。',
        reviewed: true,
      })
    }

    const saveManual = () => saveBot(manual.appId, manual.appSecret, false)
    manualDirtyRef.current = dirty
    manualActionsRef.current = { save: saveManual, discard: discardManual }

    React.useEffect(() => {
      if (!wizardSaveRef) return undefined
      wizardSaveRef.current = () => manualActionsRef.current.save()
      return () => { wizardSaveRef.current = null }
    }, [wizardSaveRef])
    React.useEffect(() => { onDraftChange?.(dirty) }, [dirty, onDraftChange])
    React.useEffect(() => { onBusyChange?.(Boolean(busy || task)) }, [busy, task, onBusyChange])

    React.useEffect(() => {
      if (typeof dirtyForms?.register !== 'function') return undefined
      const handle = dirtyForms.register({
        id: 'roost-connection-bot-credentials',
        label: '机器人 AppID 与 AppSecret',
        timeoutMs: 65000,
        isDirty: () => manualDirtyRef.current,
        save: () => manualActionsRef.current.save(),
        discard: () => manualActionsRef.current.discard(),
      })
      manualHandleRef.current = handle
      return () => {
        handle.dispose()
        manualHandleRef.current = null
      }
    }, [dirtyForms])

    React.useEffect(() => {
      manualHandleRef.current?.notify?.()
    }, [manual.appId, manual.appSecret])

    const endScan = (error = null) => {
      stopPolling()
      setTask(null)
      setIssue(error)
    }

    const poll = async (taskId, current, deadline, failures = 0) => {
      if (current !== generation.current) return
      const expired = { title: '二维码已过期', body: '请生成新二维码，用手机 QQ 重新扫码。' }
      if (Date.now() >= deadline) return endScan(expired)
      let result
      try {
        result = await api.post('/setup/qr/poll', { taskId }, {
          key: 'connections:qr-poll', timeoutMs: 15000,
        })
      } catch {}
      if (current !== generation.current) return
      const outcome = outcomeOf(result)
      const value = payloadOf(result)
      const status = outcome.status || value?.status
      if (status === 'done' && outcome.kind === 'ok') {
        endScan()
        await saveBot(value?.appId, value?.appSecret, true)
        return
      }
      if (status === 'expired') return endScan(expired)
      if (outcome.kind === 'unavailable' && !status && failures < 2) {
        setIssue({ title: '网络暂时中断', body: '正在尝试恢复连接，请保留此页面。' })
        timer.current = setTimeout(() => void poll(taskId, current, deadline, failures + 1), 3000)
        return
      }
      if (outcome.kind !== 'ok' || status !== 'pending') {
        return endScan({ title: '未能确认扫码结果', body: '请检查网络和 Roost 服务，然后重新生成二维码。' })
      }
      setIssue(null)
      timer.current = setTimeout(() => void poll(taskId, current, deadline), 1600)
    }

    const startQr = async () => {
      if (generating.current || busy || writing.current || dirty || uncertain.current) return
      generating.current = true
      endScan()
      const current = generation.current
      const cancelled = () => current !== generation.current
      try {
        if (service && needsStart) {
          setBusy('正在启动 Roost')
          let state = await service.read()
          if (cancelled()) return
          if (state.kind === 'stopped') state = (await service.startAndCheck(cancelled)).readback
          if (cancelled()) return
          if (state.kind !== 'running') {
            setIssue({ title: 'Roost 尚未就绪', body: '暂时无法生成二维码。请检查服务状态后重试。', service: true })
            return
          }
          setNeedsStart(false)
        }
        setBusy('正在生成二维码')
        const result = await api.post('/setup/qr/start', {}, {
          write: true, key: 'connections:qr-start', timeoutMs: 15000,
        })
        if (cancelled()) return
        const value = payloadOf(result)
        const taskId = String(value?.taskId || '').trim()
        const qrSvg = sanitizeQrSvg(value?.qrSvg)
        const qrUrl = officialQrLink(value?.qrUrl, taskId)
        if (!taskId || (!qrSvg && !qrUrl)) throw new Error('Missing QR')
        setTask({ qrSvg, qrUrl })
        const deadline = Date.now() + 10 * 60 * 1000
        timer.current = setTimeout(() => void poll(taskId, current, deadline), 900)
      } catch {
        if (!cancelled()) setIssue({
          title: '未能生成二维码',
          body: '请确认网络和 Roost 服务可用，再重新生成。已有机器人也可以手动接入。',
          service: true,
        })
      } finally {
        generating.current = false
        if (!cancelled()) setBusy('')
      }
    }

    if (!options) return h('div', { role: 'status' }, '正在读取接入方式…')
    if (!options.length) return h(Notice, { tone: 'warn', title: '暂时读不到接入方式' },
      h(Button, { onClick: loadRegistrations }, '重新读取接入方式'))

    const changeMethod = next => {
      if (dirty || busy || uncertain.current || next === method) return
      endScan()
      setMethod(next)
    }
    const choicesDisabled = Boolean(busy || dirty || uncertain.current)
    const choice = compact
      ? h(Field, { label: '接入方式' },
          h('select', {
            className: 'rpp-select', value: method, disabled: choicesDisabled,
            onChange: event => changeMethod(event.target.value),
          }, options.map(item => h('option', { key: item.name, value: item.name }, item.label || item.name))))
      : h('fieldset', { className: 'rpp-registration-options', disabled: choicesDisabled },
          h('legend', null, '选择接入方式'),
          h('div', { className: 'rpp-grid' },
            options.map(({ name }) => h('label', { key: name, className: 'rpp-registration-choice' },
              h('input', {
                type: 'radio', name: 'roost-registration', value: name, checked: method === name,
                onChange: () => changeMethod(name),
              }),
              h('span', null,
                h('strong', null, name === 'qr' ? '手机 QQ 扫码' : '手动填写凭证'),
                h('span', { className: 'rpp-note' }, name === 'qr'
                  ? '首次使用推荐，按手机提示创建机器人' : '从 QQ 开放平台复制 AppID 和 AppSecret'))))))
    const manualField = (key, label) => h(Field, { label },
      h('input', {
        className: 'rpp-input', type: 'password', autoComplete: 'off', spellCheck: false,
        placeholder: '粘贴机器人的 ' + label, value: manual[key],
        disabled: Boolean(busy || uncertain.current),
        onChange: event => {
          const value = event.target.value
          setManual(previous => ({ ...previous, [key]: value }))
          setIssue(null)
        },
      }))
    const chooseAgain = () => {
      uncertain.current = ''
      setIssue(null)
    }
    const action = manualSelected
      ? h('div', { className: 'rpp-stack' },
          h('div', { className: 'rpp-registration-copy' },
            '在机器人的开发设置中找到以下两项。保存后会清空输入框，请妥善保管 AppSecret。'),
          h('div', { className: 'rpp-grid' }, manualField('appId', 'AppID'), manualField('appSecret', 'AppSecret')),
          h('div', { className: 'rpp-row' },
            !wizardSaveRef && !uncertain.current && h(Button, {
              variant: 'primary', busy: Boolean(busy),
              disabled: !manual.appId.trim() || !manual.appSecret.trim(), onClick: saveManual,
            }, busy || (needsStart ? '保存并启动服务' : '保存并连接')),
            h(Button, {
              variant: 'quiet', disabled: Boolean(busy) || !dirty, onClick: discardManual,
            }, '清空输入')),
          dirty && !uncertain.current && h('div', { className: 'rpp-note' }, '切换接入方式前请先清空输入。'))
      : !uncertain.current && h('div', { className: task ? 'rpp-registration-scan' : 'rpp-stack' },
          task?.qrSvg && h('div', {
            className: 'rpp-qr', role: 'img', 'aria-label': 'QQ 机器人接入二维码',
            dangerouslySetInnerHTML: { __html: task.qrSvg },
          }),
          h('div', { className: 'rpp-stack' },
            task && h('div', { role: 'status' }, h(Status, { tone: 'info' }, '等待手机确认')),
            (!issue || task) && h('div', { className: 'rpp-registration-copy' }, task
              ? (task.qrSvg ? '打开手机 QQ，选择「扫一扫」，按手机提示确认。' : '请打开 QQ 官方接入页完成确认。')
                + '请保持此页打开，Roost 会自动保存并连接。'
              : '生成二维码后，用手机 QQ 扫码并确认。Roost 会自动保存凭证并检查机器人是否在线。'),
            h('div', { className: 'rpp-row' },
              task && !task.qrSvg && h('a', {
                className: 'rpp-link-button', href: task.qrUrl, target: '_blank', rel: 'noopener noreferrer',
              }, '打开 QQ 官方接入页'),
              !task && h(Button, {
                variant: 'primary', busy: Boolean(busy), onClick: startQr,
              }, busy || (needsStart ? '启动并生成二维码' : issue ? '重新生成二维码' : '生成二维码')),
              task && h(Button, { onClick: () => endScan() }, '停止等待'))))
    return h('div', { className: 'rpp-stack rpp-registration' },
      replacing && h(Notice, { tone: 'warn', title: '更换默认机器人的凭证' },
        '扫码确认或手动保存后，将替换原凭证。Roost 会重新连接，期间消息收发可能短暂中断。'),
      choice,
      h('div', { className: compact ? 'rpp-stack' : 'rpp-card rpp-surface rpp-stack' },
        issue && h(Notice, { tone: uncertain.current || task ? 'warn' : 'bad', title: issue.title }, issue.body),
        uncertain.current && h('div', { className: 'rpp-row' },
          h(Button, { variant: 'primary', busy: Boolean(busy), onClick: confirmWrite }, busy || '核对本机配置'),
          issue?.reviewed && h(Button, { disabled: Boolean(busy), onClick: chooseAgain }, manualSelected ? '继续编辑' : '重新接入')),
        action,
        issue?.service && onManage && h('div', null, h(Button, { onClick: onManage }, '前往服务启停')),
        onCancel && !dirty && !busy && !uncertain.current && h('div', null,
          h(Button, { variant: 'quiet', onClick: onCancel }, '取消更换'))))
  }

  function PairOwnerPanel({
    api,
    requestScope,
    dirtyForms = null,
    onChanged = null,
    onPairSaved = null,
    verificationFailed = false,
    onBusyChange = null,
    onManage = null,
    compact = false,
  }) {
    const [setup, setSetup] = React.useState(null)
    const [pair, setPair] = React.useState(null)
    const [busy, setBusy] = React.useState('')
    const [saveState, setSaveState] = React.useState(null)
    const [checkState, setCheckState] = React.useState(null)
    const [ownerId, setOwnerId] = React.useState('')
    const [error, setError] = React.useState('')
    const ownerDirtyRef = React.useRef(false)
    const ownerActionsRef = React.useRef({})
    const ownerHandleRef = React.useRef(null)
    const changing = React.useRef(false)
    React.useEffect(() => { onBusyChange?.(!!busy) }, [busy, onBusyChange])

    const load = React.useCallback(async () => {
      const capture = requestScope?.capture?.('connections:pair-owner')
      try {
        const [setupResult, pairResult] = await Promise.all([
          api.get('/setup', { signal: capture?.signal, key: 'connections:pair-owner:setup' }),
          api.get('/roost/pair', { signal: capture?.signal, key: 'connections:pair-owner:pair' }),
        ])
        if (capture && !capture.isCurrent()) return
        const setupValue = payloadOf(setupResult)
        const pairValue = payloadOf(pairResult)
        if (setupValue) setSetup(setupValue)
        setPair(pairValue?.stale ? null : pairValue)
        const firstError = outcomeOf(setupResult).kind !== 'ok'
          ? messageOf(setupResult, '读不到主人状态')
          : outcomeOf(pairResult).kind !== 'ok' || pairValue?.stale
            ? messageOf(pairResult, '读不到直连状态')
            : ''
        setError(firstError)
      } finally {
        capture?.complete?.()
      }
    }, [api, requestScope])

    React.useEffect(() => {
      void load()
      return () => requestScope?.cancel?.('connections:pair-owner')
    }, [load, requestScope])

    const run = async (id, action, successLabel) => {
      if (changing.current) return null
      changing.current = true
      setBusy(id)
      setError('')
      if (id === 'enable' || id === 'disable') setCheckState(null)
      try {
        const result = await action()
        const value = payloadOf(result)
        const outcome = outcomeOf(result)
        if (outcome.kind !== 'ok' || value?.ok === false) {
          const uncertain = outcome.mayHaveCommitted === true
            || outcome.code === 'timeout'
            || outcome.httpStatus >= 500
          setError(uncertain
            ? `${value?.message || messageOf(result, `${successLabel}结果未确认`)}。修改结果可能已经提交，请先重新读取状态，不要直接重复保存。`
            : value?.message || messageOf(result, `${successLabel}失败`))
          setSaveState({ tone: 'bad', label: uncertain ? '结果待确认' : `${successLabel}失败` })
          return null
        }
        setSaveState({ tone: 'good', label: successLabel })
        if (id === 'enable') onPairSaved?.()
        await load()
        onChanged?.(value)
        return value
      } catch (runError) {
        setError(`${String(runError?.message || runError)}。请重新读取状态确认结果。`)
        setSaveState({ tone: 'bad', label: '结果待确认' })
        return null
      } finally {
        changing.current = false
        setBusy('')
      }
    }

    const checkLink = async () => {
      if (changing.current) return
      changing.current = true
      setBusy('test')
      setCheckState({ tone: 'info', label: '检测中' })
      setError('')
      try {
        const check = await testDirectLink(api, { timeoutMs: 12000, key: 'connections:pair-test' })
        setCheckState(check.passed
          ? { tone: 'good', label: '本机已订阅消息' }
          : { tone: 'bad', label: '自测未通过' })
        if (!check.passed) setError(check.message)
      } catch {
        setCheckState({ tone: 'bad', label: '检测失败' })
        setError('无法检查本机的消息连接，请确认 Roost 服务正在运行后重试。')
      } finally {
        changing.current = false
        setBusy('')
      }
    }

    const bindOwner = async () => {
      const value = String(ownerId || '').trim()
      if (!/^[0-9A-Fa-f]{16,64}$/.test(value)) {
        setError('请输入 16–64 位十六进制主人 ID。')
        return {
          kind: 'refused',
          message: '主人 ID 格式不完整',
          field: 'ownerId',
        }
      }
      const saved = await run('bind', () => api.post('/setup/owner/bind', {
        openid: value,
        remove: false,
      }, {
        write: true,
        key: 'connections:owner-bind',
      }), '主人已绑定')
      if (saved) {
        setOwnerId('')
        ownerDirtyRef.current = false
      }
      return saved
    }

    const discardOwner = () => {
      setOwnerId('')
      ownerDirtyRef.current = false
      setError('')
    }

    ownerDirtyRef.current = Boolean(ownerId)
    ownerActionsRef.current = {
      save: bindOwner,
      discard: discardOwner,
    }

    React.useEffect(() => {
      if (typeof dirtyForms?.register !== 'function') return undefined
      const handle = dirtyForms.register({
        id: 'roost-connection-owner-id',
        label: '新增主人 ID',
        timeoutMs: 15000,
        isDirty: () => ownerDirtyRef.current === true,
        getValue: () => ({ hasOwnerId: Boolean(ownerId) }),
        save: () => ownerActionsRef.current.save?.(),
        discard: () => ownerActionsRef.current.discard?.(),
      })
      ownerHandleRef.current = handle
      return () => {
        handle.dispose()
        ownerHandleRef.current = null
      }
    }, [dirtyForms])

    React.useEffect(() => {
      ownerHandleRef.current?.notify?.()
    }, [ownerId])

    const owners = Array.isArray(setup?.owners) ? setup.owners : []
    const main = Array.isArray(setup?.bots) ? setup.bots.find(bot => bot?.id === 'main') : null
    const ownerBound = (main?.ownerCount ?? setup?.ownerCount ?? owners.length) > 0
    const { canTest, subscribed } = directLinkState(pair)
    const failed = verificationFailed || checkState?.tone === 'bad'
    const linkStatus = !canTest
      ? { tone: 'unknown', label: !pair ? (error ? '直连状态未知' : '正在读取直连状态') : '待配对' }
      : failed ? { tone: 'bad', label: '直连验证失败' }
        : checkState?.tone === 'good' || subscribed === true ? { tone: 'good', label: '本机已订阅消息' }
          : subscribed === false ? { tone: 'warn', label: '本机尚未接收消息' }
            : { tone: 'info', label: '已配对，待验证' }
    const bindingCapability = ownerBindingCapability(setup)

    return h('div', { className: 'rpp-stack', inert: busy ? true : undefined },
      compact ? h('div', { className: 'rpp-row' },
        h(Status, { tone: linkStatus.tone }, linkStatus.label),
        h(Status, { tone: ownerBound ? 'good' : 'unknown' },
          ownerBound ? '已绑定主人' : '主人可选')) : h('div', { className: 'rpp-grid' },
        h(StatusCard, {
          title: 'Roost 直连',
          compact: true,
          icon: 'connections',
          status: linkStatus,
          source: '/roost/pair',
          checkedAt: pair ? Date.now() : 0,
        },
          (!canTest || pair?.step === 'not-subscribed' && !checkState) && pair?.step !== 'ready' && pair?.text
            ? h('div', { className: 'rpp-note' }, pair.text) : null,
          pair?.self?.url ? h('div', { className: 'rpp-note' }, pair.self.url) : null,
          pair?.host?.error ? h('div', { className: 'rpp-error' }, pair.host.error) : null),
        h(StatusCard, {
          title: '主人绑定',
          compact: true,
          icon: 'permissions',
          status: {
            tone: owners.length ? 'good' : 'warn',
            label: owners.length ? `已绑定 ${owners.length} 个主人` : '尚未绑定主人',
          },
          source: '/setup',
          checkedAt: setup ? Date.now() : 0,
        },
          owners.length
            ? h('div', { className: 'rpp-note' }, '主人 ID 仅以脱敏片段显示。')
            : h('div', { className: 'rpp-note' }, '绑定后才能确认主人权限与发送目标。'))),
      error ? h(Notice, { tone: 'bad', title: '直连或主人状态需要处理' }, error) : null,
      !pair && error && h('div', null, h(Button, { onClick: load }, '重新读取直连状态')),
      compact && canTest && (failed || subscribed === false) && h('div', { className: 'rpp-note' },
        '刚启动时可稍候再点「下一步」。若仍收不到消息，请重新配对，无需重新注册 QQ。'),
      compact && saveState?.tone === 'good' && h('div', { role: 'status' }, saveState.label),
      (!compact || !canTest || subscribed !== true || failed) && h('div', { className: 'rpp-row' },
        h(Button, {
          variant: canTest && !failed ? 'secondary' : 'primary',
          busy: busy === 'enable',
          disabled: !pair,
          onClick: () => run('enable', () => api.post('/roost/pair/enable', {}, {
            write: true,
            key: 'connections:pair-enable',
          }), '直连配置已保存'),
        }, canTest ? '重新配对' : '建立直连配对'),
        compact ? null : h(Button, {
          busy: busy === 'test',
          disabled: !canTest,
          onClick: checkLink,
        }, '测试直连'),
        !compact && h(Button, {
          variant: 'quiet',
          disabled: !pair?.self?.enabled || busy !== '',
          onClick: () => run('disable', () => api.post('/roost/pair/disable', {}, {
            write: true,
            key: 'connections:pair-disable',
          }), '直连已关闭'),
        }, '关闭直连')),
      h(compact ? 'details' : React.Fragment, compact ? { className: 'rpp-owner-options' } : null,
        compact ? h('summary', null, ownerBound ? '管理主人' : '绑定主人（可选）') : null,
      bindingCapability.kind !== 'available'
        ? h(Notice, {
            tone: bindingCapability.kind === 'service-offline' ? 'bad' : 'warn',
            title: bindingCapability.title,
          },
            h('div', { className: 'rpp-stack' },
              h('span', null, bindingCapability.message),
              bindingCapability.canManage && onManage
                ? h(Button, {
                    variant: 'secondary',
                    onClick: () => onManage?.(),
                  }, '前往服务启停')
                : null))
        : h('div', { className: 'rpp-stack' },
            owners.map((id) => h('div', { className: 'rpp-list-row', key: id },
              h('div', { className: 'rpp-list-row-main' },
                h('div', { className: 'rpp-list-row-title rpp-code' }, `${id.slice(0, 8)}…${id.slice(-4)}`),
                h('div', { className: 'rpp-list-row-meta' }, '已绑定的主人')),
              h(Button, {
                variant: 'danger',
                busy: busy === `remove:${id}`,
                onClick: () => run(`remove:${id}`, () => api.post('/setup/owner/bind', {
                  openid: id,
                  remove: true,
                }, {
                  write: true,
                  key: `connections:owner-remove:${id}`,
                }), '主人已解绑'),
              }, '解绑'))),
            h('div', { className: 'rpp-row', style: { alignItems: 'end' } },
              h(Field, {
                label: '新增主人 openid',
                hint: '16–64 位十六进制。输入仅在当前组件内存中。',
              },
                h('input', {
                  className: 'rpp-input rpp-code',
                  value: ownerId,
                  disabled: Boolean(busy),
                  spellCheck: false,
                  autoComplete: 'off',
                  placeholder: '例如 32 位 QQ openid',
                  onChange: (event) => setOwnerId(event.target.value.trim()),
                })),
              h(Button, {
                variant: 'primary',
                busy: busy === 'bind',
                disabled: !/^[0-9A-Fa-f]{16,64}$/.test(ownerId),
                onClick: bindOwner,
              }, '绑定主人')))),
      !compact && h(SaveCheck, { saved: saveState, checked: checkState }),
      !compact && h('div', { className: 'rpp-note' }, '直连自测只检查配对通道。请在 QQ 会话中验证实际收发。'))
  }

  function AccountStatus({ api, requestScope }) {
    const [state, setState] = React.useState({ status: 'loading', value: null, error: '', checkedAt: 0 })
    const generation = React.useRef(0)
    const load = React.useCallback(async () => {
      const current = ++generation.current
      try {
        const result = await readAccountBots({ api, requestScope })
        if (current !== generation.current) return
        const value = payloadOf(result)
        if (outcomeOf(result).kind === 'ok') {
          setState({ status: 'ready', value, error: '', checkedAt: Date.now() })
        } else {
          setState((previous) => ({
            status: previous.value ? 'stale' : 'error',
            value: previous.value,
            error: messageOf(result, '读不到账号在线状态'),
            checkedAt: previous.checkedAt,
          }))
        }
      } catch (error) {
        if (current !== generation.current) return
        setState((previous) => ({
          status: previous.value ? 'stale' : 'error',
          value: previous.value,
          error: String(error?.message || error),
          checkedAt: previous.checkedAt,
        }))
      }
    }, [api, requestScope])

    React.useEffect(() => {
      void load()
      return () => {
        generation.current += 1
        requestScope?.cancel?.(CONNECTION_ACCOUNT_KEYS.page)
        requestScope?.cancel?.(CONNECTION_ACCOUNT_KEYS.request)
      }
    }, [load, requestScope])

    const account = botSummary(state.value)
    const tone = state.status === 'stale'
      ? 'stale'
      : state.value?.ok === false || state.status === 'error'
        ? 'bad'
        : account.online > 0
          ? 'good'
          : state.status === 'loading'
            ? 'info'
            : account.total > 0
              ? 'warn'
              : 'unknown'
    const label = tone === 'good'
      ? `${account.online}/${account.total} 个账号在线`
      : tone === 'bad'
        ? '账号状态读取失败'
        : tone === 'stale'
          ? '账号状态已过期'
          : tone === 'warn'
            ? '账号已配置但未在线'
            : tone === 'info'
              ? '正在读取账号状态'
              : '暂未读取账号'

    return h(StatusCard, {
      title: 'QQ 账号',
      compact: true,
      icon: 'account',
      status: { tone, label },
      source: '/account/bots（账号在线状态）',
      checkedAt: state.checkedAt,
      action: h(Button, { onClick: load }, '重新检查账号'),
    },
      account.bots.length
        ? h('div', { className: 'rpp-list' },
            account.bots.map((bot, index) => h('div', {
              className: 'rpp-list-row',
              key: bot?.id || bot?.appId || index,
            },
              h('div', { className: 'rpp-list-row-main' },
                h('div', { className: 'rpp-list-row-title' }, bot?.name || bot?.id || `机器人 ${index + 1}`),
                h('div', { className: 'rpp-list-row-meta' },
                  `${bot?.online === true || bot?.state === 'online' ? '在线' : bot?.state || '未知'}`
                  + (bot?.appId ? ` · AppID ${String(bot.appId).slice(0, 4)}…` : '')))))
          )
        : state.error
          ? h('div', { className: 'rpp-error' }, state.error)
          : h('div', { className: 'rpp-note' }, '尚未读取到账号。扫码或配置机器人后再检查。'))
  }

  return {
    AccountStatus,
    PairOwnerPanel,
    RegistrationFlow,
    sanitizeQrSvg,
  }
}

