import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

import {
  emptyWizardProgress,
  normalizeWizardProgress,
} from '../client/src/product/home-pages.js'
import { createHomePages } from '../client/src/product/home-pages.js'
import { createConnectionPanels } from '../client/src/product/connection-panels.js'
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
      })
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
      return response(200, {
        ok: true,
        bots: [{
          id: 'fixture-bot',
          name: 'fixture-bot',
          online: false,
          state: 'offline',
        }],
        current: 'fixture-bot',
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

test('wizard QQ step renders the existing QR flow, saves done credentials and keeps online detection separate', async () => {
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
    assert.equal(rig.progress.steps.qq.check.status, 'pending')
    assert.ok(rig.saves.some(({ next }) => next.steps.qq.saved === true))
    assert.ok(rig.saves.every(({ next }) => next.appSecret === undefined))
    assert.match(screen.getByText('检测：未执行').textContent, /检测：未执行/u)

    const accountReadsBefore = rig.calls.filter(
      ([methodName, path]) => methodName === 'GET' && path === '/account/bots',
    ).length
    fireEvent.click(screen.getByRole('button', {
      name: '检测账号在线（只读）',
    }))
    await screen.findByText('检测未通过')
    const accountReadsAfter = rig.calls.filter(
      ([methodName, path]) => methodName === 'GET' && path === '/account/bots',
    ).length
    assert.ok(
      accountReadsAfter > accountReadsBefore,
      `expected an explicit account read, calls=${JSON.stringify(rig.calls)}`,
    )
    assert.ok(await screen.findByText('保存：已完成'))
    assert.equal(rig.progress.steps.qq.saved, true)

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
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'manual' },
    })
    const appId = await screen.findByLabelText(/AppID/u)
    const appSecret = await screen.findByLabelText(/AppSecret/u)
    fireEvent.change(appId, {
      target: { value: 'manual-app-id' },
    })
    fireEvent.change(appSecret, {
      target: { value: 'manual-app-secret' },
    })
    fireEvent.click(screen.getByRole('button', {
      name: '保存机器人凭证',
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
    assert.equal(rig.progress.steps.qq.check.status, 'pending')
    assert.deepEqual(
      rig.calls
        .filter(([methodName, path]) =>
          methodName === 'POST' && path.startsWith('/setup/'))
        .map(([, path]) => path),
      ['/setup/bot'],
    )
    assert.match(screen.getByText('检测：未执行').textContent, /检测：未执行/u)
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
    await waitFor(() => {
      assert.ok(
        rig.calls.filter(([method, path]) => method === 'GET' && path === '/setup').length >= 2,
      )
    })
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
    await waitFor(() => {
      assert.ok(
        rig.calls.filter(([method, path]) => method === 'GET' && path === '/setup').length >= 2,
      )
    })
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

    fireEvent.click(screen.getAllByRole('listitem')[2])
    const method = await screen.findByRole('combobox')
    assert.equal(method.value, 'qr')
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
          { ok: true, installed: true, running: false },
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
          { ok: true, installed: true, running: false },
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
