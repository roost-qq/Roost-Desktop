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
  }) {
    const [info, setInfo] = React.useState(null)
    const [catalog, setCatalog] = React.useState({ status: 'loading', list: [], error: '', checkedAt: 0 })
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
    const [testingFingerprint, setTestingFingerprint] = React.useState('')
    const formActionsRef = React.useRef({})
    const testRequestGeneration = React.useRef(0)
    const defaultSaveGeneration = React.useRef(0)
    const defaultRowOwnerRef = React.useRef(null)
    const loadGenerationRef = React.useRef(0)
    const loadPreserveRef = React.useRef({
      hasInfo: false,
      defaultDirty: false,
      kindDirty: false,
      globalEffortDirty: false,
    })

    const load = React.useCallback(async ({ defaultSelection } = {}) => {
      const loadGeneration = ++loadGenerationRef.current
      const capture = requestScope?.capture?.('models:selection', { timeoutMs: 15000 })
      setLoadBusy(true)
      try {
        setCatalog((current) => ({ ...current, status: 'loading' }))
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
          api.models.list({ refresh: false }, {
            signal: capture?.signal,
            key: 'models:model-list',
            timeoutMs: 30000,
          }),
          api.get('/chats', {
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
            setCatalog((current) => ({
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
          setInfo(getValue)
          setSelectionValue((current) => defaultSelection !== undefined
            ? keyOf(defaultSelection)
            : preserve.hasInfo && preserve.defaultDirty
              ? current
              : current || keyOf(getValue.defaultSel))
          setEffortValue((current) => defaultSelection !== undefined
            ? String(defaultSelection?.reasoningEffort || '')
            : preserve.hasInfo && preserve.defaultDirty
              ? current
              : current || String(getValue.defaultSel?.reasoningEffort || ''))
          setGlobalEffortValue((current) => preserve.hasInfo && preserve.globalEffortDirty
            ? current
            : current || String(getValue.effort || ''))
          setKindValue((current) => preserve.hasInfo && preserve.kindDirty
            ? current
            : current || keyOf(getValue.byKindAll?.[kindScope]))
        }
        if (getOk && getRevision) {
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
        if (listOutcome.kind === 'ok' && listValue && listValue.ok !== false) {
          setCatalog({
            status: 'ready',
            list: Array.isArray(listValue.list) ? listValue.list : [],
            error: '',
            checkedAt: Number(listValue.at) || Date.now(),
          })
        } else {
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
        } else {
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
    }, [api, requestScope, kindScope])

    React.useEffect(() => {
      void load()
      return () => {
        loadGenerationRef.current += 1
        requestScope?.cancel?.('models:selection')
      }
    }, [load, requestScope])

    React.useEffect(() => () => {
      const owner = defaultRowOwnerRef.current
      defaultSaveGeneration.current += 1
      defaultRowOwnerRef.current = null
      if (owner?.generation) {
        requestScope?.cancel?.(`models:default-row-owner:${owner.generation}`)
      }
    }, [requestScope])

    React.useEffect(() => {
      setKindValue((current) => current || keyOf(info?.byKindAll?.[kindScope]))
    }, [info, kindScope])

    React.useEffect(() => {
      testRequestGeneration.current += 1
      setTestState(null)
      setTestingFingerprint('')
      setBusy((current) => current === 'test' ? '' : current)
    }, [selectionValue, effortValue, catalog.checkedAt])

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
    const defaultEditDisabled = Boolean(rowDefaultBusyKey)
      || rowDefaultBlockedByOtherWrite
      || Boolean(pendingDefaultRow)
    const effective = info?.effective || info?.global || null
    const effectiveKey = keyOf(effective)
    const effectiveCapability = catalog.list.find((item) => keyOf(item) === effectiveKey) || null
    const modelRevision = String(info?.revision || '')
    const modelReadBlocksWrite = modelRead.status === 'loading'
      || modelRead.status === 'error'
      || modelRead.status === 'incomplete'
    const modelWritesBlocked = !modelRevision || modelReadBlocksWrite
    const revisionUnavailableMessage = modelRead.status === 'error'
      || modelRead.status === 'incomplete'
      ? modelRead.message
      : modelRead.status === 'loading'
        ? '正在重新读取模型设置，请等待读取完成后再保存。修改草稿会保留。'
        : '模型设置暂时无法保存，请重新读取后重试。'
    const efforts = Array.isArray(currentCapability?.reasoning?.efforts)
      ? currentCapability.reasoning.efforts
      : []
    const inheritedEffort = String(info?.effort || info?.defaultSel?.reasoningEffort || '')
    const displayEffort = effortValue || inheritedEffort
    const selectedReasoning = currentCapability?.reasoning === null
      ? 'unknown-capability-preserved'
      : efforts.length
        ? displayEffort || '模型默认'
        : displayEffort ? `${displayEffort}（能力目录未确认）` : '模型默认（能力未知）'
    const currentTargetFingerprint = modelTargetFingerprint(
      currentSelection || effective,
      displayEffort,
      catalog.checkedAt,
    )
    const options = React.useMemo(() => {
      const result = [{ value: '', label: '跟随 DSH 全局默认' }]
      for (const item of catalog.list) {
        const value = keyOf(item)
        if (!value) continue
        result.push({
          value,
          label: `${modelLabel(item)}${item.provider ? ` · ${item.provider}` : ''}`,
        })
      }
      for (const value of [
        selectionValue,
        kindValue,
        chatValue,
        effectiveKey,
      ]) {
        if (value && !result.some((item) => item.value === value)) {
          result.push({ value, label: `${splitKey(value)?.model || value}（未在清单中找到）` })
        }
      }
      return result
    }, [catalog.list, chatValue, effectiveKey, kindValue, selectionValue])

    const perform = async (id, action, success) => {
      setBusy(id)
      setError('')
      try {
        const result = await action()
        const value = payloadOf(result)
        const outcome = outcomeOf(result)
        if (outcome.kind === 'conflict') {
          setSaveState({ tone: 'bad', label: '设置已在别处更新' })
          setError(`${messageOf(result, '模型设置已在别处更新')}。当前修改仍保留；请先重新读取，再确认保存。`)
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
          setError(uncertain
            ? `${outcome.message || value?.message || `${success}未确认`}。保存可能已经提交，修改仍保留；请先“重新读取”核对，不要直接重复保存。`
            : value?.message || messageOf(result, `${success}失败`))
          return null
        }
        setSaveState({ tone: 'good', label: success })
        await load()
        let refreshedStatus = null
        if (typeof services?.desktopStatus?.refresh === 'function') {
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
      } finally {
        setBusy('')
      }
    }

    const saveDefault = async (rowTarget = null, { row = false } = {}) => {
      if (modelWritesBlocked) {
        const message = revisionUnavailableMessage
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
        || currentSelection
        || (effective?.provider && effective?.model ? effective : null)
      if (!target) {
        setError('没有可测试的模型')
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
      setBusy('test')
      setTestingFingerprint(fingerprint)
      setTestState({
        tone: 'info',
        label: '模型连通测试中（会真实请求模型，可能消耗额度；不验证思考强度）',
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
        const value = payloadOf(result)
        const outcome = outcomeOf(result)
        if (outcomeOf(result).kind === 'ok' && value?.ok !== false) {
          setTestState({
            tone: 'good',
            label: `模型连通通过 · ${Number(value.ms) ? `${Number(value.ms)} ms` : '时延未知'}`,
            provider: target.provider,
            model: target.model,
            effort: testedEffort,
            fingerprint,
            checkedAt: Date.now(),
            text: String(value.text || ''),
          })
        } else {
          setTestState({
            tone: outcome.mayHaveCommitted ? 'stale' : 'bad',
            label: outcome.mayHaveCommitted ? '模型连通测试结果待确认' : '模型连通测试失败',
            provider: target.provider,
            model: target.model,
            effort: testedEffort,
            fingerprint,
            checkedAt: Date.now(),
            message: `${value?.message || messageOf(result, '模型测试失败')}`
              + (outcome.mayHaveCommitted ? '。请求结果可能已在服务端产生，不自动重放。' : ''),
          })
        }
      } catch (testError) {
        if (!isCurrentModelTestOwner(requestOwner, testRequestGeneration.current)) return
        setTestState({
          tone: 'bad',
          label: '模型连通测试失败',
          provider: target.provider,
          model: target.model,
          effort: testedEffort,
          fingerprint,
          checkedAt: Date.now(),
          message: String(testError?.message || testError),
        })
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

    formActionsRef.current = {
      saveDefault,
      saveEffort,
      saveKind,
      saveChat,
      discardDefault,
      discardKind,
      discardChat,
      discardGlobalEffort,
    }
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
      setTestState(null)
      setError('')
    }

    const exceptions = Object.entries(info?.byChat || {})
      .filter(([, value]) => value?.provider && value?.model)
    const currentTestState = testState?.fingerprint === currentTargetFingerprint
      ? testState
      : null
    const modelReadIssue = modelRead.status === 'error' || modelRead.status === 'incomplete'
      ? modelRead
      : null

    return h('div', { className: 'rpp-stack' },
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
                  onClick: () => void load(),
                }, '重新读取模型设置'))))
        : null,
      error ? h(Notice, { tone: 'bad', title: '模型设置需要处理' }, error) : null,
      h(Notice, { tone: 'info', title: '供应商与凭据由 DSH 模型设置管理' },
        h('div', { className: 'rpp-row-between' },
          h('span', null, '本页只负责 Roost 默认模型、会话继承和思考强度。未知能力会保留现有设置。'),
          typeof services?.navigation?.openModelSettings === 'function'
            ? h(Button, {
                onClick: async () => {
                  const opened = await services.navigation.openModelSettings()
                  if (opened === false) setError('DSH 没有打开模型设置；请从系统设置进入“模型”。')
                },
              }, '打开 DSH 供应商设置')
            : h(Status, { tone: 'unknown' }, 'DSH 模型设置入口暂不可用'))),
      h(Section, {
        index: '01',
        title: '当前生效值',
        description: '读取顺序由 Roost 服务计算：会话 > 用途 > Roost 默认 > DSH 全局。',
        actions: h(Button, { busy: loadBusy, onClick: () => void load() }, '重新读取'),
      },
        h('div', { className: 'rpp-surface rpp-card' },
          h('div', { className: 'rpp-grid' },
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
              tone: effectiveKey ? 'good' : 'warn',
            }, effectiveKey ? '有可解析的生效模型' : '尚无生效模型'),
            effectiveCapability
              ? h(Status, { tone: 'info' }, effortHint(effectiveCapability))
              : h(Status, { tone: 'unknown' }, '能力信息暂未读取'))),
      h(Section, {
        index: '02',
        title: '默认模型与思考强度',
        description: '保存只提交此处变化的 Roost 选择；不会改写供应商凭据或未知设置字段。',
      },
        h('div', { className: 'rpp-surface rpp-card rpp-stack' },
          h('div', { className: 'rpp-grid' },
            h(Field, { label: '默认模型', hint: '当前值不在清单时仍可显示并保留。' },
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
            h(Field, { label: '思考强度', hint: effortHint(currentCapability) },
              h('select', {
                className: 'rpp-select',
                value: effortValue,
                disabled: defaultEditDisabled,
                onChange: (event) => setEffortValue(event.target.value),
              },
                h('option', { value: '' }, '不指定 / 清除 Roost 单独思考强度'),
                efforts.map((effort) => h('option', { key: effort, value: effort }, effort)),
                effortValue && !efforts.includes(effortValue)
                  ? h('option', { value: effortValue }, `${effortValue}（能力未确认，按显式值）`)
                  : null)),
            h(Field, {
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
              }))),
          h('div', { className: 'rpp-row' },
            h(Button, {
              variant: 'primary',
              busy: busy === 'default',
              disabled: modelWritesBlocked
                || !defaultDirty
                || Boolean(rowDefaultBusyKey)
                || Boolean(pendingDefaultRow),
              onClick: () => saveDefault(),
            }, defaultDirty ? '保存默认模型与思考强度' : '默认选择未修改'),
            h(Button, {
              busy: busy === 'effort',
              disabled: modelWritesBlocked || !globalEffortDirty || Boolean(rowDefaultBusyKey),
              onClick: saveEffort,
            }, globalEffortDirty ? '保存全局思考强度' : '全局思考强度未修改'),
            h(Button, {
              busy: busy === 'test' && testingFingerprint === currentTargetFingerprint,
              disabled: busy === 'test' || !(currentSelection || effective?.provider),
              title: '会真实请求模型，可能消耗少量额度；只验证连通，不验证思考强度',
              onClick: () => testSelection(null, effortValue || inheritedEffort),
            }, '连通测试当前模型（可能计费）')),
          h('div', { className: 'rpp-row' },
            h(Status, { tone: saveState?.tone || 'unknown' }, saveState?.label || '保存状态未变化'),
            currentTestState
              ? h(Status, {
                  tone: currentTestState.tone,
                }, currentTestState.label)
              : testState
                ? h(Status, { tone: 'info' },
                    `另一模型已测试：${testState.provider} / ${testState.model} · ${testState.label}`)
              : h(Status, { tone: 'unknown' }, '最近未测试')),
          currentTestState?.message
            ? h('div', { className: 'rpp-error' }, currentTestState.message)
            : null,
          testState?.checkedAt
            ? h('div', { className: 'rpp-note' },
                `来源：模型连通测试 · ${testState.provider} / ${testState.model}`
                + ` · 测试时思考强度 ${testState.effort || '未指定'}`
                + ` · ${formatterDate(testState.checkedAt)}`)
            : null)),
      h(Section, {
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
            : null)),
      h(Section, {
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
                    onClick: () => void load(),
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
              }, item.value ? item.label : '恢复继承')))),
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
            : h(Empty, { title: '还没有会话例外' }))),
      h(Section, {
        index: '05',
        title: compact ? '模型目录' : '可用模型与测试',
        description: '目录失败时可手填受校验的供应商和模型名称；测试只在用户点击后执行，并与目标、思考强度和能力目录版本绑定。',
      },
        h('div', { className: 'rpp-surface rpp-card rpp-stack' },
          h('div', { className: 'rpp-grid' },
            h(Field, {
              label: '手填供应商',
              hint: '仅在模型目录缺失该目标时使用；允许 Unicode 名称。',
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
              hint: '支持中文、中括号和其他正常模型名称；不能包含空白或控制字符。',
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
            h(Button, {
              variant: 'quiet',
              onClick: load,
            }, '重新读取目录'))),
        catalog.list.length
          ? h('div', { className: 'rpp-surface rpp-list' },
              catalog.list.map((item) => {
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
                      `${item.provider || '未知供应商'} · ${itemEfforts.length ? `思考强度 ${itemEfforts.join('/')}` : item.reasoning === null ? '思考强度能力未知' : '思考强度未知'}`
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
                      },
                        h('div', { className: 'rpp-stack' },
                          h(Status, { tone: relatedTest.tone }, relatedTest.label),
                          relatedTest.message ? h('div', { className: 'rpp-error' }, relatedTest.message) : null))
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
          : h(Empty, { title: catalog.status === 'loading' ? '正在读取模型目录' : '模型目录为空' },
              catalog.error ? h('div', { className: 'rpp-error' }, catalog.error) : null))))
  }

  return {
    ModelSelectionPanel,
    effortHint,
    keyOf,
    splitKey,
  }
}

