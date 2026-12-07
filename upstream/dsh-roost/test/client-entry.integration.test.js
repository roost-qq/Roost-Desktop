import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const PRODUCT_PANEL_IDS = [
  'roost-product-home',
  'roost-product-sessions',
  'roost-product-connections',
  'roost-product-models',
  'roost-product-plugins',
  'roost-product-persona-memory',
  'roost-product-permissions',
  'roost-product-settings',
  'roost-product-diagnostics',
]

function response(body, status = 200) {
  return {
    status,
    text: async () => JSON.stringify(body),
  }
}

function loadBuiltClient() {
  const source = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  let registered
  const React = new Proxy({
    Component: class Component {},
    Fragment: {},
    createElement: () => null,
    useCallback: (callback) => callback,
    useContext: (context) => context,
    useEffect: () => {},
    useId: () => 'roost-test',
    useMemo: (factory) => factory(),
    useReducer: (reducer, initial) => [
      typeof initial === 'function' ? initial() : initial,
      () => {},
    ],
    useRef: (value) => ({ current: value }),
    useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
  }, {
    get(target, property) {
      if (Object.hasOwn(target, property)) return target[property]
      return () => null
    },
  })
  const window = {
    __ModuleLoader__: {
      load(registration) {
        registered = registration
      },
    },
    addEventListener() {},
    matchMedia() {
      return {
        matches: false,
        addEventListener() {},
        removeEventListener() {},
      }
    },
    open() {},
    removeEventListener() {},
  }
  new Function('window', source)(window)
  assert.equal(registered?.id, 'dsh-roost')
  return registered.factory((name) => {
    assert.equal(name, 'react')
    return React
  })
}

function slotContext() {
  const entries = []
  const cleanups = []
  const selected = []
  const slots = {
    inject(slot, install) {
      const result = install()
      if (typeof result === 'function') return result
      if (result && typeof result[Symbol.iterator] === 'function') {
        const disposers = [...result]
        return () => {
          for (const dispose of disposers.reverse()) dispose?.()
        }
      }
      return () => {}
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
  const layout = {
    selectPanel(panelId) {
      selected.push(panelId)
    },
  }
  const ctx = {
    effect(factory) {
      cleanups.push(factory())
    },
    get(name) {
      if (name === 'layout') return layout
      if (name === 'slots') return slots
      return undefined
    },
  }
  return { cleanups, ctx, entries, selected }
}

test('built entry uses the real shared services and DSH model-settings adapter', async () => {
  const calls = []
  const previousFetch = globalThis.fetch
  const previousDshBridge = globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    if (String(url) === '/roost/api/setup') {
      return response({ ok: true, desktopManaged: true, installed: true, running: true })
    }
    if (String(url) === '/roost/api/desktop/onboarding') {
      return response({
        ok: true,
        onboarding: {
          schemaVersion: 1,
          currentStep: 'model',
          steps: {},
          completed: false,
          skipped: false,
          checkedAt: 0,
        },
        revision: 'r1',
      })
    }
    throw new Error(`unexpected request ${url}`)
  }
  globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__ = {
    openModelSettings(section) {
      calls.push(`model-settings:${section}`)
      return true
    },
  }

  const client = loadBuiltClient()
  const fixture = slotContext()
  let handle
  try {
    handle = client.apply(fixture.ctx)
    await handle.pendingSetup

    const mainIds = fixture.entries
      .filter((entry) => entry.options.name === 'main')
      .map((entry) => entry.options.key)
    for (const panelId of PRODUCT_PANEL_IDS) assert.ok(mainIds.includes(panelId), panelId)

    const opened = await handle.services.navigation.openModelSettings(
      handle.services.navigationAdapters,
    )
    assert.equal(opened.kind, 'ok')
    assert.ok(calls.includes('model-settings:models'))

    const onboarding = await handle.services.onboarding.read()
    assert.equal(onboarding.kind, 'ok')
    assert.equal(onboarding.value.progress, onboarding.value.onboarding)
    assert.equal(onboarding.value.progress.currentStep, 'model')
  } finally {
    for (const cleanup of fixture.cleanups.reverse()) cleanup?.()
    globalThis.fetch = previousFetch
    if (previousDshBridge === undefined) delete globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__
    else globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__ = previousDshBridge
  }
})

test('built entry preserves ordinary plugin mode', async () => {
  const previousFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    if (String(url) === '/roost/api/setup') {
      return response({ ok: true, desktopManaged: false })
    }
    throw new Error(`unexpected request ${url}`)
  }

  const client = loadBuiltClient()
  const fixture = slotContext()
  try {
    const handle = client.apply(fixture.ctx)
    await handle.pendingSetup
    const mainIds = fixture.entries
      .filter((entry) => entry.options.name === 'main')
      .map((entry) => entry.options.key)
    assert.ok(mainIds.includes('roost'))
    assert.equal(mainIds.some((id) => PRODUCT_PANEL_IDS.includes(id)), false)
    assert.deepEqual(
      fixture.entries
        .filter((entry) => entry.options.name === 'sidebar.panellist')
        .map((entry) => entry.options.id),
      ['roost'],
    )
  } finally {
    for (const cleanup of fixture.cleanups.reverse()) cleanup?.()
    globalThis.fetch = previousFetch
  }
})

test('built entry routes clean and dirty product navigation through the same layout barrier', async () => {
  const previousFetch = globalThis.fetch
  const previousBridge = globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  delete globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  globalThis.fetch = async (url) => {
    if (String(url) === '/roost/api/setup') {
      return response({ ok: true, desktopManaged: true, installed: true, running: true })
    }
    throw new Error(`unexpected request ${url}`)
  }

  const client = loadBuiltClient()
  const fixture = slotContext()
  let dirtyForm
  let handle
  try {
    handle = client.apply(fixture.ctx)
    await handle.pendingSetup

    const clean = await handle.integration.navigate({
      section: 'settings',
      page: 'appearance',
      tab: 'personalize',
    })
    assert.equal(clean.committed, true)
    assert.equal(fixture.selected.at(-1), 'roost-product-settings')

    let dirty = true
    dirtyForm = handle.services.dirtyForms.register({
      id: 'entry-integration-form',
      label: '集成测试表单',
      isDirty: () => dirty,
      discard() {
        dirty = false
      },
    })
    const bridge = globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
    assert.equal(typeof bridge?.requestPanel, 'function')

    const blocked = await bridge.requestPanel('roost-product-models')
    assert.equal(blocked.committed, false)
    assert.equal(handle.integration.routes.get().section, 'settings')
    assert.equal(fixture.selected.includes('roost-product-models'), false)

    const approved = await bridge.resolvePending('discard')
    assert.equal(approved.committed, true)
    assert.equal(handle.integration.routes.get().section, 'models')
    assert.equal(fixture.selected.at(-1), 'roost-product-models')
  } finally {
    dirtyForm?.dispose()
    for (const cleanup of fixture.cleanups.reverse()) cleanup?.()
    globalThis.fetch = previousFetch
    if (previousBridge === undefined) delete globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
    else globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__ = previousBridge
  }
})
