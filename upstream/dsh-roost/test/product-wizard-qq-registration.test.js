import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

import {
  emptyWizardProgress,
  normalizeWizardProgress,
} from '../client/src/product/home-pages.js'
import { createHomePages } from '../client/src/product/home-pages.js'
import { createConnectionPanels } from '../client/src/product/connection-panels.js'
import { shapeDesktopStatus } from '../src/desktop-status.js'
import { createClientServices } from '../client/src/shared/index.js'

const harnessRequire = createRequire(
  new URL('../../deepseek-harness/package.json', import.meta.url),
)
const React = harnessRequire(
  './node_modules/.pnpm/react@19.3.1/node_modules/react/index.js',
)
const { JSDOM } = harnessRequire('jsdom')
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
} = harnessRequire('@testing-library/react')

test.after(() => {
  cleanup()
  dom.window.close()
})

function qqProgress({ currentStep = 'qq', qqSaved = false } = {}) {
  const progress = emptyWizardProgress(100)
  progress.currentStep = currentStep
  progress.steps.environment.saved = true
  progress.steps.environment.savedAt = 110
  progress.steps.model.saved = true
  progress.steps.model.savedAt = 120
  if (qqSaved) {
    progress.steps.qq.saved = true
    progress.steps.qq.savedAt = 130
  }
  return normalizeWizardProgress(progress, 130)
}

function deferred() {
  let resolvePromise
  const promise = new Promise((resolve) => {
    resolvePromise = resolve
  })
  return { promise, resolve: resolvePromise }
}

function jsonResponse(status, body) {
  return {
    status,
    async text() {
      return JSON.stringify(body)
    },
  }
}

function createWizardRig(options = {}) {
  let progress = options.progress || qqProgress()
  let revision = 'wizard-r1'
  let running = options.running ?? true
  const official = { provider: 'deepseek-official', model: 'deepseek-flash' }
  const account = { provider: 'deepseek-account', model: 'deepseek-flash' }
  let defaultSel = {}
  const progressSaves = [...(options.progressSaves || [])]
  const progressReads = [...(options.progressReads || [])]
  const setupReads = [...(options.setupReads || [])]
  const runningAfterStart = [...(options.runningAfterStart || [])]
  let setupStartCount = 0
  const calls = []
  const saves = []
  const setupBotBodies = []

  const response = jsonResponse

  const fakeFetch = async (url, init = {}) => {
    const path = String(url).replace(/^\/roost\/api/u, '')
    const method = String(init.method || 'GET').toUpperCase()
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push([method, path, body])

    if (method === 'GET' && path === '/desktop/onboarding') {
      const scripted = progressReads.shift()
      if (scripted) return scripted
      return response(200, {
        ok: true,
        onboarding: progress,
        revision,
      })
    }
    if (method === 'POST' && path === '/desktop/onboarding') {
      saves.push({ next: body, expectedRevision: revision })
      assert.equal(typeof body.__revision, 'string')
      assert.equal(body.__revision, revision)
      const scripted = progressSaves.shift()
      if (scripted) return scripted
      const { __revision: ignored, ...next } = body
      void ignored
      progress = normalizeWizardProgress(next)
      revision = `wizard-r${saves.length + 1}`
      return response(200, {
        ok: true,
        onboarding: progress,
        revision,
      })
    }
    if (method === 'GET' && path === '/setup') {
      const scripted = setupReads.shift()
      return response(200, scripted || {
        ok: true,
        installed: true,
        running,
        version: '1.2.3',
        ownerCount: 1,
        owners: ['fixture-owner'],
      })
    }
    if (method === 'GET' && path === '/roost/pair') {
      return response(200, { ok: true, step: 'ready', self: { enabled: true, tokenSet: true } })
    }
    if (method === 'POST' && path === '/roost/pair/test') {
      return response(200, { ok: true, stream: { ok: options.pairStreamOk !== false } })
    }
    if (method === 'GET' && path === '/config') {
      return response(200, { ok: true, config: { enabled: false, permissions: { tools: false } } })
    }
    if (method === 'POST' && path === '/quick') {
      if (body.op === 'model.get') {
        return response(200, {
          ok: true, revision: 'model-r1', global: account, defaultSel,
          effective: defaultSel.provider ? defaultSel : account,
          byKindAll: { c2c: {}, group: {} }, byChat: {}, effort: '',
        })
      }
      if (body.op === 'model.list') {
        return response(200, { ok: true, list: [account, official] })
      }
      if (body.op === 'model.set') {
        defaultSel = body.arg.default
        return response(200, { ok: true, default: defaultSel, revision: 'model-r2' })
      }
    }
    if (method === 'POST' && path === '/setup/start') {
      setupStartCount += 1
      if (options.startPromise) return options.startPromise
      if (runningAfterStart.length) running = runningAfterStart.shift()
      else if (options.runningAfterStartValue !== undefined) {
        running = options.runningAfterStartValue
      }
      return response(options.startStatus || 200, options.startBody || {
        ok: true,
        message: 'Roost 已启动',
      })
    }
    if (method === 'GET' && path === '/registrations') {
      return response(200, {
        ok: true,
        current: 'qr',
        list: [
          { name: 'qr', label: '扫码注册' },
          { name: 'manual', label: '手动填 AppID / AppSecret' },
        ],
        statuses: ['pending', 'done', 'expired', 'error'],
      })
    }
    if (method === 'GET' && path === '/account/bots') {
      return response(200, options.accounts || {
        ok: true,
        bots: [{
          id: 'main',
          name: 'fixture-bot',
          online: options.online === true,
          state: options.online ? 'online' : 'offline',
        }],
        current: 'main',
      })
    }
    if (method === 'POST' && path === '/setup/qr/start') {
      return response(200, {
        ok: true,
        taskId: 'fixture-task',
        qrUrl: 'https://example.invalid/qq-registration',
        qrSvg: [
          '<svg viewBox="0 0 10 10" onload="alert(1)">',
          '<script>alert(1)</script>',
          '<rect width="10" height="10"></rect>',
          '</svg>',
        ].join(''),
      })
    }
    if (method === 'POST' && path === '/setup/qr/poll') {
      assert.deepEqual(body, { taskId: 'fixture-task' })
      return response(200, {
        ok: true,
        status: 'done',
        appId: 'fixture-app-id',
        appSecret: 'fixture-app-secret',
      })
    }
    if (method === 'POST' && path === '/setup/bot') {
      setupBotBodies.push(body)
      if (options.setupBotResponse) return options.setupBotResponse
      return response(200, {
        ok: true,
        message: '机器人 main 配置好了',
        webui: 'http://127.0.0.1:18765',
        restarted: false,
      })
    }
    throw new Error(`unexpected request ${method} ${path}`)
  }

  const services = createClientServices({
    fetch: fakeFetch,
    now: () => 200,
  })

  return {
    calls,
    saves,
    services,
    setupBotBodies,
    dispose() {
      services.dispose()
    },
    get progress() {
      return progress
    },
    setRunning(value) {
      running = value
    },
    get setupStartCount() {
      return setupStartCount
    },
  }
}

async function renderWizard(rig, { waitForRegistration = true, wrapper } = {}) {
  const home = createHomePages(React)
  const result = render(React.createElement(home.WizardPanel, {
    services: rig.services,
    navigate() {},
    legacy: {},
  }), wrapper ? { wrapper } : undefined)
  if (waitForRegistration) {
    await waitFor(() => {
      const method = screen.getByRole('combobox')
      assert.equal(method.disabled, false)
      assert.equal(method.value, 'qr')
    })
  }
  return result
}

const button = name => screen.getByRole('button', { name })
const currentStep = () => screen.getByRole('button', { current: 'step' }).textContent

async function fillManualCredentials() {
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'manual' } })
  fireEvent.change(await screen.findByLabelText(/AppID/u), { target: { value: 'manual-app-id' } })
  fireEvent.change(screen.getByLabelText(/AppSecret/u), { target: { value: 'manual-app-secret' } })
}

test('first launch auto-checks installation once and Back stays on the environment review', async () => {
  const rig = createWizardRig({ progress: emptyWizardProgress(), running: false })
  const result = await renderWizard(rig, {
    waitForRegistration: false,
    wrapper: ({ children }) => React.createElement(React.StrictMode, null, children),
  })
  try {
    await waitFor(() => assert.equal(screen.getByLabelText(/^默认模型/).disabled, false))
    assert.equal(rig.progress.currentStep, 'model')
    assert.equal(rig.progress.steps.environment.saved, true)
    assert.equal(rig.progress.steps.environment.check.status, 'passed')
    assert.equal(rig.saves.length, 1)
    assert.equal(rig.calls.filter(([, path]) => path === '/setup').length, 1)
    fireEvent.click(button('上一步'))
    await screen.findByText('已安装 1.2.3')
    assert.match(currentStep(), /环境确认/)
    assert.equal(rig.progress.currentStep, 'environment')
    assert.equal(rig.saves.length, 2)
    assert.equal(rig.setupStartCount, 0)
    assert.equal(button('上一步').disabled, true)
    fireEvent.click(button('下一步'))
    await waitFor(() => assert.equal(screen.getByLabelText(/^默认模型/).disabled, false))
    assert.equal(rig.saves.length, 3)
    assert.equal(rig.setupStartCount, 0)
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('malformed initial progress or a missing revision never starts a new wizard or overwrites progress', async () => {
  const rig = createWizardRig({
    progressReads: [
      jsonResponse(200, { ok: true, revision: 'wizard-r1', onboarding: { currentStep: 'environment' } }),
      jsonResponse(200, { ok: true, onboarding: emptyWizardProgress() }),
    ],
  })
  const result = await renderWizard(rig, { waitForRegistration: false })
  try {
    for (let i = 0; i < 2; i += 1) {
      await screen.findByText(/未能读取向导进度/)
      assert.equal(button('下一步').disabled, true)
      assert.ok(rig.calls.every(([method, path]) => method === 'GET' && path === '/desktop/onboarding'))
      fireEvent.click(button('重新读取进度'))
    }
    await waitFor(() => assert.equal(screen.getByRole('combobox').value, 'qr'))
    assert.match(currentStep(), /QQ 账号/)
    assert.equal(rig.saves.length, 0)
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('an uninstalled environment stays unsaved until an explicit retry or skip', async () => {
  const rig = createWizardRig({
    progress: emptyWizardProgress(),
    setupReads: [{ ok: true, installed: false, running: false }],
  })
  const result = await renderWizard(rig, { waitForRegistration: false })
  try {
    await screen.findByText('检测未通过')
    assert.equal(rig.progress.currentStep, 'environment')
    assert.equal(rig.progress.steps.environment.saved, false)
    assert.equal(rig.progress.steps.environment.check.status, 'failed')
    assert.equal(rig.saves.length, 1)
    fireEvent.click(button('暂时跳过'))
    await waitFor(() => assert.equal(screen.getByLabelText(/^默认模型/).disabled, false))
    assert.equal(rig.progress.currentStep, 'model')
    assert.equal(rig.progress.steps.environment.skipped, true)
    assert.equal(rig.progress.steps.environment.check.status, 'pending')
    assert.equal(rig.progress.steps.environment.check.targetFingerprint, '')
    assert.equal(rig.saves.length, 2)
    assert.equal(rig.setupStartCount, 0)
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('one click per configured step saves and checks without model calls, QQ sends or permission changes', async () => {
  const bot = deferred()
  const rig = createWizardRig({
    progress: emptyWizardProgress(), online: true, setupBotResponse: bot.promise,
  })
  const result = await renderWizard(rig, { waitForRegistration: false })
  try {
    await waitFor(() => assert.equal(screen.getByLabelText(/^默认模型/).disabled, false))
    fireEvent.change(screen.getByLabelText(/^默认模型/), {
      target: { value: 'deepseek-official::deepseek-flash' },
    })
    fireEvent.click(button('下一步'))
    await waitFor(() => assert.equal(screen.getByRole('combobox').value, 'qr'))
    assert.equal(rig.progress.steps.model.check.status, 'passed')
    const modelWrites = rig.calls.filter(([, , body]) => body?.op === 'model.set')
    assert.equal(modelWrites.length, 1)
    assert.equal(modelWrites[0][2].arg.default.provider, 'deepseek-official')
    await fillManualCredentials()
    const save = button('保存凭证并继续')
    act(() => {
      save.click()
      save.click()
    })
    await waitFor(() => assert.equal(rig.setupBotBodies.length, 1))
    assert.equal(button('上一步').disabled, true)
    assert.equal(button('暂时跳过').disabled, true)
    assert.equal(rig.progress.currentStep, 'qq')
    assert.equal(rig.saves.length, 2)
    await act(async () => bot.resolve(jsonResponse(200, { ok: true })))
    await screen.findByText('已配对')
    assert.ok(screen.getByText('已绑定主人'))
    assert.equal(rig.setupBotBodies.length, 1)
    assert.equal(rig.progress.currentStep, 'directLink')
    assert.equal(rig.progress.steps.qq.saved, true)
    assert.equal(rig.progress.steps.qq.check.status, 'passed')
    assert.equal(rig.services.dirtyForms.hasDirty(), false)
    assert.equal(rig.saves.length, 3)
    assert.equal(rig.calls.some(([, path]) => path === '/roost/pair/test'), false)
    fireEvent.click(button('下一步'))
    await screen.findByText('已暂停')
    assert.equal(rig.progress.steps.directLink.check.status, 'passed')
    assert.equal(rig.saves.length, 4)
    fireEvent.click(button('确认规则并继续'))
    await screen.findByText('完成向导不等于全功能验收')
    assert.equal(rig.progress.steps.permissions.check.status, 'passed')
    assert.deepEqual(rig.saves.map(({ next }) => next.currentStep), [
      'model', 'qq', 'directLink', 'permissions', 'completion',
    ])
    assert.doesNotMatch(JSON.stringify(rig.saves), /manual-app|fixture-owner/)
    assert.deepEqual(
      rig.calls
        .filter(([method, path, body]) => method === 'POST' && path !== '/desktop/onboarding'
          && !['model.get', 'model.list'].includes(body?.op))
        .map(([, path, body]) => body?.op || path),
      ['model.set', '/setup/bot', '/roost/pair/test'],
    )
  } finally {
    result.unmount()
    rig.dispose()
  }
})

for (const [name, status, message] of [
  ['a revision conflict', 409, /向导进度已在其他窗口/],
  ['an uncertain write', 504, /保存结果待确认/],
]) {
  test('wizard does not advance or replay credentials after ' + name, async () => {
    const rig = createWizardRig({
      online: true,
      progressSaves: [jsonResponse(status, { ok: false, revision: 'wizard-r2', onboarding: qqProgress() })],
    })
    const result = await renderWizard(rig)
    try {
      await fillManualCredentials()
      fireEvent.click(button('保存凭证并继续'))
      await screen.findByText(message)
      assert.match(currentStep(), /QQ 账号/)
      assert.equal(button('下一步').disabled, true)
      assert.equal(button('暂时跳过').disabled, true)
      assert.equal(rig.saves.length, 1)
      assert.equal(rig.setupBotBodies.length, 1)
      fireEvent.click(button('重新读取进度'))
      await waitFor(() => assert.equal(button('下一步').disabled, false))
      assert.match(currentStep(), /QQ 账号/)
      assert.equal(rig.saves.length, 1)
      fireEvent.click(button('下一步'))
      await screen.findByText('已配对')
      assert.equal(rig.saves.length, 2)
      assert.equal(rig.setupBotBodies.length, 1)
    } finally {
      result.unmount()
      rig.dispose()
    }
  })
}

test('a refused credential save preserves the manual draft and guards skip', async () => {
  const rig = createWizardRig({
    online: true,
    setupBotResponse: jsonResponse(400, { ok: false, message: '机器人凭证不匹配' }),
  })
  const result = await renderWizard(rig)
  try {
    await fillManualCredentials()
    fireEvent.click(button('保存凭证并继续'))
    await screen.findByText(/机器人凭证不匹配/)
    await waitFor(() => assert.equal(button('暂时跳过').disabled, false))
    assert.equal(rig.saves.length, 0)
    assert.match(currentStep(), /QQ 账号/)
    fireEvent.click(button('暂时跳过'))
    fireEvent.click(button('继续编辑'))
    assert.equal(screen.getByLabelText(/AppSecret/).value, 'manual-app-secret')
    assert.equal(rig.services.dirtyForms.hasDirty(), true)
    fireEvent.click(button('暂时跳过'))
    fireEvent.click(button('放弃修改并继续'))
    await screen.findByText('已配对')
    assert.equal(rig.saves.length, 1)
    assert.equal(rig.progress.steps.qq.skipped, true)
    assert.equal(rig.progress.steps.qq.saved, false)
    assert.equal(rig.setupBotBodies.length, 1)
    assert.equal(rig.services.dirtyForms.hasDirty(), false)
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('QQ still checks main while owner binding is optional and a reminder appears only once', async () => {
  window.localStorage.clear()
  const setup = {
    ok: true, installed: true, running: true, ownerCount: 1, owners: ['fixture-other-owner'],
    bots: [{ id: 'secondary', ownerCount: 1 }, { id: 'main', ownerCount: 0 }],
  }
  const rig = createWizardRig({
    setupReads: [setup, setup, setup],
    accounts: {
      ok: true, current: 'secondary',
      bots: [{ id: 'secondary', online: true }, { id: 'main', online: false }],
    },
  })
  const result = await renderWizard(rig)
  try {
    fireEvent.click(button('下一步'))
    await screen.findByText(/账号尚未在线/)
    assert.equal(rig.progress.steps.qq.check.status, 'failed')
    assert.equal(rig.progress.currentStep, 'qq')
    fireEvent.click(button('暂时跳过'))
    await screen.findByText('已配对')
    assert.ok(screen.getByText('主人可选'))
    assert.equal(screen.getByText('绑定主人（可选）').parentElement.open, false)
    assert.equal(screen.queryByText('已绑定主人'), null)
    fireEvent.click(button('下一步'))
    await waitFor(() => assert.equal(rig.progress.currentStep, 'permissions'))
    assert.equal(rig.progress.steps.directLink.check.status, 'passed')
    assert.equal(rig.calls.filter(([, path]) => path === '/roost/pair/test').length, 1)
    assert.equal(rig.calls.some(([, path]) => path === '/setup/owner/bind'), false)
    result.unmount()
    const { HomePanel } = createHomePages(React)
    const status = shapeDesktopStatus({ setup, qqHealth: { ok: true, bots: [{ id: 'main', online: true }] } })
    assert.equal(status.qq.owners, 0)
    const services = {
      desktopStatus: { read: async () => status },
      api: { get: async () => ({ chats: [] }) },
    }
    const nav = []
    const home = () => render(React.createElement(HomePanel, { services, navigate: route => nav.push(route) }))
    const first = home()
    await screen.findByText('尚未绑定主人')
    fireEvent.click(button('重新检查'))
    fireEvent.click(button('去绑定'))
    assert.deepEqual(nav, [{ section: 'connections', page: 'pairing' }])
    first.unmount()
    const second = home()
    await screen.findByText('在线')
    assert.equal(screen.queryByText('尚未绑定主人'), null)
    second.unmount()
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('an unread owner state defers the reminder and a bound owner suppresses it', async () => {
  const preference = 'roost.ownerTip.v1'
  window.localStorage.setItem(preference, 'pending')
  const { HomePanel } = createHomePages(React)
  const mount = owners => render(React.createElement(HomePanel, {
    services: {
      desktopStatus: { read: async () => ({ qq: { owners, state: 'online' } }) },
      api: { get: async () => ({ chats: [] }) },
    },
  }))
  for (const owners of [null, 1, 0]) {
    const home = mount(owners)
    await screen.findByText('在线')
    assert.equal(screen.queryByText('尚未绑定主人'), null)
    assert.equal(window.localStorage.getItem(preference), owners === null ? 'pending' : 'seen')
    home.unmount()
  }
})

test('an unbound owner cannot mask a failed pairing test or silently discard an entered owner', async () => {
  const rig = createWizardRig({
    progress: qqProgress({ currentStep: 'directLink' }), pairStreamOk: false,
    setupReads: [{ ok: true, installed: true, running: true, ownersApi: true, ownerCount: 0, owners: [] }],
  })
  const result = await renderWizard(rig, { waitForRegistration: false })
  try {
    await screen.findByText('已配对')
    fireEvent.click(button('下一步'))
    await screen.findByText(/直连自测未通过/)
    assert.equal(rig.progress.currentStep, 'directLink')
    assert.equal(rig.progress.steps.directLink.check.status, 'failed')
    fireEvent.click(screen.getByText('绑定主人（可选）'))
    const input = screen.getByPlaceholderText('例如 32 位 QQ openid')
    fireEvent.change(input, { target: { value: 'bad' } })
    fireEvent.click(button('下一步'))
    await screen.findByText(/已填写主人 ID/)
    assert.equal(input.value, 'bad')
    assert.equal(rig.calls.some(([, path]) => path === '/setup/owner/bind'), false)
  } finally { result.unmount(); rig.dispose() }
})

test('RegistrationFlow controls render in both compact and full layouts', async () => {
  const connections = createConnectionPanels(React)

  for (const compact of [false, true]) {
    const rig = createWizardRig()
    const result = render(React.createElement(connections.RegistrationFlow, {
      api: rig.services.api,
      requestScope: rig.services.requestScope,
      dirtyForms: rig.services.dirtyForms,
      compact,
    }))

    try {
      await waitFor(() => {
        const method = screen.getByRole('combobox')
        assert.equal(method.disabled, false)
        assert.equal(method.value, 'qr')
      })
      assert.ok(screen.getByRole('button', { name: '开始扫码注册' }))
      const saved = screen.getByText('保存：未保存')
      const checked = screen.getByText('检测：未检测')
      assert.equal(
        saved.closest('.rpp-row'),
        checked.closest('.rpp-row'),
        `${compact ? 'compact' : 'full'} SaveCheck must render both statuses in one row`,
      )
    } finally {
      result.unmount()
      rig.dispose()
    }
  }
})

test('wizard QQ registration verifies online automatically and retries without rewriting credentials', async () => {
  const rig = createWizardRig()
  const result = await renderWizard(rig)

  try {
    fireEvent.click(screen.getByRole('button', { name: '开始扫码注册' }))

    await waitFor(() => {
      assert.ok(result.container.querySelector('.rpp-qr svg'))
    })
    const qr = result.container.querySelector('.rpp-qr')
    assert.doesNotMatch(qr.innerHTML, /<script|onload/iu)

    await waitFor(() => {
      assert.equal(rig.setupBotBodies.length, 1)
      assert.ok(screen.getByText('保存：已完成'))
    }, { timeout: 3_000 })
    assert.deepEqual(rig.setupBotBodies[0], {
      name: 'main',
      appId: 'fixture-app-id',
      appSecret: 'fixture-app-secret',
    })
    assert.equal(rig.progress.steps.qq.saved, true)
    assert.equal(rig.progress.steps.qq.check.status, 'failed')
    assert.equal(rig.progress.currentStep, 'qq')
    assert.equal(rig.saves.length, 1)
    assert.ok(rig.saves.some(({ next }) => next.steps.qq.saved === true))
    assert.ok(rig.saves.every(({ next }) => next.appSecret === undefined))
    assert.ok(screen.getByText('检测未通过'))

    const accountReadsBefore = rig.calls.filter(
      ([methodName, path]) => methodName === 'GET' && path === '/account/bots',
    ).length
    fireEvent.click(screen.getByRole('button', {
      name: '下一步',
    }))
    await waitFor(() => assert.equal(rig.saves.length, 2))
    const accountReadsAfter = rig.calls.filter(
      ([methodName, path]) => methodName === 'GET' && path === '/account/bots',
    ).length
    assert.ok(
      accountReadsAfter > accountReadsBefore,
      `expected an explicit account read, calls=${JSON.stringify(rig.calls)}`,
    )
    assert.ok(await screen.findByText('保存：已完成'))
    assert.equal(rig.progress.steps.qq.saved, true)
    assert.equal(rig.setupBotBodies.length, 1)
    assert.ok(!JSON.stringify(rig.saves).includes('fixture-app-secret'))

    const setupPostPaths = rig.calls
      .filter(([methodName, path]) =>
        methodName === 'POST' && path.startsWith('/setup/'))
      .map(([, path]) => path)
    assert.deepEqual(new Set(setupPostPaths), new Set([
      '/setup/qr/start',
      '/setup/qr/poll',
      '/setup/bot',
    ]))
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('wizard QQ step embeds manual password entry and marks the step saved only after setup/bot succeeds', async () => {
  const rig = createWizardRig()
  const result = await renderWizard(rig)

  try {
    await fillManualCredentials()
    fireEvent.click(screen.getByRole('button', {
      name: '保存凭证并继续',
    }))

    await waitFor(() => {
      assert.equal(rig.setupBotBodies.length, 1)
      assert.ok(screen.getByText('保存：已完成'))
    })
    assert.deepEqual(rig.setupBotBodies[0], {
      name: 'main',
      appId: 'manual-app-id',
      appSecret: 'manual-app-secret',
    })
    assert.equal(rig.progress.steps.qq.saved, true)
    assert.equal(rig.progress.steps.qq.check.status, 'failed')
    assert.equal(rig.saves.length, 1)
    assert.deepEqual(
      rig.calls
        .filter(([methodName, path]) =>
          methodName === 'POST' && path.startsWith('/setup/'))
        .map(([, path]) => path),
      ['/setup/bot'],
    )
    assert.ok(screen.getByText('检测未通过'))
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('QQ gate reuses an already running service without starting it again', async () => {
  const rig = createWizardRig({ running: true })
  const result = await renderWizard(rig, {
    wrapper: ({ children }) => React.createElement(React.StrictMode, null, children),
  })

  try {
    assert.equal(rig.setupStartCount, 0)
    assert.ok(screen.getByText('Roost 已运行'))
    assert.equal(rig.saves.length, 0)
    assert.equal(
      rig.calls.filter(([method, path]) => method === 'POST' && path === '/setup/start').length,
      0,
    )
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('QQ gate starts a stopped service, waits for readback, then exposes registration only', async () => {
  const started = deferred()
  const rig = createWizardRig({
    running: false,
    startPromise: started.promise,
  })
  const result = await renderWizard(rig, {
    waitForRegistration: false,
    wrapper: ({ children }) => React.createElement(React.StrictMode, null, children),
  })

  try {
    await waitFor(() => assert.equal(rig.setupStartCount, 1))
    assert.equal(rig.calls.filter(([method, path]) => method === 'GET' && path === '/setup').length, 1,
      'resuming QQ should not also run the environment step')
    assert.equal(screen.queryByRole('combobox'), null)
    assert.equal(screen.queryByText('检测账号在线（只读）'), null)
    const accountReadsWhileStarting = rig.calls.filter(([method, path]) => (
      method === 'GET' && path === '/account/bots'
    )).length
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(
      rig.calls.filter(([method, path]) => method === 'GET' && path === '/account/bots').length,
      accountReadsWhileStarting,
    )
    assert.equal(rig.saves.length, 0)

    rig.setRunning(true)
    await started.resolve(jsonResponse(200, { ok: true, message: 'Roost 已启动' }))
    await waitFor(() => {
      const method = screen.getByRole('combobox')
      assert.equal(method.disabled, false)
      assert.equal(method.value, 'qr')
    })
    assert.equal(rig.setupStartCount, 1)
    assert.ok(screen.getByText('Roost 已自动启动'))
    assert.ok(rig.calls.filter(([method, path]) => method === 'GET' && path === '/setup').length >= 2,
      'a completed start must be verified before registration becomes available')
    assert.equal(
      rig.calls.filter(([methodName, path, body]) => (
        methodName === 'POST'
        && path !== '/desktop/onboarding'
        && path !== '/setup/start'
        && !(path === '/quick' && body?.op === 'model.get')
      )).length,
      0,
    )
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('QQ gate treats a running readback as success even when start reports offline bots', async () => {
  const rig = createWizardRig({
    running: false,
    runningAfterStartValue: true,
    startBody: {
      ok: false,
      message: '面板起来了，但机器人没连上',
    },
  })
  const result = await renderWizard(rig)

  try {
    assert.equal(rig.setupStartCount, 1)
    assert.ok(screen.getByText('Roost 已运行，可以继续注册'))
    assert.match(screen.getByText(/启动结果提示/u).textContent, /机器人没连上/u)
    assert.match(screen.getByText(/启动结果提示/u).textContent, /不代表本次启动失败/u)
    assert.equal(
      rig.calls.filter(([method, path]) => method === 'POST' && path === '/setup/start').length,
      1,
    )
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('QQ gate does not retry after failure until the user explicitly retries', async () => {
  const rig = createWizardRig({
    running: false,
    runningAfterStart: [false, true],
    startBody: {
      ok: false,
      message: '首次启动未完成',
    },
  })
  const result = await renderWizard(rig, { waitForRegistration: false })

  try {
    await screen.findByText('Roost 没有确认启动', {}, { timeout: 4_000 })
    assert.equal(rig.setupStartCount, 1)
    assert.equal(screen.queryByRole('combobox'), null)
    assert.match(screen.getByText(/首次启动未完成/u).textContent, /不会直接重复启动/u)

    fireEvent.click(screen.getByRole('button', { name: '重新检查并启动' }))
    await waitFor(() => {
      const method = screen.getByRole('combobox')
      assert.equal(method.disabled, false)
      assert.equal(method.value, 'qr')
    }, { timeout: 4_000 })
    assert.equal(rig.setupStartCount, 2)
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('QQ gate rechecks after a timeout without blindly replaying the start request', async () => {
  const rig = createWizardRig({ running: false })
  let timeoutPosts = 0
  const api = Object.freeze({
    ...rig.services.api,
    post: async () => {
      timeoutPosts += 1
      return {
        kind: 'unavailable',
        message: '启动请求超时',
        code: 'timeout',
        mayHaveCommitted: true,
        retryable: false,
      }
    },
  })
  const timedRig = {
    ...rig,
    services: Object.freeze({ ...rig.services, api }),
  }
  const result = await renderWizard(timedRig, { waitForRegistration: false })

  try {
    await screen.findByText('Roost 没有确认启动', {}, { timeout: 4_000 })
    assert.equal(timeoutPosts, 1)
    assert.ok(
      rig.calls.filter(([method, path]) => method === 'GET' && path === '/setup').length >= 2,
      'timeout should trigger bounded state rechecks',
    )
    assert.match(screen.getByText(/启动请求超时/u).textContent, /不会直接重复启动/u)
    assert.ok(screen.getByRole('button', { name: '重新检查并启动' }))
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('leaving QQ discards the old start result and sharing prevents a duplicate start on return', async () => {
  const started = deferred()
  const rig = createWizardRig({
    progress: qqProgress({ qqSaved: true }),
    running: false,
    startPromise: started.promise,
  })
  const result = await renderWizard(rig, { waitForRegistration: false })

  try {
    await waitFor(() => assert.equal(rig.setupStartCount, 1))
    assert.equal(rig.calls.filter(([method, path]) => method === 'GET' && path === '/setup').length, 1)
    const accountReadsBeforeLeave = rig.calls.filter(([method, path]) => (
      method === 'GET' && path === '/account/bots'
    )).length
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(
      rig.calls.filter(([method, path]) => method === 'GET' && path === '/account/bots').length,
      accountReadsBeforeLeave,
    )

    fireEvent.click(screen.getByText('完成确认').closest('button'))
    await screen.findByText('完成向导不等于全功能验收')

    rig.setRunning(true)
    await started.resolve(jsonResponse(200, { ok: true, message: 'Roost 已启动' }))
    await new Promise((resolve) => setTimeout(resolve, 80))
    assert.equal(rig.setupStartCount, 1)
    assert.ok(screen.getByText('完成向导不等于全功能验收'))
    assert.equal(screen.queryByRole('combobox'), null)

    fireEvent.click(screen.getByRole('button', { name: /QQ 账号/ }))
    await waitFor(() => {
      const method = screen.getByRole('combobox')
      assert.equal(method.disabled, false)
      assert.equal(method.value, 'qr')
    })
    assert.equal(rig.setupStartCount, 1)
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('non-QQ wizard steps never auto-start Roost', async () => {
  const rig = createWizardRig({
    progress: qqProgress({ currentStep: 'completion' }),
    running: false,
  })
  const result = await renderWizard(rig, { waitForRegistration: false })

  try {
    await screen.findByText('完成向导不等于全功能验收')
    assert.equal(rig.setupStartCount, 0)
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('QQ gate reports unavailable, unknown and uninstalled states without starting', async () => {
  const cases = [
    {
      label: 'uninstalled',
      options: {
        running: false,
        setupReads: [
          { ok: true, installed: false, running: false },
        ],
      },
      expected: 'Roost 尚未安装',
    },
    {
      label: 'unknown',
      options: {
        running: false,
        setupReads: [
          { ok: true, installed: true },
        ],
      },
      expected: '暂时无法确认 Roost 状态',
    },
  ]

  for (const item of cases) {
    const rig = createWizardRig(item.options)
    const result = await renderWizard(rig, { waitForRegistration: false })
    try {
      await screen.findByText(item.expected)
      assert.equal(rig.setupStartCount, 0, item.label)
    } finally {
      result.unmount()
      rig.dispose()
    }
  }

  const rig = createWizardRig({ running: false })
  const services = Object.freeze({
    ...rig.services,
    api: Object.freeze({}),
  })
  const result = await renderWizard({ ...rig, services }, { waitForRegistration: false })
  try {
    await screen.findByText('暂时无法确认 Roost 状态')
    assert.equal(rig.setupStartCount, 0)
  } finally {
    result.unmount()
    rig.dispose()
  }
})
