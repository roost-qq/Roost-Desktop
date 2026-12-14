import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import {
  CONTENT_CONCURRENCY_CONTRACT,
  CONTENT_LEGACY_DEFAULTS,
  MEMORY_TIERS,
  addMemoryFact,
  applyPersonaSaveResult,
  bindPersona,
  browseMemory,
  canSaveRevisionedResource,
  contentLegacyTabForPage,
  contentPageOf,
  createContentPanels,
  filterPersonas,
  isCurrentGeneration,
  loadPersonaScope,
  loadPersonas,
  memoryFactReadPath,
  memoryDetailRows,
  memoryEditorFingerprint,
  memoryScopesPath,
  normalizeMemoryBrowseQuery,
  readContentChats,
  readMemory,
  readMemoryFact,
  readMemoryScopes,
  readPersona,
  savePersonaDocument,
  savePersonaScope,
  unbindPersona,
  updateMemoryFact,
} from '../client/src/product/content-panels.js'
import { createDirtyForms } from '../client/src/shared/dirty-forms.js'

const ReactStub = {
  Fragment: {},
  createElement() {},
  useCallback: (fn) => fn,
  useEffect() {},
  useRef(value) {
    return { current: value }
  },
  useState(value) {
    return [typeof value === 'function' ? value() : value, () => {}]
  },
}

const uiStub = Object.freeze({
  Page: () => null,
  Section: () => null,
  Status: () => null,
  Button: () => null,
  Field: () => null,
  Notice: () => null,
  Empty: () => null,
  KeyValue: () => null,
  Tabs: () => null,
})

test('content panel factory exports the agreed component names', () => {
  const panels = createContentPanels(ReactStub, uiStub)
  assert.equal(typeof panels.PersonaMemoryPanel, 'function')
  assert.equal(typeof panels.SettingsLegacyEntry, 'function')
})

test('persona and memory routes use canonical pages and source-owned legacy defaults', () => {
  assert.equal(contentPageOf({ page: 'memory' }), 'memory')
  assert.equal(contentPageOf({ page: 'unknown' }), 'persona')
  assert.equal(CONTENT_LEGACY_DEFAULTS.persona, 'her')
  assert.equal(CONTENT_LEGACY_DEFAULTS.memory, 'memory')
  assert.equal(contentLegacyTabForPage('persona', 'profile'), 'profile')
  assert.equal(contentLegacyTabForPage('memory', 'people'), 'people')
  assert.equal(contentLegacyTabForPage('memory', 'awake'), 'memory')
})

test('persona search uses real list fields and is case insensitive', () => {
  const personas = [
    { id: 'teacher', name: 'Teacher Lin', tags: ['教学'] },
    { id: 'friend', label: '老友', description: '日常闲聊' },
  ]
  assert.deepEqual(filterPersonas(personas, 'TEACHER').map((row) => row.id), ['teacher'])
  assert.deepEqual(filterPersonas(personas, '日常').map((row) => row.id), ['friend'])
  assert.equal(filterPersonas(personas, '').length, 2)
})

test('persona adapters call the established API methods with distinct request keys', async () => {
  const calls = []
  const ok = (value) => ({ kind: 'ok', value })
  const api = {
    get(path, options) {
      calls.push(['get', path, options])
      return ok(path === '/chats' ? { chats: [] } : { enabled: false })
    },
    personas: {
      list(options) {
        calls.push(['list', options])
        return ok({ personas: [] })
      },
      read(id, options) {
        calls.push(['read', id, options])
        return ok({ id, raw: '# persona' })
      },
      saveVersioned(body, revision, options) {
        calls.push(['saveVersioned', body, revision, options])
        return ok({ ok: true })
      },
      use(body, options) {
        calls.push(['use', body, options])
        return ok({ ok: true })
      },
      unuse(body, options) {
        calls.push(['unuse', body, options])
        return ok({ ok: true })
      },
    },
    personaScope: {
      saveVersioned(body, revision, options) {
        calls.push(['scopeSaveVersioned', body, revision, options])
        return ok({ ok: true })
      },
    },
  }

  await loadPersonas(api)
  await readContentChats(api)
  await readPersona(api, 'teacher')
  await savePersonaDocument(api, 'teacher', '# changed', 'persona-r1')
  await bindPersona(api, 'teacher', 'group-1')
  await unbindPersona(api, 'group-1')
  await loadPersonaScope(api)
  await savePersonaScope(
    api,
    { enabled: true, policy: 'shared', owner: '', byChat: {} },
    'scope-r1',
  )

  assert.deepEqual(calls[0], ['list', { key: 'product-content:personas-list' }])
  assert.deepEqual(calls[1], ['get', '/chats', { key: 'product-content:chats' }])
  assert.deepEqual(calls[2], ['read', 'teacher', { key: 'product-content:persona-read' }])
  assert.deepEqual(calls[3][1], {
    id: 'teacher',
    raw: '# changed',
  })
  assert.equal(calls[3][2], 'persona-r1')
  assert.equal(calls[3][3].write, true)
  assert.deepEqual(calls[4][1], { id: 'teacher', chatId: 'group-1' })
  assert.deepEqual(calls[5][1], { chatId: 'group-1' })
  assert.equal(calls[6][1], '/persona/scope')
  assert.deepEqual(calls[7][1], {
    enabled: true,
    policy: 'shared',
    owner: '',
    byChat: {},
  })
  assert.equal(calls[7][2], 'scope-r1')
  assert.equal(calls[7][3].write, true)
})

test('persona save update changes baseline only after success', () => {
  const draft = {
    id: 'teacher',
    draft: '# edited',
    baseline: '# original',
    status: 'ready',
  }
  const failed = {
    kind: 'unavailable',
    message: 'offline',
  }
  assert.strictEqual(applyPersonaSaveResult(draft, '# edited', failed), draft)

  const saved = applyPersonaSaveResult(draft, '# edited', {
    kind: 'ok',
    value: { ok: true, revision: 'persona-r2' },
  })
  assert.equal(saved.baseline, '# edited')
  assert.equal(saved.draft, '# edited')
  assert.equal(saved.revision, 'persona-r2')
  assert.equal(saved.status, 'ready')
})

test('scope switching helper rejects stale generations explicitly', () => {
  assert.equal(isCurrentGeneration(4, 4), true)
  assert.equal(isCurrentGeneration(4, 5), false)
  assert.equal(canSaveRevisionedResource({ revision: 'persona-r1' }), true)
  assert.equal(canSaveRevisionedResource({}), false)
})

test('memory browse normalizes only the accepted server query fields', () => {
  const query = normalizeMemoryBrowseQuery({
    q: '  约定  ',
    limit: 250,
    offset: -3,
    chatId: ' group-1 ',
    ignored: 'not sent',
  })
  assert.deepEqual(query, {
    q: '约定',
    limit: 100,
    offset: 0,
    chatId: 'group-1',
  })
  assert.equal(Object.isFrozen(query), true)
  assert.equal('ignored' in query, false)
})

test('memory adapters use the verified read, browse, add, and update contracts', async () => {
  const calls = []
  const ok = () => ({ kind: 'ok', value: { ok: true } })
  const api = {
    get(path, options) {
      calls.push(['get', path, options])
      return ok()
    },
    memory: {
      read(scope, options) {
        calls.push(['read', scope, options])
        return ok()
      },
      browse(query, options) {
        calls.push(['browse', query, options])
        return ok()
      },
      add(body, options) {
        calls.push(['add', body, options])
        return ok()
      },
      factVersioned(body, revision, options) {
        calls.push(['factVersioned', body, revision, options])
        return ok()
      },
    },
  }

  await readMemory(api, 'group-1')
  await readMemoryScopes(api, 'group-1')
  await browseMemory(api, { q: '约定', limit: 10, offset: 20, chatId: 'group-1' })
  await readMemoryFact(api, {
    id: 'fact-1',
    scope: 'chat',
    chatId: 'group-1',
  })
  await addMemoryFact(api, {
    fact: '周五见面',
    scope: 'chat',
    chatId: 'group-1',
    tier: 'long',
  })
  await updateMemoryFact(api, {
    id: 'fact-1',
    text: '周六见面',
    scope: 'chat',
    chatId: 'group-1',
    tier: 'long',
    revision: 'memory-fact-r1',
  })

  assert.deepEqual(calls[0][1], { kind: 'chat', id: 'group-1' })
  assert.deepEqual(calls[1], [
    'get',
    '/memory?view=scopes&chatId=group-1',
    { key: 'product-content:memory-scopes' },
  ])
  assert.deepEqual(calls[2][1], {
    q: '约定',
    limit: 10,
    offset: 20,
    chatId: 'group-1',
  })
  assert.equal(
    calls[3][1],
    '/memory/fact?id=fact-1&scope=chat&chatId=group-1',
  )
  assert.equal(calls[3][2].key, 'product-content:memory-fact-read')
  assert.equal(calls[4][1].fact, '周五见面')
  assert.deepEqual(calls[5][1], {
    action: 'update',
    id: 'fact-1',
    text: '周六见面',
    scope: 'chat',
    chatId: 'group-1',
    tier: 'long',
  })
  assert.equal(calls[5][2], 'memory-fact-r1')
  assert.equal(
    memoryFactReadPath({ id: 'a b', scope: 'global', chatId: 'c d' }),
    '/memory/fact?id=a+b&scope=global&chatId=c+d',
  )
  assert.equal(memoryScopesPath(' a b '), '/memory?view=scopes&chatId=a+b')
  assert.equal(CONTENT_CONCURRENCY_CONTRACT.memoryFactReadRevisionField, 'revision')
  assert.equal(CONTENT_CONCURRENCY_CONTRACT.memoryFactSaveRevisionField, '__revision')
  assert.equal(CONTENT_CONCURRENCY_CONTRACT.personaSaveRevisionField, '__revision')
  assert.equal(CONTENT_CONCURRENCY_CONTRACT.personaScopeSaveRevisionField, '__revision')
  for (const call of calls) {
    const options = call[call.length - 1]
    assert.equal(
      options?.write === true
        || call[0] === 'get'
        || call[0] === 'read'
        || call[0] === 'browse'
        || call[0] === 'list',
      true,
    )
  }
})

test('memory editor fingerprints cover content, scope, importance, and tier', () => {
  const editor = {
    mode: 'edit',
    sourceId: 'fact-1',
    sourceKind: 'fact',
    text: '周五见面',
    scope: 'chat',
    chatId: 'group-1',
    importance: 80,
    tier: 'core',
  }
  const baseline = {
    ...editor,
    importance: 20,
    tier: 'long',
  }
  assert.notEqual(memoryEditorFingerprint(editor), memoryEditorFingerprint(baseline))
  assert.equal(memoryEditorFingerprint(null), '')
  assert.deepEqual(MEMORY_TIERS.map((row) => row.id), ['short', 'long', 'core'])
  assert.deepEqual(memoryDetailRows({
    kind: 'fact',
    scope: 'chat',
    id: 'fact-1',
    at: 1,
    tier: 'core',
    brightness: 0.9,
  }).map(([key]) => key), ['类型', '范围', 'ID', '时间', '记忆档', '亮度', '状态'])
})

test('content implementation keeps real calls and avoids hidden legacy tabs', () => {
  const source = readFileSync(
    new URL('../client/src/product/content-panels.js', import.meta.url),
    'utf8',
  )
  for (const marker of [
    '/personas/read',
    '/personas/use',
    'api.personas.saveVersioned',
    'api.personaScope.saveVersioned',
    '/memory/browse',
    'api.memory.add',
    'api.memory.factVersioned',
    "embedded: true",
  ]) assert.match(source, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.doesNotMatch(source, /window\./)
  assert.doesNotMatch(source, /display\s*:\s*['"]none['"]/)
  assert.doesNotMatch(source, /font-weight\s*:\s*(?:6|7|8|9)\d\d/)
})

test('real React lifecycle lets discard or save leave once and retains a failed draft', async () => {
  const upstreamRequire = createRequire(
    new URL('../../deepseek-harness/package.json', import.meta.url),
  )
  const React = upstreamRequire(
    './node_modules/.pnpm/react@19.3.1/node_modules/react/index.js',
  )
  const { JSDOM } = upstreamRequire('jsdom')
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://localhost/',
  })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.HTMLElement = dom.window.HTMLElement
  globalThis.Node = dom.window.Node
  globalThis.getComputedStyle = dom.window.getComputedStyle
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: dom.window.navigator,
  })
  const {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
  } = upstreamRequire('@testing-library/react')

  const ok = (value) => ({ kind: 'ok', value })

  async function renderDirty(saveResult) {
    const saveCalls = []
    const dirtyForms = createDirtyForms()
    const api = {
      personas: {
        list: async () => ok({
          personas: [{ id: 'teacher', name: 'Teacher', chars: 10 }],
          current: 'teacher',
          byChat: {},
          globalName: 'Teacher',
        }),
        read: async (id) => ok({
          id,
          name: 'Teacher',
          raw: '# original',
          revision: 'persona-r1',
        }),
        saveVersioned: async (body, revision) => {
          saveCalls.push({ ...body, __revision: revision })
          return saveResult
        },
        use: async () => ok({ ok: true }),
        unuse: async () => ok({ ok: true }),
      },
      get: async (path) => path === '/chats'
        ? ok({ chats: [] })
        : ok({
            enabled: false,
            policy: '',
            owner: '',
            byChat: {},
            policies: [],
            personas: [],
          }),
      post: async () => ok({ ok: true }),
    }
    const services = {
      api,
      dirtyForms,
      requestScope: { cancel() {} },
      scopeContext: { get: () => ({ kind: 'global', id: '' }) },
    }
    const panels = createContentPanels(React)
    const result = render(React.createElement(panels.PersonaMemoryPanel, {
      panelId: 'roost-product-persona-memory',
      section: 'persona-memory',
      route: { section: 'persona-memory', page: 'persona', tab: 'her' },
      navigate() {},
      embedded: true,
      services,
      legacy: { LegacyPage: () => null },
    }))

    const editor = await screen.findByLabelText(/人格正文/)
    await waitFor(() => {
      assert.equal(editor.disabled, false)
      assert.equal(editor.value, '# original')
    })
    fireEvent.change(editor, { target: { value: '# draft' } })
    await waitFor(() => assert.equal(dirtyForms.hasDirty(), true))

    return {
      dirtyForms,
      editor,
      result,
      services,
      saveCalls,
      dispose() {
        result.unmount()
        dirtyForms.dispose()
      },
    }
  }

  async function renderPendingRead() {
    let releaseRead
    const dirtyForms = createDirtyForms()
    const api = {
      personas: {
        list: async () => ok({
          personas: [{ id: 'teacher', name: 'Teacher', chars: 10 }],
          current: 'teacher',
          byChat: {},
        }),
        read: async () => new Promise((resolve) => {
          releaseRead = () => resolve(ok({
            id: 'teacher',
            name: 'Teacher',
            raw: '# original',
            revision: 'persona-r1',
          }))
        }),
        saveVersioned: async () => ok({ ok: true }),
        use: async () => ok({ ok: true }),
        unuse: async () => ok({ ok: true }),
      },
      get: async (path) => path === '/chats'
        ? ok({ chats: [] })
        : ok({
            enabled: false,
            policy: '',
            owner: '',
            byChat: {},
            policies: [],
            personas: [],
            revision: 'scope-r1',
          }),
      post: async () => ok({ ok: true }),
    }
    const panels = createContentPanels(React)
    const result = render(React.createElement(panels.PersonaMemoryPanel, {
      panelId: 'roost-product-persona-memory',
      section: 'persona-memory',
      route: { section: 'persona-memory', page: 'persona', tab: 'her' },
      navigate() {},
      embedded: true,
      services: {
        api,
        dirtyForms,
        requestScope: { cancel() {} },
        scopeContext: { get: () => ({ kind: 'global', id: '' }) },
      },
      legacy: { LegacyPage: () => null },
    }))
    const editor = await screen.findByLabelText(/人格正文/)
    assert.equal(editor.disabled, true)
    assert.equal(editor.value, '')
    assert.equal(dirtyForms.hasDirty(), false)
    fireEvent.change(editor, { target: { value: '# user draft before load' } })
    assert.equal(editor.value, '')
    assert.equal(dirtyForms.hasDirty(), false)
    return {
      editor,
      dirtyForms,
      result,
      readReady: () => typeof releaseRead === 'function',
      release() {
        releaseRead()
      },
    }
  }

  try {
    const discarded = await renderDirty(ok({ ok: true }))
    try {
      let leave
      await act(async () => {
        leave = await discarded.dirtyForms.requestLeave({ action: 'discard' })
      })
      assert.equal(leave.kind, 'ok')
      assert.equal(discarded.dirtyForms.hasDirty(), false)
    } finally {
      discarded.dispose()
    }
    cleanup()

    const saved = await renderDirty(ok({ ok: true }))
    try {
      await act(async () => fireEvent.click(screen.getByRole('button', { name: '刷新' })))
      assert.equal(saved.editor.value, '# draft')
      assert.equal(saved.dirtyForms.hasDirty(), true)
      let leave
      await act(async () => {
        leave = await saved.dirtyForms.requestLeave({ action: 'save' })
      })
      assert.equal(leave.kind, 'ok', JSON.stringify(leave))
      assert.equal(saved.dirtyForms.hasDirty(), false)
      assert.deepEqual(saved.saveCalls, [{
        id: 'teacher',
        raw: '# draft',
        __revision: 'persona-r1',
      }])
    } finally {
      saved.dispose()
    }
    cleanup()

    const failed = await renderDirty({
      kind: 'conflict',
      message: 'changed by another client',
    })
    try {
      let leave
      await act(async () => {
        leave = await failed.dirtyForms.requestLeave({ action: 'save' })
      })
      assert.equal(leave.kind, 'conflict')
      assert.equal(failed.dirtyForms.hasDirty(), true)
      assert.equal(screen.getByLabelText(/人格正文/).value, '# draft')
    } finally {
      failed.dispose()
    }
    cleanup()

    const pending = await renderPendingRead()
    try {
      await waitFor(() => assert.equal(pending.readReady(), true))
      act(() => pending.release())
      await waitFor(() => {
        assert.equal(pending.editor.disabled, false)
        assert.equal(pending.editor.value, '# original')
      })
      assert.equal(pending.dirtyForms.hasDirty(), false)
    } finally {
      pending.result.unmount()
      pending.dirtyForms.dispose()
    }
  } finally {
    cleanup()
    dom.window.close()
  }
})

test('memory edits require the latest fact revision and retain the draft on 409', async () => {
  const upstreamRequire = createRequire(
    new URL('../../deepseek-harness/package.json', import.meta.url),
  )
  const React = upstreamRequire(
    './node_modules/.pnpm/react@19.3.1/node_modules/react/index.js',
  )
  const { JSDOM } = upstreamRequire('jsdom')
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://localhost/',
  })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.HTMLElement = dom.window.HTMLElement
  globalThis.Node = dom.window.Node
  globalThis.getComputedStyle = dom.window.getComputedStyle
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: dom.window.navigator,
  })
  const {
    act,
    cleanup,
    fireEvent,
    render,
    waitFor,
  } = upstreamRequire('@testing-library/react')

  const ok = (value) => ({ kind: 'ok', value })
  const dirtyForms = createDirtyForms()
  const scopeReads = []
  const browseReads = []
  const revisionReads = []
  const writeBodies = []
  let releaseRevisionRead
  const api = {
    get: (path, options) => {
      if (path.startsWith('/memory?view=scopes')) {
        scopeReads.push({ path, options })
        return Promise.resolve(ok({
          ok: true,
          chatId: 'group-1',
          scene: { chatId: 'group-1', name: '测试群' },
          chats: [{ chatId: 'group-1', title: '测试群', kind: 'group' }],
        }))
      }
      revisionReads.push({ path, options })
      return new Promise((resolve) => {
        releaseRevisionRead = () => resolve(ok({
          ok: true,
          scope: 'global',
          chatId: 'group-1',
          revision: 'memory-fact-r1',
          fact: {
            id: 'fact-1',
            text: '周五见面',
            pin: 80,
            tier: 'long',
          },
        }))
      })
    },
    memory: {
      browse: async (query, options) => {
        browseReads.push({ query, options })
        return ok({
          ok: true,
          total: 21,
          hasMore: true,
          items: [{
            kind: 'fact',
            id: 'fact-1',
            text: '周五见面',
            scope: 'global',
            pin: 80,
            tier: 'long',
            at: 1,
          }],
        })
      },
      factVersioned: async (body, revision) => {
        writeBodies.push({ ...body, __revision: revision })
        return {
          kind: 'conflict',
          message: 'changed by another client',
          httpStatus: 409,
        }
      },
    },
  }
  const panels = createContentPanels(React)
  const result = render(React.createElement(panels.PersonaMemoryPanel, {
    panelId: 'roost-product-persona-memory',
    section: 'persona-memory',
    route: { section: 'persona-memory', page: 'memory', tab: 'memory' },
    navigate() {},
    embedded: true,
    services: {
      api,
      dirtyForms,
      requestScope: { cancel() {} },
      scopeContext: { get: () => ({ kind: 'chat', id: 'group-1' }) },
    },
    legacy: { LegacyPage: () => null },
  }))

  try {
    await result.findByText('周五见面')
    await waitFor(() => {
      assert.equal(scopeReads.length, 1)
      assert.equal(browseReads.length, 1)
    })
    fireEvent.click(result.getByRole('button', { name: '下一页' }))
    await waitFor(() => assert.equal(browseReads.length, 2))
    assert.equal(scopeReads.length, 1)
    assert.equal(scopeReads[0].path, '/memory?view=scopes&chatId=group-1')
    assert.equal(browseReads[1].query.offset, 20)

    fireEvent.click(result.getByText('周五见面'))
    fireEvent.click(await result.findByRole('button', { name: '编辑这条事实' }))
    const editor = await result.findByLabelText('记忆正文')
    assert.equal(editor.disabled, true)
    fireEvent.change(editor, { target: { value: '加载前写入' } })
    assert.equal(editor.value, '周五见面')
    await waitFor(() => assert.equal(typeof releaseRevisionRead, 'function'))
    act(() => releaseRevisionRead())

    await waitFor(() => {
      assert.equal(editor.disabled, false)
      assert.equal(editor.value, '周五见面')
    })
    assert.equal(revisionReads.length, 1)
    assert.equal(
      revisionReads[0].path,
      '/memory/fact?id=fact-1&scope=global&chatId=group-1',
    )

    fireEvent.change(editor, { target: { value: '周六见面' } })
    await waitFor(() => assert.equal(dirtyForms.hasDirty(), true))
    fireEvent.click(result.getByRole('button', { name: '保存修改' }))
    await waitFor(() => assert.equal(writeBodies.length, 1))
    assert.equal(writeBodies[0].__revision, 'memory-fact-r1')
    assert.equal(writeBodies[0].text, '周六见面')
    assert.match(await result.findByText(/当前草稿仍保留/).then((node) => node.textContent), /当前草稿仍保留/)
    assert.equal(editor.value, '周六见面')
    assert.equal(dirtyForms.hasDirty(), true)
  } finally {
    result.unmount()
    dirtyForms.dispose()
    cleanup()
    dom.window.close()
  }
})

test('real React memory empty success state stays neutral and errors keep their reason', async () => {
  const upstreamRequire = createRequire(
    new URL('../../deepseek-harness/package.json', import.meta.url),
  )
  const React = upstreamRequire(
    './node_modules/.pnpm/react@19.3.1/node_modules/react/index.js',
  )
  const { JSDOM } = upstreamRequire('jsdom')
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://localhost/',
  })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.HTMLElement = dom.window.HTMLElement
  globalThis.Node = dom.window.Node
  globalThis.getComputedStyle = dom.window.getComputedStyle
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: dom.window.navigator,
  })
  const {
    cleanup,
    render,
    waitFor,
  } = upstreamRequire('@testing-library/react')

  const ok = (value) => ({ kind: 'ok', value })
  const panels = createContentPanels(React)

  async function renderBrowse(browseResult) {
    const dirtyForms = createDirtyForms()
    const api = {
      get: async (path) => path.startsWith('/memory?view=scopes')
        ? ok({
            ok: true,
            chatId: '',
            scene: null,
            chats: [],
          })
        : ok({ chats: [] }),
      memory: {
        browse: async () => browseResult,
      },
    }
    const result = render(React.createElement(panels.PersonaMemoryPanel, {
      panelId: 'roost-product-persona-memory',
      section: 'persona-memory',
      route: { section: 'persona-memory', page: 'memory', tab: 'memory' },
      navigate() {},
      embedded: true,
      services: {
        api,
        dirtyForms,
        requestScope: { cancel() {} },
        scopeContext: { get: () => ({ kind: 'global', id: '' }) },
      },
      legacy: { LegacyPage: () => null },
    }))
    return {
      result,
      dispose() {
        result.unmount()
        dirtyForms.dispose()
      },
    }
  }

  try {
    const empty = await renderBrowse(ok({
      ok: true,
      total: 0,
      hasMore: false,
      items: [],
    }))
    try {
      await waitFor(() => {
        assert.match(empty.result.container.textContent, /0 \/ 0/u)
      })
      assert.match(empty.result.container.textContent, /这个范围还没有记忆/u)
      assert.doesNotMatch(empty.result.container.textContent, /1-0/u)
      assert.doesNotMatch(empty.result.container.textContent, /未知错误/u)
    } finally {
      empty.dispose()
    }

    const failed = await renderBrowse({
      kind: 'unavailable',
      message: '记忆服务未运行',
    })
    try {
      await waitFor(() => {
        assert.match(failed.result.container.textContent, /记忆读取失败/u)
        assert.match(failed.result.container.textContent, /记忆服务未运行/u)
      })
      assert.doesNotMatch(failed.result.container.textContent, /未知错误/u)
    } finally {
      failed.dispose()
    }
  } finally {
    cleanup()
    dom.window.close()
  }
})
