import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { afterEach, test } from 'node:test'

import { inspectWizardStep } from '../client/src/product/wizard-checks.js'
import { createModelPanel } from '../client/src/product/model-panel.js'
import { createClientServices } from '../client/src/shared/index.js'

const upstreamRequire = createRequire(new URL('../../deepseek-harness/package.json', import.meta.url))
const React = upstreamRequire('./node_modules/.pnpm/react@19.3.1/node_modules/react/index.js')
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
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator })
const { act, cleanup, fireEvent, render, screen, waitFor } = upstreamRequire('@testing-library/react')
const { ModelSelectionPanel } = createModelPanel(React)
afterEach(cleanup)

const account = { provider: 'deepseek-account', model: 'deepseek-flash' }
const official = { provider: 'deepseek-official', model: 'deepseek-flash' }
const officialKey = 'deepseek-official::deepseek-flash'
const accountKey = 'deepseek-account::deepseek-flash'
const modelField = () => screen.getByLabelText(/^默认模型/)
const effortField = () => screen.getByLabelText(/^思考强度/)
const testButton = () => screen.getByRole('button', { name: '测试连接' })

// Exercise the real client wire adapter without a provider, API key, or network.
function fixture({ compact = true, initial = {}, getFailure = false, global = account, wizardModel } = {}) {
  const listeners = new Set()
  const requestedTests = []
  const state = {
    credentialSaved: false,
    defaultSel: initial,
    revision: 'rev-1',
    wizardModel,
    results: [],
    rejected: false,
    getFailure,
    mode: 'ok',
    calls: [],
    opened: [],
  }
  const json = (body, status = 200) => ({ status, text: async () => JSON.stringify(body) })
  const service = createClientServices({
    navigationAdapters: {
      openDshModelSettings(section) {
        state.opened.push(section)
        return true
      },
      subscribeSettingsClosed(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    fetch: async (url, options) => {
      if (url === '/roost/api/chats') {
        state.calls.push({ op: 'chats' })
        return json({ ok: true, chats: [] })
      }
      const body = JSON.parse(options.body)
      state.calls.push(body)
      assert.equal(url, '/roost/api/quick')
      assert.equal(body.viaExt, '@panel')
      if (body.op === 'model.get') {
        if (state.getFailure) return json({ ok: false, message: '无法读取设置' }, 503)
        return json({
          ok: true, revision: state.revision, kind: '', defaultSel: state.defaultSel, wizardModel: state.wizardModel,
          global, effective: state.defaultSel.provider ? state.defaultSel : global,
          routeCredentials: { 'deepseek-official': state.credentialSaved ? 'configured' : 'missing', 'deepseek-account': 'configured' },
          byKindAll: { c2c: {}, group: {} }, byChat: {}, effort: '',
        })
      }
      if (body.op === 'model.list') {
        const list = [{ ...account, name: 'DeepSeek Flash', reasoning: null }]
        if (body.arg.refresh && state.credentialSaved) {
          list.push({ ...official, name: 'DeepSeek Flash', reasoning: { efforts: ['low', 'high'] } })
        }
        return json({ ok: true, list, at: state.calls.length, cached: !body.arg.refresh })
      }
      if (body.op === 'model.ping') {
        const index = state.calls.filter(call => call.op === 'model.ping').length - 1
        const reply = requestedTests[index]
        assert.ok(reply, 'model tests require an explicit click')
        return json(reply)
      }
      if (body.op === 'model.set') {
        if (state.mode === 'conflict') return json({ ok: false, message: '另一处更新' }, 409)
        if (state.mode === 'uncertain') return json({ ok: false, message: '写入结果未知' }, 503)
        if (state.mode === 'missing-readback') state.getFailure = true
        if (state.mode !== 'changed') state.defaultSel = body.arg.default.off ? {} : body.arg.default
        state.revision = 'rev-after-save'
        return json({ ok: true, default: state.defaultSel, revision: state.revision })
      }
      return json({ ok: false, message: 'unexpected request' }, 400)
    },
  })
  const wizardSaveRef = { current: null }
  const view = render(React.createElement(ModelSelectionPanel, {
    api: service.api,
    services: { ...service, desktopStatus: null },
    requestScope: service.requestScope,
    compact,
    wizardSaveRef,
    onModelTestResult: result => state.results.push(result),
    onRejectionChange: rejected => { state.rejected = rejected },
  }))
  return {
    state,
    wizardSaveRef,
    view,
    listeners,
    calls: op => state.calls.filter(call => call.op === op),
    async testConnection(reply, button = testButton()) {
      assert.equal(button.disabled, false)
      requestedTests.push(reply)
      await act(async () => { fireEvent.click(button) })
      assert.equal(state.calls.filter(call => call.op === 'model.ping').length, requestedTests.length)
    },
    async closeSettings() {
      state.credentialSaved = true
      await act(async () => {
        for (const listener of listeners) listener()
      })
    },
    async save() {
      let result
      await act(async () => {
        const pending = wizardSaveRef.current()
        assert.equal(wizardSaveRef.current(), pending, 'double-clicks share a single write')
        result = await pending
      })
      return result
    },
    dispose() {
      view.unmount()
      service.dispose()
      assert.equal(listeners.size, 0)
      assert.equal(wizardSaveRef.current, null)
      const pings = state.calls.filter(call => call.op === 'model.ping')
      assert.equal(pings.length, requestedTests.length, 'no automatic tests or retries')
    },
  }
}

test('wizard restores a failed connection, allows a key change and leaves the new configuration untested', async () => {
  const rig = fixture({ initial: account, wizardModel: { revision: 'a', test: 'failed' } })
  try {
    await screen.findByText('上次连接测试失败')
    assert.equal(rig.state.rejected, true)
    assert.equal((await rig.save()).ok, false)
    assert.deepEqual(rig.state.results, [])
    await rig.closeSettings()
    assert.equal((await rig.save()).ok, false)
    rig.state.wizardModel = { revision: 'b', test: 'untested' }
    await rig.closeSettings()
    assert.equal(screen.queryByText('上次连接测试失败'), null)
    assert.ok(screen.getByText(/待测试，可以先保存/))
    assert.equal(rig.state.rejected, false)
    assert.deepEqual(await rig.save(), { ok: true })
    assert.equal(rig.calls('model.ping').length, 0)
    assert.equal(rig.calls('model.set').length, 0)
  } finally {
    rig.dispose()
  }
})

test('a legacy ping with empty text cannot validate the wizard or cause a second billable call', async () => {
  const rig = fixture({ initial: account, wizardModel: { revision: 'a', test: 'passed' } })
  try {
    await screen.findByText('连接测试已通过')
    await act(async () => {})
    await rig.testConnection({ ok: true, text: '   ' })
    await screen.findByText('未收到有效回复')
    assert.equal(rig.state.rejected, true)
    assert.equal((await rig.save()).ok, false)
    assert.equal(rig.calls('model.ping').length, 1)
    assert.deepEqual(rig.state.results, [{ ...account, status: 'failed' }])
  } finally {
    rig.dispose()
  }
})

test('an explicit non-auth failure overrides a prior pass until a successful retest', async () => {
  const rig = fixture({ initial: account, wizardModel: { revision: 'a', test: 'passed' } })
  try {
    await screen.findByText('连接测试已通过')
    // Flush the initial selection effect before issuing a new, user-owned ping.
    await act(async () => {})
    await rig.testConnection({ ok: false, code: 'MODEL_QUOTA', message: 'fixture-private' })
    await screen.findByText('模型额度不足')
    assert.equal(rig.state.rejected, true)
    assert.equal((await rig.save()).ok, false)
    assert.deepEqual(rig.state.results, [{ ...account, status: 'failed' }])
    await rig.testConnection({ ok: true })
    assert.equal(rig.state.rejected, false)
    assert.deepEqual(rig.state.results, [{ ...account, status: 'failed' }, { ...account, status: 'passed' }])
    assert.deepEqual(await rig.save(), { ok: true })
    rig.state.wizardModel = { revision: 'b', test: 'untested' }
    await rig.closeSettings()
    assert.doesNotMatch(rig.view.container.textContent, /连接成功|连接测试已通过|fixture-private/)
  } finally {
    rig.dispose()
  }
})

test('a failed API test never blocks selecting the independently configured account route', async () => {
  const rig = fixture({ initial: official, wizardModel: { revision: 'api', test: 'failed' } })
  try {
    await screen.findByText('请先配置模型凭据')
    await rig.closeSettings()
    await screen.findByText('上次连接测试失败')
    fireEvent.change(modelField(), { target: { value: accountKey } })
    assert.equal(rig.state.rejected, false)
    assert.equal(screen.queryByText('上次连接测试失败'), null)
    rig.state.wizardModel = { revision: 'login', test: 'untested' }
    assert.deepEqual(await rig.save(), { ok: true })
    assert.equal(rig.state.defaultSel.provider, account.provider)
    assert.equal(rig.calls('model.ping').length, 0)
  } finally {
    rig.dispose()
  }
})

test('standalone catalog row tests report the clicked model and never overwrite another route', async () => {
  const rig = fixture({ compact: false, initial: account, wizardModel: { revision: 'a', test: 'passed' } })
  try {
    await screen.findByText('生效模型已通过测试')
    await rig.closeSettings()
    const rows = screen.getAllByRole('button', { name: '连通测试（可能计费）' })
    await rig.testConnection({ ok: false, code: 'MODEL_RATE_LIMIT' }, rows[1])
    assert.deepEqual(rig.state.results, [{ ...official, status: 'failed' }])
    assert.ok(screen.getByText('生效模型已通过测试'))
    assert.equal(rig.state.rejected, false)
    fireEvent.change(modelField(), { target: { value: officialKey } })
    assert.equal(rig.state.rejected, true)
  } finally {
    rig.dispose()
  }
})

test('wizard catches inherited official API without a key before writing or testing', async () => {
  const rig = fixture({ global: official })
  try {
    await screen.findByText('请先配置模型凭据')
    assert.match((await rig.save()).message, /官方 API 缺少 API Key/)
    assert.equal(rig.calls('model.set').length, 0)
    assert.equal(testButton().disabled, true)
    fireEvent.change(modelField(), { target: { value: accountKey } })
    assert.equal(screen.queryByText('请先配置模型凭据'), null)
    assert.deepEqual(await rig.save(), { ok: true })
    assert.equal(rig.state.defaultSel.provider, account.provider)
  } finally {
    rig.dispose()
  }
})

test('wizard notices a new credential without rewriting the inherited model', async () => {
  const rig = fixture({ global: official })
  try {
    await screen.findByText('请先配置模型凭据')
    await rig.closeSettings()
    assert.equal(screen.queryByText('请先配置模型凭据'), null)
    assert.deepEqual(await rig.save(), { ok: true })
    assert.equal(rig.calls('model.set').length, 0)
  } finally {
    rig.dispose()
  }
})

test('wizard classifies legacy API key failures, keeps the rejection across effort changes, and allows account selection', async () => {
  const rig = fixture()
  const requestId = '1a325bea-8042-4a69-a3e7-52e365b1055a'
  try {
    await waitFor(() => assert.equal(modelField().disabled, false))
    await rig.closeSettings()
    fireEvent.change(modelField(), { target: { value: officialKey } })
    assert.ok(screen.getByText('已检测到密钥'))
    assert.equal(rig.calls('model.ping').length, 0)
    await rig.testConnection({
      ok: false,
      message: 'Authentication Fails, Your api key: fixture-private is invalid (request_id: ' + requestId + ')',
    })
    assert.deepEqual(rig.calls('model.ping')[0].arg, official)
    assert.ok(screen.getByText('身份验证失败'))
    assert.ok(screen.getByText(/DeepSeek 官方 API 拒绝了当前密钥/))
    assert.ok(screen.getByText('请求编号 ' + requestId))
    assert.doesNotMatch(rig.view.container.innerHTML, /fixture-private|Authentication Fails|is invalid|\[redacted\]/i)
    assert.equal((await rig.save()).ok, false)
    fireEvent.change(effortField(), { target: { value: 'high' } })
    assert.equal(effortField().value, 'high')
    assert.ok(screen.getByText('身份验证失败'))
    assert.match((await rig.save()).message, /供应商验证失败/)
    assert.equal(rig.calls('model.set').length, 0)
    assert.equal(rig.calls('model.ping').length, 1)
    fireEvent.change(modelField(), { target: { value: accountKey } })
    assert.equal(screen.queryByText('身份验证失败'), null)
    assert.deepEqual(await rig.save(), { ok: true })
    assert.deepEqual(rig.calls('model.set').map(call => call.arg.default), [account])
    assert.equal(rig.calls('model.ping').length, 1)
  } finally {
    rig.dispose()
  }
})

test('wizard refreshes credentials after MODEL_AUTH without billing until the user explicitly retests', async () => {
  const rig = fixture()
  const requestId = '2d63ec36-a910-4cff-b242-4e5111d3e945'
  try {
    await waitFor(() => assert.equal(modelField().disabled, false))
    await rig.closeSettings()
    fireEvent.change(modelField(), { target: { value: officialKey } })
    await rig.testConnection({
      ok: false, code: 'MODEL_AUTH', requestId, message: 'Untrusted provider detail fixture-private',
    })
    assert.ok(screen.getByText(/DeepSeek 官方 API 拒绝了当前密钥/))
    assert.ok(screen.getByText('请求编号 ' + requestId))
    assert.doesNotMatch(rig.view.container.innerHTML, /Untrusted provider|fixture-private/)
    assert.equal((await rig.save()).ok, false)
    fireEvent.click(screen.getByRole('button', { name: '更新供应商凭据' }))
    assert.deepEqual(rig.state.opened, ['models'])
    await rig.closeSettings()
    assert.deepEqual(rig.calls('model.list').map(call => call.arg.refresh), [false, true, true])
    assert.equal(rig.calls('model.get').length, 3)
    assert.equal(modelField().value, officialKey)
    assert.equal(screen.queryByText('身份验证失败'), null)
    assert.ok(screen.getByText('上次验证未通过'))
    assert.equal((await rig.save()).ok, false, 'closing settings is not a successful authentication')
    assert.equal(screen.queryByText(/连接成功/), null)
    assert.equal(rig.calls('model.ping').length, 1)
    assert.equal(rig.calls('model.set').length, 0)
    await rig.testConnection({ ok: true, ms: 42, text: 'untrusted-model-output' })
    assert.ok(screen.getByText(/连接成功.*42 ms/))
    assert.doesNotMatch(rig.view.container.innerHTML, /untrusted-model-output|身份验证失败|请求编号/)
    assert.deepEqual(await rig.save(), { ok: true })
    assert.deepEqual(rig.calls('model.set').map(call => call.arg.default), [official])
    assert.deepEqual(rig.calls('model.ping').map(call => call.arg), [official, official])
  } finally {
    rig.dispose()
  }
})

test('wizard requests a new login for account authentication and hides unsafe request identifiers', async () => {
  const rig = fixture({ initial: account })
  try {
    await waitFor(() => assert.equal(modelField().value, accountKey))
    await rig.testConnection({
      ok: false, code: 'MODEL_AUTH', requestId: 'fixture-private', message: 'Authentication Fails',
    })
    assert.deepEqual(rig.calls('model.ping')[0].arg, account)
    assert.ok(screen.getByText(/DeepSeek 账号验证失败。请重新登录/))
    assert.doesNotMatch(rig.view.container.innerHTML, /更新 API Key|拒绝了当前密钥|Authentication Fails|fixture-private|请求编号/)
    assert.equal((await rig.save()).ok, false, 'an unchanged but rejected account cannot advance')
    assert.equal(rig.calls('model.set').length, 0)
    assert.equal(rig.calls('model.ping').length, 1)
  } finally {
    rig.dispose()
  }
})

test('wizard readback independently checks the effective route and tolerates older hosts', async () => {
  const check = (effective, routeCredentials) => inspectWizardStep({
    models: { get: async () => ({ kind: 'ok', value: { effective, routeCredentials } }) },
  }, 'model')
  const states = { 'deepseek-official': 'missing', 'deepseek-account': 'configured' }
  const blocked = await check(official, states)
  assert.equal(blocked.passed, false)
  assert.match(blocked.message, /API Key/)
  assert.equal((await check(account, states)).passed, true)
  assert.equal((await check(official, undefined)).passed, true)
  assert.equal((await check(official, { 'deepseek-official': 'unknown' })).passed, true)
  assert.equal((await check(account, { 'deepseek-account': 'missing' })).passed, false)
  assert.equal((await check({ provider: 'custom', model: 'third-party' }, states)).passed, true)
})

test('wizard refreshes the official API after same-window settings, then saves and verifies once', async () => {
  const rig = fixture()
  try {
    assert.equal((await rig.wizardSaveRef.current()).ok, false, 'loading is not a saved step')
    await waitFor(() => assert.equal(modelField().disabled, false))
    assert.equal(screen.queryByRole('button', { name: '保存默认模型与思考强度' }), null)
    assert.equal(screen.queryByLabelText(/私聊模型/), null)
    assert.equal([...modelField().options].some(o => o.value === officialKey), false)
    fireEvent.click(screen.getByRole('button', { name: '打开供应商与凭据设置' }))
    assert.deepEqual(rig.state.opened, ['models'])
    assert.equal(rig.listeners.size, 1)
    await rig.closeSettings()
    assert.deepEqual(rig.calls('model.list').map(call => call.arg.refresh), [false, true])
    assert.equal(rig.calls('model.get').length, 2)
    const option = value => [...modelField().options].find(o => o.value === value)
    assert.match(option(officialKey).textContent, /DeepSeek 官方 API/)
    assert.match(option(accountKey).textContent, /DeepSeek 账号/)
    fireEvent.change(modelField(), { target: { value: officialKey } })
    fireEvent.change(effortField(), { target: { value: 'high' } })
    rig.state.revision = 'rev-after-provider-change'
    await rig.closeSettings()
    assert.equal(modelField().value, officialKey)
    assert.equal(effortField().value, 'high')
    assert.equal(rig.calls('model.set').length, 0)
    assert.deepEqual(await rig.save(), { ok: true })
    assert.equal(rig.calls('model.set').length, 1)
    assert.deepEqual(rig.calls('model.set')[0].arg, {
      default: { ...official, reasoningEffort: 'high' },
      __revision: 'rev-after-provider-change',
    })
    assert.equal(rig.state.calls.at(-1).op, 'model.get')
    assert.equal(rig.calls('chats').length, 0)
    assert.deepEqual(await rig.save(), { ok: true })
    assert.equal(rig.calls('model.set').length, 1, 'unchanged selection stays read-only')
  } finally {
    rig.dispose()
  }
})

test('standalone reloads bypass catalog cache and only replace clean defaults', async () => {
  const rig = fixture({ compact: false, initial: { ...account, reasoningEffort: 'high' } })
  try {
    await waitFor(() => assert.equal(modelField().value, accountKey))
    assert.equal(rig.view.container.querySelectorAll('.rpp-stack > .rpp-section').length, 5)
    rig.state.credentialSaved = true
    rig.state.defaultSel = official
    fireEvent.click(screen.getByRole('button', { name: '重新读取目录' }))
    await waitFor(() => assert.equal(modelField().value, officialKey))
    assert.equal(effortField().value, '')
    assert.equal(rig.calls('model.list').at(-1).arg.refresh, true)
    fireEvent.change(modelField(), { target: { value: accountKey } })
    fireEvent.click(screen.getByRole('button', { name: '重新读取' }))
    await waitFor(() => assert.equal(rig.calls('model.list').length, 3))
    assert.equal(rig.calls('model.list').at(-1).arg.refresh, true)
    assert.equal(modelField().value, accountKey)
    assert.equal(rig.calls('model.set').length, 0)
  } finally {
    rig.dispose()
  }
})

for (const mode of ['conflict', 'uncertain', 'changed', 'missing-readback']) {
  test(`wizard blocks forward navigation and duplicate submissions after ${mode}`, async () => {
    const rig = fixture()
    try {
      await waitFor(() => assert.equal(modelField().disabled, false))
      await rig.closeSettings()
      fireEvent.change(modelField(), { target: { value: officialKey } })
      rig.state.mode = mode
      const result = await rig.save()
      assert.equal(result.ok, false)
      assert.match(result.message, /重新读取/)
      assert.equal(modelField().value, officialKey)
      assert.equal((await rig.save()).ok, false)
      assert.equal(rig.calls('model.set').length, 1)
      rig.state.mode = 'ok'
      rig.state.getFailure = false
      fireEvent.click(screen.getByRole('button', { name: '重新读取目录' }))
      // Avoid serializing the entire React tree on each pending waitFor retry.
      await waitFor(() => assert.ok(!screen.queryByText('模型设置需要处理')))
      assert.equal(rig.calls('model.set').length, 1, 'reload never replays a save')
      assert.equal((await rig.save()).ok, true)
      assert.equal(rig.calls('model.set').length, mode === 'missing-readback' ? 1 : 2)
    } finally {
      rig.dispose()
    }
  })
}

test('wizard refuses failed model.get and missing revision even with a visible catalog', async () => {
  const rig = fixture({ getFailure: true })
  try {
    await screen.findByText('模型设置读取失败')
    assert.equal((await rig.save()).ok, false)
    rig.state.getFailure = false
    rig.state.revision = ''
    await rig.closeSettings()
    assert.equal((await rig.save()).ok, false)
    assert.equal(rig.calls('model.set').length, 0)
  } finally {
    rig.dispose()
  }
})
