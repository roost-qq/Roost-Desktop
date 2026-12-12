import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  PANEL_BY_SECTION,
  PRODUCT_PAGES,
} from '../client/src/app/product-routes.js'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const harnessRoot = resolve(packageRoot, '../deepseek-harness')
const harnessRequire = createRequire(resolve(harnessRoot, 'package.json'))
const legacyContract = JSON.parse(
  readFileSync(new URL('../client/legacy-contract.json', import.meta.url), 'utf8'),
)
const React = harnessRequire(resolve(
  harnessRoot,
  'node_modules/.pnpm/react@19.3.1/node_modules/react',
))
const ReactDOMServer = harnessRequire(resolve(
  harnessRoot,
  'node_modules/.pnpm/react-dom@19.3.1_react@19.3.1/node_modules/react-dom/server',
))

function response(body, status = 200) {
  return {
    status,
    text: async () => JSON.stringify(body),
  }
}

function loadBuiltFactory(ReactImplementation = React) {
  const source = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  let registration
  const window = {
    __ModuleLoader__: {
      load(value) {
        registration = value
      },
    },
  }
  new Function('window', source)(window)
  assert.equal(registration?.id, 'dsh-roost')
  return registration.factory((name) => {
    assert.equal(name, 'react')
    return ReactImplementation
  })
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
        for (const dispose of disposers.reverse()) dispose()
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
  const layout = {
    selectPanel() {},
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
  cleanups.push(() => {
    for (const dispose of injectedOwnership.reverse()) dispose()
  })
  return { cleanups, ctx, entries }
}

function reactWithNeededWizard() {
  let hook = 0
  const useState = (initial) => {
    const index = hook++
    const value = index === 16
      ? { wizard: { needed: true } }
      : typeof initial === 'function' ? initial() : initial
    return [value, () => {}]
  }
  return {
    Fragment: {},
    createElement: (type, props, ...children) => ({
      type,
      props: { ...(props || {}), children },
    }),
    useCallback: (callback) => callback,
    useEffect: () => {},
    useRef: (value) => ({ current: value }),
    useState,
  }
}

function containsType(node, wanted) {
  if (!node || typeof node !== 'object') return false
  if (node.type === wanted) return true
  const children = node.props?.children
  return (Array.isArray(children) ? children : [children])
    .some((child) => containsType(child, wanted))
}

test('real bundle factory renders all nine panels and canonical child pages with DSH React', async () => {
  const previousFetch = globalThis.fetch
  const previousDesktop = globalThis.dshDesktop
  const previousBridge = globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  delete globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  const exitResponses = []
  let exitRequest = null
  let leaveListenerDisposed = false
  globalThis.dshDesktop = {
    rendererLeave: {
      onRequest(listener) {
        exitRequest = listener
        return () => {
          leaveListenerDisposed = true
          exitRequest = null
        }
      },
      async respond(requestId, proceed) {
        exitResponses.push([requestId, proceed])
        return true
      },
    },
  }
  globalThis.fetch = async (url) => {
    if (String(url) === '/roost/api/setup') {
      return response({ ok: true, desktopManaged: true, installed: true, running: true })
    }
    throw new Error(`unexpected render-smoke request ${url}`)
  }

  const client = loadBuiltFactory()
  const fixture = slotContext()
  let handle
  try {
    handle = client.apply(fixture.ctx)
    await handle.pendingSetup
    assert.equal(handle.integration.panelIds.length, 9)
    assert.equal(typeof handle.services.desktopStatus.subscribe, 'function')
    assert.equal(typeof handle.services.desktopStatus.getSnapshot, 'function')

    const footerIds = fixture.entries
      .filter((entry) => entry.options.name === 'sidebar.footer.status')
      .map((entry) => entry.options.id)
    assert.deepEqual(footerIds, ['service', 'models'])

    const mains = new Map(fixture.entries
      .filter((entry) => entry.options.name === 'main')
      .map((entry) => [entry.options.key, entry.component]))
    for (const section of Object.keys(PANEL_BY_SECTION)) {
      const panelId = PANEL_BY_SECTION[section]
      assert.equal(typeof mains.get(panelId), 'function', `missing ${panelId}`)
      for (const page of PRODUCT_PAGES[section]) {
        handle.integration.routes.set({
          section,
          page,
          tab: page === 'dashboard' ? 'overview' : undefined,
        })
        assert.doesNotThrow(() => {
          const markup = ReactDOMServer.renderToStaticMarkup(
            React.createElement(mains.get(panelId)),
          )
          assert.match(markup, /roost-product-panel-frame/)
        }, `${section}/${page} must render from the built factory`)
      }
    }

    assert.equal(typeof exitRequest, 'function')
    exitRequest({ requestId: 'render-smoke-clean-quit', reason: 'quit' })
    for (let attempt = 0; attempt < 20 && exitResponses.length === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    assert.deepEqual(exitResponses, [['render-smoke-clean-quit', true]])

    handle.dispose()
    assert.equal(leaveListenerDisposed, true)
    assert.equal(
      fixture.entries.some((entry) => (
        entry.options.name === 'main'
        && String(entry.options.key || '').startsWith('roost-product-')
      )),
      false,
    )
    assert.equal(
      fixture.entries.some((entry) => entry.options.name === 'sidebar.footer.status'),
      false,
    )
    assert.equal(globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__, undefined)
    for (const cleanup of fixture.cleanups.reverse()) cleanup?.()
    fixture.cleanups.length = 0
    assert.deepEqual(
      fixture.entries.map((entry) => [entry.options.name, entry.options.key, entry.options.id]),
      [],
    )
  } finally {
    handle?.dispose?.()
    for (const cleanup of fixture.cleanups.reverse()) cleanup?.()
    globalThis.fetch = previousFetch
    if (previousDesktop === undefined) delete globalThis.dshDesktop
    else globalThis.dshDesktop = previousDesktop
    if (previousBridge === undefined) delete globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
    else globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__ = previousBridge
  }
})

test('real bundle keeps the 69-export ordinary plugin path and suppresses legacy wizard when embedded', () => {
  const embeddedClient = loadBuiltFactory(reactWithNeededWizard())
  assert.equal(legacyContract.exports.length, 69)
  for (const name of legacyContract.exports) {
    assert.equal(name in embeddedClient, true, `missing frozen legacy export ${name}`)
  }
  assert.deepEqual(
    Object.keys(embeddedClient).sort(),
    [
      ...legacyContract.exports,
      'mergeForumChannels',
      'LegacyPage',
      'isDesktopManaged',
      'selectRoostPanel',
      'showConversation',
    ].sort(),
  )

  const embedded = embeddedClient.LegacyPage({ tab: 'her', embedded: true })
  const embeddedTree = embedded.type(embedded.props)
  assert.equal(containsType(embeddedTree, embeddedClient.SetupWizard), false)

  const ordinaryClient = loadBuiltFactory(reactWithNeededWizard())
  const ordinary = ordinaryClient.LegacyPage({ tab: 'her', embedded: false })
  const ordinaryTree = ordinary.type(ordinary.props)
  assert.equal(containsType(ordinaryTree, ordinaryClient.SetupWizard), true)
})

test('real bundle remains one ordinary Roost panel outside desktop-managed mode', async () => {
  const previousFetch = globalThis.fetch
  const previousBridge = globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  delete globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  globalThis.fetch = async (url) => {
    if (String(url) === '/roost/api/setup') {
      return response({ ok: true, desktopManaged: false })
    }
    throw new Error(`unexpected ordinary-mode request ${url}`)
  }
  const client = loadBuiltFactory()
  const fixture = slotContext()
  let handle
  try {
    handle = client.apply(fixture.ctx)
    await handle.pendingSetup
    assert.deepEqual(
      fixture.entries
        .filter((entry) => entry.options.name === 'main')
        .map((entry) => entry.options.key),
      ['roost'],
    )
    assert.deepEqual(
      fixture.entries
        .filter((entry) => entry.options.name === 'sidebar.panellist')
        .map((entry) => entry.options.id),
      ['roost'],
    )
    assert.equal(
      fixture.entries.some((entry) => entry.options.name === 'sidebar.footer.status'),
      false,
    )
    assert.equal(globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__, undefined)
  } finally {
    handle?.dispose?.()
    for (const cleanup of fixture.cleanups.reverse()) cleanup?.()
    globalThis.fetch = previousFetch
    if (previousBridge === undefined) delete globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
    else globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__ = previousBridge
  }
})
