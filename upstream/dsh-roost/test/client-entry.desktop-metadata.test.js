import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const legacyContract = JSON.parse(
  readFileSync(new URL('../client/legacy-contract.json', import.meta.url), 'utf8'),
)

let importSequence = 0

function response(body, status = 200) {
  return {
    status,
    text: async () => JSON.stringify(body),
  }
}

function reactStub() {
  return {
    Component: class Component {},
    Fragment: {},
    createElement: () => null,
    useCallback: (callback) => callback,
    useContext: (context) => context,
    useEffect: () => {},
    useId: () => 'desktop-metadata-test',
    useMemo: (factory) => factory(),
    useReducer: (reducer, initial) => [
      typeof initial === 'function' ? initial() : initial,
      () => {},
    ],
    useRef: (value) => ({ current: value }),
    useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
  }
}

async function loadSourceFactory() {
  const previousWindow = globalThis.window
  let registered
  globalThis.window = {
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
  try {
    await import(`../client/src/entry.js?desktop-metadata-smoke=${++importSequence}`)
    assert.equal(registered?.id, 'dsh-roost')
    return registered.factory((name) => {
      assert.equal(name, 'react')
      return reactStub()
    })
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
}

function slotContext() {
  const entries = []
  const cleanups = []
  const selected = []
  const slots = {
    inject(_slot, install) {
      const result = install()
      return typeof result === 'function' ? result : () => {}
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
    panelInfo: {
      getSnapshot: () => ({ activePanelId: null }),
      subscribe: () => () => {},
    },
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

async function withAppliedEntry(desktop, run) {
  const previousFetch = globalThis.fetch
  const previousDesktop = globalThis.dshDesktop
  globalThis.fetch = async (url) => {
    assert.equal(String(url), '/roost/api/setup')
    return response({ ok: true, desktopManaged: false })
  }
  globalThis.dshDesktop = desktop
  const factory = await loadSourceFactory()
  const fixture = slotContext()
  let handle
  try {
    handle = factory.apply(fixture.ctx)
    await handle.pendingSetup
    return await run({ factory, fixture, handle })
  } finally {
    handle?.dispose?.()
    for (const cleanup of fixture.cleanups.reverse()) cleanup?.()
    globalThis.fetch = previousFetch
    if (previousDesktop === undefined) delete globalThis.dshDesktop
    else globalThis.dshDesktop = previousDesktop
  }
}

test('passes the native login setting to the product without changing it during setup', async () => {
  const loginItem = { get: async () => 'off', set: () => assert.fail('must not write during setup') }
  await withAppliedEntry({ loginItem }, ({ handle }) => {
    assert.equal(handle.services.desktopLoginItem, loginItem)
  })
})

test('source entry preserves the frozen ordinary factory exports', async () => {
  const previousWindow = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load(registration) {
        assert.equal(registration.id, 'dsh-roost')
      },
    },
    matchMedia() {
      return { matches: false }
    },
  }
  try {
    const factory = await loadSourceFactory()
    assert.ok(legacyContract.exports.includes('ReviewTab'))
    for (const name of legacyContract.exports) assert.equal(name in factory, true, name)
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
})

test('desktopMetadata is lazy, IPC-backed, and projects only two version strings', async () => {
  let calls = 0
  const desktop = {
    async productMetadata() {
      assert.equal(this, desktop)
      calls += 1
      return {
        kind: 'roost',
        desktopManaged: true,
        appId: 'io.roost.desktop',
        productName: 'Roost',
        productRelease: '1.4.12',
        dshCoreVersion: '0.2.3-alpha.3',
        updateMode: 'manual',
        paths: { secret: 'not exposed' },
      }
    },
  }

  await withAppliedEntry(desktop, async ({ handle }) => {
    assert.equal(typeof handle.services.desktopMetadata.read, 'function')
    assert.equal(calls, 0, 'apply must not read desktop metadata')
    assert.deepEqual(
      await handle.services.desktopMetadata.read(),
      {
        productRelease: '1.4.12',
        dshCoreVersion: '0.2.3-alpha.3',
      },
    )
    assert.equal(calls, 1)
  })
})

test('desktopMetadata returns null for missing, non-roost, invalid, or failed IPC', async () => {
  const cases = [
    undefined,
    { productMetadata: async () => ({ kind: 'upstream', desktopManaged: false }) },
    {
      productMetadata: async () => ({
        kind: 'roost',
        productRelease: '1.4.12',
      }),
    },
    {
      productMetadata: async () => {
        throw new Error('IPC unavailable')
      },
    },
  ]

  for (const desktop of cases) {
    await withAppliedEntry(desktop, async ({ handle }) => {
      assert.equal(await handle.services.desktopMetadata.read(), null)
    })
  }
})
