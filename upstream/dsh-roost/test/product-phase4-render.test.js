import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { createLegacyClient } from '../client/src/legacy-client.js'
import { createDirtyForms } from '../client/src/shared/dirty-forms.js'
import { createPermissionPanel } from '../client/src/product/permission-panel.js'
import { createContentPanels } from '../client/src/product/content-panels.js'
import { createSettingsPanel } from '../client/src/product/settings-panel.js'

const upstream = createRequire(new URL('../../deepseek-harness/package.json', import.meta.url))
const React = upstream('./node_modules/.pnpm/react@19.3.1/node_modules/react/index.js')
const { JSDOM } = upstream('jsdom')
const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' })
Object.assign(globalThis, {
  window, document: window.document, HTMLElement: window.HTMLElement, Node: window.Node,
  localStorage: window.localStorage, getComputedStyle: window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true,
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: window.navigator })
const { act, cleanup, fireEvent, render } = upstream('@testing-library/react')
const h = React.createElement
const original = globalThis.fetch
afterEach(() => { cleanup(); globalThis.fetch = original })
const chats = [{ chatId: 'A', kind: 'group', title: '同名群' }, { chatId: 'B', kind: 'group', title: '同名群' },
  { chatId: 'friend', kind: 'c2c', title: '私聊' }]
const click = async element => {
  assert.ok(element, 'button must exist')
  await act(async () => { fireEvent.click(element) })
}
const button = text => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === text)
const flush = () => act(async () => { await Promise.resolve() })

test('appearance opens inside Settings from the tabs, catalog and index without navigation', async () => {
  const { SettingsPanel } = createSettingsPanel(React)
  const legacy = createLegacyClient(() => React)
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
  const routes = []
  const { container } = render(h(SettingsPanel, { legacy, route: { page: 'overview' }, navigate: value => routes.push(value) }))
  const tabs = container.querySelector('[aria-label="设置页内导航"]')
  const inline = () => container.querySelector('[role=tabpanel][aria-label="外观与个性化"]')
  const tab = button('外观与个性化')
  assert.equal(inline(), null)
  for (const entry of [tab, container.querySelector('[aria-label="打开外观与个性化"]'), button('个性化')]) {
    await click(entry)
    assert.equal(tabs.nextElementSibling, inline())
    assert.equal(tab.getAttribute('aria-selected'), 'true')
    assert.match(inline().textContent, /菜单顺序与显示/)
    assert.ok(button('设置概览'))
    if (entry !== tab) assert.equal(document.activeElement, inline())
    await click(button('收起'))
    assert.equal(inline(), null)
    assert.equal(document.activeElement, tab)
  }
  assert.deepEqual(routes, [])
})

test('settings puts a single search bar before navigation, with an expandable index and keyboard focus', async () => {
  const { SettingsPanel } = createSettingsPanel(React)
  const view = render(h(SettingsPanel, { route: { page: 'overview' } }))
  const search = view.getByRole('searchbox', { name: '搜索功能入口' })
  const lookup = view.getByRole('search', { name: '设置与功能' })
  const tabs = view.getByRole('tablist', { name: '设置页内导航' })
  assert.equal(lookup, view.container.querySelector('.rpp-content').firstElementChild)
  assert.equal(lookup.nextElementSibling, tabs)
  assert.equal(search.getAttribute('aria-keyshortcuts'), 'Control+k')
  const all = view.getByRole('button', { name: '全部功能入口' })
  assert.equal(all.getAttribute('aria-expanded'), 'false')
  assert.equal(view.queryByRole('button', { name: 'MCP 服务' }), null)
  await click(all)
  assert.equal(all.getAttribute('aria-expanded'), 'true')
  assert.ok(view.getByRole('button', { name: 'MCP 服务' }))
  const tab = view.getAllByRole('tab')[0]
  tab.focus()
  assert.equal(fireEvent.keyDown(tab, { key: 'k', ctrlKey: true }), false)
  assert.equal(document.activeElement, search)
  fireEvent.change(search, { target: { value: '发送前审核' } })
  assert.ok(view.getByText('1 项匹配'))
  fireEvent.keyDown(search, { key: 'K', ctrlKey: true })
  assert.equal(search.selectionStart, 0)
  assert.equal(search.selectionEnd, search.value.length)
  fireEvent.keyDown(search, { key: 'Escape' })
  assert.equal(search.value, '')
  assert.equal(view.getByRole('button', { name: '全部功能入口' }).getAttribute('aria-expanded'), 'false')
  fireEvent.change(search, { target: { value: 'no-match' } })
  await click(view.getByRole('button', { name: '清空搜索' }))
  assert.equal(document.activeElement, search)
  assert.equal(search.value, '')
})

test('settings shortcut respects input composition, other editors, dialogs and unmount', () => {
  const { SettingsPanel } = createSettingsPanel(React)
  const view = render(h(SettingsPanel, { route: { page: 'overview' } }))
  const other = document.createElement('textarea')
  document.body.append(other)
  const tab = view.getAllByRole('tab')[0]
  try {
    other.focus()
    assert.equal(fireEvent.keyDown(other, { key: 'k', ctrlKey: true }), true)
    assert.equal(document.activeElement, other)
    tab.focus()
    for (const options of [{ isComposing: true }, { altKey: true }, { shiftKey: true }]) {
      assert.equal(fireEvent.keyDown(tab, { key: 'k', ctrlKey: true, ...options }), true)
      assert.equal(document.activeElement, tab)
    }
    other.setAttribute('role', 'dialog')
    other.setAttribute('aria-modal', 'true')
    assert.equal(fireEvent.keyDown(tab, { key: 'k', ctrlKey: true }), true)
    assert.equal(document.activeElement, tab)
  } finally {
    other.remove()
    view.unmount()
  }
  assert.equal(fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true }), true)
})

test('settings search filters local capabilities, supports Escape and opens the exact destination', async () => {
  const { SettingsPanel } = createSettingsPanel(React)
  const routes = []
  const view = render(h(SettingsPanel, { route: { page: 'overview' }, navigate: value => routes.push(value) }))
  try {
    const search = view.getByRole('searchbox', { name: '搜索功能入口' })
    fireEvent.change(search, { target: { value: '发送前审核' } })
    assert.ok(view.getByText('1 项匹配'))
    await click(view.getByRole('button', { name: '发送前审核' }))
    assert.equal(routes.length, 1)
    assert.equal(routes[0].tab, 'review')
    assert.equal(routes[0].page, 'automation')
    fireEvent.change(search, { target: { value: 'no-such-item' } })
    assert.ok(view.getByText('没有匹配的入口'))
    fireEvent.keyDown(search, { key: 'Escape' })
    assert.equal(search.value, '')
    assert.equal(view.queryByText('没有匹配的入口'), null)
    const [first, second] = view.getAllByRole('tab')
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowRight' })
    assert.equal(document.activeElement, second)
    assert.equal(first.getAttribute('aria-selected'), 'true')
    fireEvent.keyDown(second, { key: 'Home' })
    assert.equal(document.activeElement, first)
    assert.equal(routes.length, 1)
  } finally { view.unmount() }
})

test('appearance deep links use the same settings layout and keep preferences after closing', async () => {
  const { SettingsPanel } = createSettingsPanel(React)
  const legacy = createLegacyClient(() => React)
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
  const { container } = render(h(SettingsPanel, { legacy, route: { page: 'appearance', tab: 'personalize' } }))
  const swatch = () => container.querySelector('.rpp-appearance .roost-swatch:not(.host)')
  assert.ok(button('设置概览'))
  assert.ok(swatch())
  await click(swatch())
  await click(button('应用'))
  assert.equal(swatch().getAttribute('aria-pressed'), 'true')
  await click(button('设置概览'))
  assert.equal(swatch(), null)
  await click(button('外观与个性化'))
  assert.equal(swatch().getAttribute('aria-pressed'), 'true')
  await click(container.querySelector('.roost-swatch.host'))
  await click(button('应用'))
})

test('embedded Roost settings use the page scroll and lock it only while a modal is open', async () => {
  const { SettingsPanel } = createSettingsPanel(React)
  const legacy = createLegacyClient(() => React)
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
  const { container } = render(h(SettingsPanel, { legacy, route: { page: 'appearance' } }))
  await flush()
  const main = container.querySelector('.rpp-main')
  const root = main.querySelector('.roost-root')
  const body = root.querySelector('.roost-scroll-body')
  assert.equal(getComputedStyle(root).maxHeight, 'none')
  assert.equal(getComputedStyle(body).overscrollBehaviorY, 'auto')
  assert.equal(getComputedStyle(main).overflow, 'auto')
  body.classList.add('is-locked')
  assert.equal(getComputedStyle(main).overflowY, 'hidden')
  body.classList.remove('is-locked')
  assert.notEqual(getComputedStyle(main).overflowY, 'hidden')
})

test('permission → persona → permission keeps B, shows current binding after conflict and retains document draft', async () => {
  const { PermissionPanel } = createPermissionPanel(React)
  const { PersonaMemoryPanel } = createContentPanels(React)
  const writes = []
  let revision = 'binding1'
  let route = { section: 'permissions', page: 'group', tab: 'groupchat', scope: { kind: 'group', id: 'B' } }
  const navigate = next => { route = next }
  const personas = {
    list: () => ({ current: 'c', bindingRevision: revision, byChat: { B: revision === 'binding1' ? 'a' : 'b' },
      personas: [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }, { id: 'c', name: '丙' }] }),
    read: id => ({ id, raw: 'original ' + id, revision: 'document3' }),
    unuse: body => {
      writes.push(body)
      revision = 'binding2'
      return { kind: 'conflict', message: '绑定已改变' }
    },
  }
  const services = { api: {
    personas,
    get(path) {
      if (path === '/chats') return { chats }
      if (path === '/personas') return personas.list()
      if (path === '/config') return { config: { group: { responseDefault: 'chat' } } }
      if (path.includes('decisions')) return { chatId: 'B', items: [] }
      if (path.includes('response-mode')) return { chatId: 'B', mode: 'chat', enabled: true, source: 'default' }
      return { enabled: false }
    },
    quick: () => ({ features: [], results: [] }),
  } }
  const view = () => h(route.section === 'permissions' ? PermissionPanel : PersonaMemoryPanel, { route, navigate, services })
  const root = render(view())
  await flush()
  await click(button('管理人设'))
  assert.equal(route.scope.id, 'B')
  root.rerender(view())
  await flush()
  assert.equal(document.querySelector('.rpp-persona-picker h2')?.textContent, '人设列表')
  assert.equal(document.querySelector('.rpp-binding h2')?.textContent, '人设绑定')
  const doc = () => document.querySelector('.rpp-persona-text')
  assert.equal(doc().value, 'original a')
  fireEvent.change(doc(), { target: { value: 'keep my draft' } })
  await click(button('刷新'))
  assert.equal(doc().value, 'keep my draft')
  await click(button('恢复跟随全局'))
  assert.deepEqual(writes, [{ chatId: 'B', bindingRevision: 'binding1' }])
  assert.match(document.querySelector('.rpp-binding').textContent, /已绑定 · 乙/)
  assert.equal(doc().value, 'keep my draft')
  await click(button('查看会话权限'))
  assert.equal(route.section, 'permissions')
  assert.deepEqual(route.scope, { kind: 'group', id: 'B' })
})

test('memory list drops delayed A → B → A responses and a failed B never exposes the old record', async () => {
  const { PersonaMemoryPanel } = createContentPanels(React)
  const pending = []
  const services = { api: {
    get: path => ({ chats, chatId: new URL(path, 'https://localhost').searchParams.get('chatId') }),
    memory: { browse: query => new Promise(resolve => pending.push({ query, resolve })) },
  } }
  const route = { section: 'persona-memory', page: 'memory', scope: { kind: 'group', id: 'A' } }
  render(h(PersonaMemoryPanel, { route, services }))
  assert.equal(document.querySelector('.rpp-grid h2')?.textContent, '浏览结果')
  const choose = async id => {
    fireEvent.change(document.querySelector('select.rpp-select'), { target: { value: id } })
    await flush()
  }
  const finish = async (index, text) => {
    await act(async () => pending[index].resolve(text
      ? { chatId: pending[index].query.chatId, total: 1, items: [{ id: text, text, kind: 'fact', scope: 'chat' }] }
      : { ok: false, message: 'read error' }))
  }
  await flush()
  await choose('B')
  await choose('A')
  assert.deepEqual(pending.map(item => item.query.chatId), ['A', 'B', 'A'])
  await finish(2, 'latest record')
  await finish(1, 'old B')
  await finish(0, 'old A')
  assert.equal(document.querySelector('.rpp-list-row-title').textContent, 'latest record')
  await click(document.querySelector('.rpp-list-row'))
  await choose('B')
  await finish(3, '')
  assert.doesNotMatch(document.body.textContent, /latest record|old A|old B/)
  assert.match(document.body.textContent, /记忆读取失败/)
})

function bundle() {
  let module
  window.__ModuleLoader__ = { load: value => { module = value } }
  new Function('window', readFileSync(new URL('../client/client.js', import.meta.url), 'utf8'))(window)
  return module.factory(() => React)
}

for (const [name, load] of [['source', () => createLegacyClient(() => React)], ['bundle', bundle]]) {
  test(name + ' advanced memory page ignores earlier visits, hides failed loads and reopens the same chat', async () => {
    const { LegacyPage } = load()
    const pending = []
    globalThis.fetch = async url => {
      const path = new URL(url, 'https://localhost')
      const id = path.searchParams.get('chatId')
      if (path.pathname.endsWith('/memory')) return new Promise(resolve => pending.push({ id, resolve }))
      if (path.pathname.endsWith('/graph')) return Response.json({ ok: true, chatId: id, entities: [] })
      if (path.pathname.endsWith('/closing')) return Response.json({ ok: true, chats: [] })
      return Response.json({ ok: false })
    }
    const view = id => h(LegacyPage, { key: id, tab: 'memory', embedded: true, memoryScope: { chatId: id } })
    const finish = async (index, text) => {
      const { id, resolve } = pending[index]
      await act(async () => resolve(Response.json(text
        ? { ok: true, chatId: id, chats, scene: chats.find(x => x.chatId === id), global: [], chat: [text] }
        : { ok: false })))
    }
    const root = render(view('A'))
    await flush()
    root.rerender(view('B'))
    await flush()
    root.rerender(view('A'))
    await flush()
    assert.deepEqual(pending.map(x => x.id), ['A', 'B', 'A'])
    await finish(2, 'latest A')
    await finish(1, 'expired B')
    await finish(0, '')
    assert.match(document.body.textContent, /latest A/)
    assert.doesNotMatch(document.body.textContent, /expired B|记忆读取失败/)
    root.rerender(view('B'))
    await flush()
    await finish(3, '')
    assert.doesNotMatch(document.body.textContent, /latest A/)
    assert.match(document.body.textContent, /记忆读取失败/)
    await click(button('重新读取'))
    assert.equal(pending[4].id, 'B')
    await finish(4, 'latest B')
    assert.match(document.body.textContent, /latest B/)
  })

  test(name + ' confirms group mode changes, guards drafts and never edits a fallback group', async () => {
    const { GroupChatTab } = load()
    const dirtyForms = createDirtyForms()
    const config = { group: { responseModes: { A: 'observe', B: 'chat' },
      overrides: { A: { windowMin: 4 }, B: { windowMin: 17 } } } }
    const requests = [], saves = []
    let revision = 1, conflict = false
    globalThis.fetch = async (url, init) => {
      if (init.method !== 'POST') return Response.json({ ok: true })
      assert.ok(url.endsWith('/group/response-mode'))
      const data = JSON.parse(init.body)
      requests.push(data)
      const response = { chatId: data.chatId, revision: String(++revision), ok: !conflict,
        mode: conflict ? 'observe' : data.mode || 'chat', override: conflict ? 'observe' : data.mode || '' }
      if (!conflict) {
        if (data.restore) delete config.group.responseModes[data.chatId]
        else config.group.responseModes[data.chatId] = data.mode
      }
      return Response.json(response, { status: conflict ? 409 : 200 })
    }
    const view = chatId => h(GroupChatTab, { key: chatId, config, chats, configRev: String(revision),
      groupScope: { chatId, dirtyForms, onSaved: () => saves.push('refreshed') },
      saveAll: async value => { saves.push(value); return { ok: true } },
      refreshConfig: async () => {}, toast() {} })
    const root = render(view(''))
    await flush()
    for (const id of ['', 'friend', 'guild:1', 'unknown']) {
      root.rerender(view(id))
      assert.equal(button('保存这个群的例外'), undefined)
    }
    const change = (before, after) => {
      const field = [...document.querySelectorAll('input.roost-g-num')].find(el => el.defaultValue === before)
      assert.ok(field)
      fireEvent.input(field, { target: { value: after } })
      fireEvent.blur(field)
    }
    root.rerender(view('A'))
    await flush()
    const numbers = [...document.querySelectorAll('.roost-g-row input[type="number"]')]
    assert.ok(numbers.length > 0)
    for (const row of new Set(numbers.map(input => input.closest('.roost-g-row')))) {
      const labels = [...row.querySelectorAll('input[type="number"]')].map(input => input.getAttribute('aria-label'))
      assert.ok(labels.every(label => label?.trim()))
      assert.equal(new Set(labels).size, labels.length)
      if (labels.length === 1) assert.equal(labels[0], row.querySelector('.roost-g-label b').textContent)
    }
    change('4', '8')
    assert.equal(dirtyForms.list().length, 1)
    await click(button('放弃未保存的修改'))
    assert.equal(dirtyForms.list().length, 0)
    assert.equal(saves.length, 0)
    assert.ok([...document.querySelectorAll('input.roost-g-num')].some(el => el.value === '4'))
    root.rerender(view('B'))
    await flush()
    change('17', '23')
    await click(button('保存这个群的例外'))
    assert.deepEqual(saves[0].group.overrides, { A: { windowMin: 4 }, B: { windowMin: 23 } })
    assert.deepEqual(saves[0].group.responseModes, { A: 'observe', B: 'chat' })
    const mode = () => document.querySelector('.roost-g-modes button:last-child')
    await click(mode())
    assert.match(document.querySelector('.cap-modal-c').textContent, /同名群.*B/)
    await click(document.querySelector('.cap-modal-s .roost-btn'))
    assert.equal(requests.length, 0)
    await click(mode())
    conflict = true
    await click(button('确认保存'))
    assert.match(document.querySelector('.cap-modal-c').textContent, /最新模式为只旁听.*不接话/)
    conflict = false
    await click(button('确认保存'))
    assert.deepEqual(requests[1], { chatId: 'B', mode: 'off', __revision: '2' })
    assert.deepEqual(config.group.responseModes, { A: 'observe', B: 'off' })
    root.rerender(view('B'))
    await click(button('响应模式恢复默认'))
    await click(button('确认保存'))
    assert.deepEqual(requests[2], { chatId: 'B', restore: true, __revision: '3' })
    assert.deepEqual(config.group.responseModes, { A: 'observe' })
    assert.equal(saves.at(-1), 'refreshed')
  })

  test(name + ' advanced memory draft and in-flight save guard keep writes on the selected chat', async () => {
    const { MemoryTab } = load()
    const dirtyForms = createDirtyForms()
    const posted = []
    let release
    globalThis.fetch = async (url, options) => {
      assert.ok(url.endsWith('/memory/add'))
      posted.push(JSON.parse(options.body))
      return new Promise(resolve => { release = () => resolve(Response.json({ ok: true })) })
    }
    const memoryLocked = { current: false }
    const root = render(h(MemoryTab, {
      mem: { chatId: 'B', chats, scene: chats[1], global: [], chat: [], graph: {} },
      memoryScope: { dirtyForms }, memoryLocked, reload: assert.fail, toast: assert.fail,
      quick: async () => ({}), saveCfg: async () => ({}),
    }))
    const input = document.querySelector('input[placeholder^="手动记一条"]')
    const scope = input.parentElement.querySelector('button')
    await click(scope)
    const option = [...document.querySelectorAll('[role="option"],button')].find(el => el.textContent === '本会话')
    await click(option)
    fireEvent.change(input, { target: { value: 'only B' } })
    assert.ok(memoryLocked.current)
    assert.equal(dirtyForms.list().length, 1)
    await click(button('记下'))
    assert.equal((await dirtyForms.requestLeave({ action: 'discard' })).kind, 'refused')
    assert.deepEqual(posted, [{ fact: 'only B', scope: 'chat', chatId: 'B' }])
    root.unmount()
    await act(async () => release())
    assert.deepEqual(dirtyForms.list(), [])
  })
}
