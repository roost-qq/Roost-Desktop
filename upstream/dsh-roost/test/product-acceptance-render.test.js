import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const harnessRoot = resolve(packageRoot, '../deepseek-harness')
const harnessRequire = createRequire(resolve(harnessRoot, 'package.json'))
const React = harnessRequire(resolve(
  harnessRoot,
  'node_modules/.pnpm/react@19.3.1/node_modules/react',
))
const ReactDOMClient = harnessRequire(resolve(
  harnessRoot,
  'node_modules/.pnpm/react-dom@19.3.1_react@19.3.1/node_modules/react-dom/client.js',
))

function loadBuiltFactory(ReactImplementation = React) {
  const source = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  let registration
  const loaderWindow = {
    __ModuleLoader__: {
      load(value) {
        registration = value
      },
    },
  }
  new Function('window', source)(loaderWindow)
  assert.equal(registration?.id, 'dsh-roost')
  return registration.factory((name) => {
    assert.equal(name, 'react')
    return ReactImplementation
  })
}

function jsonResponse(status, body) {
  return {
    status,
    text: async () => JSON.stringify(body),
  }
}

function deferred() {
  let resolvePromise
  let rejectPromise
  const promise = new Promise((resolveValue, rejectValue) => {
    resolvePromise = resolveValue
    rejectPromise = rejectValue
  })
  return { promise, reject: rejectPromise, resolve: resolvePromise }
}

function slotContext() {
  const entries = []
  const cleanups = []
  const injectedOwnership = []
  const slots = {
    inject(_slot, install) {
      const disposers = []
      const take = (value) => {
        if (typeof value === 'function') disposers.push(value)
        else if (value && typeof value[Symbol.iterator] === 'function') {
          for (const item of value) take(item)
        }
      }
      take(install())
      const dispose = () => {
        for (const disposeEntry of disposers.reverse()) disposeEntry()
      }
      injectedOwnership.push(dispose)
      return dispose
    },
    register(options, component) {
      const entry = { options, component }
      entries.push(entry)
      return () => {
        const index = entries.indexOf(entry)
        if (index >= 0) entries.splice(index, 1)
      }
    },
  }
  const ctx = {
    effect(factory) {
      cleanups.push(factory())
    },
    get(name) {
      if (name === 'layout') return { selectPanel() {} }
      if (name === 'slots') return slots
      return undefined
    },
  }
  cleanups.push(() => {
    for (const dispose of injectedOwnership.reverse()) dispose()
  })
  return { cleanups, ctx, entries }
}

async function installHappyDom() {
  const { Window } = await import(pathToFileURL(resolve(
    harnessRoot,
    'node_modules/.pnpm/happy-dom@20.11.6/node_modules/happy-dom/lib/index.js',
  )).href)
  const dom = new Window({ url: 'https://roost.test/' })
  const names = [
    'window',
    'document',
    'navigator',
    'HTMLElement',
    'HTMLIFrameElement',
    'Node',
    'Element',
    'Event',
    'CustomEvent',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ]
  const previous = new Map(names.map((name) => [
    name,
    Object.getOwnPropertyDescriptor(globalThis, name),
  ]))
  const values = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    HTMLIFrameElement: dom.HTMLIFrameElement,
    Node: dom.Node,
    Element: dom.Element,
    Event: dom.Event,
    CustomEvent: dom.CustomEvent,
    MutationObserver: dom.MutationObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      enumerable: true,
      writable: true,
      value,
    })
  }
  return {
    dom,
    restore() {
      dom.close()
      for (const [name, descriptor] of previous) {
        if (descriptor === undefined) delete globalThis[name]
        else Object.defineProperty(globalThis, name, descriptor)
      }
    },
  }
}

async function flushUntil(assertion, label, attempts = 80, tick = fn => fn()) {
  let lastError
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      assertion()
      return
    } catch (error) {
      lastError = error
      await tick(() => new Promise((resolvePromise) => setTimeout(resolvePromise, 5)))
    }
  }
  throw new Error(`timed out waiting for ${label}`, { cause: lastError })
}

test('built client mounts real compact and standalone QQ registration controls', async (t) => {
  const domHarness = await installHappyDom()
  t.after(() => domHarness.restore())

  const onboarding = deferred()
  const requests = []
  const previousFetch = globalThis.fetch
  const previousDesktop = globalThis.dshDesktop
  const previousBridge = globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  delete globalThis.dshDesktop
  delete globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url)
    requests.push({ path, method: init.method || 'GET' })
    if (path === '/roost/api/setup') {
      return jsonResponse(200, {
        ok: true,
        desktopManaged: true,
        installed: true,
        running: true,
        hasCreds: false,
      })
    }
    if (path === '/roost/api/desktop/onboarding') {
      return onboarding.promise
    }
    if (path === '/roost/api/registrations') {
      return jsonResponse(200, {
        ok: true,
        current: 'qr',
        list: [{ name: 'qr', label: 'QQ 扫码登录' }],
      })
    }
    if (path === '/roost/api/account/bots') {
      return jsonResponse(200, { ok: true, bots: [] })
    }
    if (path === '/roost/api/status') {
      return jsonResponse(200, { ok: true, listening: false })
    }
    if (path === '/roost/api/config') {
      return jsonResponse(200, { ok: true, config: { enabled: false, permissions: {} } })
    }
    if (path === '/roost/api/quick') {
      return jsonResponse(200, { ok: true })
    }
    throw new Error(`unexpected acceptance render request ${init.method || 'GET'} ${path}`)
  }

  const client = loadBuiltFactory()
  const fixture = slotContext()
  let handle
  let root
  try {
    handle = client.apply(fixture.ctx)
    await handle.pendingSetup

    const homeEntry = fixture.entries.find((entry) => (
      entry.options.name === 'main'
      && entry.options.key === 'roost-product-home'
    ))
    const connectionEntry = fixture.entries.find((entry) => (
      entry.options.name === 'main'
      && entry.options.key === 'roost-product-connections'
    ))
    assert.equal(typeof homeEntry?.component, 'function')
    assert.equal(typeof connectionEntry?.component, 'function')

    handle.integration.routes.set({ section: 'connections', page: 'registration' })
    const standaloneContainer = domHarness.dom.document.createElement('div')
    domHarness.dom.document.body.appendChild(standaloneContainer)
    root = ReactDOMClient.createRoot(standaloneContainer)
    await React.act(async () => {
      root.render(React.createElement(connectionEntry.component, {
        route: { section: 'connections', page: 'registration' },
      }))
      await Promise.resolve()
    })
    await React.act(async () => {
      await flushUntil(
        () => {
          assert.match(standaloneContainer.textContent, /接入 QQ 机器人/)
          assert.match(standaloneContainer.textContent, /接入方式/)
          assert.match(standaloneContainer.textContent, /手机 QQ 扫码/)
          assert.match(standaloneContainer.textContent, /生成二维码/)
          assert.match(standaloneContainer.textContent, /无需输入个人 QQ 密码/)
          assert.doesNotMatch(standaloneContainer.textContent, /\/registrations|\/setup\/|手动填写凭证/)
          assert.ok(requests.some(item => item.path === '/roost/api/registrations'))
          assert.ok(requests.every(item => item.method === 'GET'))
        },
        'standalone QQ registration controls',
      )
    })
    assert.doesNotMatch(standaloneContainer.textContent, /暂未读取接入方式/)

    await React.act(async () => {
      root.unmount()
    })
    root = null
    standaloneContainer.remove()
    requests.length = 0
    handle.integration.routes.set({ section: 'home', page: 'wizard' })

    const container = domHarness.dom.document.createElement('div')
    domHarness.dom.document.body.appendChild(container)
    root = ReactDOMClient.createRoot(container)
    await React.act(async () => {
      root.render(React.createElement(homeEntry.component))
      await Promise.resolve()
    })

    assert.match(container.textContent, /环境确认/)
    assert.doesNotMatch(container.textContent, /生成二维码/)

    await React.act(async () => {
      onboarding.resolve(jsonResponse(200, {
        ok: true,
        revision: 'onboarding-rev-1',
        onboarding: {
          schemaVersion: 1,
          currentStep: 'qq',
          steps: {
            qq: {
              saved: true,
              skipped: false,
              check: {
                status: 'pending',
                checkedAt: 0,
                targetFingerprint: '',
              },
            },
          },
          completed: false,
          skipped: false,
          checkedAt: 0,
        },
      }))
      await Promise.resolve()
    })
    // Let React commit the account inspection before mounting the registration form.
    await flushUntil(() => {
      assert.match(container.textContent, /QQ 账号/)
      assert.match(container.textContent, /接入方式/)
      assert.match(container.textContent, /QQ 扫码登录/)
      assert.match(container.textContent, /生成二维码/)
      assert.match(container.textContent, /自动保存凭证并检查机器人是否在线/)
    }, 'QQ registration controls', 80, React.act)

    const registrations = requests.filter((request) => request.path === '/roost/api/registrations')
    assert.equal(registrations.length, 1)
    assert.equal(
      requests.filter((request) => (
        request.method === 'POST'
        && request.path === '/roost/api/setup/start'
      )).length,
      0,
    )
    assert.deepEqual(registrations[0], {
      path: '/roost/api/registrations',
      method: 'GET',
    })
    assert.doesNotMatch(container.textContent, /暂未读取接入方式/)
  } finally {
    if (root) {
      await React.act(async () => {
        root.unmount()
      })
    }
    handle?.dispose?.()
    for (const cleanup of fixture.cleanups.reverse()) cleanup?.()
    globalThis.fetch = previousFetch
    if (previousDesktop === undefined) delete globalThis.dshDesktop
    else globalThis.dshDesktop = previousDesktop
    if (previousBridge === undefined) delete globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
    else globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__ = previousBridge
  }
})

test('built client carries the model.get wire revision into the row-default write', async (t) => {
  const domHarness = await installHappyDom()
  t.after(() => domHarness.restore())

  const requests = []
  const previousFetch = globalThis.fetch
  const previousDesktop = globalThis.dshDesktop
  const previousBridge = globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  delete globalThis.dshDesktop
  delete globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__

  globalThis.fetch = async (url, init = {}) => {
    const path = String(url)
    const body = init.body ? JSON.parse(String(init.body)) : null
    requests.push({
      path,
      method: init.method || 'GET',
      body,
    })
    if (path === '/roost/api/quick') {
      if (body?.op === 'model.get') {
        return jsonResponse(200, {
          ok: true,
          chatId: '',
          kind: '',
          override: null,
          byKind: null,
          byChat: {},
          byKindAll: { c2c: {}, group: {} },
          defaultSel: null,
          effort: '',
          global: {
            provider: 'fixture-provider',
            model: 'fixture-model-a',
          },
          effective: {
            provider: 'fixture-provider',
            model: 'fixture-model-a',
          },
          revision: 'absent:config-v1',
        })
      }
      if (body?.op === 'model.list') {
        return jsonResponse(200, {
          ok: true,
          at: 100,
          cached: false,
          list: [{
            provider: 'fixture-provider',
            model: 'fixture-model-a',
            name: 'Fixture Model A',
            reasoning: { efforts: ['low', 'high'] },
          }],
        })
      }
      if (body?.op === 'model.set') {
        return jsonResponse(409, {
          ok: false,
          httpStatus: 409,
          message: 'fixture conflict after write capture',
          revision: 'absent:config-v1',
          current: {
            defaultSel: null,
            effective: {
              provider: 'fixture-provider',
              model: 'fixture-model-a',
            },
          },
        })
      }
    }
    if (path === '/roost/api/chats') {
      return jsonResponse(200, { ok: true, chats: [] })
    }
    if (path === '/roost/api/setup') {
      return jsonResponse(200, {
        ok: true,
        desktopManaged: true,
        installed: true,
        running: true,
        hasCreds: false,
      })
    }
    if (path === '/roost/api/status') {
      return jsonResponse(200, { ok: true, listening: false })
    }
    if (path === '/roost/api/config') {
      return jsonResponse(200, {
        ok: true,
        config: { enabled: true, permissions: {} },
        revision: 'absent:config-v1',
      })
    }
    throw new Error(`unexpected model acceptance request ${init.method || 'GET'} ${path}`)
  }

  const client = loadBuiltFactory()
  const fixture = slotContext()
  let handle
  let root
  const container = domHarness.dom.document.createElement('div')
  domHarness.dom.document.body.appendChild(container)
  try {
    handle = client.apply(fixture.ctx)
    await handle.pendingSetup

    const modelsEntry = fixture.entries.find((entry) => (
      entry.options.name === 'main'
      && entry.options.key === 'roost-product-models'
    ))
    assert.equal(
      typeof modelsEntry?.component,
      'function',
      `registered entries: ${JSON.stringify(fixture.entries.map((entry) => entry.options))}`,
    )
    handle.integration.routes.set({ section: 'models', page: 'selection' })

    root = ReactDOMClient.createRoot(container)
    await React.act(async () => {
      root.render(React.createElement(modelsEntry.component))
      await Promise.resolve()
    })

    let saveButton
    await React.act(async () => {
      await flushUntil(
        () => {
          saveButton = [...container.querySelectorAll('button')]
            .find((button) => button.textContent.trim() === '选作默认')
          assert.ok(saveButton, 'row-default button')
        },
        'row-default button from the built model panel',
      )
    })
    await React.act(async () => {
      saveButton.click()
      await Promise.resolve()
    })

    await React.act(async () => {
      await flushUntil(
        () => {
          assert.ok(requests.some((request) => (
            request.path === '/roost/api/quick'
            && request.body?.op === 'model.set'
          )), 'model.set request')
        },
        'model.set wire request',
      )
    })

    const modelSet = requests.find((request) => (
      request.path === '/roost/api/quick'
      && request.body?.op === 'model.set'
    ))
    assert.equal(modelSet.body.viaExt, '@panel')
    assert.equal(modelSet.body.arg.__revision, 'absent:config-v1')
    assert.deepEqual(modelSet.body.arg.default, {
      provider: 'fixture-provider',
      model: 'fixture-model-a',
    })
  } finally {
    if (root) {
      await React.act(async () => {
        root.unmount()
      })
    }
    handle?.dispose?.()
    for (const cleanup of fixture.cleanups.reverse()) cleanup?.()
    globalThis.fetch = previousFetch
    if (previousDesktop === undefined) delete globalThis.dshDesktop
    else globalThis.dshDesktop = previousDesktop
    if (previousBridge === undefined) delete globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
    else globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__ = previousBridge
  }
})
