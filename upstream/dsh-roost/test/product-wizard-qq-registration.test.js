import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

import {
  emptyWizardProgress,
  normalizeWizardProgress,
} from '../client/src/product/home-pages.js'
import { createHomePages } from '../client/src/product/home-pages.js'
import { createConnectionPanels } from '../client/src/product/connection-panels.js'
import { inspectWizardStep } from '../client/src/product/wizard-checks.js'
import { createConnectionView } from '../client/src/product/connection-view.js'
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
  within,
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
  const accountReads = [...(options.accountReads || [])]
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
      if (options.pairInspect) return response(200, options.pairInspect())
      return response(200, { ok: true, step: 'ready', self: { enabled: true, tokenSet: true } })
    }
    if (method === 'POST' && path === '/roost/pair/enable' && options.pairEnable) {
      return response(200, options.pairEnable())
    }
    if (method === 'POST' && path === '/roost/pair/test') {
      if (options.pairTest) return response(200, options.pairTest())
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
      if (body.op === 'model.ping' && options.modelPing) return options.modelPing()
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
        current: options.defaultMethod || 'qr',
        list: [
          { name: 'qr', label: '扫码注册' },
          { name: 'manual', label: '手动填 AppID / AppSecret' },
        ],
        statuses: ['pending', 'done', 'expired', 'error'],
      })
    }
    if (method === 'GET' && path === '/account/bots') {
      return response(200, accountReads.shift() || options.accounts || {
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
      if (options.qrStart) return options.qrStart()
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
      if (options.qrPoll) return options.qrPoll()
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
      if (screen.queryByText('已有账号在线')) return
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
  if (screen.queryByText('已有账号在线')) fireEvent.click(button('更换机器人凭证'))
  fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'manual' } })
  fireEvent.change(await screen.findByLabelText(/AppID/u), { target: { value: 'manual-app-id' } })
  fireEvent.change(screen.getByLabelText(/AppSecret/u), { target: { value: 'manual-app-secret' } })
}

function openRegistration(t, options = {}) {
  const rig = createWizardRig(options)
  const nav = []
  const { ConnectionPanel } = createConnectionView(React)
  const view = render(React.createElement(ConnectionPanel, {
    services: rig.services, route: { section: 'connections', page: 'registration' },
    navigate: route => nav.push(route),
  }))
  t.after(() => { view.unmount(); rig.dispose() })
  return {
    ...rig, ...view, nav,
    count: path => rig.calls.filter(([, url]) => url === path).length,
    posts: () => rig.calls.filter(([method]) => method === 'POST').map(([, path]) => path),
  }
}

const mainConfigured = (running = true) => ({
  ok: true, installed: true, running, bots: [{ id: 'main', appId: 'existing-id' }],
})
const onlineMain = appId => ({ ok: true, bots: [{ id: 'main', appId, online: true }] })
const restarted = () => jsonResponse(200, { ok: true, restarted: true })
const waitForScan = () => screen.findByRole('button', { name: '生成二维码' })
const manualRadio = () => screen.getByRole('radio', { name: /手动填写凭证/ })
const qrRadio = () => screen.getByRole('radio', { name: /手机 QQ 扫码/ })

async function enterManual() {
  fireEvent.click(await screen.findByRole('radio', { name: /手动填写凭证/ }))
  const id = screen.getByLabelText('AppID')
  const secret = screen.getByLabelText('AppSecret')
  assert.equal(id.type, 'password')
  assert.equal(secret.type, 'password')
  assert.equal(button('保存并连接').disabled, true)
  fireEvent.change(id, { target: { value: ' manual-app-id ' } })
  fireEvent.change(secret, { target: { value: ' manual-app-secret ' } })
  return { id, secret }
}

test('registration opens read-only and a configured main can proceed or cancel replacement', async t => {
  const rig = openRegistration(t, {
    setupReads: [mainConfigured(), mainConfigured()],
    accounts: onlineMain('existing-id'),
  })
  await screen.findByText('QQ 机器人已在线')
  assert.equal(screen.queryByRole('radio'), null)
  assert.match(rig.container.textContent, /主人可稍后绑定/)
  assert.equal(rig.count('/registrations'), 0)
  fireEvent.click(button('更换机器人凭证'))
  await waitForScan()
  assert.ok(screen.getByText(/将替换原凭证/))
  fireEvent.click(button('取消更换'))
  await screen.findByText('QQ 机器人已在线')
  fireEvent.click(button('前往直连与主人'))
  assert.deepEqual(rig.nav.map(route => route.page), ['pairing'])
  assert.deepEqual(rig.posts(), [])
  assert.doesNotMatch(rig.container.textContent, /existing-id|\/setup|凭证未保存/)
})

test('registration shows the actual deadline and a masked instance without bypassing quota', async t => {
  const appId = '123456789'
  const setup = { ...mainConfigured(), port: 6655, bots: [{ id: 'main', appId }] }
  const bot = { id: 'main', appId, online: false, retrying: true, nextRetryAt: Date.now() + 90000 }
  const rig = openRegistration(t, {
    setupReads: [setup, setup, setup],
    accountReads: [bot, { ...bot, quotaWaiting: true }, { ...bot, online: true }].map(item => ({ ok: true, bots: [item] })),
  })
  await screen.findByText('自动重连中')
  assert.equal(screen.getByTestId('qq-reconnect').textContent, '立即重连')
  assert.match(screen.getByTestId('qq-retry-countdown').textContent, /1 分 .* 秒后自动重试/)
  assert.match(screen.getByTestId('qq-instance').textContent, /main · 尾号 6789 · 服务端口 6655/)
  assert.doesNotMatch(rig.container.innerHTML, /123456789/)
  fireEvent.click(button('重新检查'))
  await screen.findByText('连接次数已用完')
  assert.equal(screen.queryByTestId('qq-reconnect'), null)
  assert.ok(screen.getByTestId('qq-retry-countdown'))
  fireEvent.click(button('重新检查'))
  await screen.findByText('QQ 机器人已在线')
  assert.equal(screen.queryByTestId('qq-retry-countdown'), null)
  assert.deepEqual(rig.posts(), [])
})

test('an installed but stopped service is started once on demand and a QR confirmation saves and verifies automatically', async t => {
  const rig = openRegistration(t, {
    running: false, runningAfterStartValue: true, setupBotResponse: restarted(),
    accounts: onlineMain('fixture-app-id'),
  })
  const start = await screen.findByRole('button', { name: '启动并生成二维码' })
  assert.deepEqual(rig.posts(), [])
  act(() => { start.click(); start.click() })
  await screen.findByText('等待手机确认')
  assert.doesNotMatch(rig.container.textContent, /fixture-task|pending|\/setup\//)
  assert.ok(screen.getByRole('img', { name: 'QQ 机器人接入二维码' }))
  await screen.findByText('QQ 机器人已在线', {}, { timeout: 4000 })
  assert.deepEqual(rig.posts(), ['/setup/start', '/setup/qr/start', '/setup/qr/poll', '/setup/bot'])
  assert.equal(rig.count('/account/bots'), 1)
  assert.equal(screen.queryByRole('img'), null)
  assert.doesNotMatch(rig.container.innerHTML, /fixture-app|fixture-task/)
  assert.ok(screen.getByText('凭证已保存'))
})

test('existing offline account checks are read-only and ignore unrelated online bots and contradictory states', async t => {
  const rig = openRegistration(t, {
    setupReads: [mainConfigured(), mainConfigured()],
    accountReads: [{
      ok: true, current: 'secondary',
      bots: [{ id: 'secondary', online: true }, { id: 'main', appId: 'existing-id', online: false, state: 'online' }],
    }, onlineMain('existing-id')],
  })
  await screen.findByText('机器人暂未在线')
  assert.equal(screen.queryByText('前往直连与主人'), null)
  fireEvent.click(button('重新检查'))
  await screen.findByText('QQ 机器人已在线')
  assert.deepEqual(rig.posts(), [])
})

test('a stopped service with credentials offers a single start, never a new registration by default', async t => {
  const rig = openRegistration(t, {
    setupReads: [mainConfigured(false), mainConfigured(false), mainConfigured()],
    accounts: onlineMain('existing-id'),
  })
  fireEvent.click(await screen.findByRole('button', { name: '启动并检查' }))
  await screen.findByText('QQ 机器人已在线')
  assert.deepEqual(rig.posts(), ['/setup/start'])
})

test('changing modes protects drafts and double-clicking manual submit never writes twice or accepts an old account', async t => {
  const save = deferred()
  const rig = openRegistration(t, {
    setupBotResponse: save.promise,
    accountReads: [onlineMain('old-id'), onlineMain('manual-app-id')],
  })
  await waitForScan()
  const { secret } = await enterManual()
  assert.equal(qrRadio().matches(':disabled'), true)
  assert.equal(rig.services.dirtyForms.hasDirty(), true)
  fireEvent.click(button('清空输入'))
  assert.equal(secret.value, '')
  assert.equal(rig.services.dirtyForms.hasDirty(), false)
  fireEvent.click(qrRadio())
  await enterManual()
  const submit = button('保存并连接')
  act(() => { submit.click(); submit.click() })
  await waitFor(() => assert.equal(rig.setupBotBodies.length, 1))
  assert.equal(submit.disabled, true)
  assert.deepEqual(rig.setupBotBodies[0], {
    name: 'main', appId: 'manual-app-id', appSecret: 'manual-app-secret',
  })
  await act(async () => save.resolve(restarted()))
  await screen.findByText('正在连接 QQ')
  await screen.findByText('QQ 机器人已在线', {}, { timeout: 3500 })
  assert.equal(rig.count('/account/bots'), 2)
  assert.deepEqual(rig.posts(), ['/setup/bot'])
  assert.equal(rig.services.dirtyForms.hasDirty(), false)
  assert.doesNotMatch(rig.container.innerHTML, /manual-app/)
})

test('an unconfirmed restart does not report the old account online', async t => {
  const rig = openRegistration(t, { accounts: onlineMain('manual-app-id') })
  await enterManual()
  fireEvent.click(button('保存并连接'))
  await screen.findByText('需要重启 Roost')
  assert.ok(screen.getByText('凭证已保存'))
  assert.equal(rig.count('/account/bots'), 0)
  fireEvent.click(button('前往服务启停'))
  assert.equal(rig.nav.length, 1)
  assert.equal(rig.nav[0].section, 'connections')
  assert.equal(rig.nav[0].page, 'overview')
  assert.equal(rig.nav[0].subHint, 'service')
  assert.deepEqual(rig.posts(), ['/setup/bot'])
})

test('unknown credential write blocks replay, masks diagnostics, and offers read-only confirmation', async t => {
  const rig = openRegistration(t, {
    setupBotResponse: jsonResponse(504, { ok: false, message: 'manual-app-secret' }),
    setupReads: [{ok: true, installed: true, running: true}, {
      ok: true, installed: true, running: true, bots: [{id: 'main', appId: 'manual-app-id'}],
    }],
  })
  const { secret } = await enterManual()
  fireEvent.click(button('保存并连接'))
  await screen.findByText('保存结果待确认')
  assert.equal(secret.disabled, true)
  assert.equal(secret.value.trim(), 'manual-app-secret')
  assert.equal(screen.queryByText('保存并连接'), null)
  const leave = await rig.services.dirtyForms.requestLeave({ action: 'save' })
  assert.equal(leave.kind, 'refused')
  fireEvent.click(button('核对本机配置'))
  await screen.findByText('本机已配置相同的 AppID')
  assert.doesNotMatch(rig.container.textContent, /manual-app-secret|机器人已在线/)
  assert.deepEqual(rig.posts(), ['/setup/bot'])
  fireEvent.click(button('继续编辑'))
  assert.equal(secret.disabled, false)
  assert.equal(rig.services.dirtyForms.hasDirty(), true)
})

test('an expired QR disappears and retry generates a fresh task without saving anything', async t => {
  const rig = openRegistration(t, { qrPoll: () => jsonResponse(200, { ok: true, status: 'expired' }) })
  fireEvent.click(await waitForScan())
  await screen.findByText('二维码已过期', {}, { timeout: 3000 })
  assert.equal(screen.queryByRole('img'), null)
  assert.equal(screen.queryByText('停止等待'), null)
  fireEvent.click(button('重新生成二维码'))
  await screen.findByText('等待手机确认')
  assert.equal(screen.queryByText('二维码已过期'), null)
  fireEvent.click(button('停止等待'))
  assert.deepEqual(rig.posts(), ['/setup/qr/start', '/setup/qr/poll', '/setup/qr/start'])
})

for (const stop of ['stop', 'switch', 'unmount']) {
  test('a late QR confirmation cannot write after ' + stop, async t => {
    const pending = deferred()
    const rig = openRegistration(t, { qrPoll: () => pending.promise })
    fireEvent.click(await waitForScan())
    await waitFor(() => assert.equal(rig.count('/setup/qr/poll'), 1), { timeout: 3000 })
    if (stop === 'stop') fireEvent.click(button('停止等待'))
    if (stop === 'switch') fireEvent.click(manualRadio())
    if (stop === 'unmount') rig.unmount()
    await act(async () => pending.resolve(jsonResponse(200, {
      ok: true, status: 'done', appId: 'late-id', appSecret: 'late-secret',
    })))
    assert.equal(rig.setupBotBodies.length, 0)
    assert.equal(screen.queryByRole('img'), null)
    assert.doesNotMatch(rig.container.textContent, /late-id|late-secret|fixture-task/)
  })
}

test('an unusable QR cannot leave a blank waiting screen or open an arbitrary URL', async t => {
  const rig = openRegistration(t, {
    defaultMethod: 'manual',
    qrStart: () => jsonResponse(200, {
      ok: true, taskId: 'fixture-task', qrSvg: '<svg><script>bad()</script></svg>',
      qrUrl: 'https://example.invalid/qqbot/openclaw/connect.html?task_id=fixture-task',
    }),
  })
  await screen.findByLabelText('AppID')
  fireEvent.click(qrRadio())
  fireEvent.click(await waitForScan())
  await screen.findByText('未能生成二维码')
  assert.equal(screen.queryByRole('link'), null)
  assert.equal(screen.queryByRole('img'), null)
  assert.deepEqual(rig.posts(), ['/setup/qr/start'])
  assert.doesNotMatch(rig.container.innerHTML, /example\.invalid|fixture-task|bad\(\)/)
})

test('when SVG generation fails, only the official QQ link for the current task is offered', async t => {
  const qrUrl = 'https://q.qq.com/qqbot/openclaw/connect.html?task_id=fixture-task&_wv=2'
  const rig = openRegistration(t, { qrStart: () => jsonResponse(200, { ok: true, taskId: 'fixture-task', qrUrl }) })
  fireEvent.click(await waitForScan())
  const link = await screen.findByRole('link', { name: '打开 QQ 官方接入页' })
  assert.equal(link.href, qrUrl)
  assert.match(link.rel, /noreferrer/)
  fireEvent.click(button('停止等待'))
  assert.equal(screen.queryByRole('link'), null)
  assert.deepEqual(rig.posts(), ['/setup/qr/start'])
})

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
    await screen.findByText('已就绪')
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

test('a rejected API key prevents advancing the wizard until the user changes provider or resolves it', async () => {
  const ping = deferred()
  const rig = createWizardRig({ progress: emptyWizardProgress(), modelPing: () => ping.promise })
  const result = await renderWizard(rig, { waitForRegistration: false })
  try {
    const field = () => screen.getByLabelText(/^默认模型/)
    await waitFor(() => assert.equal(field().disabled, false))
    fireEvent.change(field(), { target: { value: 'deepseek-official::deepseek-flash' } })
    fireEvent.click(button('测试连接'))
    await waitFor(() => assert.equal(button('上一步').disabled, true))
    assert.equal(field().disabled, true)
    assert.equal(button('下一步').disabled, true)
    await act(async () => ping.resolve(jsonResponse(200, { ok: false, code: 'MODEL_AUTH' })))
    await screen.findByText('身份验证失败')
    assert.match(currentStep(), /待处理/)
    assert.equal(button('下一步').disabled, true)
    assert.equal(button('暂时跳过').disabled, false)
    assert.equal(rig.progress.currentStep, 'model')
    fireEvent.change(field(), { target: { value: 'deepseek-account::deepseek-flash' } })
    await waitFor(() => assert.equal(button('下一步').disabled, false))
    assert.equal(screen.queryByText('身份验证失败'), null)
    assert.equal(rig.calls.filter(([, , body]) => body?.op === 'model.ping').length, 1)
    assert.equal(rig.calls.filter(([, , body]) => body?.op === 'model.set').length, 0)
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
    await screen.findByText('已有账号在线')
    assert.equal(screen.queryByRole('combobox'), null)
    assert.equal(rig.progress.steps.model.check.status, 'checked')
    assert.match(document.querySelector('.rpp-steps').textContent, /待测试/)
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
    await screen.findByText('已配对，待验证')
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
    await screen.findByText('自动回复已暂停')
    assert.equal(screen.queryByText('最后，发一条 QQ 消息试试'), null)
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
      await screen.findByText('已配对，待验证')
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
    await screen.findByText(/请核对 AppID 和 AppSecret/)
    await waitFor(() => assert.equal(button('暂时跳过').disabled, false))
    assert.equal(rig.saves.length, 0)
    assert.match(currentStep(), /QQ 账号/)
    fireEvent.click(button('暂时跳过'))
    fireEvent.click(button('继续编辑'))
    assert.equal(screen.getByLabelText(/AppSecret/).value, 'manual-app-secret')
    assert.equal(rig.services.dirtyForms.hasDirty(), true)
    fireEvent.click(button('暂时跳过'))
    fireEvent.click(button('放弃修改并继续'))
    await screen.findByText('已配对，待验证')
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
    await screen.findByText('已配对，待验证')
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

test('QQ card offers takeover reconnect, does not claim delivery, and waits for live readback', async () => {
  const { HomePanel } = createHomePages(React)
  const posts = []
  let online = false
  const home = render(React.createElement(HomePanel, { services: {
    desktopStatus: { read: async () => ({ qq: { configured: true, owners: 0, bots: 1,
      takenOver: !online, state: online ? 'online' : 'offline', online } }) },
    api: { get: async () => ({ chats: [] }), post: async (path, body, options) => {
      posts.push({ path, body, header: options.headers['x-roost-reconnect'] })
      online = true
      return { kind: 'ok', value: { ok: true } }
    } },
  } }))
  await screen.findByText('其他设备已接管')
  assert.equal(screen.queryByText('需用真实账号验证'), null)
  assert.equal(posts.length, 0)
  fireEvent.click(button('重新连接'))
  await screen.findByText('等待直连接通')
  assert.equal(screen.queryByText('可以接收消息'), null)
  assert.equal(screen.queryByText('重新连接'), null)
  assert.deepEqual(posts, [{ path: '/desktop/qq-reconnect', body: {}, header: '1' }])
  home.unmount()
})

test('workbench refreshes subscriptions, service, chat list and link summary, pausing while hidden', async () => {
  const { HomePanel } = createHomePages(React)
  const calls = [], nav = []
  let hidden = false, fullReads = 0, tick
  const oldTimeout = window.setTimeout
  const original = Object.getOwnPropertyDescriptor(document, 'hidden')
  const setup = { installed: true, running: true, hasCreds: true }
  const status = { roost: { state: 'online', subscribed: true, lastAt: 1 } }
  const qqHealth = { ok: true, bots: [{ id: 'main', online: true }] }
  let chat = '旧消息', failStatus = false
  const services = {
    desktopStatus: { read: async () => {
      fullReads++
      return shapeDesktopStatus({ setup, status, qqHealth })
    } },
    api: { get: async path => {
      calls.push(path)
      if (path === '/account/bots') return qqHealth
      if (path === '/status') return failStatus ? { kind: 'unavailable' } : status
      if (path === '/setup') return setup
      if (path === '/chats') return { chats: [{ title: chat }] }
      if (path === '/desktop/memory-sync') return { paired: true, online: true, role: 'phone', phonePending: 3,
        invitation: 'private-pair-code', ip: 'private-ip' }
      throw new Error('unexpected read')
    } },
  }
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  window.setTimeout = (fn, delay, ...args) => {
    if ([1500, 8000, 20000].includes(delay)) { tick = fn; return -1 }
    return oldTimeout(fn, delay, ...args)
  }
  const visible = async () => act(async () => document.dispatchEvent(new window.Event('visibilitychange')))
  const home = render(React.createElement(HomePanel, { services, navigate: target => nav.push(target) }))
  try {
    await screen.findByText('可以接收消息')
    assert.equal(screen.getByTestId('qq-reception').dataset.receptionReady, 'true')
    await screen.findByText('旧消息')
    await screen.findByText('手机接收 QQ · 3 条待同步')
    assert.doesNotMatch(home.container.innerHTML, /private-pair-code|private-ip/)
    status.roost.subscribed = false
    status.roost.lastAt++
    chat = '新消息'
    await act(async () => { await tick() })
    assert.ok(screen.getByText('等待直连接通'))
    assert.equal(screen.getByTestId('qq-reception').dataset.receptionReady, 'false')
    assert.ok(screen.getByText('新消息'))
    assert.equal(screen.queryByText('可以接收消息'), null)
    hidden = true
    await visible()
    const count = calls.length
    await act(async () => { await tick(); window.dispatchEvent(new window.Event('focus')) })
    assert.equal(calls.length, count)
    status.roost.subscribed = true
    hidden = false
    await visible()
    assert.ok(screen.getByText('可以接收消息'))
    failStatus = true
    await act(async () => { await tick() })
    assert.equal(screen.queryByText('可以接收消息'), null)
    assert.equal(screen.getByTestId('qq-reception').dataset.receptionState, 'stale')
    failStatus = false
    setup.running = false
    await act(async () => { await tick() })
    assert.ok(screen.getByText('已停止'))
    assert.equal(screen.queryByText('可以接收消息'), null)
    assert.equal(fullReads, 1)
    fireEvent.click(screen.getByText('手机联动'))
    fireEvent.click(screen.getByText('一键诊断'))
    assert.deepEqual(nav, [{ section: 'settings', page: 'overview' }, { section: 'diagnostics', page: 'sources' }])
  } finally {
    home.unmount()
    window.setTimeout = oldTimeout
    if (original) Object.defineProperty(document, 'hidden', original)
    else delete document.hidden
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
    // Rendering the online badge can precede the effect that consumes the reminder.
    await waitFor(() => assert.equal(window.localStorage.getItem(preference), owners === null ? 'pending' : 'seen'))
    assert.equal(screen.queryByText('尚未绑定主人'), null)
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
    await screen.findByText('已配对，待验证')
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

test('a saved pair or a successful ping without this subscriber never passes the wizard check', async () => {
  for (const stream of [undefined, null, {}, { ok: false, connections: 3 }]) {
    const api = {
      get: async () => ({ ok: true, step: 'ready', self: { enabled: true, tokenSet: true } }),
      post: async () => ({ ok: true, stream }),
    }
    assert.equal((await inspectWizardStep(api, 'directLink')).passed, false)
    assert.equal((await inspectWizardStep(api, 'directLink', { verify: true })).passed, false)
  }
})

test('wizard can explicitly repair a stopped local subscriber and verify once without binding an owner', async () => {
  let connected = false
  const rig = createWizardRig({
    progress: qqProgress({ currentStep: 'directLink' }),
    pairInspect: () => ({
      ok: true, step: connected ? 'ready' : 'not-subscribed',
      self: { enabled: true, tokenSet: true, subscribed: connected },
    }),
    pairTest: () => connected ? { ok: true, stream: { ok: true } } : { ok: false, message: 'private-token-error' },
    pairEnable: () => { connected = true; return { ok: true, token: 'fixture-private' } },
    setupReads: [{ ok: true, installed: true, running: true, ownerCount: 0, owners: [] }],
  })
  const result = await renderWizard(rig, { waitForRegistration: false })
  const calls = url => rig.calls.filter(([, path]) => path === url)
  try {
    await screen.findByText('本机尚未接收消息')
    assert.ok(screen.getByText('主人可选'))
    assert.ok(button('重新配对'))
    assert.equal(calls('/roost/pair/enable').length, 0)
    assert.equal(calls('/roost/pair/test').length, 0)
    fireEvent.click(button('下一步'))
    await screen.findByText(/直连自测未通过/)
    assert.equal(calls('/roost/pair/enable').length, 0)
    assert.equal(rig.progress.steps.directLink.check.status, 'failed')
    fireEvent.click(button('重新配对'))
    await screen.findByText('本机已订阅消息')
    await waitFor(() => assert.equal(button('下一步').disabled, false))
    assert.equal(screen.queryByText(/直连自测未通过/), null)
    assert.deepEqual(calls('/roost/pair/enable').map(call => call[2]), [{}])
    assert.equal(calls('/roost/pair/test').length, 1)
    fireEvent.click(button('下一步'))
    await screen.findByText('已暂停')
    assert.equal(calls('/roost/pair/test').length, 2)
    assert.equal(rig.progress.steps.directLink.check.status, 'passed')
    assert.equal(calls('/setup/owner/bind').length, 0)
    assert.doesNotMatch(JSON.stringify(rig.saves) + result.container.innerHTML, /fixture-private|private-token-error/)
  } finally { result.unmount(); rig.dispose() }
})

test('skipping the entire direct link warns on completion and offers a return to the same step', async () => {
  const rig = createWizardRig({ progress: qqProgress({ currentStep: 'directLink' }) })
  const result = await renderWizard(rig, { waitForRegistration: false })
  try {
    await screen.findByText('已配对，待验证')
    fireEvent.click(button('暂时跳过直连'))
    await screen.findByText('已暂停')
    fireEvent.click(button('确认规则并继续'))
    await screen.findByText('还没有验证直连')
    assert.ok(screen.getByText(/QQ 消息也不会进入桌面会话/))
    assert.equal(rig.progress.steps.directLink.skipped, true)
    assert.equal(screen.queryByText('最后，发一条 QQ 消息试试'), null)
    fireEvent.click(button('返回检查直连'))
    await screen.findByText('已配对，待验证')
    assert.equal(rig.calls.some(([, path]) => path.startsWith('/roost/pair/')), false)
    fireEvent.click(button('下一步'))
    await screen.findByText('已暂停')
    assert.equal(rig.progress.steps.directLink.skipped, false)
    assert.equal(rig.progress.steps.directLink.check.status, 'passed')
  } finally { result.unmount(); rig.dispose() }
})

test('standalone connection screen cannot report success from ping alone or overwrite the saved status', async () => {
  const rig = createWizardRig({ pairStreamOk: false })
  const { PairOwnerPanel } = createConnectionPanels(React)
  const result = render(React.createElement(PairOwnerPanel, { api: rig.services.api }))
  try {
    await screen.findByText('已配对，待验证')
    fireEvent.click(button('测试直连'))
    await screen.findByText(/直连自测未通过/)
    assert.ok(screen.getByText('检测：自测未通过'))
    assert.ok(screen.getByText('保存：未保存'))
    assert.equal(rig.calls.filter(([, path]) => path === '/roost/pair/test').length, 1)
    assert.equal(rig.calls.some(([, path]) => path === '/roost/pair/enable'), false)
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
        const method = compact ? screen.getByRole('combobox') : screen.getByRole('radio', { name: /手机 QQ 扫码/ })
        assert.equal(method.disabled, false)
        assert.equal(method.value, 'qr')
        if (!compact) assert.equal(method.checked, true)
      })
      assert.ok(screen.getByRole('button', { name: '生成二维码' }))
      assert.ok(screen.getByText(/自动保存凭证并检查机器人是否在线/))
      assert.doesNotMatch(result.container.textContent, /保存：未保存|检测：未检测|\/setup\/qr/)
      assert.equal(rig.calls.some(([method]) => method === 'POST'), false)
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
    fireEvent.click(screen.getByRole('button', { name: '生成二维码' }))

    await waitFor(() => {
      assert.ok(result.container.querySelector('.rpp-qr svg'))
    })
    const qr = result.container.querySelector('.rpp-qr')
    assert.doesNotMatch(qr.innerHTML, /<script|onload/iu)

    await waitFor(() => {
      assert.equal(rig.setupBotBodies.length, 1)
      assert.ok(screen.getByText('已配置'))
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

    // The registration flow releases its busy flag after the saved check
    // is rendered. Retry only when the user can actually click the button.
    const next = await waitFor(() => {
      const button = screen.getByRole('button', { name: '下一步' })
      assert.equal(button.disabled, false)
      return button
    }, { timeout: 3_000 })
    const accountReadsBefore = rig.calls.filter(
      ([methodName, path]) => methodName === 'GET' && path === '/account/bots',
    ).length
    fireEvent.click(next)
    await waitFor(() => assert.equal(rig.saves.length, 2), { timeout: 3_000 })
    const accountReadsAfter = rig.calls.filter(
      ([methodName, path]) => methodName === 'GET' && path === '/account/bots',
    ).length
    assert.ok(
      accountReadsAfter > accountReadsBefore,
      `expected an explicit account read, calls=${JSON.stringify(rig.calls)}`,
    )
    assert.ok(await screen.findByText('已配置'))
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
      assert.ok(screen.getByText('已配置'))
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
    await screen.findByText('还没有验证直连')

    rig.setRunning(true)
    await started.resolve(jsonResponse(200, { ok: true, message: 'Roost 已启动' }))
    await new Promise((resolve) => setTimeout(resolve, 80))
    assert.equal(rig.setupStartCount, 1)
    assert.ok(screen.getByText('还没有验证直连'))
    assert.equal(screen.queryByRole('combobox'), null)

    const steps = screen.getByRole('navigation', { name: '配置步骤' })
    fireEvent.click(within(steps).getByRole('button', { name: /QQ 账号/ }))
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
    await screen.findByText('还没有验证直连')
    assert.equal(rig.setupStartCount, 0)
  } finally {
    result.unmount()
    rig.dispose()
  }
})

test('QQ gate recommends reinstalling the app if the bundled service is missing after start', async () => {
  const rig = createWizardRig({
    running: false,
    setupReads: [
      { ok: true, installed: true, running: false },
      { ok: true, installed: false, running: false },
    ],
  })
  const result = await renderWizard(rig, { waitForRegistration: false })
  try {
    await screen.findByText('未找到内置服务')
    assert.ok(screen.getByText(/请重新安装 Roost Desktop/))
    assert.equal(rig.setupStartCount, 1)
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
      expected: '未找到内置服务',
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
      if (item.label === 'uninstalled') assert.ok(screen.getByText(/请重新安装 Roost Desktop/))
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
