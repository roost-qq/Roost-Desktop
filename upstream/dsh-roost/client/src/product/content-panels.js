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
  if (routeScope && typeof routeScope === 'object') {
    return routeScope.kind === 'global' ? '' : String(routeScope.id || '').trim()
  }
  try {
    const current = scopeContext?.get?.()
    if (current && current.kind !== 'global') return String(current.id || '').trim()
  } catch {}
  return ''
}

function chatLabels(chats) {
  const kinds = { group: '群聊', c2c: '私聊', guild: '频道', dm: '频道私信' }
  const labels = new Map()
  const counts = new Map()
  for (const chat of chats) {
    const id = String(chat.chatId || '')
    if (!id) continue
    const presetKind = { 'roost-social': 'group', 'roost-private': 'c2c' }[chat.preset]
    const kind = id.startsWith('guild:') ? 'guild' : id.startsWith('dm:') ? 'dm' : chat.kind || presetKind
    const label = `${kinds[kind] || '会话'} · ${chat.title || id}`
    labels.set(id, label)
    counts.set(label, (counts.get(label) || 0) + 1)
  }
  for (const [id, label] of labels) {
    if (counts.get(label) > 1) labels.set(id, `${label}（${id}）`)
  }
  return labels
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

export function memoryDetailRows(item, chatLabel = '当前会话') {
  if (!item || typeof item !== 'object') return []
  const rows = [
    ['类型', item.kind === 'fact' ? '事实' : item.kind === 'journal' ? '日记' : String(item.kind || '未知')],
    ['范围', item.scope === 'global' ? '全局' : item.scope === 'chat' ? chatLabel : '未提供'],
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
  // /personas/read returns the document and its own revision.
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
  // /personas/use treats an omitted target as a global binding.
  const personaId = String(id || '').trim()
  const target = String(chatId || '').trim()
  return api.personas.use(
    { id: personaId, ...(target ? { chatId: target } : {}),
      ...(options.bindingRevision !== undefined ? { bindingRevision: options.bindingRevision } : {}) },
    {
      key: 'product-content:persona-bind',
      write: true,
      ...options,
    },
  )
}

export async function unbindPersona(api, chatId, options = {}) {
  return api.personas.unuse({ chatId: String(chatId || ''),
    ...(options.bindingRevision !== undefined ? { bindingRevision: options.bindingRevision } : {}) }, {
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
  // /memory/browse includes global facts alongside the selected chat's entries.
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
    AdvancedSettings,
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

  function LegacySurface({ page, route, navigate, legacy, title, description, memoryScope }) {
    const tab = contentLegacyTabForPage(page, route?.tab)
    const LegacyPage = legacy?.LegacyPage
    const advancedTab = { profile: '个人资料', mood: '心情', people: '人物管理' }[tab]
    return h(AdvancedSettings, {
      key: tab + ':' + (route?.subHint || ''),
      expanded: Boolean(advancedTab || route?.subHint),
      title: advancedTab || title,
      description: advancedTab ? '' : description,
    },
      LegacyPage
        ? h(LegacyPage, {
            key: memoryScope?.chatId || tab, memoryScope,
            tab,
            subHint: route?.subHint || null,
            embedded: true,
            navigate,
            title: '',
          })
        : h(Notice, { tone: 'warn', title: '完整单页暂不可用' },
            '请刷新后重试。'))
  }

  function ContentTabs({ page, navigate, chatId, routeScope, section = 'persona-memory' }) {
    return h(Tabs, {
      label: '人设与记忆页内导航',
      value: page,
      items: CONTENT_PAGES['persona-memory'].map((id) => ({
        id,
        label: CONTENT_PAGE_LABELS[id],
      })),
      onChange: (nextPage) => nextPage !== page && navigate?.({
        section,
        page: nextPage,
        subHint: null,
        tab: CONTENT_LEGACY_DEFAULTS[nextPage],
        scope: chatId
          ? (routeScope?.id === chatId ? routeScope : { kind: 'chat', id: chatId })
          : { kind: 'global', id: '' },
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
    const routedChatId = scopedChatId(route, services?.scopeContext)
    const [bindChatId, setBindChatId] = React.useState(routedChatId)
    const bindingTarget = React.useRef(bindChatId)
    bindingTarget.current = bindChatId
    React.useEffect(() => { setBindChatId(routedChatId) }, [routedChatId])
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
        ...(docRef.current.id === nextId ? docRef.current : { draft: '', baseline: '', revision: '', value: null }),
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
          const bound = value.byChat?.[bindingTarget.current]
          setSelectedId((selected) => selected || bound || current || String(first || ''))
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
          message: '未能确认文档版本。草稿已保留，请刷新后重试。',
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
          message: '未能确认归属策略的版本。请刷新后重试。',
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

    const bindingRevision = listState.value?.bindingRevision || ''
    const bindSelected = React.useCallback(async () => {
      if (!api || !docRef.current.id) return
      const generation = ++bindGeneration.current
      setBusy('bind')
      setActionState({ tone: 'info', message: '正在保存人格绑定' })
      try {
        const result = await bindPersona(api, docRef.current.id, bindChatId, { bindingRevision })
        if (!mounted.current || generation !== bindGeneration.current) return
        if (outcomeOf(result).kind === 'ok') {
          setActionState({
            tone: 'good',
            message: bindChatId ? '已绑定到所选会话' : '已设为全局当前人格',
          })
          await loadList()
        } else {
          if (outcomeOf(result).kind === 'conflict') await loadList()
          setActionState({ tone: 'bad', message: messageOf(result, '人格绑定没有保存') + ' 当前选择和正文草稿已保留。' })
        }
      } catch (error) {
        if (!mounted.current || generation !== bindGeneration.current) return
        setActionState({ tone: 'bad', message: String(error?.message || error) })
      } finally {
        if (mounted.current && generation === bindGeneration.current) setBusy('')
      }
    }, [api, bindChatId, bindingRevision, loadList])

    const unbindSelected = React.useCallback(async () => {
      if (!api || !bindChatId) return
      const generation = ++bindGeneration.current
      setBusy('unbind')
      try {
        const result = await unbindPersona(api, bindChatId, { bindingRevision })
        if (!mounted.current || generation !== bindGeneration.current) return
        if (outcomeOf(result).kind === 'ok') {
          setActionState({ tone: 'good', message: '已取消该会话的人格绑定' })
          await loadList()
        } else {
          if (outcomeOf(result).kind === 'conflict') await loadList()
          setActionState({ tone: 'bad', message: messageOf(result, '会话人格绑定没有取消') + ' 当前选择和正文草稿已保留。' })
        }
      } catch (error) {
        if (!mounted.current || generation !== bindGeneration.current) return
        setActionState({ tone: 'bad', message: String(error?.message || error) })
      } finally {
        if (mounted.current && generation === bindGeneration.current) setBusy('')
      }
    }, [api, bindChatId, bindingRevision, loadList])

    const personas = filterPersonas(listState.value?.personas, search)
    const chats = Array.isArray(listState.value?.chats) ? listState.value.chats : []
    const labels = chatLabels(chats)
    const current = listState.value?.byChat || {}
    const boundPersonaIds = new Set(Object.values(current).map(String))
    const personaNames = new Map((listState.value?.personas || []).map(
      (persona) => [persona.id, persona.name || persona.label || persona.id],
    ))
    const globalName = personaNames.get(listState.value?.current) || listState.value?.globalName || listState.value?.current
    const boundName = personaNames.get(current[bindChatId]) || current[bindChatId]
    const selectedName = personaNames.get(selectedId) || selectedId || '未选择'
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
      actions: h('div', { className: 'rpp-row' },
        h(Status, { tone: listTone }, bindChatId
          ? `绑定目标 · ${labels.get(bindChatId) || bindChatId}`
          : globalName ? `全局默认 · ${globalName}` : '全局默认待确认')),
    },
      h('div', { className: 'rpp-content-workspace' },
        h('div', { className: 'rpp-row-between' },
          h(ContentTabs, { page: 'persona', navigate, chatId: bindChatId, routeScope: route?.scope }),
          h('div', { className: 'rpp-row' },
            bindChatId ? h(Button, {
              icon: 'permissions',
              disabled: busy === 'bind' || busy === 'unbind',
              onClick: () => navigate({
                section: 'permissions', page: 'group', tab: 'groupchat', subHint: null,
                scope: route?.scope?.id === bindChatId ? route.scope : { kind: 'chat', id: bindChatId },
              }),
            }, '查看会话权限') : null,
            h(Button, {
              icon: 'refresh',
              disabled: Boolean(busy) || docState.status === 'loading',
              title: documentDirty ? '只刷新人设列表，保留正文草稿' : '刷新人设列表和正文',
              onClick: () => {
                void loadList()
                if (!documentDirty) void loadDocument(docRef.current.id)
              },
            }, '刷新'))),
        actionState
          ? h(Notice, { tone: actionState.tone }, actionState.message)
          : null,
        docState.status === 'ready' && !canSaveRevisionedResource(docState)
          ? h(Notice, { tone: 'warn', title: '暂时无法保存正文' },
              '未能确认文档版本。可以继续编辑草稿，或使用下方的人格仓库。')
          : null,
        pendingPersona
          ? h(DirtyChoice, {
              label: `切换到「${pendingPersona}」前需要处理当前草稿。`,
              onAction: resolvePendingPersona,
            })
          : null,
        h('div', { className: 'rpp-split' },
          h('aside', { className: 'rpp-card rpp-surface rpp-persona-picker' },
            h('div', { className: 'rpp-row-between' },
              h('h2', { className: 'rpp-section-title' }, '人设列表'),
              h(Status, { tone: listTone }, listState.status === 'ready' ? `${personas.length} 个` : listState.status === 'loading' ? '读取中' : '待刷新')),
            h('input', {
              type: 'search', className: 'rpp-input', 'aria-label': '搜索人格',
              value: search, placeholder: '搜索名称、ID 或标签',
              onChange: (event) => setSearch(event.target.value),
            }),
            personas.length
              ? h('div', { className: 'rpp-content-options', role: 'group', 'aria-label': '选择人设' },
                  personas.map((persona) => h('button', {
                    key: persona.id,
                    type: 'button',
                    className: 'rpp-list-row',
                    'aria-current': persona.id === selectedId ? 'true' : undefined,
                    onClick: () => void requestDocument(persona.id),
                  },
                    h('span', { className: 'rpp-list-row-main' },
                      h('span', { className: 'rpp-list-row-title' }, persona.name || persona.label || persona.id),
                      h('span', { className: 'rpp-list-row-meta' },
                        [
                          persona.id,
                          Number(persona.chars) ? `${persona.chars} 字` : '',
                          persona.id === listState.value?.current ? '全局默认' : '',
                          bindChatId && current[bindChatId] === persona.id ? '当前会话使用'
                            : boundPersonaIds.has(String(persona.id)) ? '已绑定会话' : '',
                        ].filter(Boolean).join(' · '))))))
              : h(Empty, { title: listState.status === 'loading' ? '正在读取人格清单' : '没有匹配的人格' },
                  listState.outcome ? messageOf(listState.outcome) : null)),
          h('div', { className: 'rpp-stack', style: { minWidth: 0 } },
            h('div', { className: 'rpp-card rpp-surface rpp-binding' },
              h('div', { className: 'rpp-row-between' },
                h('h2', { className: 'rpp-section-title' }, '人设绑定'),
                h(Status, { tone: listTone },
                  listState.status !== 'ready' ? '绑定待确认'
                    : bindChatId && boundName ? `已绑定 · ${boundName}`
                    : bindChatId ? `跟随全局 · ${globalName || '未知'}`
                    : `全局默认 · ${globalName || '未知'}`)),
              h('p', { className: 'rpp-note' }, '这里显示默认人设。临时选择优先，其次是成员专属、会话绑定和全局默认。'),
              /^(guild|dm):/.test(bindChatId) ? h('p', { className: 'rpp-note' },
                bindChatId.startsWith('dm:') ? '频道私信按发送者绑定。' :
                  bindChatId.includes(':ch:') ? '仅绑定这个子频道。' : '整个频道共享这一绑定。',
                '解除后，旧版按发送地址保存的绑定仍可生效。') : null,
              h(Field, { label: '应用到', hint: bindChatId ? '只修改所选会话的绑定。' : '跟随全局默认的会话将使用所选人设。' },
                h('select', {
                  className: 'rpp-select',
                  value: bindChatId,
                  disabled: busy === 'bind' || busy === 'unbind',
                  onChange: (event) => {
                    setBindChatId(selectValue(event))
                    setActionState(null)
                  },
                },
                  h('option', { value: '' }, '全局默认'),
                  bindChatId && !labels.has(bindChatId) ? h('option', { value: bindChatId }, bindChatId) : null,
                  Array.from(labels, ([id, label]) => h('option', { key: id, value: id }, label)))),
              h('div', { className: 'rpp-row' },
                h(Button, {
                  variant: 'primary',
                  busy: busy === 'bind',
                  disabled: !docState.id || docState.status !== 'ready' || busy === 'unbind'
                    || docState.id === (bindChatId ? current[bindChatId] : listState.value?.current),
                  onClick: bindSelected,
                }, bindChatId ? `绑定「${selectedName}」` : `将「${selectedName}」设为全局默认`),
                bindChatId ? h(Button, {
                  disabled: busy === 'bind' || (listState.status === 'ready' && !boundName),
                  busy: busy === 'unbind',
                  onClick: unbindSelected,
                }, '恢复跟随全局') : null)),
            h('div', { className: 'rpp-card rpp-surface' },
              h('div', { className: 'rpp-row-between', style: { marginBottom: 10 } },
                h('div', null,
                  h('h2', { className: 'rpp-section-title' }, `${selectedName} · 人格文档`),
                  h('div', { className: 'rpp-note' },
                    '保存后，使用这个人设的会话都会采用新正文。')),
                h(Status, { tone: documentStatus.tone }, documentStatus.label)),
              docState.status === 'error'
                ? h(Notice, { tone: 'bad', title: '人格正文读取失败' }, messageOf(docState.outcome, '请重试'))
                : h(Field, {
                    label: '人格正文',
                    hint: docState.value ? `${docState.draft.length} 字符` : '',
                  },
                    h('textarea', {
                      className: 'rpp-textarea rpp-persona-text',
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
              h('div', { className: 'rpp-row-between', style: { marginBottom: 9 } },
                h('h2', { className: 'rpp-section-title' }, '人格记忆作用范围'),
                h(Status, { tone: scopeTone },
                  scopeState.status === 'ready' ? (scopeDraft.enabled ? '已启用' : '沿用原共享方式') : '未读取')),
              h(Notice, { tone: 'info', title: '只保存归属策略' },
                scopeState.value?.note || '这里保存人格隔离策略，不会搬动或删除旧记忆。'),
              scopeState.status === 'ready' && !canSaveRevisionedResource(scopeState.value)
                ? h(Notice, { tone: 'warn', title: '作用范围保存已锁定' },
                    '未能确认当前归属策略。请刷新，或在下方的人格仓库中查看。')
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
                h(Field, { label: '旧记忆归属策略' },
                  h('select', {
                    className: 'rpp-select',
                    value: scopeDraft.policy,
                    onChange: (event) => {
                      const nextScope = {
                        ...scopeDraftRef.current,
                        policy: selectValue(event),
                      }
                      scopeDraftRef.current = nextScope
                      setScopeDraft(nextScope)
                    },
                  },
                    h('option', { value: '' }, '请选择策略'),
                    (scopeState.value?.policies || []).map((policy) => h('option', {
                      key: policy.id,
                      value: policy.id,
                    }, policy.label || policy.id)))),
                h(Field, { label: '归属到哪个人格', hint: '选择归单个人格时生效。' },
                  h('select', {
                    className: 'rpp-select',
                    value: scopeDraft.owner,
                    onChange: (event) => {
                      const nextScope = {
                        ...scopeDraftRef.current,
                        owner: selectValue(event),
                      }
                      scopeDraftRef.current = nextScope
                      setScopeDraft(nextScope)
                    },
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
        title: '人格仓库与高级管理',
        description: '管理人设库、补充规则与参考图，也可以分节润色人设。',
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
    const [advancedDirty, setAdvancedDirty] = React.useState(false)
    const saving = React.useRef(false)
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
        if (outcomeOf(result).kind === 'ok' && value && (!chatId || !value.chatId || value.chatId === chatId)) {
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
        if (outcomeOf(result).kind === 'ok' && value && (!chatId || !value.chatId || value.chatId === chatId)) {
          setSelectedItem(previous => previous && value.items?.find(item =>
            item.id === previous.id && item.scope === previous.scope && item.kind === previous.kind) || null)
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
      if (saving.current) return
      const isFact = item?.kind === 'fact'
      if (mode === 'edit' && item && !isFact) {
        setActionState({
          tone: 'info',
          message: '日记原文只读。可在下方高级管理中作废记录。',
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
      if (saving.current) return
      editorGeneration.current += 1
      editorRef.current = null
      setEditor(null)
      setActionState({ tone: 'info', message: '未保存的记忆草稿已放弃' })
    }, [])
    discardEditorRef.current = discardEditor

    const saveEditor = React.useCallback(async () => {
      if (saving.current) return { kind: 'refused', message: '正在保存记忆，请稍候' }
      const current = editorRef.current
      if (!current?.mode) return outcomeOf({ ok: true, value: { saved: false } })
      if (!String(current.text || '').trim()) {
        const refused = { kind: 'refused', message: '记忆正文不能为空' }
        setActionState({ tone: 'bad', message: refused.message })
        return refused
      }
      if (!api) return { kind: 'unavailable', message: '服务尚未就绪' }
      if (current.scope === 'chat' && current.chatId && current.chatId !== chatId) {
        return { kind: 'refused', message: '会话已改变，请重新打开记忆。' }
      }
      if (current.scope === 'chat' && !current.chatId && !chatId) {
        const message = '请选择会话，或将归属范围设为全局记忆。'
        setActionState({ tone: 'warn', message })
        return { kind: 'refused', message }
      }
      if (current.mode === 'edit' && (
        current.status !== 'ready' || !canSaveRevisionedResource(current)
      )) {
        const refused = {
          kind: 'refused',
          message: '未能确认这条事实的版本。草稿已保留，请重新打开记录。',
        }
        setActionState({ tone: 'bad', message: refused.message })
        return refused
      }
      const generation = ++editorGeneration.current
      const captured = JSON.parse(JSON.stringify(current))
      saving.current = true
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
        saving.current = false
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
          return saving.current || Boolean(current?.mode)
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
      if (!action || saving.current) return
      if (action.type === 'scope' && advancedDirty) return
      if (action.type !== 'scope') {
        const same = action.type === 'page' ? Number(action.offset) === offset
          : String(action.query || '').trim() === appliedQuery && offset === 0
        if (same) { setReloadToken(value => value + 1); return }
        browseGeneration.current += 1
        editorGeneration.current += 1
        editorRef.current = null
        setEditor(null)
        setSelectedItem(null)
        setBrowseState({ status: 'loading', value: null, outcome: null })
      }
      if (action.type === 'scope') {
        summaryGeneration.current += 1
        browseGeneration.current += 1
        editorGeneration.current += 1
        setBrowseState({ status: 'loading', value: null, outcome: null })
        setActionState(null)
        setBusy('')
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
    }, [advancedDirty, appliedQuery, offset])

    const requestAction = React.useCallback((action) => {
      if (saving.current || (action.type === 'scope' && advancedDirty)) {
        setActionState({ tone: 'warn', message: '请先完成记忆保存或放弃高级管理草稿。' })
        return
      }
      if (editorDirty) {
        setPendingAction(action)
        return
      }
      void performAction(action)
    }, [advancedDirty, editorDirty, performAction])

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
    const labels = chatLabels(chats)
    const browseValue = browseState.value
    const items = browseState.status === 'ready' && Array.isArray(browseValue?.items) ? browseValue.items : []
    const scene = summaryState.value?.scene
    const activeChatLabel = labels.get(chatId) || (scene?.chatId === chatId && scene.name) || chatId || '最近会话'
    const editorChatLabel = labels.get(editor?.chatId) || editor?.chatId || activeChatLabel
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
      actions: h('div', { className: 'rpp-row' },
        h(Status, { tone: summaryTone },
          `浏览范围 · ${activeChatLabel}`),
        h(Status, { tone: browseTone },
          editorDirty ? '草稿未保存' : browseState.status === 'ready' ? `${total} 条结果` : '结果状态未知')),
    },
      h('div', { className: 'rpp-content-workspace' },
        h('div', { className: 'rpp-row-between' },
          h(ContentTabs, { page: 'memory', navigate, chatId, routeScope: route?.scope }),
          h(Button, {
            icon: 'refresh',
            onClick: () => {
              void loadSummary()
              void loadBrowse()
            },
          }, '刷新')),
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
          h('div', { className: 'rpp-grid', style: { alignItems: 'start' } },
            h(Field, {
              label: '浏览哪个会话',
              hint: '同时列出全局事实和所选会话的记录。',
            },
              h('select', {
                className: 'rpp-select',
                value: chatId,
                disabled: advancedDirty || Boolean(busy),
                onChange: (event) => requestAction({
                  type: 'scope',
                  chatId: selectValue(event),
                }),
              },
                h('option', { value: '' }, '最近会话'),
                chatId && !labels.has(chatId) ? h('option', { value: chatId }, activeChatLabel) : null,
                Array.from(labels, ([id, label]) => h('option', { key: id, value: id }, label)))),
            h(Field, { label: '搜索事实与日记' },
              h('form', {
                className: 'rpp-row',
                onSubmit: (event) => {
                  submitValue(event)
                  requestAction({ type: 'search', query: queryInput })
                },
              },
                h('input', {
                  className: 'rpp-input',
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
          style: { alignItems: 'start' },
        },
          h('div', { className: 'rpp-card rpp-surface' },
            h('div', { className: 'rpp-row-between', style: { marginBottom: 9 } },
              h('h2', { className: 'rpp-section-title' }, '浏览结果'),
              h(Status, { tone: browseTone },
                browseRange)),
            items.length
              ? h('div', { className: 'rpp-content-options', role: 'group', 'aria-label': '选择记忆' },
                  items.map((item) => h('button', {
                    key: `${item.kind}:${item.id}:${item.scope || ''}`,
                    type: 'button',
                    className: 'rpp-list-row',
                    'aria-current': selectedItem === item ? 'true' : undefined,
                    onClick: () => {
                      setSelectedItem(item)
                      setActionState(null)
                    },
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
                    h(KeyValue, { rows: memoryDetailRows(selectedItem, activeChatLabel) }),
                    h('div', { className: 'rpp-row', style: { marginTop: 10 } },
                      h(Button, {
                        variant: 'primary',
                        disabled: selectedItem.kind !== 'fact',
                        onClick: () => openEditor('edit', selectedItem),
                      }, selectedItem.kind === 'fact' ? '编辑这条事实' : '日记原文只读')))
                : h(Empty, { title: '选择一条事实或日记查看详情' })),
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
                        : editorDirty ? '有未保存修改' : editor.mode === 'add' ? '待填写' : '已载入最新版本')),
                  editor.status !== 'ready'
                    ? h(Notice, {
                        tone: editor.status === 'error' ? 'bad' : 'info',
                        title: editor.status === 'error' ? '暂时无法保存' : '正在读取记忆',
                      },
                      editor.status === 'error'
                        ? '未能确认最新内容。请关闭后重新打开这条记录。'
                        : '读到最新内容后即可编辑。')
                    : h('div', { className: 'rpp-note' },
                        editor.scope === 'global' ? '保存到全局记忆，各会话共用。'
                          : editor.chatId || chatId ? `保存到：${editorChatLabel}` : '请选择会话，或将归属范围设为全局记忆。'),
                  h(Field, { label: '记忆正文' },
                    h('textarea', {
                      className: 'rpp-textarea',
                      value: editor.text,
                      onChange: (event) => {
                        if (!editorReady || busy === 'editor') return
                        updateEditor((previous) => ({
                          ...previous,
                          text: event.target.value,
                        }))
                      },
                      disabled: !editorReady || busy === 'editor',
                    })),
                  h('div', { className: 'rpp-grid', style: { marginTop: 9 } },
                    h(Field, { label: '归属范围' },
                      h('select', {
                        className: 'rpp-select',
                        value: editor.scope,
                        onChange: (event) => {
                          if (!editorReady || busy === 'editor') return
                          updateEditor((previous) => ({
                            ...previous,
                            scope: selectValue(event),
                          }))
                        },
                        disabled: !editorReady || busy === 'editor',
                      },
                        h('option', { value: 'chat', disabled: !editor.chatId && !chatId }, editor.chatId || chatId ? editorChatLabel : '待选择会话'),
                        h('option', { value: 'global' }, '全局记忆'))),
                    h(Field, { label: '记忆档' },
                      h('select', {
                        className: 'rpp-select',
                        value: editor.tier,
                        onChange: (event) => {
                          if (!editorReady || busy === 'editor') return
                          updateEditor((previous) => ({
                            ...previous,
                            tier: selectValue(event),
                          }))
                        },
                        disabled: !editorReady || busy === 'editor',
                      },
                        MEMORY_TIERS.map((tier) => h('option', {
                          key: tier.id,
                          value: tier.id,
                        }, tier.label)))),
                    h(Field, { label: '重要度（可选）' },
                      h('input', {
                        className: 'rpp-input',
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
                      }))),
                  h('div', { className: 'rpp-row', style: { marginTop: 10 } },
                    h(Button, {
                      type: 'submit',
                      variant: 'primary',
                      busy: busy === 'editor',
                      disabled: !editorReady || !editorDirty || (editor.scope === 'chat' && !editor.chatId && !chatId),
                    }, editor.mode === 'edit' ? '保存修改' : '添加记忆'),
                    h(Button, {
                      variant: 'quiet',
                      disabled: busy === 'editor',
                      onClick: discardEditor,
                    }, '放弃草稿')))
              : null)),
      ),
      h(LegacySurface, {
        page: 'memory',
        route,
        navigate,
        legacy,
        memoryScope: {
          chatId, dirtyForms, locked: editorDirty || Boolean(busy),
          choose: id => requestAction({ type: 'scope', chatId: id }),
          onDirtyChange: setAdvancedDirty,
        },
        title: '记忆高级管理',
        description: '查看记忆星图，设置自动整理，或批量复习和归档记忆。',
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
