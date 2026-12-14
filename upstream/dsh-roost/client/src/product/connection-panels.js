import { createUi, messageOf, outcomeOf, payloadOf } from './ui.js'

export const CONNECTION_ACCOUNT_KEYS = Object.freeze({
  page: 'connections:account-page',
  request: 'connections:account-request',
})

export function ownerBindingCapability(setup) {
  if (!setup || typeof setup !== 'object') {
    return Object.freeze({
      kind: 'loading',
      title: '主人绑定能力待读取',
      message: '正在检查当前服务和机器人框架。',
      canManage: true,
    })
  }
  if (setup.running === false) {
    return Object.freeze({
      kind: 'service-offline',
      title: 'Roost 服务未运行',
      message: '请先启动服务，再检查当前框架是否支持在页面内绑定主人。',
      canManage: true,
    })
  }
  if (setup.running !== true) {
    return Object.freeze({
      kind: 'service-unknown',
      title: 'Roost 服务状态暂未确认',
      message: '请重新检查服务状态，或前往高级机器人管理继续。',
      canManage: true,
    })
  }
  if (setup.ownersApi === false) {
    return Object.freeze({
      kind: 'unsupported',
      title: '当前框架不支持页面内绑定',
      message: '可从高级机器人管理继续绑定主人，或升级服务所使用的 Roost 框架。',
      canManage: true,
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
    message: '请重新检查，或前往高级机器人管理继续。',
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
  return out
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
  }) {
    const [registrations, setRegistrations] = React.useState({
      status: 'loading',
      value: null,
      error: '',
    })
    const [method, setMethod] = React.useState('')
    const [manual, setManual] = React.useState({ appId: '', appSecret: '' })
    const [task, setTask] = React.useState(null)
    const [registration, setRegistration] = React.useState(null)
    const [busy, setBusy] = React.useState(false)
    const [saveState, setSaveState] = React.useState(null)
    const [checkState, setCheckState] = React.useState(null)
    const [error, setError] = React.useState('')
    const pollGeneration = React.useRef(0)
    const pollTimer = React.useRef(null)
    const generations = React.useRef({
      registrations: 0,
      save: 0,
      poll: 0,
    })
    const manualDirtyRef = React.useRef(false)
    const manualActionsRef = React.useRef({})
    const manualHandleRef = React.useRef(null)

    const stopPolling = React.useCallback(() => {
      pollGeneration.current += 1
      if (pollTimer.current !== null) {
        clearTimeout(pollTimer.current)
        pollTimer.current = null
      }
    }, [])

    const loadRegistrations = React.useCallback(async () => {
      const generation = ++generations.current.registrations
      try {
        const result = await api.get('/registrations', {
          key: 'connections:registrations',
        })
        const outcome = outcomeOf(result)
        if (generation !== generations.current.registrations) return
        const value = payloadOf(result)
        if (outcome.kind === 'ok') {
          setRegistrations({ status: 'ready', value, error: '' })
          const options = Array.isArray(value?.list) ? value.list : []
          setMethod((current) => current || String(value?.current || options[0]?.name || ''))
        } else {
          setRegistrations((previous) => ({
            status: previous.value ? 'stale' : 'error',
            value: previous.value,
            error: messageOf(result, '读不到注册方式'),
          }))
        }
      } catch (loadError) {
        if (generation !== generations.current.registrations) return
        setRegistrations((previous) => ({
          status: previous.value ? 'stale' : 'error',
          value: previous.value,
          error: String(loadError?.message || loadError),
        }))
      }
    }, [api, requestScope])

    React.useEffect(() => {
      void loadRegistrations()
      return () => {
        stopPolling()
        generations.current.save++
        generations.current.registrations++
        requestScope?.cancel?.('connections:registrations')
      }
    }, [loadRegistrations, requestScope, stopPolling])

    const saveBot = React.useCallback(async (appId, appSecret, fromRegistration = false) => {
      if (!appId || !appSecret) {
        setError('AppID 和 AppSecret 都要填写')
        return null
      }
      setBusy(true)
      setError('')
      setSaveState({ tone: 'info', label: '写入中' })
      const generation = ++generations.current.save
      try {
        const result = await api.post('/setup/bot', {
          name: 'main',
          appId: String(appId).trim(),
          appSecret: String(appSecret).trim(),
        }, {
          write: true,
          key: 'connections:bot-save',
        })
        if (generation !== generations.current.save) return null
        const outcome = outcomeOf(result)
        if (outcome.kind !== 'ok') {
          const uncertain = outcome.mayHaveCommitted === true
            || outcome.code === 'timeout'
            || outcome.httpStatus >= 500
          setSaveState({ tone: 'bad', label: uncertain ? '结果待确认' : '写入失败' })
          setError(uncertain
            ? `${messageOf(result, '机器人配置保存结果未确认')}。保存可能已经提交，当前输入仍保留；请先重新读取状态，不要直接重复保存。`
            : messageOf(result, '机器人配置没有保存'))
          return null
        }
        setSaveState({ tone: 'good', label: '已写入' })
        setManual({ appId: '', appSecret: '' })
        manualDirtyRef.current = false
        if (fromRegistration) onSaved?.(payloadOf(result))
        return payloadOf(result)
      } catch (saveError) {
        if (generation !== generations.current.save) return null
        setSaveState({ tone: 'bad', label: '结果未确认' })
        setError(`${String(saveError?.message || saveError)}。保存可能已经提交，当前输入仍保留；请先重新读取状态。`)
        return null
      } finally {
        if (generation === generations.current.save) setBusy(false)
      }
    }, [api, onSaved, requestScope])

    const saveManual = async () => {
      const saved = await saveBot(manual.appId, manual.appSecret)
      setCheckState({
        tone: saved ? 'good' : 'bad',
        label: saved ? '凭证已保存' : '凭证保存失败',
        checkedAt: saved ? Date.now() : 0,
      })
      return saved
    }

    const discardManual = () => {
      setManual({ appId: '', appSecret: '' })
      manualDirtyRef.current = false
      setCheckState(null)
    }

    manualDirtyRef.current = Boolean(manual.appId.trim() || manual.appSecret.trim())
    manualActionsRef.current = {
      save: saveManual,
      discard: discardManual,
    }

    React.useEffect(() => {
      if (!wizardSaveRef) return undefined
      wizardSaveRef.current = () => manualActionsRef.current.save()
      return () => { wizardSaveRef.current = null }
    }, [wizardSaveRef])
    React.useEffect(() => { onDraftChange?.(manualDirtyRef.current) }, [manual, onDraftChange])
    React.useEffect(() => { onBusyChange?.(busy) }, [busy, onBusyChange])

    React.useEffect(() => {
      if (typeof dirtyForms?.register !== 'function') return undefined
      const handle = dirtyForms.register({
        id: 'roost-connection-bot-credentials',
        label: '机器人 AppID 与 AppSecret',
        timeoutMs: 15000,
        isDirty: () => manualDirtyRef.current === true,
        getValue: () => ({
          hasAppId: Boolean(manual.appId),
          hasAppSecret: Boolean(manual.appSecret),
        }),
        save: () => manualActionsRef.current.save?.(),
        discard: () => manualActionsRef.current.discard?.(),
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

    const poll = React.useCallback(async (taskId, generation) => {
      pollTimer.current = null
      if (!taskId || generation !== pollGeneration.current) return
      const pollGenerationAtStart = ++generations.current.poll
      try {
        const result = await api.post('/setup/qr/poll', { taskId }, {
          key: `connections:qr-poll:${taskId}`,
          timeoutMs: 10000,
        })
        if (generation !== pollGeneration.current
          || pollGenerationAtStart !== generations.current.poll) return
        const outcome = outcomeOf(result)
        const value = payloadOf(result)
        const status = String(outcome.status || value?.status || '')
        setRegistration({ status, taskId, checkedAt: Date.now() })

        if (status === 'done') {
          stopPolling()
          const saved = await saveBot(value?.appId, value?.appSecret, true)
          setManual({ appId: '', appSecret: '' })
          setTask(null)
          setCheckState({
            tone: saved ? 'good' : 'bad',
            label: saved ? '凭证已保存，账号在线状态待读取' : '凭证保存失败',
          })
          return
        }
        if (status === 'expired' || status === 'error' || outcome.kind === 'refused') {
          stopPolling()
          setError(value?.message || messageOf(result, status === 'expired' ? '二维码已过期' : '扫码失败'))
          setCheckState({ tone: status === 'expired' ? 'stale' : 'bad', label: status === 'expired' ? '二维码已过期' : '注册失败' })
          return
        }
        pollTimer.current = setTimeout(() => {
          void poll(taskId, generation)
        }, 1600)
      } catch (pollError) {
        if (generation !== pollGeneration.current
          || pollGenerationAtStart !== generations.current.poll) return
        setError(String(pollError?.message || pollError))
        setCheckState({ tone: 'bad', label: '轮询失败' })
        pollTimer.current = setTimeout(() => {
          void poll(taskId, generation)
        }, 3000)
      }
    }, [api, requestScope, saveBot, stopPolling])

    const startQr = async () => {
      stopPolling()
      const generation = pollGeneration.current
      setTask(null)
      setBusy(true)
      setError('')
      setRegistration(null)
      setCheckState({ tone: 'info', label: '正在生成二维码' })
      try {
        const result = await api.post('/setup/qr/start', {}, {
          write: true,
          key: 'connections:qr-start',
        })
        if (generation !== pollGeneration.current) return
        const value = payloadOf(result)
        if (outcomeOf(result).kind !== 'ok' || !value?.taskId) {
          setCheckState({ tone: 'bad', label: '二维码生成失败' })
          setError(messageOf(result, '没有拿到注册任务'))
          return
        }
        const next = {
          taskId: String(value.taskId),
          qrSvg: String(value.qrSvg || ''),
          qrUrl: String(value.qrUrl || ''),
          status: 'pending',
          checkedAt: Date.now(),
        }
        setTask(next)
        setRegistration(next)
        setCheckState({ tone: 'info', label: '等待扫码' })
        pollTimer.current = setTimeout(() => {
          void poll(next.taskId, generation)
        }, 900)
      } catch (startError) {
        if (generation !== pollGeneration.current) return
        setCheckState({ tone: 'bad', label: '二维码生成失败' })
        setError(String(startError?.message || startError))
      } finally {
        setBusy(false)
      }
    }

    const options = Array.isArray(registrations.value?.list) ? registrations.value.list : []
    const manualSelected = method === 'manual'
    const currentStatus = registration?.status || (checkState?.label?.includes('等待') ? 'pending' : '')

    return h('div', { className: 'rpp-stack' },
      compact ? null : h(Notice, { tone: 'info', title: '账号在线不等于注册成功' },
        '扫码只负责取得并写回机器人凭证；写入后还要分别读取账号在线状态和直连状态。'),
      h('div', { className: 'rpp-row' },
        h(Field, {
          label: '接入方式',
          hint: '接入方式由桌面宿主提供。',
        },
          h('select', {
            className: 'rpp-select',
            value: method,
            onChange: (event) => {
              stopPolling()
              setTask(null)
              setRegistration(null)
              setMethod(event.target.value)
            },
            disabled: registrations.status === 'loading' || busy || Boolean(wizardSaveRef && manualDirtyRef.current),
          },
            options.length
              ? options.map((item) => h('option', {
                  key: item.name,
                  value: item.name,
                }, item.label || item.name))
              : h('option', { value: '' }, '暂未读取接入方式')))),
      registrations.error && h(Notice, { tone: 'warn', title: '接入方式读取失败' },
        h(Button, { onClick: loadRegistrations }, '重新读取接入方式')),
      error ? h(Notice, { tone: 'bad', title: '接入未完成' }, error) : null,
      manualSelected
        ? h('div', { className: 'rpp-grid' },
            h(Field, {
              label: 'AppID',
              hint: '只保留在当前页面，保存成功后立即清空。',
            },
              h('input', {
                className: 'rpp-input',
                type: 'password',
                autoComplete: 'off',
                value: manual.appId,
                  disabled: busy,
                onChange: (event) => setManual((current) => ({ ...current, appId: event.target.value })),
              })),
            h(Field, {
              label: 'AppSecret',
              hint: '不会写入向导进度或诊断导出。',
            },
              h('input', {
                className: 'rpp-input',
                type: 'password',
                autoComplete: 'off',
                value: manual.appSecret,
                  disabled: busy,
                onChange: (event) => setManual((current) => ({ ...current, appSecret: event.target.value })),
              })),
            h('div', { className: 'rpp-row' },
              wizardSaveRef ? h(Button, {
                variant: 'quiet',
                disabled: busy || !manualDirtyRef.current,
                onClick: discardManual,
              }, '清空输入') : h(Button, {
                variant: 'primary',
                busy,
                disabled: !manual.appId.trim() || !manual.appSecret.trim(),
                onClick: saveManual,
              }, '保存机器人凭证')))
        : h('div', { className: 'rpp-stack' },
            h('div', { className: 'rpp-row' },
              h(Button, {
                variant: 'primary',
                busy,
                disabled: !method || registrations.status === 'loading',
                onClick: startQr,
              }, task?.taskId ? '生成新二维码' : '开始扫码注册'),
              task?.taskId
                ? h(Button, {
                    onClick: () => {
                      stopPolling()
                      setTask(null)
                      setRegistration(null)
                      setCheckState({ tone: 'stale', label: '已停止等待' })
                    },
                  }, '停止等待')
                : null),
            task?.qrSvg
              ? h('div', { className: 'rpp-qr', dangerouslySetInnerHTML: { __html: sanitizeQrSvg(task.qrSvg) } })
              : task?.qrUrl
                ? h('a', { className: 'rpp-link-button', href: task.qrUrl, target: '_blank', rel: 'noopener noreferrer' }, '打开注册链接')
                : null,
            task?.taskId
              ? h('div', { className: 'rpp-note' },
                  `当前任务：${task.taskId} · 状态：${currentStatus || 'pending'}`
                  + (registration?.checkedAt ? ` · 检查：${formatterDate(registration.checkedAt)}` : ''))
              : null),
      !wizardSaveRef || busy || task?.taskId || error ? h(SaveCheck, { saved: saveState, checked: checkState }) : null,
      compact ? null : h('div', { className: 'rpp-note' },
        registrations.error
          ? `接入方式读取失败：${registrations.error}`
          : `来源：/registrations、/setup/qr/start、/setup/qr/poll、/setup/bot`))
  }

  function PairOwnerPanel({
    api,
    requestScope,
    dirtyForms = null,
    onChanged = null,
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
        if (pairValue) setPair(pairValue)
        const firstError = outcomeOf(setupResult).kind !== 'ok'
          ? messageOf(setupResult, '读不到主人状态')
          : outcomeOf(pairResult).kind !== 'ok'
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
    const paired = pair?.step === 'ready' && pair.self?.enabled === true && pair.self?.tokenSet === true
    const bindingCapability = ownerBindingCapability(setup)

    return h('div', { className: 'rpp-stack', inert: busy ? true : undefined },
      compact ? h('div', { className: 'rpp-row' },
        h(Status, { tone: paired ? 'good' : 'unknown' }, paired ? '已配对' : '待配对'),
        h(Status, { tone: ownerBound ? 'good' : 'unknown' },
          ownerBound ? '已绑定主人' : '主人可选')) : h('div', { className: 'rpp-grid' },
        h(StatusCard, {
          title: 'Roost 直连',
          status: {
            tone: pair?.step === 'ready' ? 'good' : pair?.step ? 'warn' : 'unknown',
            label: pair?.text || (pair ? pair.step : '暂未读取'),
          },
          source: '/roost/pair',
          checkedAt: pair ? Date.now() : 0,
        },
          pair?.self?.url ? h('div', { className: 'rpp-note' }, pair.self.url) : null,
          pair?.host?.error ? h('div', { className: 'rpp-error' }, pair.host.error) : null),
        h(StatusCard, {
          title: '主人绑定',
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
      h('div', { className: 'rpp-row' },
        h(Button, {
          variant: pair?.step === 'ready' ? 'secondary' : 'primary',
          busy: busy === 'enable',
          onClick: () => run('enable', () => api.post('/roost/pair/enable', {}, {
            write: true,
            key: 'connections:pair-enable',
          }), '直连配置已保存'),
        }, pair?.step === 'ready' ? '重新生成直连配置' : '建立直连配对'),
        compact ? null : h(Button, {
          busy: busy === 'test',
          onClick: async () => {
            setCheckState({ tone: 'info', label: '检测中' })
            const value = await run('test', () => api.post('/roost/pair/test', {}, {
              timeoutMs: 60000,
              key: 'connections:pair-test',
            }), '直连自测完成')
            setCheckState({
              tone: value?.ok === false ? 'bad' : value ? 'good' : 'unknown',
              label: value?.ok === false ? '自测失败' : value ? '自测通过' : '未检测',
            })
          },
        }, '测试直连'),
        h(Button, {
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
              bindingCapability.canManage
                ? h(Button, {
                    variant: 'secondary',
                    onClick: () => onManage?.(),
                  }, '打开连接管理')
                : null))
        : h('div', { className: 'rpp-stack' },
            owners.map((id) => h('div', { className: 'rpp-list-row', key: id },
              h('div', { className: 'rpp-list-row-main' },
                h('div', { className: 'rpp-list-row-title rpp-code' }, `${id.slice(0, 8)}…${id.slice(-4)}`),
                h('div', { className: 'rpp-list-row-meta' }, '框架 owners')),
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
      h(SaveCheck, { saved: saveState, checked: checkState }),
      h('div', { className: 'rpp-note' }, '直连自测只验证配对通道；它不等于 QQ 消息已经真实收发。'))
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
      status: { tone, label },
      source: '/account/bots（框架实际账号状态）',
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

