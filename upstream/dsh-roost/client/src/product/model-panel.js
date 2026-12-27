import { modelCredentialIssue, modelCredentialStatus, modelTestFailure } from '../../../src/desktop-status.js'
import { createUi, messageOf, outcomeOf, payloadOf } from './ui.js'

function keyOf(selection) {
  if (!selection?.provider || !selection?.model) return ''
  return `${selection.provider}::${selection.model}`
}

function splitKey(value) {
  const text = String(value || '')
  if (!text) return null
  const splitAt = text.indexOf('::')
  if (splitAt < 1) return null
  return {
    provider: text.slice(0, splitAt),
    model: text.slice(splitAt + 2),
  }
}

const INVALID_MODEL_IDENTIFIER = /[\s\p{Cc}]/u

export function validManualTarget(provider, model) {
  const providerId = String(provider || '').trim()
  const modelId = String(model || '').trim()
  return providerId.length > 0
    && providerId.length <= 128
    && modelId.length > 0
    && modelId.length <= 256
    && !INVALID_MODEL_IDENTIFIER.test(providerId)
    && !INVALID_MODEL_IDENTIFIER.test(modelId)
}

export function chatDraftFor(info, chatId) {
  const baselineSelection = info?.byChat?.[chatId] || null
  const baselineValue = keyOf(baselineSelection)
  return Object.freeze({
    chatId: String(chatId || ''),
    baselineValue,
    value: baselineValue,
    baselineSelection: baselineSelection
      ? Object.freeze({ ...baselineSelection })
      : null,
  })
}

export function shouldBlockChatSwitch(currentDraft, nextChatId) {
  return Boolean(
    currentDraft?.chatId
    && currentDraft.chatId !== nextChatId
    && currentDraft.value !== currentDraft.baselineValue,
  )
}

export function chatModelSetBody(chats, chatId, selectionValue) {
  const targetChatId = String(chatId || '')
  if (!targetChatId) return null
  const selection = splitKey(selectionValue)
  if (!selection) return { chatId: targetChatId, off: true }
  const chat = Array.isArray(chats)
    ? chats.find((item) => item.chatId === targetChatId)
    : null
  return {
    chatId: targetChatId,
    kind: chat?.kind === 'c2c' ? 'c2c' : 'group',
    ...selection,
  }
}

export function modelTargetFingerprint(target, effort, catalogCheckedAt) {
  const provider = String(target?.provider || '')
  const model = String(target?.model || '')
  return `${provider}::${model}@${String(effort || '')}@${Number(catalogCheckedAt) || 0}`
}

export function modelTestOwner(target, effort, catalogCheckedAt, generation) {
  return Object.freeze({
    generation: Number(generation) || 0,
    target: Object.freeze({
      provider: String(target?.provider || ''),
      model: String(target?.model || ''),
    }),
    effort: String(effort || ''),
    catalogCheckedAt: Number(catalogCheckedAt) || 0,
    fingerprint: modelTargetFingerprint(target, effort, catalogCheckedAt),
  })
}

export function isCurrentModelTestOwner(owner, currentGeneration) {
  return Boolean(owner)
    && owner.generation > 0
    && owner.generation === Number(currentGeneration)
}

export function selectionWithEffort(
  selection,
  capability,
  effort,
  { baselineSelection = null, effortEdited = false } = {},
) {
  if (!selection?.provider || !selection?.model) return null
  const sameTarget = keyOf(selection) === keyOf(baselineSelection)
  const baselineEffort = String(baselineSelection?.reasoningEffort || '')
  const nextEffort = String(effort || '')
  const includeEffort = effortEdited
    ? Boolean(nextEffort)
    : sameTarget && Boolean(baselineEffort)
  return {
    provider: selection.provider,
    model: selection.model,
    ...(includeEffort ? { reasoningEffort: nextEffort } : {}),
  }
}

export function sameDefaultSelection(left, right) {
  return keyOf(left) === keyOf(right)
    && String(left?.reasoningEffort || '') === String(right?.reasoningEffort || '')
}

export function defaultSelectionForRow(
  item,
  {
    baselineSelection = null,
    draftSelectionValue = '',
    draftEffort = '',
    draftEffortEdited = false,
  } = {},
) {
  const itemKey = keyOf(item)
  if (!itemKey) return null
  const sameDraftTarget = itemKey === String(draftSelectionValue || '')
  const preservedEffort = sameDraftTarget
    ? String(draftEffort || '')
    : itemKey === keyOf(baselineSelection)
      ? String(baselineSelection?.reasoningEffort || '')
      : ''
  return selectionWithEffort(item, item, preservedEffort, {
    baselineSelection,
    effortEdited: sameDraftTarget && draftEffortEdited,
  })
}

function modelLabel(item) {
  return String(item?.name || item?.model || '')
}

function providerLabel(provider) {
  if (provider === 'deepseek-official') return 'DeepSeek 官方 API'
  if (provider === 'deepseek-account') return 'DeepSeek 账号'
  return provider || '未知供应商'
}

function selectionLabel(item) {
  return `${modelLabel(item)} · ${providerLabel(item.provider)}`
}

function testFeedback(result, provider) {
  const outcome = outcomeOf(result)
  const value = outcome.value
  const failure = modelTestFailure({
    code: outcome.code || value?.code,
    status: outcome.httpStatus || value?.status,
    message: outcome.message || value?.message,
    requestId: value?.requestId,
  }, provider)
  const credential = ['MISSING_CREDENTIAL', 'MODEL_AUTH'].includes(failure.code)
  if (!credential && (outcome.mayHaveCommitted || outcome.code === 'timeout')) return {
    tone: 'stale', label: '连接测试结果待确认', message: '暂未收到结果。请求可能已计费，Roost 不会自动重试。',
  }
  const label = {
    MODEL_AUTH: '身份验证失败',
    MISSING_CREDENTIAL: '缺少登录凭据',
    MODEL_FORBIDDEN: '没有访问权限',
    MODEL_QUOTA: '模型额度不足',
    MODEL_RATE_LIMIT: '请求过于频繁',
    MODEL_EMPTY_REPLY: '未收到有效回复',
  }[failure.code] || '连接测试失败'
  const alternative = failure.code === 'MODEL_AUTH' && provider === 'deepseek-official'
    ? '若使用账号登录，请选择标有「DeepSeek 账号」的模型。' : ''
  return { tone: 'bad', label, message: failure.message + alternative, credential, requestId: failure.requestId }
}

function previousConnectionTest(info) {
  // Only the host can tell whether e.g. a key changed behind the same provider ID.
  if (!info?.wizardModel?.revision) return null
  if (info.wizardModel.test === 'passed') return {
    status: 'passed', tone: 'good', label: '连接测试已通过',
  }
  if (info.wizardModel.test === 'failed') return {
    status: 'failed', tone: 'bad', label: '上次连接测试失败',
    message: '请检查供应商设置后再测试，也可以换一个模型或暂时跳过。',
  }
  return null
}

function effortHint(capability) {
  if (!capability) return '能力未知；保存时会保留现有的思考强度。'
  if (capability.reasoning === null) {
    return '能力目录未公布思考强度，或探测失败；按未知处理，不判定为不支持。'
  }
  if (Array.isArray(capability.reasoning?.efforts) && capability.reasoning.efforts.length) {
    return `DSH 声明支持：${capability.reasoning.efforts.join(' / ')}`
  }
  return '能力目录没有公布思考强度档位；未知不等于不支持。'
}

export function createModelPanel(React, uiDeps = {}) {
  const ui = uiDeps.Page ? uiDeps : createUi(React)
  const {
    Section,
    Status,
    Button,
    Field,
    Search,
    Notice,
    Empty,
    formatterDate,
    Tabs,
  } = ui
  const h = React.createElement

  function ModelSelectionPanel({
    api,
    requestScope,
    services,
    compact = false,
    onResult = null,
    wizardSaveRef = null,
    onTestingChange = null,
    onRejectionChange = null,
    onModelTestResult = null,
  }) {
    const [info, setInfo] = React.useState(null)
    const [catalog, setCatalog] = React.useState({ status: 'loading', list: [], error: '', checkedAt: 0 })
    const [filter, setFilter] = React.useState('')
    const [chats, setChats] = React.useState([])
    const [chatsError, setChatsError] = React.useState('')
    const [modelRead, setModelRead] = React.useState({
      status: 'loading',
      tone: 'info',
      title: '',
      message: '',
      checkedAt: 0,
    })
    const [loadBusy, setLoadBusy] = React.useState(false)
    const [settingsChanged, setSettingsChanged] = React.useState(false)
    const [busy, setBusy] = React.useState('')
    const [error, setError] = React.useState('')
    const [selectionValue, setSelectionValue] = React.useState('')
    const [effortValue, setEffortValue] = React.useState('')
    const [globalEffortValue, setGlobalEffortValue] = React.useState('')
    const [kindScope, setKindScope] = React.useState('c2c')
    const [kindValue, setKindValue] = React.useState('')
    const [pendingKindScope, setPendingKindScope] = React.useState(null)
    const [chatId, setChatId] = React.useState('')
    const [chatValue, setChatValue] = React.useState('')
    const [chatBaselineValue, setChatBaselineValue] = React.useState('')
    const [pendingChatTarget, setPendingChatTarget] = React.useState(null)
    const [manualTarget, setManualTarget] = React.useState({ provider: '', model: '' })
    const [saveState, setSaveState] = React.useState(null)
    const [defaultRowStates, setDefaultRowStates] = React.useState({})
    const [pendingDefaultRow, setPendingDefaultRow] = React.useState(null)
    const [testState, setTestState] = React.useState(null)
    const [connectionTests, setConnectionTests] = React.useState(() => new Map())
    const [testingFingerprint, setTestingFingerprint] = React.useState('')
    const formActionsRef = React.useRef({})
    const testRequestGeneration = React.useRef(0)
    const defaultSaveGeneration = React.useRef(0)
    const defaultRowOwnerRef = React.useRef(null)
    const loadGenerationRef = React.useRef(0)
    const saveProblemRef = React.useRef('')
    const wizardWriteRef = React.useRef(null)
    const loadPreserveRef = React.useRef({
      hasInfo: false,
      defaultDirty: false,
      kindDirty: false,
      globalEffortDirty: false,
    })

    const load = React.useCallback(async ({ defaultSelection, refresh = false } = {}) => {
      const loadGeneration = ++loadGenerationRef.current
      const readbackOnly = defaultSelection !== undefined
      // The catalog has its own 30 s read timeout. A slower provider must not
      // cancel an otherwise successful model.get and block all model writes.
      const capture = requestScope?.capture?.('models:selection', { timeoutMs: 31000 })
      setLoadBusy(true)
      try {
        if (!readbackOnly) setCatalog((current) => ({ ...current, status: 'loading' }))
        setModelRead((current) => ({
          ...current,
          status: 'loading',
          tone: 'info',
          title: '',
          message: '',
        }))
        const [getSettled, listSettled, chatsSettled] = await Promise.allSettled([
          api.models.get({}, {
            signal: capture?.signal,
            key: 'models:model-get',
            timeoutMs: 15000,
          }),
          readbackOnly ? null : api.models.list({ refresh }, {
            signal: capture?.signal,
            key: 'models:model-list',
            timeoutMs: 30000,
          }),
          compact || readbackOnly ? null : api.get('/chats', {
            signal: capture?.signal,
            key: 'models:chats',
          }),
        ])
        const settledResult = (settled, fallback) => settled.status === 'fulfilled'
          ? settled.value
          : {
              kind: 'unavailable',
              message: String(settled.reason?.message || settled.reason || fallback),
              retryable: true,
            }
        const getResult = settledResult(getSettled, '模型设置读取失败')
        const listResult = settledResult(listSettled, '模型目录读取失败')
        const chatsResult = settledResult(chatsSettled, '会话列表读取失败')
        if (loadGeneration !== loadGenerationRef.current) {
          return {
            value: null,
            outcome: { kind: 'cancelled', reason: 'superseded' },
            getOk: false,
            modelRevision: '',
            defaultSelectionMatched: false,
            defaultSelection: null,
          }
        }
        if (capture && !capture.isCurrent()) {
          if (capture.timedOut) {
            setModelRead({
              status: 'error',
              tone: loadPreserveRef.current.hasInfo ? 'stale' : 'bad',
              title: '模型设置读取超时',
              message: '读取模型设置超时，请重新读取后重试。',
              checkedAt: Date.now(),
            })
            if (!readbackOnly) setCatalog((current) => ({
              ...current,
              status: current.list.length ? 'stale' : 'error',
              error: '读取模型目录超时，请重新读取。',
            }))
          }
          return {
            value: null,
            outcome: {
              kind: capture.timedOut ? 'unavailable' : 'cancelled',
              message: capture.timedOut ? '模型设置读取超时' : undefined,
              reason: capture.timedOut ? undefined : (capture.cancelReason || 'cancelled'),
              retryable: Boolean(capture.timedOut),
            },
            getOk: false,
            modelRevision: '',
            defaultSelectionMatched: false,
            defaultSelection: null,
          }
        }
        const getValue = payloadOf(getResult)
        const listValue = payloadOf(listResult)
        const chatsValue = payloadOf(chatsResult)
        const getOutcome = outcomeOf(getResult)
        const listOutcome = outcomeOf(listResult)
        const chatsOutcome = outcomeOf(chatsResult)
        const getOk = getOutcome.kind === 'ok'
          && Boolean(getValue)
          && getValue?.ok !== false
        const getRevision = getOk ? String(getValue?.revision || '') : ''
        const checkedAt = Number(getOutcome.checkedAt) || Date.now()
        const hadInfo = loadPreserveRef.current.hasInfo
        if (getOk) {
          const preserve = loadPreserveRef.current
          if (getValue.wizardModel?.revision) {
            // Fresh server state supersedes feedback from an older configuration,
            // including credentials changed in the same-window provider editor.
            setConnectionTests(new Map())
            setTestState(null)
          }
          setInfo(getValue)
          setSelectionValue((current) => defaultSelection !== undefined
            ? keyOf(defaultSelection)
            : preserve.hasInfo && preserve.defaultDirty
              ? current
              : keyOf(getValue.defaultSel))
          setEffortValue((current) => defaultSelection !== undefined
            ? String(defaultSelection?.reasoningEffort || '')
            : preserve.hasInfo && preserve.defaultDirty
              ? current
              : String(getValue.defaultSel?.reasoningEffort || ''))
          setGlobalEffortValue((current) => preserve.hasInfo && preserve.globalEffortDirty
            ? current
            : String(getValue.effort || ''))
          setKindValue((current) => preserve.hasInfo && preserve.kindDirty
            ? current
            : keyOf(getValue.byKindAll?.[kindScope]))
        }
        if (getOk && getRevision) {
          if (refresh) {
            saveProblemRef.current = ''
            setError('')
            setSaveState(null)
            setDefaultRowStates({})
          }
          setModelRead({
            status: 'ready',
            tone: 'info',
            title: '',
            message: '',
            checkedAt,
          })
        } else if (getOk) {
          setModelRead({
            status: 'incomplete',
            tone: 'warn',
            title: '模型设置版本暂不可用',
            message: getValue?.message
              || '模型设置暂时无法保存，请重新读取后重试。',
            checkedAt,
          })
        } else {
          const readMessage = getOutcome.kind === 'ok'
            ? String(getValue?.message || '模型设置读取未完成')
            : messageOf(getResult, '模型设置读取失败')
          setModelRead({
            status: 'error',
            tone: hadInfo ? 'stale' : 'bad',
            title: hadInfo ? '模型设置重新读取失败' : '模型设置读取失败',
            message: hadInfo
              ? `${readMessage}。页面保留上次读取的内容；保存前请重新读取。`
              : `${readMessage}。模型目录仍可查看，但暂时不能保存默认，请重新读取模型设置。`,
            checkedAt,
          })
        }
        if (!readbackOnly && listOutcome.kind === 'ok' && listValue && listValue.ok !== false) {
          setCatalog({
            status: 'ready',
            list: Array.isArray(listValue.list) ? listValue.list : [],
            error: '',
            checkedAt: Number(listValue.at) || Date.now(),
          })
        } else if (!readbackOnly) {
          setCatalog((current) => ({
            ...current,
            status: current.list.length ? 'stale' : 'error',
            error: messageOf(listResult, '读不到模型清单；可继续手填或打开 DSH 模型设置'),
          }))
        }
        if (
          chatsOutcome.kind === 'ok'
          && chatsValue?.ok !== false
          && Array.isArray(chatsValue?.chats)
        ) {
          setChats(chatsValue.chats)
          setChatsError('')
        } else if (!compact && !readbackOnly) {
          setChatsError(messageOf(chatsResult, '会话列表读取失败；稍后可重新读取'))
        }
        return {
          value: getValue,
          outcome: getOutcome,
          getOk,
          modelRevision: getRevision,
          defaultSelection: defaultSelection !== undefined && getOk
            ? getValue.defaultSel
            : null,
          defaultSelectionMatched: defaultSelection !== undefined
            && getOk
            && sameDefaultSelection(defaultSelection, getValue.defaultSel),
        }
      } catch (loadError) {
        if (loadGeneration !== loadGenerationRef.current) {
          return {
            value: null,
            outcome: { kind: 'cancelled', reason: 'superseded' },
            getOk: false,
            modelRevision: '',
            defaultSelectionMatched: false,
            defaultSelection: null,
          }
        }
        const message = String(loadError?.message || loadError)
        setModelRead({
          status: 'error',
          tone: loadPreserveRef.current.hasInfo ? 'stale' : 'bad',
          title: loadPreserveRef.current.hasInfo ? '模型设置重新读取失败' : '模型设置读取失败',
          message: `${message}。页面保留上次读取的内容；请重新读取模型设置。`,
          checkedAt: Date.now(),
        })
        return {
          value: null,
          outcome: {
            kind: 'unavailable',
            message,
          },
          getOk: false,
          modelRevision: '',
          defaultSelectionMatched: false,
          defaultSelection: null,
        }
      } finally {
        capture?.complete?.()
        if (loadGeneration === loadGenerationRef.current) setLoadBusy(false)
      }
    }, [api, requestScope, kindScope, compact])

    const reload = () => load({ refresh: true })

    React.useEffect(() => {
      const adapters = services?.navigationAdapters
      if (typeof adapters?.subscribeSettingsClosed !== 'function') return undefined
      return adapters.subscribeSettingsClosed(() => setSettingsChanged(true))
    }, [services?.navigationAdapters])

    // DSH's provider editor lives in a same-window modal. Window focus never
    // changes. Refresh its credential-gated catalog once after it closes,
    // deferring while a save or a manual connectivity test owns the panel.
    React.useEffect(() => {
      if (!settingsChanged || busy) return
      setSettingsChanged(false)
      // On older hosts closing settings alone cannot clear a rejection.
      setConnectionTests(previous => new Map([...previous].filter(([, result]) => result.status === 'failed')
        .map(([target, result]) => [target, {
          status: 'failed', tone: 'warn', credential: result.credential, label: '上次验证未通过',
          message: '如果已更新供应商设置，请点「测试连接」重新验证。也可以改选模型或暂时跳过。',
        }])))
      setTestState(null)
      void load({ refresh: true })
    }, [busy, load, settingsChanged])

    React.useEffect(() => {
      void load()
      return () => {
        loadGenerationRef.current += 1
        requestScope?.cancel?.('models:selection')
      }
    }, [load, requestScope])

    React.useEffect(() => () => {
      testRequestGeneration.current += 1
      const owner = defaultRowOwnerRef.current
      defaultSaveGeneration.current += 1
      defaultRowOwnerRef.current = null
      if (owner?.generation) {
        requestScope?.cancel?.(`models:default-row-owner:${owner.generation}`)
      }
    }, [requestScope])

    React.useEffect(() => {
      testRequestGeneration.current += 1
      setTestState(null)
      setTestingFingerprint('')
      setBusy((current) => current === 'test' ? '' : current)
    }, [selectionValue, effortValue, catalog.checkedAt])

    React.useEffect(() => {
      onTestingChange?.(busy === 'test')
    }, [busy, onTestingChange])

    const currentSelection = splitKey(selectionValue)
    const currentCapability = catalog.list.find((item) => keyOf(item) === selectionValue) || null
    const defaultBaseline = info?.defaultSel?.provider && info?.defaultSel?.model
      ? info.defaultSel
      : null
    const defaultBaselineKey = keyOf(defaultBaseline)
    const defaultEffortBaseline = String(defaultBaseline?.reasoningEffort || '')
    const kindBaselineValue = keyOf(info?.byKindAll?.[kindScope])
    const globalEffortBaseline = String(info?.effort || '')
    const selectionDirty = Boolean(info) && selectionValue !== defaultBaselineKey
    const effortDirty = Boolean(info) && effortValue !== defaultEffortBaseline
    const defaultDirty = selectionDirty || effortDirty
    const kindDirty = Boolean(info) && kindValue !== kindBaselineValue
    const chatDirty = Boolean(chatId) && chatValue !== chatBaselineValue
    const globalEffortDirty = Boolean(info) && globalEffortValue !== globalEffortBaseline
    loadPreserveRef.current = {
      hasInfo: Boolean(info),
      defaultDirty,
      kindDirty,
      globalEffortDirty,
    }
    const rowDefaultBusyKey = Object.entries(defaultRowStates)
      .find(([, state]) => state?.phase === 'saving')?.[0] || ''
    const rowDefaultBlockedByOtherWrite = Boolean(
      busy && !busy.startsWith('default-row:') && busy !== 'test',
    )
    const defaultEditDisabled = !info
      || (compact && busy === 'test')
      || Boolean(rowDefaultBusyKey)
      || rowDefaultBlockedByOtherWrite
      || Boolean(pendingDefaultRow)
    const effective = keyOf(info?.effective) ? info.effective : defaultBaseline || info?.global || null
    const inheritedSelection = keyOf(info?.global) ? info.global : !defaultBaseline ? effective : null
    const draftTarget = currentSelection || inheritedSelection
    const draftIssue = modelCredentialIssue(info, draftTarget)
    const effectiveKey = keyOf(effective)
    const effectiveTest = connectionTests.get(effectiveKey) || previousConnectionTest(info)
    const draftTest = keyOf(draftTarget) === effectiveKey ? effectiveTest : connectionTests.get(keyOf(draftTarget))
    const rejection = draftTest?.status === 'failed' ? draftTest : null
    const rejected = Boolean(rejection)
    React.useEffect(() => {
      onRejectionChange?.(rejected)
    }, [rejected, onRejectionChange])
    const effectiveIssue = modelCredentialIssue(info, effective)
    const effectiveCapability = catalog.list.find((item) => keyOf(item) === effectiveKey) || null
    const modelRevision = String(info?.revision || '')
    const modelReadBlocksWrite = modelRead.status === 'loading'
      || modelRead.status === 'error'
      || modelRead.status === 'incomplete'
    const modelWritesBlocked = !modelRevision || modelReadBlocksWrite || Boolean(saveProblemRef.current)
    const revisionUnavailableMessage = modelRead.status === 'error'
      || modelRead.status === 'incomplete'
      ? modelRead.message
      : modelRead.status === 'loading'
        ? '正在重新读取模型设置，请等待读取完成后再保存。修改草稿会保留。'
        : '模型设置暂时无法保存，请重新读取后重试。'
    const efforts = Array.isArray(currentCapability?.reasoning?.efforts)
      ? currentCapability.reasoning.efforts
      : []
    const inheritedEffort = String(info?.effort || (!currentSelection && inheritedSelection?.reasoningEffort) || '')
    const displayEffort = effortValue || inheritedEffort
    const currentTargetFingerprint = modelTargetFingerprint(
      draftTarget,
      displayEffort,
      catalog.checkedAt,
    )
    const options = React.useMemo(() => {
      const result = [{
        value: '',
        label: keyOf(inheritedSelection)
          ? `跟随 DSH · ${selectionLabel(inheritedSelection)}`
          : '跟随 DSH 全局默认',
      }]
      for (const item of catalog.list) {
        const value = keyOf(item)
        if (!value) continue
        result.push({
          value,
          label: selectionLabel(item),
        })
      }
      for (const value of [
        selectionValue,
        kindValue,
        chatValue,
        effectiveKey,
      ]) {
        if (value && !result.some((item) => item.value === value)) {
          result.push({ value, label: `${selectionLabel(splitKey(value))}（未在清单中找到）` })
        }
      }
      return result
    }, [catalog.list, chatValue, effectiveKey, inheritedSelection, kindValue, selectionValue])

    const perform = async (id, action, success, defaultSelection) => {
      setBusy(id)
      setError('')
      const readGeneration = loadGenerationRef.current
      const blockRepeat = (message) => {
        if (id === 'default') saveProblemRef.current = message
        setError(message)
      }
      try {
        const result = await action()
        if (loadGenerationRef.current !== readGeneration) return null
        const value = payloadOf(result)
        const outcome = outcomeOf(result)
        if (outcome.kind === 'conflict') {
          setSaveState({ tone: 'bad', label: '设置已在别处更新' })
          blockRepeat(`${messageOf(result, '模型设置已在别处更新')}。当前修改仍保留，请先重新读取，再确认保存。`)
          return null
        }
        if (outcome.kind !== 'ok' || value?.ok === false) {
          const uncertain = outcome.mayHaveCommitted === true
            || outcome.code === 'timeout'
            || outcome.httpStatus >= 500
          setSaveState({
            tone: 'bad',
            label: uncertain ? '结果待确认' : `${success}失败`,
          })
          if (uncertain) {
            blockRepeat(`${outcome.message || value?.message || '结果未确认'}。保存可能已经提交，请先重新读取并核对。`)
          } else {
            setError(value?.message || messageOf(result, '模型设置保存失败'))
          }
          return null
        }
        setSaveState({ tone: 'info', label: '正在核对保存结果' })
        const refreshed = await load({ defaultSelection })
        if (defaultSelection !== undefined
          && (!refreshed.getOk || !refreshed.modelRevision || !refreshed.defaultSelectionMatched)) {
          setSaveState({ tone: 'stale', label: '默认模型待确认' })
          blockRepeat('提交后未能确认默认模型与选择一致。请重新读取并核对，不会自动重复保存。')
          return null
        }
        setSaveState({ tone: 'good', label: success })
        let refreshedStatus = null
        if (!compact && typeof services?.desktopStatus?.refresh === 'function') {
          try {
            refreshedStatus = await services.desktopStatus.refresh({
              key: `models:after-save:${id}`,
            })
          } catch {
            /* The saved model remains authoritative; status will refresh on the next page read. */
          }
        }
        onResult?.(value, refreshedStatus)
        return value
      } catch {
        setSaveState({ tone: 'stale', label: '结果待确认' })
        blockRepeat('未能确认保存结果，请重新读取并核对。')
        return null
      } finally {
        setBusy('')
      }
    }

    const saveDefault = async (rowTarget = null, { row = false } = {}) => {
      if (modelWritesBlocked) {
        const message = saveProblemRef.current || revisionUnavailableMessage
        const rowKey = keyOf(rowTarget)
        if (row && rowKey) {
          setDefaultRowStates((current) => ({
            ...current,
            [rowKey]: {
              phase: 'error',
              tone: 'bad',
              label: '未保存',
              message,
            },
          }))
        } else {
          setError(message)
        }
        return null
      }
      const selection = row
        ? rowTarget
        : selectionWithEffort(currentSelection, currentCapability, effortValue, {
          baselineSelection: defaultBaseline,
          effortEdited: effortDirty,
        })
      const issue = modelCredentialIssue(info, selection)
      if (issue) {
        setError(issue)
        return null
      }
      if (row) {
        const rowKey = keyOf(selection)
        if (!rowKey) {
          const message = '这个模型目标缺少供应商或模型名称，无法设为默认。'
          setError(message)
          return null
        }
        const generation = ++defaultSaveGeneration.current
        const owner = Object.freeze({
          generation,
          key: rowKey,
          revision: modelRevision,
        })
        defaultRowOwnerRef.current = owner
        setPendingDefaultRow(null)
        setBusy(`default-row:${rowKey}`)
        setError('')
        setDefaultRowStates((current) => ({
          ...current,
          [rowKey]: {
            phase: 'saving',
            tone: 'info',
            label: '正在保存为默认',
            target: keyOf(selection),
            generation,
          },
        }))
        const capture = requestScope?.capture?.(
          `models:default-row-owner:${generation}`,
          { timeoutMs: 20000, write: true },
        )
        try {
          const result = await api.models.setVersioned(
            { default: selection },
            modelRevision,
            {
              signal: capture?.signal,
              key: `models:save-default-row:${generation}`,
              timeoutMs: 15000,
            },
          )
          const isCurrentOwner = defaultRowOwnerRef.current?.generation === generation
            && defaultRowOwnerRef.current?.key === rowKey
          if (!isCurrentOwner) return null
          const value = payloadOf(result)
          const outcome = outcomeOf(result)
          if (outcome.kind === 'conflict') {
            const message = `${messageOf(result, '模型设置已在别处更新')}。这个模型没有设为默认；已有草稿仍保留。请先重新读取，再确认保存。`
            setSaveState({ tone: 'bad', label: '默认模型保存冲突' })
            setError(message)
            setDefaultRowStates((current) => ({
              ...current,
              [rowKey]: {
                phase: 'error',
                tone: 'bad',
                label: '保存冲突',
                target: rowKey,
                generation,
                message,
              },
            }))
            return null
          }
          if (outcome.kind !== 'ok' || value?.ok === false) {
            const uncertain = outcome.mayHaveCommitted === true
              || outcome.code === 'timeout'
              || outcome.httpStatus >= 500
            const message = uncertain
              ? `${outcome.message || value?.message || '默认模型保存结果待确认'}。保存可能已经提交；已有草稿仍保留。请先重新读取核对，不要直接重复保存。`
              : value?.message || messageOf(result, '默认模型保存失败')
            setSaveState({
              tone: 'bad',
              label: uncertain ? '默认模型保存结果待确认' : '默认模型保存失败',
            })
            setError(message)
            setDefaultRowStates((current) => ({
              ...current,
              [rowKey]: {
                phase: 'error',
                tone: uncertain ? 'stale' : 'bad',
                label: uncertain ? '结果待确认' : '保存失败',
                target: rowKey,
                generation,
                message,
              },
            }))
            return null
          }

          setSaveState({ tone: 'info', label: '保存请求已提交，正在读回' })
          setDefaultRowStates((current) => ({
            ...current,
            [rowKey]: {
              phase: 'saving',
              tone: 'info',
              label: '已提交，正在读回',
              target: rowKey,
              generation,
            },
          }))
          const refreshed = await load({ defaultSelection: selection })
          if (defaultRowOwnerRef.current?.generation !== generation) return null
          let refreshedStatus = null
          if (typeof services?.desktopStatus?.refresh === 'function') {
            try {
              refreshedStatus = await services.desktopStatus.refresh({
                key: `models:after-default-row:${generation}`,
              })
            } catch {
              /* The successful model write remains authoritative. */
            }
          }
          if (defaultRowOwnerRef.current?.generation !== generation) return null
          const checkedAt = Date.now()
          const readbackMatched = refreshed?.getOk === true
            && Boolean(refreshed?.modelRevision)
            && refreshed.defaultSelectionMatched === true
          const readbackDefaultKey = keyOf(refreshed?.defaultSelection)
          const readbackComplete = refreshed?.getOk === true
            && Boolean(refreshed?.modelRevision)
          const readbackMessage = !readbackComplete
            ? '保存请求已成功提交，但重新读取模型设置失败，当前默认仍待确认。页面不会自动重复提交；请稍后重新读取核对。'
            : `保存请求已成功提交，但读回当前默认为 ${readbackDefaultKey || '跟随 DSH 全局'}，可能与点击目标不同或已被其他设置更改。页面不会自动重复提交；请重新核对后再操作。`
          if (readbackMatched) {
            formDirtyRef.current.default = false
            setSelectionValue(keyOf(selection))
            setEffortValue(String(selection?.reasoningEffort || ''))
            setSaveState({ tone: 'good', label: '默认模型已保存' })
          } else {
            setSaveState({
              tone: 'stale',
              label: readbackComplete
                ? '写入已提交，当前默认已变更'
                : '写入已提交，读回待确认',
            })
          }
          setDefaultRowStates((current) => ({
            ...current,
            [rowKey]: {
              phase: readbackMatched ? 'saved' : 'uncertain',
              tone: readbackMatched ? 'good' : 'stale',
              label: readbackMatched
                ? '已保存为 Roost 默认'
                : readbackComplete
                  ? '已提交；当前默认已变更'
                  : '已提交；读回待确认',
              target: rowKey,
              generation,
              checkedAt,
              message: readbackMatched ? '' : readbackMessage,
            },
          }))
          onResult?.(value, refreshedStatus)
          return value
        } catch (saveError) {
          if (defaultRowOwnerRef.current?.generation !== generation) return null
          const message = String(saveError?.message || saveError)
          setSaveState({ tone: 'bad', label: '默认模型保存失败' })
          setError(message)
          setDefaultRowStates((current) => ({
            ...current,
            [rowKey]: {
              phase: 'error',
              tone: 'bad',
              label: '保存失败',
              target: rowKey,
              generation,
              message,
            },
          }))
          return null
        } finally {
          capture?.complete?.()
          if (defaultRowOwnerRef.current?.generation === generation) {
            defaultRowOwnerRef.current = null
            setBusy((current) => (
              current === `default-row:${rowKey}` ? '' : current
            ))
          }
        }
      }
      const result = await perform(
        'default',
        () => api.models.setVersioned(selection
          ? { default: selection }
          : { default: { off: true } }, modelRevision, {
            signal: undefined,
            key: 'models:save-default',
            timeoutMs: 15000,
          }),
        selection ? '默认模型已保存' : '已改回跟随 DSH',
        selection,
      )
      if (result) {
        formDirtyRef.current.default = false
        setSelectionValue(keyOf(selection))
        setEffortValue(String(selection?.reasoningEffort || ''))
      }
      return result
    }

    const saveEffort = () => {
      if (modelWritesBlocked) {
        setError(revisionUnavailableMessage)
        return Promise.resolve(null)
      }
      return perform(
        'effort',
        () => api.models.setVersioned({ effort: globalEffortValue }, modelRevision, {
          key: 'models:save-effort',
          timeoutMs: 15000,
        }),
        '思考强度已保存',
      ).then((result) => {
      if (result) formDirtyRef.current.effort = false
      return result
    })
    }

    const saveKind = () => {
      if (modelWritesBlocked) {
        setError(revisionUnavailableMessage)
        return Promise.resolve(null)
      }
      const selection = splitKey(kindValue)
      const issue = modelCredentialIssue(info, selection)
      if (issue) {
        setError(issue)
        return Promise.resolve(null)
      }
      const savedScope = kindScope
      return perform(
        'kind',
        () => api.models.setVersioned(selection
          ? { kind: savedScope, ...selection }
          : { kind: savedScope, off: true }, modelRevision, {
            key: `models:save-kind:${savedScope}`,
            timeoutMs: 15000,
          }),
        selection ? `${savedScope === 'group' ? '群聊' : '私聊'}默认已保存` : '已恢复继承',
      ).then((result) => {
        if (result && kindScope === savedScope) {
          formDirtyRef.current.kind = false
          setKindValue(keyOf(result.byKind))
        }
        return result
      })
    }

    const saveChat = () => {
      if (!chatId) {
        setError('先选择一个会话')
        return Promise.resolve(null)
      }
      if (modelWritesBlocked) {
        setError(revisionUnavailableMessage)
        return Promise.resolve(null)
      }
      const savedChatId = chatId
      const body = chatModelSetBody(chats, savedChatId, chatValue)
      const issue = modelCredentialIssue(info, body)
      if (issue) {
        setError(issue)
        return Promise.resolve(null)
      }
      return perform(
        'chat',
        () => api.models.setVersioned(body, modelRevision, {
          key: `models:save-chat:${savedChatId}`,
          timeoutMs: 15000,
        }),
        body.off ? '会话已恢复继承' : '会话模型例外已保存',
      ).then((result) => {
        if (result && chatId === savedChatId) {
          formDirtyRef.current.chat = false
          setChatBaselineValue(keyOf(result.override))
          setChatValue(keyOf(result.override))
        }
        return result
      })
    }

    const removeChat = (id) => {
      if (modelWritesBlocked) {
        setError(revisionUnavailableMessage)
        return Promise.resolve(null)
      }
      return perform(
        `remove:${id}`,
        () => api.models.setVersioned({ chatId: id, off: true }, modelRevision, {
          key: `models:remove-chat:${id}`,
          timeoutMs: 15000,
        }),
        '会话例外已移除',
      )
    }

    const testSelection = async (targetOverride = null, effortOverride = '') => {
      const target = targetOverride
        || (keyOf(draftTarget) ? draftTarget : null)
      if (!target) {
        setError('没有可测试的模型')
        return
      }
      const issue = modelCredentialIssue(info, target)
      if (issue) {
        setError(issue)
        return
      }
      const testedEffort = String(effortOverride || displayEffort || '')
      const requestGeneration = ++testRequestGeneration.current
      const requestOwner = modelTestOwner(
        target,
        testedEffort,
        catalog.checkedAt,
        requestGeneration,
      )
      const fingerprint = requestOwner.fingerprint
      const record = { provider: target.provider, model: target.model, effort: testedEffort, fingerprint }
      const reportTest = (status, details) => {
        const feedback = { ...record, ...details, status, checkedAt: Date.now() }
        setTestState(feedback)
        setConnectionTests(previous => new Map(previous).set(keyOf(target), feedback))
        onModelTestResult?.({ provider: target.provider, model: target.model, status })
      }
      setError('')
      setBusy('test')
      setTestingFingerprint(fingerprint)
      setTestState({
        tone: 'info',
        label: '正在等待模型响应…',
        provider: target.provider,
        model: target.model,
        fingerprint,
      })
      try {
        const result = await api.models.ping({
          provider: target.provider,
          model: target.model,
        }, {
          key: 'models:model-ping',
          timeoutMs: 60000,
        })
        if (!isCurrentModelTestOwner(requestOwner, testRequestGeneration.current)) return
        if (outcomeOf(result).kind === 'cancelled') {
          setTestState(null)
          return
        }
        const value = payloadOf(result)
        if (value?.ok === true && Object.hasOwn(value, 'text') && (typeof value.text !== 'string' || !value.text.trim())) {
          reportTest('failed', testFeedback({ code: 'MODEL_EMPTY_REPLY', ok: false }, target.provider))
        } else if (value?.ok === true) {
          reportTest('passed', {
            tone: 'good',
            label: '连接成功' + (Number(value.ms) > 0 ? ' · ' + Number(value.ms) + ' ms' : ''),
          })
        } else {
          reportTest('failed', testFeedback(result, target.provider))
        }
      } catch (testError) {
        if (!isCurrentModelTestOwner(requestOwner, testRequestGeneration.current)) return
        if (testError?.name === 'AbortError') {
          setTestState(null)
          return
        }
        reportTest('failed', testFeedback({
          kind: 'unavailable', message: testError?.message, code: testError?.code,
        }, target.provider))
      } finally {
        if (isCurrentModelTestOwner(requestOwner, testRequestGeneration.current)) {
          setBusy((current) => current === 'test' ? '' : current)
          setTestingFingerprint('')
        }
      }
    }

    const applyChatTarget = (next) => {
      setChatId(next.chatId)
      setChatBaselineValue(next.baselineValue)
      setChatValue(next.value)
      setPendingChatTarget(null)
      setTestState(null)
    }

    const requestChatTarget = (nextId) => {
      if (nextId === chatId) return
      const next = chatDraftFor(info, nextId)
      if (shouldBlockChatSwitch({
        chatId,
        value: chatValue,
        baselineValue: chatBaselineValue,
      }, nextId)) {
        setPendingChatTarget(next)
        return
      }
      applyChatTarget(next)
    }

    const applyKindScope = (scope, value) => {
      setKindScope(scope)
      setKindValue(value)
      setPendingKindScope(null)
    }

    const requestKindScope = (nextScope) => {
      if (nextScope === kindScope) return
      const nextValue = keyOf(info?.byKindAll?.[nextScope])
      if (kindDirty) {
        setPendingKindScope({ scope: nextScope, value: nextValue })
        return
      }
      applyKindScope(nextScope, nextValue)
    }

    const requestRowDefault = (item) => {
      const target = defaultSelectionForRow(item, {
        baselineSelection: defaultBaseline,
        draftSelectionValue: selectionValue,
        draftEffort: effortValue,
        draftEffortEdited: effortDirty,
      })
      const rowKey = keyOf(target)
      if (!rowKey) {
        setError('这个模型目标缺少供应商或模型名称，无法设为默认。')
        return
      }
      const draftSelection = selectionWithEffort(
        currentSelection,
        currentCapability,
        effortValue,
        {
          baselineSelection: defaultBaseline,
          effortEdited: effortDirty,
        },
      )
      if (defaultDirty && !sameDefaultSelection(target, draftSelection)) {
        setPendingDefaultRow({
          key: rowKey,
          target,
          draftTarget: keyOf(draftSelection),
        })
        setDefaultRowStates((current) => ({
          ...current,
          [rowKey]: {
            phase: 'pending',
            tone: 'warn',
            label: '需要确认替换草稿',
            target: rowKey,
          },
        }))
        return
      }
      void saveDefault(target, { row: true })
    }

    const confirmRowDefault = () => {
      const pending = pendingDefaultRow
      if (!pending) return
      setPendingDefaultRow(null)
      void saveDefault(pending.target, { row: true })
    }

    const cancelRowDefault = () => {
      const pending = pendingDefaultRow
      setPendingDefaultRow(null)
      if (!pending) return
      setDefaultRowStates((current) => {
        const next = { ...current }
        delete next[pending.key]
        return next
      })
    }

    const discardDefault = () => {
      setSelectionValue(defaultBaselineKey)
      setEffortValue(defaultEffortBaseline)
      formDirtyRef.current.default = false
    }
    const discardKind = () => {
      setKindValue(kindBaselineValue)
      formDirtyRef.current.kind = false
    }
    const discardChat = () => {
      setChatValue(chatBaselineValue)
      setPendingChatTarget(null)
      formDirtyRef.current.chat = false
    }
    const discardGlobalEffort = () => {
      setGlobalEffortValue(globalEffortBaseline)
      formDirtyRef.current.effort = false
    }

    const saveWizard = async () => {
      if (saveProblemRef.current) return { ok: false, message: saveProblemRef.current }
      if (modelWritesBlocked) return { ok: false, message: revisionUnavailableMessage }
      if (busy || settingsChanged || loadBusy) {
        return { ok: false, message: '正在更新模型设置，请稍后再继续。' }
      }
      if (manualTarget.provider || manualTarget.model) {
        return { ok: false, message: '请先应用手填目标，或清空手填内容后继续。' }
      }
      if (!keyOf(draftTarget)) {
        return { ok: false, message: '请先配置供应商并选择模型，或暂时跳过这一步。' }
      }
      if (rejection) return { ok: false, message: rejection.credential
        ? '当前供应商验证失败。请更新凭据、改选供应商，或暂时跳过这一步。'
        : '当前模型连接测试失败。请重新测试、换一个模型或暂时跳过。' }
      if (draftIssue) return { ok: false, message: draftIssue }
      if (!defaultDirty) return { ok: true }
      const saved = await saveDefault()
      return saved
        ? { ok: true }
        : { ok: false, message: saveProblemRef.current || '未能保存默认模型，请检查本步提示。' }
    }

    formActionsRef.current = {
      saveWizard,
      saveDefault,
      saveEffort,
      saveKind,
      saveChat,
      discardDefault,
      discardKind,
      discardChat,
      discardGlobalEffort,
    }
    React.useEffect(() => {
      if (!compact || !wizardSaveRef) return undefined
      const save = () => {
        if (wizardWriteRef.current) return wizardWriteRef.current
        const pending = formActionsRef.current.saveWizard().finally(() => {
          if (wizardWriteRef.current === pending) wizardWriteRef.current = null
        })
        wizardWriteRef.current = pending
        return pending
      }
      wizardSaveRef.current = save
      return () => {
        if (wizardSaveRef.current === save) wizardSaveRef.current = null
      }
    }, [compact, wizardSaveRef])
    const formDirtyRef = React.useRef({})
    formDirtyRef.current = {
      default: defaultDirty,
      effort: globalEffortDirty,
      kind: kindDirty,
      chat: chatDirty,
    }
    const formHandlesRef = React.useRef([])
    React.useEffect(() => {
      const registry = services?.dirtyForms
      if (typeof registry?.register !== 'function') return undefined
      const entries = [
        ['roost-model-default', '默认模型与思考强度', 'default'],
        ['roost-model-global-effort', '全局思考强度', 'effort'],
        ['roost-model-kind', '用途模型', 'kind'],
        ['roost-model-chat', '会话模型例外', 'chat'],
      ]
      formHandlesRef.current = entries.map(([id, label, key]) => registry.register({
        id,
        label,
        timeoutMs: 15000,
        isDirty: () => formDirtyRef.current[key] === true,
        getValue: () => ({ kind: key }),
        save: () => formActionsRef.current[`save${key === 'default' ? 'Default' : key === 'effort' ? 'Effort' : key === 'kind' ? 'Kind' : 'Chat'}`]?.(),
        discard: () => formActionsRef.current[`discard${key === 'default' ? 'Default' : key === 'effort' ? 'GlobalEffort' : key === 'kind' ? 'Kind' : 'Chat'}`]?.(),
      }))
      return () => {
        for (const handle of formHandlesRef.current) handle.dispose()
        formHandlesRef.current = []
      }
    }, [services?.dirtyForms])
    React.useEffect(() => {
      for (const handle of formHandlesRef.current) handle.notify()
    }, [defaultDirty, globalEffortDirty, kindDirty, chatDirty])

    const applyManualTarget = () => {
      const provider = manualTarget.provider.trim()
      const model = manualTarget.model.trim()
      if (!validManualTarget(provider, model)) {
        setError('供应商或模型名称不能为空，不能包含空白或控制字符，且长度不能超出限制。')
        return
      }
      const sameAsBaseline = `${provider}::${model}` === defaultBaselineKey
      setSelectionValue(`${provider}::${model}`)
      setEffortValue(sameAsBaseline ? defaultEffortBaseline : '')
      if (compact) setManualTarget({ provider: '', model: '' })
      setTestState(null)
      setError('')
    }

    const openSettings = async () => {
      try {
        const opened = await services.navigation.openModelSettings(services.navigationAdapters)
        if (opened === false || (opened && typeof opened === 'object' && outcomeOf(opened).kind !== 'ok')) {
          setError('未能打开供应商设置，请从 DSH 系统设置进入“模型”。')
        }
      } catch {
        setError('未能打开供应商设置，请从 DSH 系统设置进入“模型”。')
      }
    }

    const exceptions = Object.entries(info?.byChat || {})
      .filter(([, value]) => value?.provider && value?.model)
    const currentTestState = testState?.fingerprint === currentTargetFingerprint ? testState : draftTest
    const provider = draftTarget?.provider
    const credential = modelCredentialStatus(info, provider)
    const canOpen = typeof services?.navigation?.openModelSettings === 'function'
    const credentialHint = provider === 'deepseek-official' || provider === 'deepseek-account'
      ? '用 API Key 选「DeepSeek 官方 API」，用账号登录选「DeepSeek 账号」。'
      : '在供应商设置中填写服务地址和凭据，再选择模型。'
    const showFeedback = feedback => feedback && h('div', { className: 'rpp-model-feedback' },
      feedback.message
        ? h(Notice, { tone: feedback.tone, title: feedback.label },
            h('div', null, feedback.message),
            feedback.requestId && h('span', { className: 'rpp-note' }, '请求编号 ' + feedback.requestId),
            feedback.credential && canOpen && !compact && h('div', { style: { marginTop: 8 } },
              h(Button, { disabled: Boolean(busy), onClick: openSettings }, '前往供应商设置')))
        : h('div', { role: 'status' }, h(Status, { tone: feedback.tone }, feedback.label)))
    const modelReadIssue = modelRead.status === 'error' || modelRead.status === 'incomplete'
      ? modelRead
      : null

    const terms = filter.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const matching = terms.length ? catalog.list.filter(item => {
      const label = [item.model, item.provider, modelLabel(item), providerLabel(item.provider)].join(' ').toLowerCase()
      return terms.every(term => label.includes(term))
    }) : catalog.list

    return h('div', { className: compact ? 'rpp-stack' : 'rpp-stack rpp-model-page' },
      modelReadIssue
        ? h(Notice, {
            tone: modelReadIssue.tone,
            title: modelReadIssue.title,
          },
            h('div', { className: 'rpp-stack' },
              h('div', null, modelReadIssue.message),
              h('div', { className: 'rpp-row-between' },
                h('span', { className: 'rpp-note' },
                  modelReadIssue.checkedAt
                    ? `读取时间：${formatterDate(modelReadIssue.checkedAt)}`
                    : '读取时间未知'),
                h(Button, {
                  busy: loadBusy,
                  onClick: reload,
                }, '重新读取模型设置'))))
        : null,
      error ? h(Notice, { tone: 'bad', title: '模型设置需要处理' }, error) : null,
      compact && h('div', { className: 'rpp-provider-row' },
        h('div', null,
          h('div', { className: 'rpp-row' },
            h('strong', null, provider ? providerLabel(provider) : '模型供应商'),
            loadBusy ? h(Status, { tone: 'info' }, '正在更新')
              : rejection ? h(Status, { tone: rejection.tone }, '需要验证')
                : credential === 'configured'
                  ? h(Status, { tone: 'info' }, provider === 'deepseek-official' ? '已检测到密钥' : '已检测到登录凭据')
                  : null),
          !draftIssue && !rejection && h('div', { className: 'rpp-note' }, credentialHint)),
        canOpen
          ? h(Button, { icon: 'settings', onClick: openSettings, disabled: Boolean(busy) },
              rejection?.credential ? '更新供应商凭据' : '打开供应商与凭据设置')
          : h(Status, { tone: 'unknown' }, '请从系统设置打开模型页')),
      !compact ? h(Section, {
        index: '01',
        title: '当前生效值',
        description: '优先使用会话设置，其次是用途、Roost 默认和 DSH 全局设置。',
        actions: h(Button, { icon: 'refresh', busy: loadBusy, disabled: Boolean(busy), onClick: reload }, '重新读取'),
      },
        h('div', { className: 'rpp-surface rpp-card' },
          h('div', { className: 'rpp-model-summary' },
            h('div', null,
              h('div', { className: 'rpp-note' }, 'Roost 默认'),
              h('div', { style: { marginTop: 4 } }, keyOf(info?.defaultSel) || '跟随 DSH 全局')),
            h('div', null,
              h('div', { className: 'rpp-note' }, '最终生效'),
              h('div', { style: { marginTop: 4 } }, effectiveKey || '未知')),
            h('div', null,
              h('div', { className: 'rpp-note' }, '全局思考强度'),
              h('div', { style: { marginTop: 4 } }, info?.effort || '模型默认')),
            h('div', null,
              h('div', { className: 'rpp-note' }, '能力目录'),
              h('div', { style: { marginTop: 4 } },
                catalog.status === 'ready'
                  ? `${catalog.list.length} 个模型 · ${formatterDate(catalog.checkedAt)}`
                  : catalog.status === 'stale'
                    ? '清单已过期，保留上次结果'
                    : catalog.error || '正在读取')))),
          h('div', { className: 'rpp-divider' }),
          h('div', { className: 'rpp-row' },
            h(Status, {
              tone: !effectiveKey || effectiveIssue ? 'warn' : effectiveTest?.tone || 'info',
            }, effectiveIssue ? '模型凭据未配置' : !effectiveKey ? '尚无生效模型'
              : effectiveTest?.status === 'passed' ? '生效模型已通过测试'
                : effectiveTest?.status === 'failed' ? '生效模型测试未通过' : '生效模型待测试'),
            effectiveCapability
              ? h(Status, { tone: 'info' }, effortHint(effectiveCapability))
              : h(Status, { tone: 'unknown' }, '能力信息暂未读取'))) : null,
      h(compact ? React.Fragment : Section, compact ? {} : {
        index: '02',
        title: '默认模型与思考强度',
        description: '保存后由 Roost 使用。关闭供应商设置后会自动更新模型列表。',
      },
        h('div', { className: compact ? 'rpp-stack' : 'rpp-surface rpp-card rpp-stack' },
          draftIssue
            ? h(Notice, { tone: 'warn', title: '请先配置模型凭据' }, draftIssue)
            : null,
          catalog.error && !(compact && draftIssue)
            ? h(Notice, { tone: 'warn', title: '模型列表暂不可用' },
                compact ? '请检查供应商设置。若模型未列出，可在下方手动填写。' : catalog.error)
            : null,
          h('div', { className: 'rpp-grid' },
            h(Field, { label: '默认模型', hint: compact ? '' : '使用 API Key 时请选择标有“DeepSeek 官方 API”的模型。' },
              h('select', {
                className: 'rpp-select',
                value: selectionValue,
                disabled: defaultEditDisabled,
                onChange: (event) => {
                  const next = event.target.value
                  setSelectionValue(next)
                  setEffortValue(next && next === defaultBaselineKey
                    ? defaultEffortBaseline
                    : '')
                  setTestState(null)
                },
              }, options.map((item) => h('option', {
                key: item.value || 'none',
                value: item.value,
              }, item.label)))),
            h(Field, { label: '思考强度', hint: compact ? '' : currentSelection ? effortHint(currentCapability) : '跟随 DSH 时沿用其默认值。' },
              h('select', {
                className: 'rpp-select',
                value: effortValue,
                disabled: defaultEditDisabled || !currentSelection || (compact && !efforts.length && !effortValue),
                onChange: (event) => setEffortValue(event.target.value),
              },
                h('option', { value: '' }, '使用默认值'),
                efforts.map((effort) => h('option', { key: effort, value: effort }, effort)),
                effortValue && !efforts.includes(effortValue)
                  ? h('option', { value: effortValue }, `${effortValue}（能力未确认，按显式值）`)
                  : null)),
            !compact ? h(Field, {
              label: '全局思考强度',
              hint: '独立于模型选择；留空表示不指定。',
            },
              h('input', {
                className: 'rpp-input rpp-code',
                value: globalEffortValue,
                maxLength: 32,
                spellCheck: false,
                placeholder: '例如 low / high / max，或留空',
                onChange: (event) => setGlobalEffortValue(event.target.value),
              })) : null),
          h('div', { className: 'rpp-row' },
            !compact ? h(Button, {
              variant: 'primary',
              busy: busy === 'default',
              disabled: modelWritesBlocked
                || Boolean(busy)
                || Boolean(currentSelection && draftIssue)
                || !defaultDirty
                || Boolean(rowDefaultBusyKey)
                || Boolean(pendingDefaultRow),
              'data-testid': 'roost-model-save',
              onClick: () => saveDefault(),
            }, defaultDirty ? '保存默认模型与思考强度' : '默认选择未修改') : null,
            !compact ? h(Button, {
              busy: busy === 'effort',
              disabled: modelWritesBlocked || !globalEffortDirty || Boolean(busy),
              onClick: saveEffort,
            }, globalEffortDirty ? '保存全局思考强度' : '全局思考强度未修改') : null,
            h(Button, {
              busy: busy === 'test' && testingFingerprint === currentTargetFingerprint,
              disabled: Boolean(busy) || Boolean(draftIssue) || !keyOf(draftTarget) || loadBusy,
              title: '发送一次真实模型请求，可能计费。仅测试连接。',
              onClick: () => testSelection(null, effortValue || inheritedEffort),
            }, compact ? '测试连接' : '连通测试当前模型（可能计费）'),
            compact && h('span', { className: 'rpp-note rpp-test-cost' },
              rejection ? '每次测试会发送一次模型请求，可能计费。' : '测试可选，会发送一次模型请求，可能计费。')),
          !loadBusy && !draftIssue && (currentTestState
            ? showFeedback(currentTestState)
            : keyOf(draftTarget) && h('span', { className: 'rpp-note' }, '待测试，可以先保存模型。')),
          compact && h('div', { className: 'rpp-row-between rpp-model-refresh' },
            h('span', { className: 'rpp-note' }, '关闭供应商设置后，模型列表会自动更新。'),
            h(Button, { icon: 'refresh', variant: 'quiet', busy: loadBusy, disabled: Boolean(busy), onClick: reload }, '重新读取目录')),
          (saveState || !compact) && h('div', { className: 'rpp-row' },
            h(Status, { tone: saveState?.tone || 'unknown' }, saveState?.label || '保存状态未变化')),
          !compact && testState?.checkedAt && h('div', { className: 'rpp-note' },
            '上次测试 · ' + providerLabel(testState.provider) + ' / ' + testState.model + ' · ' + formatterDate(testState.checkedAt)))),
      !compact ? h(Section, {
        index: '03',
        title: '用途模型',
        description: '清空选择表示恢复继承；不会把当前继承值复制成新例外。',
      },
        h('div', { className: 'rpp-surface rpp-card rpp-stack' },
          h(Tabs, {
            items: [
              { id: 'c2c', label: '私聊默认' },
              { id: 'group', label: '群聊默认' },
            ],
            value: kindScope,
            onChange: requestKindScope,
          }),
          h('div', { className: 'rpp-row', style: { alignItems: 'end' } },
            h(Field, { label: kindScope === 'group' ? '群聊模型' : '私聊模型' },
              h('select', {
                className: 'rpp-select',
                value: kindValue,
                onChange: (event) => setKindValue(event.target.value),
              }, options.map((item) => h('option', {
                key: item.value || 'inherit',
                value: item.value,
              }, item.value ? item.label : '继承上一级')))),
            h(Button, {
              variant: 'primary',
              busy: busy === 'kind',
              disabled: modelWritesBlocked || !kindDirty || Boolean(rowDefaultBusyKey),
              onClick: saveKind,
            }, kindDirty ? '保存用途模型' : '用途模型未修改')),
          pendingKindScope
            ? h(Notice, { tone: 'warn', title: '当前用途模型尚未保存' },
                h('div', { className: 'rpp-row' },
                  h('span', null, `切到“${pendingKindScope.scope === 'group' ? '群聊默认' : '私聊默认'}”前请处理草稿。`),
                  h(Button, { onClick: saveKind }, '保存当前草稿'),
                  h(Button, {
                    variant: 'danger',
                    onClick: () => applyKindScope(pendingKindScope.scope, pendingKindScope.value),
                  }, '放弃并切换')))
            : null)) : null,
      !compact ? h(Section, {
        index: '04',
        title: '会话例外',
        description: '只有点击保存才会改变目标会话。',
      },
        h('div', { className: 'rpp-surface rpp-card rpp-stack' },
          chatsError
            ? h(Notice, { tone: 'warn', title: '会话列表暂不可用' },
                h('div', { className: 'rpp-stack' },
                  h('div', null, chatsError),
                  h(Button, {
                    busy: loadBusy,
                    onClick: reload,
                  }, '重新读取会话与模型设置')))
            : null,
          h('div', { className: 'rpp-grid' },
            h(Field, { label: '会话' },
              h('select', {
                className: 'rpp-select',
                value: chatId,
                disabled: busy === 'chat',
                onChange: (event) => requestChatTarget(event.target.value),
              },
                h('option', { value: '' }, '选择会话'),
                chats.map((chat) => h('option', {
                  key: chat.chatId,
                  value: chat.chatId,
                }, `${chat.title || chat.chatId}${chat.kind === 'group' ? '（群）' : chat.kind === 'c2c' ? '（私聊）' : ''}`)))),
            h(Field, { label: '该会话模型' },
              h('select', {
                className: 'rpp-select',
                value: chatValue,
                disabled: !chatId,
                onChange: (event) => setChatValue(event.target.value),
              }, options.map((item) => h('option', {
                key: item.value || 'inherit-chat',
                value: item.value,
              }, item.value ? item.label : '恢复继承'))))),
          h('div', { className: 'rpp-row' },
            h(Button, {
              variant: 'primary',
              busy: busy === 'chat',
              disabled: modelWritesBlocked || !chatId || !chatDirty || Boolean(rowDefaultBusyKey),
              onClick: saveChat,
            }, !chatDirty
              ? '会话草稿未修改'
              : chatValue ? '保存会话例外' : '恢复会话继承')),
          pendingChatTarget
            ? h(Notice, { tone: 'warn', title: '当前会话草稿尚未保存' },
                h('div', { className: 'rpp-row' },
                  h('span', null, `“${pendingChatTarget.chatId}”还没有切换。新目标会选择它自己的已保存模型，不会带入上一会话草稿。`),
                  h(Button, { onClick: saveChat }, '保存当前会话'),
                  h(Button, {
                    variant: 'danger',
                    onClick: () => applyChatTarget(pendingChatTarget),
                  }, '放弃并切换')))
            : null,
          exceptions.length
            ? h('div', { className: 'rpp-list' },
                exceptions.map(([id, selection]) => h('div', {
                  key: id,
                  className: 'rpp-list-row',
                },
                  h('div', { className: 'rpp-list-row-main' },
                    h('div', { className: 'rpp-list-row-title rpp-code' }, id),
                    h('div', { className: 'rpp-list-row-meta' }, keyOf(selection))),
                  h(Button, {
                    variant: 'danger',
                    busy: busy === `remove:${id}`,
                    disabled: modelWritesBlocked || Boolean(rowDefaultBusyKey),
                    onClick: () => removeChat(id),
                  }, '移除'))))
            : h(Empty, { title: '还没有会话例外' }))) : null,
      h(compact ? 'details' : Section, compact ? {} : {
        index: '05',
        title: '可用模型与测试',
        description: '只有点击测试时才请求模型，供应商可能计费。',
      },
        compact ? h('summary', null, '列表里没有想用的模型？手动填写') : null,
        h(compact ? React.Fragment : 'details', compact ? {} : { className: 'rpp-settings-index' },
          !compact && h('summary', null, '手动填写供应商和模型'),
          h('div', { className: 'rpp-surface rpp-card rpp-stack' },
          h('div', { className: 'rpp-grid' },
            h(Field, {
              label: '手填供应商',
              hint: '使用供应商 ID，例如 deepseek-official。请勿填写密钥。',
            },
              h('input', {
                className: 'rpp-input rpp-code',
                value: manualTarget.provider,
                disabled: defaultEditDisabled,
                maxLength: 128,
                spellCheck: false,
                onChange: (event) => setManualTarget((current) => ({
                  ...current,
                  provider: event.target.value,
                })),
              })),
            h(Field, {
              label: '手填模型名称',
              hint: '填写供应商提供的模型 ID，不能包含空格。',
            },
              h('input', {
                className: 'rpp-input rpp-code',
                value: manualTarget.model,
                disabled: defaultEditDisabled,
                maxLength: 256,
                spellCheck: false,
                onChange: (event) => setManualTarget((current) => ({
                  ...current,
                  model: event.target.value,
                })),
              }))),
          h('div', { className: 'rpp-row' },
            h(Button, {
              disabled: defaultEditDisabled
                || !validManualTarget(manualTarget.provider, manualTarget.model),
              onClick: applyManualTarget,
            }, '使用手填目标'),
            !compact ? h(Button, {
              variant: 'quiet',
              busy: loadBusy,
              disabled: Boolean(busy),
              onClick: reload,
            }, '重新读取目录') : null))),
        !compact && catalog.list.length > 0 && h(Search, {
          label: '搜索模型', placeholder: '搜索模型名称、ID 或供应商', value: filter,
          onChange: setFilter, count: matching.length,
        }),
        compact ? null : matching.length
          ? h('div', { className: 'rpp-surface rpp-list rpp-model-list' },
              matching.map((item) => {
                const value = keyOf(item)
                const itemEfforts = Array.isArray(item.reasoning?.efforts) ? item.reasoning.efforts : []
                const itemFingerprint = modelTargetFingerprint(item, itemEfforts[0], catalog.checkedAt)
                const rowDefaultState = defaultRowStates[value] || null
                const pendingDefault = pendingDefaultRow?.key === value
                  ? pendingDefaultRow
                  : null
                const rowSaving = rowDefaultState?.phase === 'saving'
                const relatedTest = testState && testState.fingerprint === itemFingerprint
                  ? testState
                  : null
                return h('div', {
                  className: 'rpp-list-row',
                  key: value,
                  style: { flexWrap: 'wrap' },
                },
                  h('div', { className: 'rpp-list-row-main' },
                    h('div', { className: 'rpp-list-row-title' }, modelLabel(item)),
                    h('div', { className: 'rpp-list-row-meta' },
                      `${providerLabel(item.provider)} · ${item.model} · ${itemEfforts.length ? `思考强度 ${itemEfforts.join('/')}` : item.reasoning === null ? '思考强度能力未知' : '思考强度未知'}`
                      + ` · ${item.vision === true ? '支持图片' : item.vision === false ? '不支持图片' : '图片能力未知'}`)),
                  h('div', {
                    className: 'rpp-model-row-actions',
                    'data-model-row-actions': '',
                    style: {
                      display: 'flex',
                      flex: '0 0 auto',
                      flexWrap: 'wrap',
                      gap: '8px',
                      maxWidth: '100%',
                      minWidth: 0,
                    },
                  },
                    h(Button, {
                      busy: rowSaving,
                      disabled: modelWritesBlocked
                        || Boolean(rowDefaultBusyKey)
                        || Boolean(pendingDefault)
                        || rowDefaultBlockedByOtherWrite,
                      onClick: () => requestRowDefault(item),
                    }, rowSaving
                      ? '正在保存默认'
                      : rowDefaultState?.phase === 'saved'
                        ? '再次保存为默认'
                        : '选作默认'),
                    h(Button, {
                      busy: busy === 'test' && testingFingerprint === itemFingerprint,
                      disabled: busy === 'test',
                      title: '会真实请求该模型，可能消耗少量额度；只验证连通，不验证思考强度',
                      onClick: () => testSelection(
                        item,
                        String(item.reasoning?.efforts?.[0] || ''),
                      ),
                    }, '连通测试（可能计费）')),
                  relatedTest
                    ? h('div', {
                        'data-model-row-feedback': 'test',
                        style: { flex: '1 0 100%' },
                      }, showFeedback(relatedTest))
                    : null,
                  rowDefaultState
                    ? h('div', {
                        'data-model-row-feedback': 'default',
                        style: { flex: '1 0 100%' },
                      },
                        h(Notice, {
                          tone: rowDefaultState.tone === 'bad' ? 'bad' : rowDefaultState.tone,
                          title: rowDefaultState.label,
                        },
                          rowDefaultState.message
                            ? h('div', { className: 'rpp-error' }, rowDefaultState.message)
                            : null,
                          rowDefaultState.phase === 'saved'
                            ? h('div', { className: 'rpp-note' },
                                `已保存目标：${rowDefaultState.target}`
                                + (rowDefaultState.checkedAt
                                  ? ` · ${formatterDate(rowDefaultState.checkedAt)}`
                                  : ''))
                            : null,
                          pendingDefault
                            ? h('div', { className: 'rpp-stack' },
                                h('div', null,
                                  `“${pendingDefault.draftTarget || '跟随 DSH 全局'}”的未保存默认草稿` +
                                  `将被“${pendingDefault.key}”替换。其他页签草稿会保留。`),
                                h('div', { className: 'rpp-row' },
                                  h(Button, {
                                    variant: 'primary',
                                    onClick: confirmRowDefault,
                                  }, '确认替换并保存'),
                                  h(Button, {
                                    variant: 'quiet',
                                    onClick: cancelRowDefault,
                                  }, '保留原草稿')))
                            : null))
                    : null)
              }))
          : catalog.list.length ? h(Empty, { title: '没有匹配的模型' },
              h(Button, { onClick: () => setFilter('') }, '清空搜索'))
            : h(Empty, { title: catalog.status === 'loading' ? '正在读取模型目录' : '模型目录为空' })))
  }

  return {
    ModelSelectionPanel,
    effortHint,
    keyOf,
    splitKey,
  }
}

