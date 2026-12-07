import {
  createUi,
  formatterDate,
  messageOf,
  outcomeOf,
  payloadOf,
} from './ui.js'
import { PRODUCT_LEGACY_TAB_MAP } from '../app/product-routes.js'

export const CONTENT_PAGES = Object.freeze({
  'persona-memory': Object.freeze(['persona', 'memory']),
})

export const CONTENT_PAGE_LABELS = Object.freeze({
  persona: '人设',
  memory: '记忆',
})

export const CONTENT_LEGACY_DEFAULTS = Object.freeze({
  persona: 'her',
  memory: 'memory',
})

export const MEMORY_TIERS = Object.freeze([
  Object.freeze({ id: 'short', label: '临时' }),
  Object.freeze({ id: 'long', label: '长期' }),
  Object.freeze({ id: 'core', label: '永久' }),
])

/**
 * Resource concurrency contract requested from the host owner.
 * A missing revision is left absent on the wire until the matching read
 * endpoint provides one; config revisions are never reused for these files.
 */
export const CONTENT_CONCURRENCY_CONTRACT = Object.freeze({
  personaReadRevisionField: 'revision',
  personaSaveRevisionField: '__revision',
  personaScopeReadRevisionField: 'revision',
  personaScopeSaveRevisionField: '__revision',
  memoryFactReadRevisionField: 'revision',
  memoryFactSaveRevisionField: '__revision',
  conflictHttpStatus: 409,
})

function cleanPage(page) {
  return CONTENT_PAGES['persona-memory'].includes(page) ? page : 'persona'
}

function scopedChatId(route, scopeContext) {
  const routeScope = route?.scope
  if (routeScope && typeof routeScope === 'object' && routeScope.kind !== 'global') {
    return String(routeScope.id || '').trim()
  }
  try {
    const current = scopeContext?.get?.()
    if (current && current.kind !== 'global') return String(current.id || '').trim()
  } catch {}
  return ''
}

export function contentPageOf(route = {}) {
  return cleanPage(String(route.page || ''))
}

export function contentLegacyTabForPage(page, requestedTab = '') {
  const canonicalPage = cleanPage(page)
  const wanted = String(requestedTab || '').trim()
  const requestedRoute = PRODUCT_LEGACY_TAB_MAP[wanted]
  if (requestedRoute?.section === 'persona-memory'
    && requestedRoute?.page === canonicalPage) {
    return wanted
  }
  return CONTENT_LEGACY_DEFAULTS[canonicalPage]
}

export function filterPersonas(personas, query) {
  const rows = Array.isArray(personas) ? personas : []
  const needle = String(query || '').trim().toLowerCase()
  if (!needle) return rows
  return rows.filter((persona) => [
    persona?.id,
    persona?.name,
    persona?.label,
    persona?.description,
    Array.isArray(persona?.tags) ? persona.tags.join(' ') : '',
  ].some((value) => String(value || '').toLowerCase().includes(needle)))
}

export function personaDraftFingerprint(id, raw) {
  return `${String(id || '')}\u0000${String(raw || '')}`
}

export function applyPersonaSaveResult(docState, savedRaw, result) {
  if (outcomeOf(result).kind !== 'ok') return docState
  const savedRevision = outcomeOf(result).value?.revision
  return {
    ...docState,
    status: 'ready',
    baseline: String(savedRaw || ''),
    revision: String(savedRevision ?? docState.revision ?? ''),
    outcome: outcomeOf(result),
  }
}

export function isCurrentGeneration(capturedGeneration, currentGeneration) {
  return Number(capturedGeneration) === Number(currentGeneration)
}

export function canSaveRevisionedResource(resource) {
  return String(resource?.revision ?? '').trim() !== ''
}

export function personaScopeDraftFingerprint(scope = {}) {
  return JSON.stringify({
    enabled: scope.enabled === true,
    policy: String(scope.policy || ''),
    owner: String(scope.owner || ''),
  })
}

export function normalizeMemoryBrowseQuery({
  q = '',
  limit = 20,
  offset = 0,
  chatId = '',
} = {}) {
  return Object.freeze({
    q: String(q || '').trim(),
    limit: Math.max(1, Math.min(100, Number(limit) || 20)),
    offset: Math.max(0, Math.trunc(Number(offset) || 0)),
    chatId: String(chatId || '').trim(),
  })
}

export function memoryEditorFingerprint(editor) {
  if (!editor || !editor.mode) return ''
  return JSON.stringify({
    mode: editor.mode,
    sourceId: String(editor.sourceId || ''),
    sourceKind: String(editor.sourceKind || ''),
    text: String(editor.text || ''),
    scope: editor.scope === 'global' ? 'global' : 'chat',
    chatId: String(editor.chatId || ''),
    importance: String(editor.importance ?? ''),
    tier: String(editor.tier || 'long'),
  })
}

export function memoryDetailRows(item) {
  if (!item || typeof item !== 'object') return []
  const rows = [
    ['类型', item.kind === 'fact' ? '事实' : item.kind === 'journal' ? '日记' : String(item.kind || '未知')],
    ['范围', item.scope === 'global' ? '全局' : item.scope === 'chat' ? '当前会话' : '由服务端确定'],
    ['ID', String(item.id || '')],
    ['时间', item.at ? formatterDate(item.at) : ''],
  ]
  if (item.kind === 'fact') {
    rows.push(
      ['记忆档', item.tier === 'short' ? '临时' : item.tier === 'core' ? '永久' : '长期'],
      ['亮度', item.brightness === undefined || item.brightness === null ? '' : String(item.brightness)],
      ['状态', item.archived ? '已归档' : '有效'],
    )
  } else {
    rows.push(['状态', item.archived ? '已作废' : '有效'])
  }
  return rows
}

export async function loadPersonas(api, options = {}) {
  return api.personas.list({
    key: 'product-content:personas-list',
    ...options,
  })
}

export async function readContentChats(api, options = {}) {
  return api.get('/chats', {
    key: 'product-content:chats',
    ...options,
  })
}

export async function readPersona(api, id, options = {}) {
  return api.personas.read(id, {
    key: 'product-content:persona-read',
    ...options,
  })
}

export async function savePersonaDocument(api, id, raw, revision = '', options = {}) {
  return api.personas.saveVersioned({
    id: String(id || ''),
    raw: String(raw || ''),
  }, revision, {
    key: 'product-content:persona-save',
    write: true,
    ...options,
  })
}

export async function bindPersona(api, id, chatId = '', options = {}) {
  const personaId = String(id || '').trim()
  const target = String(chatId || '').trim()
  return api.personas.use(
    target ? { id: personaId, chatId: target } : { id: personaId },
    {
      key: 'product-content:persona-bind',
      write: true,
      ...options,
    },
  )
}

export async function unbindPersona(api, chatId, options = {}) {
  return api.personas.unuse({ chatId: String(chatId || '') }, {
    key: 'product-content:persona-unbind',
    write: true,
    ...options,
  })
}

export async function loadPersonaScope(api, options = {}) {
  return api.get('/persona/scope', {
    key: 'product-content:persona-scope-read',
    ...options,
  })
}

export async function savePersonaScope(api, body, revision = '', options = {}) {
  return api.personaScope.saveVersioned(
    body && typeof body === 'object' ? body : {},
    revision,
    {
      key: 'product-content:persona-scope-save',
      write: true,
      ...options,
    },
  )
}

export async function browseMemory(api, query, options = {}) {
  return api.memory.browse(normalizeMemoryBrowseQuery(query), {
    key: 'product-content:memory-browse',
    ...options,
  })
}

export async function readMemory(api, chatId = '', options = {}) {
  const id = String(chatId || '').trim()
  return api.memory.read(id ? { kind: 'chat', id } : { kind: 'global', id: '' }, {
    key: 'product-content:memory-summary',
    ...options,
  })
}

export function memoryScopesPath(chatId = '') {
  const params = new URLSearchParams({ view: 'scopes' })
  const id = String(chatId || '').trim()
  if (id) params.set('chatId', id)
  return `/memory?${params.toString()}`
}

export async function readMemoryScopes(api, chatId = '', options = {}) {
  return api.get(memoryScopesPath(chatId), {
    key: 'product-content:memory-scopes',
    ...options,
  })
}

export function memoryFactReadPath(query = {}) {
  const params = new URLSearchParams({
    id: String(query.id || '').trim(),
    scope: query.scope === 'chat' ? 'chat' : 'global',
  })
  const chatId = String(query.chatId || '').trim()
  if (chatId) params.set('chatId', chatId)
  return `/memory/fact?${params.toString()}`
}

export async function readMemoryFact(api, query, options = {}) {
  return api.get(memoryFactReadPath(query), {
    key: 'product-content:memory-fact-read',
    ...options,
  })
}

export async function addMemoryFact(api, body, options = {}) {
  return api.memory.add(body, {
    key: 'product-content:memory-add',
    write: true,
    ...options,
  })
}

export async function updateMemoryFact(api, body, options = {}) {
  const { revision, ...fact } = body && typeof body === 'object' ? body : {}
  return api.memory.factVersioned({
    action: 'update',
    ...fact,
  }, revision, {
    key: 'product-content:memory-update',
    write: true,
    ...options,
  })
}

function selectValue(event) {
  return String(event?.target?.value || '')
}

function checkedValue(event) {
  return event?.target?.checked === true
}

function submitValue(event) {
  event?.preventDefault?.()
}

export function createContentPanels(React, uiDeps = {}) {
  const ui = uiDeps.Page ? uiDeps : createUi(React)
  const {
    Page,
    Section,
    Status,
    Button,
    Field,
    Notice,
    Empty,
    KeyValue,
    Tabs,
  } = ui
  const h = React.createElement

  function DirtyChoice({ label, busy = false, onAction }) {
    return h(Notice, { tone: 'warn', title: '当前表单有未保存修改' },
      h('div', { className: 'rpp-row', style: { alignItems: 'center', marginTop: 8 } },
        h('span', { style: { flex: '1 1 260px' } }, label),
        h(Button, {
          variant: 'primary',
          busy,
          onClick: () => onAction('save'),
        }, '保存后继续'),
        h(Button, { onClick: () => onAction('discard') }, '放弃并继续'),
        h(Button, {
          variant: 'quiet',
          onClick: () => onAction('cancel'),
        }, '继续编辑')))
  }

  function LegacySurface({ page, route, navigate, legacy, title, description }) {
    const tab = contentLegacyTabForPage(page, route?.tab)
    const LegacyPage = legacy?.LegacyPage
    return h(Section, {
      index: '02',
      title,
      description,
    },
      LegacyPage
        ? h('div', {
            className: 'rpp-surface',
            style: {
              padding: '2px 10px 12px',
              minWidth: 0,
            },
          }, h(LegacyPage, {
            tab,
            subHint: route?.subHint || null,
            embedded: true,
            navigate,
            title: '',
          }))
        : h(Notice, { tone: 'warn', title: '完整单页暂不可用' },
            '当前运行环境没有提供旧版业务单页；原生高频入口仍会使用真实服务。'))
  }

  function ContentTabs({ page, navigate, section = 'persona-memory' }) {
    return h(Tabs, {
      label: '人设与记忆页内导航',
      value: page,
      items: CONTENT_PAGES['persona-memory'].map((id) => ({
        id,
        label: CONTENT_PAGE_LABELS[id],
      })),
      onChange: (nextPage) => navigate?.({
        section,
        page: nextPage,
        tab: CONTENT_LEGACY_DEFAULTS[nextPage],
      }),
    })
  }

  function PersonaSurface({ route, navigate, services, legacy }) {
    const api = services?.api
    const dirtyForms = services?.dirtyForms
    const [listState, setListState] = React.useState({
      status: 'loading',
      value: null,
      outcome: null,
    })
    const [docState, setDocState] = React.useState({
      status: 'empty',
      id: '',
      value: null,
      revision: '',
      draft: '',
      baseline: '',
      outcome: null,
    })
    const [scopeState, setScopeState] = React.useState({
      status: 'loading',
      value: null,
      outcome: null,
    })
    const [scopeDraft, setScopeDraft] = React.useState({
      enabled: false,
      policy: '',
      owner: '',
    })
    const [scopeBaseline, setScopeBaseline] = React.useState({
      enabled: false,
      policy: '',
      owner: '',
    })
    const [search, setSearch] = React.useState('')
    const [selectedId, setSelectedId] = React.useState('')
    const [bindChatId, setBindChatId] = React.useState(() => scopedChatId(route, services?.scopeContext))
    const [busy, setBusy] = React.useState('')
    const [actionState, setActionState] = React.useState(null)
    const [pendingPersona, setPendingPersona] = React.useState('')
    const listGeneration = React.useRef(0)
    const docGeneration = React.useRef(0)
    const bindGeneration = React.useRef(0)
    const mounted = React.useRef(true)
    const formHandle = React.useRef(null)
    const docRef = React.useRef(docState)
    const scopeDraftRef = React.useRef(scopeDraft)
    const scopeBaselineRef = React.useRef(scopeBaseline)
    const saveAllRef = React.useRef(null)
    const discardAllRef = React.useRef(null)

    docRef.current = docState
    scopeDraftRef.current = scopeDraft
    scopeBaselineRef.current = scopeBaseline

    const documentDirty = personaDraftFingerprint(docState.id, docState.draft)
      !== personaDraftFingerprint(docState.id, docState.baseline)
    const scopeDirty = personaScopeDraftFingerprint(scopeDraft)
      !== personaScopeDraftFingerprint(scopeBaseline)
    const anyDirty = documentDirty || scopeDirty

    const loadDocument = React.useCallback(async (id) => {
      const nextId = String(id || '').trim()
      if (!nextId || !api) return
      const generation = ++docGeneration.current
      setSelectedId(nextId)
      const loadingState = {
        ...docRef.current,
        status: 'loading',
        id: nextId,
        outcome: null,
      }
      docRef.current = loadingState
      setDocState(loadingState)
      try {
        const result = await readPersona(api, nextId)
        if (!mounted.current || generation !== docGeneration.current) return
        const value = payloadOf(result)
        if (outcomeOf(result).kind === 'ok' && value) {
          const raw = String(value.raw || '')
          const readyState = {
            status: 'ready',
            id: String(value.id || nextId),
            value,
            revision: String(value.revision || ''),
            draft: raw,
            baseline: raw,
            outcome: outcomeOf(result),
          }
          docRef.current = readyState
          setDocState(readyState)
        } else {
          setDocState((previous) => ({
            ...previous,
            status: previous.value ? 'stale' : 'error',
            outcome: outcomeOf(result),
          }))
        }
      } catch (error) {
        if (!mounted.current || generation !== docGeneration.current) return
        setDocState((previous) => ({
          ...previous,
          status: previous.value ? 'stale' : 'error',
          outcome: { kind: 'unavailable', message: String(error?.message || error) },
        }))
      }
    }, [api])

    const loadList = React.useCallback(async () => {
      if (!api) return
      const generation = ++listGeneration.current
      setListState((previous) => ({
        ...previous,
        status: previous.value ? 'stale' : 'loading',
      }))
      try {
        const [result, chatsResult] = await Promise.all([
          loadPersonas(api),
          readContentChats(api),
        ])
        if (!mounted.current || generation !== listGeneration.current) return
        const value = payloadOf(result)
        if (outcomeOf(result).kind === 'ok' && value) {
          const chats = payloadOf(chatsResult)?.chats
          setListState({
            status: outcomeOf(chatsResult).kind === 'ok' ? 'ready' : 'stale',
            value: {
              ...value,
              chats: Array.isArray(chats) ? chats : [],
            },
            outcome: outcomeOf(result),
            chatsOutcome: outcomeOf(chatsResult),
          })
          const current = String(value.current || '')
          const first = Array.isArray(value.personas) ? value.personas[0]?.id : ''
          setSelectedId((selected) => selected || current || String(first || ''))
        } else {
          setListState((previous) => ({
            ...previous,
            status: previous.value ? 'stale' : 'error',
            outcome: outcomeOf(result),
          }))
        }
      } catch (error) {
        if (!mounted.current || generation !== listGeneration.current) return
        setListState((previous) => ({
          ...previous,
          status: previous.value ? 'stale' : 'error',
          outcome: { kind: 'unavailable', message: String(error?.message || error) },
        }))
      }
    }, [api])

    const loadScope = React.useCallback(async () => {
      if (!api) return
      let result
      try {
        result = await loadPersonaScope(api)
      } catch (error) {
        result = { kind: 'unavailable', message: String(error?.message || error) }
      }
      if (!mounted.current) return
      const value = payloadOf(result)
      if (outcomeOf(result).kind === 'ok' && value) {
        const next = {
          enabled: value.enabled === true,
          policy: String(value.policy || ''),
          owner: String(value.owner || ''),
        }
        setScopeState({ status: 'ready', value, outcome: outcomeOf(result) })
        setScopeDraft(next)
        setScopeBaseline(next)
      } else {
        setScopeState((previous) => ({
          ...previous,
          status: previous.value ? 'stale' : 'error',
          outcome: outcomeOf(result),
        }))
      }
    }, [api])

    React.useEffect(() => {
      mounted.current = true
      void loadList()
      void loadScope()
      return () => {
        mounted.current = false
        listGeneration.current += 1
        docGeneration.current += 1
        bindGeneration.current += 1
        services?.requestScope?.cancel?.('product-content:personas-list')
        services?.requestScope?.cancel?.('product-content:persona-read')
        services?.requestScope?.cancel?.('product-content:persona-scope-read')
      }
    }, [loadList, loadScope, services])

    React.useEffect(() => {
      if (!selectedId || docRef.current.status !== 'empty') return
      void loadDocument(selectedId)
    }, [loadDocument, selectedId])

    const saveDocument = React.useCallback(async () => {
      const current = docRef.current
      const dirty = personaDraftFingerprint(current.id, current.draft)
        !== personaDraftFingerprint(current.id, current.baseline)
      if (!dirty) return outcomeOf({ ok: true, value: { saved: false } })
      if (!api || !current.id) {
        return { kind: 'refused', message: '请先选择一个人格' }
      }
      if (!canSaveRevisionedResource(current)) {
        return {
          kind: 'refused',
          message: '宿主尚未提供人格资源 revision，原生保存已锁定；请在完整旧版单页保存，避免覆盖另一客户端的修改',
        }
      }
      const capturedId = current.id
      const capturedDraft = current.draft
      setBusy('document')
      try {
        const result = await savePersonaDocument(api, capturedId, capturedDraft, current.revision)
        if (!mounted.current) return result
        if (outcomeOf(result).kind === 'ok') {
          if (docRef.current.id === capturedId) {
            const nextDoc = applyPersonaSaveResult(docRef.current, capturedDraft, result)
            docRef.current = nextDoc
            setDocState(nextDoc)
          }
          setActionState({ tone: 'good', message: '人格文档已保存' })
          void loadList()
        } else {
          setActionState({
            tone: 'bad',
            message: `${messageOf(result, '人格文档没有保存')}${
              outcomeOf(result).kind === 'conflict' ? '；服务端内容已变化，草稿仍保留' : '，草稿仍保留'
            }`,
          })
        }
        return result
      } catch (error) {
        if (!mounted.current) return { kind: 'unavailable', message: String(error?.message || error) }
        const result = { kind: 'unavailable', message: String(error?.message || error) }
        setActionState({ tone: 'bad', message: '保存结果未确认，草稿仍保留' })
        return result
      } finally {
        if (mounted.current) setBusy('')
      }
    }, [api, loadList])

    const saveScope = React.useCallback(async () => {
      const draft = scopeDraftRef.current
      const baseline = scopeBaselineRef.current
      if (personaScopeDraftFingerprint(draft) === personaScopeDraftFingerprint(baseline)) {
        return outcomeOf({ ok: true, value: { saved: false } })
      }
      if (!api) return { kind: 'unavailable', message: '服务尚未就绪' }
      if (!canSaveRevisionedResource(scopeState.value)) {
        return {
          kind: 'refused',
          message: '宿主尚未提供作用范围资源 revision，原生保存已锁定；请在完整旧版单页保存',
        }
      }
      setBusy('scope')
      try {
        const result = await savePersonaScope(api, {
          enabled: draft.enabled,
          policy: draft.policy,
          owner: draft.owner,
          byChat: scopeState.value?.byChat || {},
        }, scopeState.value?.revision)
        if (!mounted.current) return result
        if (outcomeOf(result).kind === 'ok') {
          const savedRevision = payloadOf(result)?.revision ?? scopeState.value?.revision ?? ''
          scopeBaselineRef.current = draft
          setScopeBaseline(draft)
          setScopeState((previous) => ({
            ...previous,
            value: {
              ...(previous.value || {}),
              ...payloadOf(result),
              ...draft,
              revision: String(savedRevision || ''),
            },
            outcome: outcomeOf(result),
          }))
          setActionState({ tone: 'good', message: '人格作用范围已保存' })
        } else {
          setActionState({
            tone: 'bad',
            message: `${messageOf(result, '作用范围没有保存')}${
              outcomeOf(result).kind === 'conflict' ? '；服务端归属已变化，草稿仍保留' : '，草稿仍保留'
            }`,
          })
        }
        return result
      } catch (error) {
        if (!mounted.current) return { kind: 'unavailable', message: String(error?.message || error) }
        const result = { kind: 'unavailable', message: String(error?.message || error) }
        setActionState({ tone: 'bad', message: '作用范围保存结果未确认，草稿仍保留' })
        return result
      } finally {
        if (mounted.current) setBusy('')
      }
    }, [api, scopeState.value])

    const saveAll = React.useCallback(async () => {
      const documentResult = await saveDocument()
      if (outcomeOf(documentResult).kind !== 'ok') return documentResult
      return saveScope()
    }, [saveDocument, saveScope])
    saveAllRef.current = saveAll

    const discardAll = React.useCallback(async () => {
      docGeneration.current += 1
      const nextDoc = {
        ...docRef.current,
        draft: docRef.current.baseline,
        status: docRef.current.value ? 'ready' : docRef.current.status,
      }
      docRef.current = nextDoc
      setDocState(nextDoc)
      const nextScope = scopeBaselineRef.current
      scopeDraftRef.current = nextScope
      setScopeDraft(nextScope)
      setActionState({ tone: 'info', message: '未保存修改已放弃' })
    }, [])
    discardAllRef.current = discardAll

    React.useEffect(() => {
      if (!dirtyForms?.register) return undefined
      const handle = dirtyForms.register({
        id: 'product-content:persona',
        label: '人格文档与作用范围',
        isDirty: () => {
          const current = docRef.current
          return personaDraftFingerprint(current.id, current.draft)
            !== personaDraftFingerprint(current.id, current.baseline)
            || personaScopeDraftFingerprint(scopeDraftRef.current)
              !== personaScopeDraftFingerprint(scopeBaselineRef.current)
        },
        save: () => saveAllRef.current?.(),
        discard: () => discardAllRef.current?.(),
        timeoutMs: 12000,
      })
      formHandle.current = handle
      return () => {
        formHandle.current = null
        handle.dispose()
      }
    }, [dirtyForms])

    React.useEffect(() => {
      formHandle.current?.update?.({
        dirty: anyDirty,
        label: documentDirty ? '人格文档' : '人格作用范围',
      })
    }, [anyDirty, documentDirty])

    const requestDocument = React.useCallback(async (id) => {
      const next = String(id || '').trim()
      if (!next || next === docRef.current.id) return
      if (anyDirty) {
        setPendingPersona(next)
        return
      }
      await loadDocument(next)
    }, [anyDirty, loadDocument])

    const resolvePendingPersona = React.useCallback(async (action) => {
      const next = pendingPersona
      if (!next) return
      if (action === 'cancel') {
        setPendingPersona('')
        return
      }
      let allowed = false
      if (dirtyForms?.requestLeave) {
        const result = await dirtyForms.requestLeave({
          action,
          target: { section: 'persona-memory', page: 'persona', personaId: next },
          timeoutMs: 12000,
        })
        allowed = outcomeOf(result).kind === 'ok' && result?.value?.dirty !== true
        if (!allowed) {
          setActionState({
            tone: 'bad',
            message: messageOf(result, action === 'save'
              ? '保存失败，草稿仍保留'
              : '无法放弃草稿'),
          })
          return
        }
      } else if (action === 'save') {
        allowed = outcomeOf(await saveAllRef.current?.()).kind === 'ok'
      } else {
        await discardAllRef.current?.()
        allowed = true
      }
      if (!allowed) return
      setPendingPersona('')
      await loadDocument(next)
    }, [dirtyForms, loadDocument, pendingPersona])

    const bindSelected = React.useCallback(async () => {
      if (!api || !docRef.current.id) return
      const generation = ++bindGeneration.current
      setBusy('bind')
      setActionState({ tone: 'info', message: '正在保存人格绑定' })
      try {
        const result = await bindPersona(api, docRef.current.id, bindChatId)
        if (!mounted.current || generation !== bindGeneration.current) return
        if (outcomeOf(result).kind === 'ok') {
          setActionState({
            tone: 'good',
            message: bindChatId ? '已绑定到所选会话' : '已设为全局当前人格',
          })
          await loadList()
        } else {
          setActionState({ tone: 'bad', message: messageOf(result, '人格绑定没有保存') })
        }
      } catch (error) {
        if (!mounted.current || generation !== bindGeneration.current) return
        setActionState({ tone: 'bad', message: String(error?.message || error) })
      } finally {
        if (mounted.current && generation === bindGeneration.current) setBusy('')
      }
    }, [api, bindChatId, loadList])

    const unbindSelected = React.useCallback(async () => {
      if (!api || !bindChatId) return
      const generation = ++bindGeneration.current
      setBusy('unbind')
      try {
        const result = await unbindPersona(api, bindChatId)
        if (!mounted.current || generation !== bindGeneration.current) return
        if (outcomeOf(result).kind === 'ok') {
          setActionState({ tone: 'good', message: '已取消该会话的人格绑定' })
          await loadList()
        } else {
          setActionState({ tone: 'bad', message: messageOf(result, '会话人格绑定没有取消') })
        }
      } catch (error) {
        if (!mounted.current || generation !== bindGeneration.current) return
        setActionState({ tone: 'bad', message: String(error?.message || error) })
      } finally {
        if (mounted.current && generation === bindGeneration.current) setBusy('')
      }
    }, [api, bindChatId, loadList])

    const personas = filterPersonas(listState.value?.personas, search)
    const chats = Array.isArray(listState.value?.chats) ? listState.value.chats : []
    const current = listState.value?.byChat || {}
    const boundPersonaIds = new Set(Object.values(current).map(String))
    const selectedName = docState.value?.name || docState.value?.label || selectedId || '未选择'
    const documentStatus = docState.status === 'ready'
      ? { tone: documentDirty ? 'warn' : 'good', label: documentDirty ? '有未保存修改' : '已读取' }
      : docState.status === 'loading'
        ? { tone: 'info', label: '正在读取' }
        : { tone: docState.status === 'stale' ? 'stale' : 'bad', label: docState.status === 'stale' ? '读取结果过期' : '读取失败' }
    const listTone = listState.status === 'ready'
      ? 'good'
      : listState.status === 'stale'
        ? 'stale'
        : listState.status === 'loading'
          ? 'info'
          : 'bad'
    const scopeTone = scopeState.status === 'ready'
      ? scopeDirty ? 'warn' : 'good'
      : scopeState.status === 'stale' ? 'stale' : scopeState.status === 'loading' ? 'info' : 'bad'

    return h(Page, {
      title: '人设与记忆',
      description: '原生入口负责人设搜索、正文编辑和会话绑定；完整旧版单页继续承接仓库同步、分节生成与低频治理。',
      actions: h('div', { className: 'rpp-row' },
        h(Status, { tone: scopeTone }, `作用范围：${scopeState.status === 'ready' ? (scopeDraft.enabled ? '已启用隔离' : '沿用原共享方式') : '状态未知'}`),
        h(Status, { tone: documentStatus.tone }, documentStatus.label)),
    },
      h(ContentTabs, { page: 'persona', navigate }),
      h(Section, {
        index: '01',
        title: '人设文档、选择与作用范围',
        description: '列表、搜索、正文预览和保存调用真实人格接口；作用范围分为“人格文档编辑”和“会话绑定”两件事。',
        actions: h(Button, {
          onClick: () => {
            void loadList()
            void loadDocument(docRef.current.id)
          },
          busy: busy === 'refresh',
        }, '刷新'),
      },
        actionState
          ? h(Notice, { tone: actionState.tone }, actionState.message)
          : null,
        docState.status === 'ready' && !canSaveRevisionedResource(docState)
          ? h(Notice, { tone: 'warn', title: '原生保存已安全锁定' },
              '当前宿主没有返回人格文件 revision。草稿可继续编辑，但保存按钮会保持禁用；请使用下方完整旧版单页，直到服务端提供资源级并发校验。')
          : null,
        pendingPersona
          ? h(DirtyChoice, {
              label: `切换到「${pendingPersona}」前需要处理当前草稿。`,
              onAction: resolvePendingPersona,
            })
          : null,
        h('div', {
          className: 'rpp-grid',
          style: {
            gridTemplateColumns: 'minmax(220px, 0.8fr) minmax(0, 1.8fr)',
            alignItems: 'start',
          },
        },
          h('div', { className: 'rpp-card rpp-surface', style: { minWidth: 0 } },
            h(Field, { label: '搜索人格' },
              h('input', {
                type: 'search',
                value: search,
                placeholder: '名称、ID 或标签',
                onChange: (event) => setSearch(event.target.value),
                style: { width: '100%', boxSizing: 'border-box' },
              })),
            h('div', { className: 'rpp-row-between', style: { margin: '10px 0 8px' } },
              h(Status, { tone: listTone }, listState.status === 'ready' ? `${personas.length} 个人格` : '人格清单状态未知'),
              h(Button, {
                variant: 'quiet',
                onClick: loadList,
              }, '重读')),
            personas.length
              ? h('div', { className: 'rpp-list', role: 'list' },
                  personas.map((persona) => h('button', {
                    key: persona.id,
                    type: 'button',
                    role: 'listitem',
                    className: 'rpp-list-row',
                    'aria-current': persona.id === selectedId ? 'true' : undefined,
                    onClick: () => void requestDocument(persona.id),
                    style: {
                      width: '100%',
                      textAlign: 'left',
                      border: persona.id === selectedId
                        ? '1px solid var(--rpp-accent)'
                        : '1px solid transparent',
                    },
                  },
                    h('span', { className: 'rpp-list-row-main' },
                      h('span', { className: 'rpp-list-row-title' }, persona.name || persona.label || persona.id),
                      h('span', { className: 'rpp-list-row-meta' },
                        [
                          persona.id,
                          Number(persona.chars) ? `${persona.chars} 字` : '',
                          boundPersonaIds.has(String(persona.id)) ? '有会话绑定' : '',
                        ].filter(Boolean).join(' · '))))))
              : h(Empty, { title: listState.status === 'loading' ? '正在读取人格清单' : '没有匹配的人格' },
                  listState.outcome ? messageOf(listState.outcome) : null)),
          h('div', { className: 'rpp-stack', style: { minWidth: 0 } },
            h('div', { className: 'rpp-card rpp-surface' },
              h('div', { className: 'rpp-row-between', style: { marginBottom: 10 } },
                h('div', null,
                  h('div', { className: 'rpp-card-title' }, `${selectedName} · 人格文档`),
                  h('div', { className: 'rpp-note' },
                    '这里修改的是人格正文，不会改变会话绑定。来源：/personas/read 与 /personas/save。')),
                h(Status, { tone: documentStatus.tone }, documentStatus.label)),
              docState.status === 'error'
                ? h(Notice, { tone: 'bad', title: '人格正文读取失败' }, messageOf(docState.outcome, '请重试'))
                : h(Field, {
                    label: '人格正文',
                    hint: docState.value ? `读取：${formatterDate(docState.outcome?.checkedAt || Date.now())}` : '',
                  },
                    h('textarea', {
                      value: docState.draft,
                      onChange: (event) => {
                        if (docRef.current.status !== 'ready' || !docRef.current.id) return
                        const nextDoc = {
                          ...docRef.current,
                          draft: event.target.value,
                          status: 'ready',
                        }
                        docRef.current = nextDoc
                        setDocState(nextDoc)
                      },
                      spellCheck: false,
                      disabled: docState.status !== 'ready' || busy === 'document',
                      style: {
                        width: '100%',
                        minHeight: 260,
                        boxSizing: 'border-box',
                        resize: 'vertical',
                        fontFamily: 'Consolas, "Cascadia Mono", monospace',
                        lineHeight: 1.55,
                      },
                    })),
              h('div', { className: 'rpp-row', style: { marginTop: 10 } },
                h(Button, {
                  variant: 'primary',
                  busy: busy === 'document',
                  disabled: !documentDirty || !docState.id || !canSaveRevisionedResource(docState),
                  onClick: saveDocument,
                }, '保存人格文档'),
                h(Button, {
                  variant: 'quiet',
                  disabled: !documentDirty,
                  onClick: () => setDocState((previous) => ({ ...previous, draft: previous.baseline })),
                }, '还原正文'))),
            h('div', { className: 'rpp-card rpp-surface' },
              h('div', { className: 'rpp-card-title' }, '会话人格绑定'),
              h('p', { className: 'rpp-note', style: { marginTop: 0 } },
                '选择“全局”会改当前人格；选择具体会话只给该会话绑定，不会改写人格正文。'),
              h(Field, { label: '绑定目标', hint: '来源：/chats；确定后调用 /personas/use。' },
                h('select', {
                  value: bindChatId,
                  onChange: (event) => setBindChatId(selectValue(event)),
                  style: { width: '100%' },
                },
                  h('option', { value: '' }, `全局当前人格（${listState.value?.globalName || listState.value?.current || '未知'}）`),
                  chats.map((chat) => h('option', {
                    key: chat.chatId,
                    value: chat.chatId,
                  }, `${chat.title || chat.chatId} · ${chat.kind || chat.relation || '会话'}${current[chat.chatId] ? ` · 已绑定 ${current[chat.chatId]}` : ''}`)))),
              h('div', { className: 'rpp-row', style: { marginTop: 10 } },
                h(Button, {
                  variant: 'primary',
                  busy: busy === 'bind',
                  disabled: !docState.id,
                  onClick: bindSelected,
                }, bindChatId ? '绑定到所选会话' : '设为全局人格'),
                h(Button, {
                  disabled: !bindChatId || busy === 'unbind',
                  busy: busy === 'unbind',
                  onClick: unbindSelected,
                }, '取消该会话绑定'))),
            h('div', { className: 'rpp-card rpp-surface' },
              h('div', { className: 'rpp-row-between', style: { marginBottom: 9 } },
                h('div', { className: 'rpp-card-title' }, '人格记忆作用范围'),
                h(Status, { tone: scopeTone },
                  scopeState.status === 'ready' ? (scopeDraft.enabled ? '已启用' : '沿用原共享方式') : '未读取')),
              h(Notice, { tone: 'info', title: '只保存归属策略' },
                scopeState.value?.note || '这里保存人格隔离策略；不会搬动或删除旧记忆。'),
              scopeState.status === 'ready' && !canSaveRevisionedResource(scopeState.value)
                ? h(Notice, { tone: 'warn', title: '作用范围保存已锁定' },
                    '当前宿主未返回作用范围与 byChat 账本的资源 revision，避免用旧的全量快照覆盖未知变更。请先使用完整旧版单页。')
                : null,
              h('div', { className: 'rpp-grid', style: { marginTop: 10 } },
                h(Field, { label: '启用人格隔离' },
                  h('input', {
                    type: 'checkbox',
                    checked: scopeDraft.enabled,
                    onChange: (event) => {
                      const nextScope = {
                        ...scopeDraftRef.current,
                        enabled: checkedValue(event),
                      }
                      scopeDraftRef.current = nextScope
                      setScopeDraft(nextScope)
                    },
                  })),
                h(Field, { label: '旧记忆归属策略', hint: '策略列表由 /persona/scope 返回。' },
                  h('select', {
                    value: scopeDraft.policy,
                    onChange: (event) => {
                      const nextScope = {
                        ...scopeDraftRef.current,
                        policy: selectValue(event),
                      }
                      scopeDraftRef.current = nextScope
                      setScopeDraft(nextScope)
                    },
                    style: { width: '100%' },
                  },
                    h('option', { value: '' }, '请选择策略'),
                    (scopeState.value?.policies || []).map((policy) => h('option', {
                      key: policy.id,
                      value: policy.id,
                    }, policy.label || policy.id)))),
                h(Field, { label: '归属到哪个人格', hint: '策略为“归某一个人格”时由服务端再次校验。' },
                  h('select', {
                    value: scopeDraft.owner,
                    onChange: (event) => {
                      const nextScope = {
                        ...scopeDraftRef.current,
                        owner: selectValue(event),
                      }
                      scopeDraftRef.current = nextScope
                      setScopeDraft(nextScope)
                    },
                    style: { width: '100%' },
                  },
                    h('option', { value: '' }, '不指定'),
                    (scopeState.value?.personas || listState.value?.personas || []).map((persona) => h('option', {
                      key: persona.id,
                      value: persona.id,
                    }, persona.name || persona.label || persona.id))))),
              h('div', { className: 'rpp-row', style: { marginTop: 10 } },
                h(Button, {
                  variant: 'primary',
                  busy: busy === 'scope',
                  disabled: !scopeDirty || !canSaveRevisionedResource(scopeState.value),
                  onClick: saveScope,
                }, '保存作用范围'),
                h(Button, {
                  variant: 'quiet',
                  disabled: !scopeDirty,
                  onClick: () => {
                    const nextScope = scopeBaselineRef.current
                    scopeDraftRef.current = nextScope
                    setScopeDraft(nextScope)
                  },
                }, '还原作用范围'))))),
      ),
      h(LegacySurface, {
        page: 'persona',
        route,
        navigate,
        legacy,
        title: '完整旧版人设与人格仓库单页',
        description: '继续提供导入仓库、安装/恢复、分节润色、治理与低频操作；内容来自真实旧版业务组件。',
      }))
  }

  function MemorySurface({ route, navigate, services, legacy }) {
    const api = services?.api
    const dirtyForms = services?.dirtyForms
    const [summaryState, setSummaryState] = React.useState({
      status: 'loading',
      value: null,
      outcome: null,
    })
    const [browseState, setBrowseState] = React.useState({
      status: 'loading',
      value: null,
      outcome: null,
    })
    const [chatId, setChatId] = React.useState(() => scopedChatId(route, services?.scopeContext))
    const [queryInput, setQueryInput] = React.useState('')
    const [appliedQuery, setAppliedQuery] = React.useState('')
    const [offset, setOffset] = React.useState(0)
    const [limit] = React.useState(20)
    const [selectedItem, setSelectedItem] = React.useState(null)
    const [editor, setEditor] = React.useState(null)
    const [pendingAction, setPendingAction] = React.useState(null)
    const [busy, setBusy] = React.useState('')
    const [actionState, setActionState] = React.useState(null)
    const [reloadToken, setReloadToken] = React.useState(0)
    const summaryGeneration = React.useRef(0)
    const browseGeneration = React.useRef(0)
    const editorGeneration = React.useRef(0)
    const mounted = React.useRef(true)
    const formHandle = React.useRef(null)
    const editorRef = React.useRef(null)
    const saveEditorRef = React.useRef(null)
    const discardEditorRef = React.useRef(null)

    editorRef.current = editor
    const editorDirty = Boolean(editor?.mode)
      && memoryEditorFingerprint(editor) !== memoryEditorFingerprint(editor?.baseline)
    const editorReady = Boolean(editor?.mode)
      && (editor.mode === 'add' || editor.status === 'ready')
    const updateEditor = React.useCallback((update) => {
      const previous = editorRef.current
      if (!previous) return
      const next = typeof update === 'function' ? update(previous) : update
      editorRef.current = next
      setEditor(next)
    }, [])

    const loadSummary = React.useCallback(async () => {
      if (!api) return
      const generation = ++summaryGeneration.current
      setSummaryState((previous) => ({
        ...previous,
        status: previous.value ? 'stale' : 'loading',
      }))
      try {
        const result = await readMemoryScopes(api, chatId)
        if (!mounted.current || generation !== summaryGeneration.current) return
        const value = payloadOf(result)
        if (outcomeOf(result).kind === 'ok' && value) {
          setSummaryState({ status: 'ready', value, outcome: outcomeOf(result) })
          if (!chatId && value.chatId) setChatId(String(value.chatId))
        } else {
          setSummaryState((previous) => ({
            ...previous,
            status: previous.value ? 'stale' : 'error',
            outcome: outcomeOf(result),
          }))
        }
      } catch (error) {
        if (!mounted.current || generation !== summaryGeneration.current) return
        setSummaryState((previous) => ({
          ...previous,
          status: previous.value ? 'stale' : 'error',
          outcome: { kind: 'unavailable', message: String(error?.message || error) },
        }))
      }
    }, [api, chatId])

    const loadBrowse = React.useCallback(async () => {
      if (!api) return
      const generation = ++browseGeneration.current
      const snapshot = normalizeMemoryBrowseQuery({
        q: appliedQuery,
        limit,
        offset,
        chatId,
      })
      setBrowseState((previous) => ({
        ...previous,
        status: previous.value ? 'stale' : 'loading',
      }))
      try {
        const result = await browseMemory(api, snapshot)
        if (!mounted.current || !isCurrentGeneration(generation, browseGeneration.current)) return
        const value = payloadOf(result)
        if (outcomeOf(result).kind === 'ok' && value) {
          setBrowseState({ status: 'ready', value, outcome: outcomeOf(result) })
        } else {
          setBrowseState((previous) => ({
            ...previous,
            status: previous.value ? 'stale' : 'error',
            outcome: outcomeOf(result),
          }))
        }
      } catch (error) {
        if (!mounted.current || !isCurrentGeneration(generation, browseGeneration.current)) return
        setBrowseState((previous) => ({
          ...previous,
          status: previous.value ? 'stale' : 'error',
          outcome: { kind: 'unavailable', message: String(error?.message || error) },
        }))
      }
    }, [api, appliedQuery, chatId, limit, offset])

    React.useEffect(() => {
      mounted.current = true
      return () => {
        mounted.current = false
        summaryGeneration.current += 1
        browseGeneration.current += 1
        editorGeneration.current += 1
        services?.requestScope?.cancel?.('product-content:memory-scopes')
        services?.requestScope?.cancel?.('product-content:memory-browse')
      }
    }, [services])

    React.useEffect(() => {
      void loadSummary()
    }, [loadSummary, reloadToken])

    React.useEffect(() => {
      void loadBrowse()
    }, [loadBrowse, reloadToken])

    const openEditor = React.useCallback((mode, item = null) => {
      const isFact = item?.kind === 'fact'
      if (mode === 'edit' && item && !isFact) {
        setActionState({
          tone: 'info',
          message: '日记是历史原文，原生入口只读；作废等低频操作请在下方完整旧版单页处理。',
        })
        return
      }
      const common = {
        mode,
        sourceId: String(item?.id || ''),
        sourceKind: String(item?.kind || ''),
        text: String(item?.text || ''),
        scope: item?.scope === 'global' ? 'global' : 'chat',
        chatId: String(chatId || ''),
        importance: item?.pin ?? '',
        tier: String(item?.tier || 'long'),
      }
      const generation = ++editorGeneration.current
      const next = mode === 'edit'
        ? {
            ...common,
            status: 'loading',
            revision: '',
            outcome: null,
          }
        : {
            ...common,
            status: 'ready',
            revision: '',
            outcome: null,
          }
      const nextEditor = {
        ...next,
        baseline: { ...next },
      }
      editorRef.current = nextEditor
      setEditor(nextEditor)
      setActionState(null)
      if (mode !== 'edit') return

      setActionState({ tone: 'info', message: '正在读取这条事实的最新版本' })
      void readMemoryFact(api, {
        id: common.sourceId,
        scope: common.scope,
        chatId: common.chatId,
      }).then((result) => {
        if (!mounted.current || generation !== editorGeneration.current) return
        const value = payloadOf(result)
        if (outcomeOf(result).kind !== 'ok' || !value?.fact) {
          const failedEditor = {
            ...editorRef.current,
            status: 'error',
            outcome: outcomeOf(result),
          }
          editorRef.current = failedEditor
          setEditor(failedEditor)
          setActionState({
            tone: 'bad',
            message: `${messageOf(result, '无法读取这条事实的最新版本')}；为防止覆盖未知修改，保存保持锁定`,
          })
          return
        }
        const fact = value.fact
        const ready = {
          ...editorRef.current,
          sourceId: String(fact.id || editorRef.current.sourceId),
          sourceKind: 'fact',
          text: String(fact.text || ''),
          scope: String(value.scope || editorRef.current.scope) === 'global' ? 'global' : 'chat',
          chatId: String(value.chatId || editorRef.current.chatId || ''),
          importance: fact.pin ?? '',
          tier: String(fact.tier || 'long'),
          status: 'ready',
          revision: String(value.revision || ''),
          outcome: outcomeOf(result),
        }
        ready.baseline = { ...ready }
        editorRef.current = ready
        setEditor(ready)
        setActionState({ tone: 'info', message: '已读取最新版本，修改后可保存' })
      }).catch((error) => {
        if (!mounted.current || generation !== editorGeneration.current) return
        const failedEditor = {
          ...editorRef.current,
          status: 'error',
          outcome: { kind: 'unavailable', message: String(error?.message || error) },
        }
        editorRef.current = failedEditor
        setEditor(failedEditor)
        setActionState({
          tone: 'bad',
          message: '无法读取这条事实的最新版本；草稿与保存均保持锁定',
        })
      })
    }, [api, chatId])

    const discardEditor = React.useCallback(async () => {
      editorGeneration.current += 1
      editorRef.current = null
      setEditor(null)
      setActionState({ tone: 'info', message: '未保存的记忆草稿已放弃' })
    }, [])
    discardEditorRef.current = discardEditor

    const saveEditor = React.useCallback(async () => {
      const current = editorRef.current
      if (!current?.mode) return outcomeOf({ ok: true, value: { saved: false } })
      if (!String(current.text || '').trim()) {
        const refused = { kind: 'refused', message: '记忆正文不能为空' }
        setActionState({ tone: 'bad', message: refused.message })
        return refused
      }
      if (!api) return { kind: 'unavailable', message: '服务尚未就绪' }
      if (current.mode === 'edit' && (
        current.status !== 'ready' || !canSaveRevisionedResource(current)
      )) {
        const refused = {
          kind: 'refused',
          message: '尚未读取这条事实的独立 revision；为防止覆盖别处修改，草稿保留且保存已锁定',
        }
        setActionState({ tone: 'bad', message: refused.message })
        return refused
      }
      const generation = ++editorGeneration.current
      const captured = JSON.parse(JSON.stringify(current))
      setBusy('editor')
      try {
        const common = {
          text: String(captured.text || '').trim(),
          scope: captured.scope === 'global' ? 'global' : 'chat',
          chatId: String(captured.chatId || chatId || ''),
        }
        const result = captured.mode === 'edit'
          ? await updateMemoryFact(api, {
              id: captured.sourceId,
              key: captured.sourceId,
              ...common,
              ...(captured.importance === '' || captured.importance === undefined
                ? {}
                : { pin: Number(captured.importance) }),
              tier: captured.tier || 'long',
              revision: captured.revision,
            })
          : await addMemoryFact(api, {
              fact: common.text,
              scope: common.scope,
              chatId: common.chatId,
              ...(captured.importance === '' || captured.importance === undefined
                ? {}
                : { importance: Number(captured.importance) }),
              tier: captured.tier || 'long',
            })
        if (!mounted.current || generation !== editorGeneration.current) return result
        if (outcomeOf(result).kind === 'ok') {
          const currentAfterSave = editorRef.current
          const nextRevision = String(payloadOf(result)?.revision || captured.revision || '')
          if (memoryEditorFingerprint(currentAfterSave) === memoryEditorFingerprint(captured)) {
            editorRef.current = null
            setEditor(null)
          } else {
            const nextEditor = {
              ...currentAfterSave,
              status: 'ready',
              revision: nextRevision,
              baseline: {
                ...captured,
                status: 'ready',
                revision: nextRevision,
              },
            }
            editorRef.current = nextEditor
            setEditor(nextEditor)
          }
          setSelectedItem(null)
          setOffset(0)
          setReloadToken((value) => value + 1)
          setActionState({
            tone: 'good',
            message: captured.mode === 'edit' ? '记忆已更新' : '记忆已添加',
          })
        } else {
          const conflict = outcomeOf(result).kind === 'conflict'
          setActionState({
            tone: 'bad',
            message: `${messageOf(result, '记忆没有保存')}；${
              conflict ? '服务端记忆已变化，当前草稿仍保留' : '草稿仍保留'
            }`,
          })
        }
        return result
      } catch (error) {
        if (!mounted.current || generation !== editorGeneration.current) {
          return { kind: 'unavailable', message: String(error?.message || error) }
        }
        const result = { kind: 'unavailable', message: String(error?.message || error) }
        setActionState({ tone: 'bad', message: '保存结果未确认，记忆草稿仍保留' })
        return result
      } finally {
        if (mounted.current && generation === editorGeneration.current) setBusy('')
      }
    }, [api, chatId])
    saveEditorRef.current = saveEditor

    React.useEffect(() => {
      if (!dirtyForms?.register) return undefined
      const handle = dirtyForms.register({
        id: 'product-content:memory-editor',
        label: '记忆编辑',
        isDirty: () => {
          const current = editorRef.current
          return Boolean(current?.mode)
            && memoryEditorFingerprint(current) !== memoryEditorFingerprint(current?.baseline)
        },
        save: () => saveEditorRef.current?.(),
        discard: () => discardEditorRef.current?.(),
        timeoutMs: 12000,
      })
      formHandle.current = handle
      return () => {
        formHandle.current = null
        handle.dispose()
      }
    }, [dirtyForms])

    React.useEffect(() => {
      formHandle.current?.update?.({
        dirty: editorDirty,
        label: editor?.mode === 'edit' ? '记忆修改' : '新增记忆',
      })
    }, [editor?.mode, editorDirty])

    const performAction = React.useCallback(async (action) => {
      if (!action) return
      if (action.type === 'scope') {
        summaryGeneration.current += 1
        browseGeneration.current += 1
        setChatId(String(action.chatId || ''))
        setOffset(0)
        setSelectedItem(null)
        editorRef.current = null
        setEditor(null)
      } else if (action.type === 'search') {
        setAppliedQuery(String(action.query || '').trim())
        setOffset(0)
      } else if (action.type === 'page') {
        setOffset(Math.max(0, Number(action.offset) || 0))
      }
    }, [])

    const requestAction = React.useCallback((action) => {
      if (editorDirty) {
        setPendingAction(action)
        return
      }
      void performAction(action)
    }, [editorDirty, performAction])

    const resolvePendingAction = React.useCallback(async (choice) => {
      const action = pendingAction
      if (!action) return
      if (choice === 'cancel') {
        setPendingAction(null)
        return
      }
      let allowed = false
      if (dirtyForms?.requestLeave) {
        const result = await dirtyForms.requestLeave({
          action: choice,
          target: action,
          timeoutMs: 12000,
        })
        allowed = outcomeOf(result).kind === 'ok' && result?.value?.dirty !== true
        if (!allowed) {
          setActionState({
            tone: 'bad',
            message: messageOf(result, '草稿仍保留；请处理后继续'),
          })
          return
        }
      } else if (choice === 'save') {
        allowed = outcomeOf(await saveEditorRef.current?.()).kind === 'ok'
      } else {
        await discardEditorRef.current?.()
        allowed = true
      }
      if (!allowed) return
      setPendingAction(null)
      await performAction(action)
    }, [dirtyForms, pendingAction, performAction])

    const chats = Array.isArray(summaryState.value?.chats) ? summaryState.value.chats : []
    const browseValue = browseState.value
    const items = Array.isArray(browseValue?.items) ? browseValue.items : []
    const scene = summaryState.value?.scene || null
    const total = Number(browseValue?.total) || 0
    const browseRange = browseState.status !== 'ready'
      ? '未读取'
      : total === 0
        ? '0 / 0'
        : `${offset + 1}-${Math.min(offset + items.length, total)} / ${total}`
    const browseEmptyTitle = browseState.status === 'loading'
      ? '正在读取记忆'
      : browseState.status !== 'ready'
        ? '记忆读取失败'
        : appliedQuery
          ? '没有匹配结果'
          : '这个范围还没有记忆'
    const browseErrorDetail = browseState.status !== 'ready'
      && browseState.outcome?.kind !== 'ok'
      ? messageOf(browseState.outcome)
      : null
    const summaryTone = summaryState.status === 'ready'
      ? 'good'
      : summaryState.status === 'stale' ? 'stale' : summaryState.status === 'loading' ? 'info' : 'bad'
    const browseTone = browseState.status === 'ready'
      ? editorDirty ? 'warn' : 'good'
      : browseState.status === 'stale' ? 'stale' : browseState.status === 'loading' ? 'info' : 'bad'

    return h(Page, {
      title: '人设与记忆',
      description: '原生入口按真实会话浏览、搜索和编辑记忆事实；日记原文保持只读，复杂清理与治理继续使用完整旧版单页。',
      actions: h('div', { className: 'rpp-row' },
        h(Status, { tone: summaryTone },
          `记忆范围：${scene?.name || chatId || '尚未确定'}`),
        h(Status, { tone: browseTone },
          editorDirty ? '草稿未保存' : browseState.status === 'ready' ? `${total} 条结果` : '结果状态未知')),
    },
      h(ContentTabs, { page: 'memory', navigate }),
      h(Section, {
        index: '01',
        title: '会话范围、搜索与记忆内容',
        description: '范围清单来自 /memory?view=scopes，搜索和分页来自 /memory/browse；迟到响应不会覆盖当前范围。',
        actions: h(Button, {
          onClick: () => {
            void loadSummary()
            void loadBrowse()
          },
        }, '刷新'),
      },
        actionState
          ? h(Notice, { tone: actionState.tone }, actionState.message)
          : null,
        pendingAction
          ? h(DirtyChoice, {
              label: '切换范围、搜索或翻页前需要处理当前记忆草稿。',
              busy: busy === 'editor',
              onAction: resolvePendingAction,
            })
          : null,
        h('div', { className: 'rpp-card rpp-surface' },
          h('div', { className: 'rpp-grid', style: { alignItems: 'end' } },
            h(Field, {
              label: '记忆范围',
              hint: summaryState.outcome
                ? `来源：/memory?view=scopes · 检查：${formatterDate(summaryState.outcome.checkedAt || Date.now())}`
                : '来源：/memory?view=scopes',
            },
              h('select', {
                value: chatId,
                onChange: (event) => requestAction({
                  type: 'scope',
                  chatId: selectValue(event),
                }),
                style: { width: '100%' },
              },
                h('option', { value: '' }, '服务端当前/最近会话'),
                chats.map((chat) => h('option', {
                  key: chat.chatId,
                  value: chat.chatId,
                }, `${chat.title || chat.chatId} · ${chat.kind || chat.relation || '会话'}`)))),
            h(Field, { label: '搜索事实与日记' },
              h('form', {
                className: 'rpp-row',
                onSubmit: (event) => {
                  submitValue(event)
                  requestAction({ type: 'search', query: queryInput })
                },
              },
                h('input', {
                  type: 'search',
                  value: queryInput,
                  placeholder: '关键词',
                  onChange: (event) => setQueryInput(event.target.value),
                  style: { flex: '1 1 180px', minWidth: 0 },
                }),
                h(Button, { type: 'submit', variant: 'primary' }, '搜索'),
                h(Button, {
                  variant: 'quiet',
                  onClick: () => {
                    setQueryInput('')
                    requestAction({ type: 'search', query: '' })
                  },
                }, '清除')))),
          summaryState.status === 'error'
            ? h(Notice, { tone: 'bad', title: '记忆范围读取失败' },
                messageOf(summaryState.outcome, '请重试'))
            : null),
        h('div', {
          className: 'rpp-grid',
          style: {
            gridTemplateColumns: 'minmax(260px, 1fr) minmax(0, 1.2fr)',
            alignItems: 'start',
          },
        },
          h('div', { className: 'rpp-card rpp-surface' },
            h('div', { className: 'rpp-row-between', style: { marginBottom: 9 } },
              h('div', { className: 'rpp-card-title' }, '浏览结果'),
              h(Status, { tone: browseTone },
                browseRange)),
            items.length
              ? h('div', { className: 'rpp-list', role: 'list' },
                  items.map((item) => h('button', {
                    key: `${item.kind}:${item.id}:${item.scope || ''}`,
                    type: 'button',
                    role: 'listitem',
                    className: 'rpp-list-row',
                    onClick: () => {
                      setSelectedItem(item)
                      setActionState(null)
                    },
                    style: { width: '100%', textAlign: 'left' },
                  },
                    h('span', { className: 'rpp-list-row-main' },
                      h('span', { className: 'rpp-list-row-title' }, item.text || '(空内容)'),
                      h('span', { className: 'rpp-list-row-meta' },
                        [
                          item.kind === 'fact' ? '事实' : '日记',
                          item.scope === 'global' ? '全局' : item.scope === 'chat' ? '当前会话' : '',
                          item.at ? formatterDate(item.at) : '',
                          item.archived ? '已归档/作废' : '',
                        ].filter(Boolean).join(' · '))))))
              : h(Empty, {
                  title: browseEmptyTitle,
                },
                  browseErrorDetail),
            h('div', { className: 'rpp-row', style: { marginTop: 10 } },
              h(Button, {
                variant: 'quiet',
                disabled: offset <= 0,
                onClick: () => requestAction({
                  type: 'page',
                  offset: Math.max(0, offset - limit),
                }),
              }, '上一页'),
              h(Button, {
                variant: 'quiet',
                disabled: browseValue?.hasMore !== true,
                onClick: () => requestAction({
                  type: 'page',
                  offset: offset + limit,
                }),
              }, '下一页'),
              h(Button, {
                variant: 'primary',
                onClick: () => openEditor('add'),
              }, '新增记忆'))),
          h('div', { className: 'rpp-stack', style: { minWidth: 0 } },
            h('div', { className: 'rpp-card rpp-surface' },
              h('div', { className: 'rpp-card-title' }, selectedItem ? '记忆详情' : '选择一条记忆'),
              selectedItem
                ? h(React.Fragment, null,
                    h('p', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, selectedItem.text),
                    h(KeyValue, { rows: memoryDetailRows(selectedItem) }),
                    h('div', { className: 'rpp-row', style: { marginTop: 10 } },
                      h(Button, {
                        variant: 'primary',
                        disabled: selectedItem.kind !== 'fact',
                        onClick: () => openEditor('edit', selectedItem),
                      }, selectedItem.kind === 'fact' ? '编辑这条事实' : '日记原文只读')))
                : h(Empty, { title: '从左侧选择一条事实或日记' },
                    '事实可编辑；日记是历史原文，原生入口不篡改。')),
            editor?.mode
              ? h('form', {
                  className: 'rpp-card rpp-surface',
                  onSubmit: (event) => {
                    submitValue(event)
                    void saveEditor()
                  },
                },
                  h('div', { className: 'rpp-row-between', style: { marginBottom: 9 } },
                    h('div', { className: 'rpp-card-title' },
                      editor.mode === 'edit' ? '修改记忆事实' : '新增记忆事实'),
                    h(Status, {
                      tone: editor.status === 'error'
                        ? 'bad'
                        : editor.status === 'loading'
                          ? 'info'
                          : editorDirty ? 'warn' : 'good',
                    }, editor.status === 'error'
                      ? '版本读取失败'
                      : editor.status === 'loading'
                        ? '正在读取最新版本'
                        : editorDirty ? '有未保存修改' : '已载入最新版本')),
                  editor.status !== 'ready'
                    ? h(Notice, {
                        tone: editor.status === 'error' ? 'bad' : 'info',
                        title: editor.status === 'error' ? '保存已锁定' : '正在保护并发修改',
                      },
                      editor.status === 'error'
                        ? '没有取得这条事实的 revision；关闭后重试，当前内容不会被静默写入。'
                        : '正在从 /memory/fact 读取资源 revision，读取完成前正文不可编辑。')
                    : h('div', { className: 'rpp-note' },
                        `来源：/memory/fact · 检查：${formatterDate(editor.outcome?.checkedAt || Date.now())}`),
                  h(Field, { label: '记忆正文' },
                    h('textarea', {
                      value: editor.text,
                      onChange: (event) => {
                        if (!editorReady || busy === 'editor') return
                        updateEditor((previous) => ({
                          ...previous,
                          text: event.target.value,
                        }))
                      },
                      disabled: !editorReady || busy === 'editor',
                      style: {
                        width: '100%',
                        minHeight: 126,
                        boxSizing: 'border-box',
                        resize: 'vertical',
                      },
                    })),
                  h('div', { className: 'rpp-grid', style: { marginTop: 9 } },
                    h(Field, { label: '归属范围' },
                      h('select', {
                        value: editor.scope,
                        onChange: (event) => {
                          if (!editorReady || busy === 'editor') return
                          updateEditor((previous) => ({
                            ...previous,
                            scope: selectValue(event),
                          }))
                        },
                        disabled: !editorReady || busy === 'editor',
                        style: { width: '100%' },
                      },
                        h('option', { value: 'chat' }, '当前会话'),
                        h('option', { value: 'global' }, '全局记忆'))),
                    h(Field, { label: '记忆档', hint: '服务端接受 short / long / core。' },
                      h('select', {
                        value: editor.tier,
                        onChange: (event) => {
                          if (!editorReady || busy === 'editor') return
                          updateEditor((previous) => ({
                            ...previous,
                            tier: selectValue(event),
                          }))
                        },
                        disabled: !editorReady || busy === 'editor',
                        style: { width: '100%' },
                      },
                        MEMORY_TIERS.map((tier) => h('option', {
                          key: tier.id,
                          value: tier.id,
                        }, tier.label)))),
                    h(Field, { label: '重要度（可选）', hint: '来源字段：importance / pin。' },
                      h('input', {
                        type: 'number',
                        value: editor.importance,
                        onChange: (event) => {
                          if (!editorReady || busy === 'editor') return
                          updateEditor((previous) => ({
                            ...previous,
                            importance: event.target.value,
                          }))
                        },
                        disabled: !editorReady || busy === 'editor',
                        style: { width: '100%', boxSizing: 'border-box' },
                      }))),
                  h('div', { className: 'rpp-row', style: { marginTop: 10 } },
                    h(Button, {
                      type: 'submit',
                      variant: 'primary',
                      busy: busy === 'editor',
                      disabled: !editorReady || !editorDirty,
                    }, editor.mode === 'edit' ? '保存修改' : '添加记忆'),
                    h(Button, {
                      variant: 'quiet',
                      onClick: () => {
                        editorGeneration.current += 1
                        editorRef.current = null
                        setEditor(null)
                      },
                    }, '放弃草稿')))
              : null)),
      ),
      h(LegacySurface, {
        page: 'memory',
        route,
        navigate,
        legacy,
        title: '完整旧版记忆单页',
        description: '继续提供记忆星图、批量整理、复习、归档、继承与按人遗忘；所有操作由原业务组件调用真实服务。',
      }))
  }

  function PersonaMemoryPanel({
    route = {},
    navigate = () => {},
    services = {},
    legacy = {},
  }) {
    const page = contentPageOf(route)
    return page === 'memory'
      ? h(MemorySurface, { route, navigate, services, legacy })
      : h(PersonaSurface, { route, navigate, services, legacy })
  }

  function SettingsLegacyEntry(props) {
    return h(PersonaMemoryPanel, props)
  }

  return {
    PersonaMemoryPanel,
    SettingsLegacyEntry,
  }
}
