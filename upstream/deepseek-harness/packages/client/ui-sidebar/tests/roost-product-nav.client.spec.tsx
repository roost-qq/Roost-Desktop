// @vitest-environment jsdom
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  apply, ROOST_PRODUCT_PANEL_IDS, ROOST_PRODUCT_PANEL_ITEMS,
} from '../src/client/index.ts'
import {
  PRODUCT_PAGES as DSH_ROOST_PRODUCT_PAGES,
  PRODUCT_PANEL_ITEMS as DSH_ROOST_PRODUCT_PANEL_ITEMS,
} from '../../../../../dsh-roost/client/src/app/product-routes.js'

const runtimes = new Set<SlotTestRuntime>()

afterEach(async () => {
  try {
    for (const runtime of runtimes) await runtime.dispose()
  } finally {
    runtimes.clear()
    cleanup()
    localStorage.clear()
    delete (globalThis as Record<string, unknown>).__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  }
})

async function bench() {
  const runtime = await SlotTestRuntime.create()
  runtimes.add(runtime)
  const locale = new LocaleRuntime(runtime.ctx)
  locale.setLocale('en')
  const selectPanel = vi.fn((activePanelId: MainPanelId | null) => {
    runtime.panelInfo.set({ activePanelId })
  })
  await runtime.mount({
    inject: ['slots'],
    apply(ctx: Context) {
      ctx.provide('shortcuts', { catalog: createSnapshotStore([]) } as never)
      ctx.provide('layout', {
        panelInfo: runtime.panelInfo,
        beginNavigation: vi.fn(() => new AbortController().signal),
        toggleSidebar: vi.fn(),
        selectPanel,
        openRightbar: vi.fn(),
        closeRightbar: vi.fn(),
      } as never)
      ctx.provide('uiWorkspace', { startSession: vi.fn() } as never)
      ctx.provide('locale', locale)
      ctx.slots.installLocale(locale)
    },
  })

  function Frame({ renderSlot }: PropsRenderSlots<'sidebar' | 'main'>) {
    return (
      <>
        <aside>{renderSlot('sidebar', { collapsed: false, width: 300, drawer: false, animating: false })}</aside>
        <main>{renderSlot('main', {}, { entryKey: 'conversation' })}</main>
      </>
    )
  }
  await runtime.root.declare({
    sidebar: { kind: 'single', scope: 'root' },
    main: { kind: 'keyed', scope: 'root' },
  }, Frame)
  await runtime.mount({ inject: ['slots', 'layout', 'uiWorkspace', 'locale', 'shortcuts'], apply })

  const product = await runtime.mount({
    inject: ['slots'],
    apply(ctx: Context) {
      for (const item of ROOST_PRODUCT_PANEL_ITEMS) {
        ctx.slots.register({ name: 'main', key: item.id }, () => <p>product content</p>)
        ctx.slots.register({
          name: 'sidebar.panellist',
          id: item.id,
          order: item.order,
          label: item.section,
        }, () => null)
      }
      ctx.slots.inject('sidebar.workspaces', () => ctx.slots.register(
        { name: 'sidebar.workspaces' },
        ({ wide }: PropsRuntime<'sidebar.workspaces'>) => <p data-testid="workspace-tree">{wide ? 'wide tree' : 'rail tree'}</p>,
      ))
    },
  })
  return { runtime, product, selectPanel, view: runtime.renderRoot() }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

describe('Roost product navigation policy', () => {
  it('publishes the frozen nine-panel ids, sections, orders, and minimal routes', () => {
    expect(ROOST_PRODUCT_PANEL_ITEMS.map(item => [
      item.id, item.section, item.order, item.target,
    ])).toEqual([
      [ROOST_PRODUCT_PANEL_IDS.home, 'home', 10, { section: 'home', page: 'dashboard' }],
      [ROOST_PRODUCT_PANEL_IDS.sessions, 'sessions', 20, { section: 'sessions' }],
      [ROOST_PRODUCT_PANEL_IDS.connections, 'connections', 30, { section: 'connections' }],
      [ROOST_PRODUCT_PANEL_IDS.models, 'models', 40, { section: 'models' }],
      [ROOST_PRODUCT_PANEL_IDS.plugins, 'plugins', 50, { section: 'plugins' }],
      [ROOST_PRODUCT_PANEL_IDS.personaMemory, 'persona-memory', 60, { section: 'persona-memory' }],
      [ROOST_PRODUCT_PANEL_IDS.permissions, 'permissions', 70, { section: 'permissions' }],
      [ROOST_PRODUCT_PANEL_IDS.settings, 'settings', 80, { section: 'settings' }],
      [ROOST_PRODUCT_PANEL_IDS.diagnostics, 'diagnostics', 90, { section: 'diagnostics' }],
    ])
    expect(Object.isFrozen(ROOST_PRODUCT_PANEL_ITEMS)).toBe(true)
    expect(ROOST_PRODUCT_PANEL_ITEMS.every(Object.isFrozen)).toBe(true)
    expect(ROOST_PRODUCT_PANEL_ITEMS.every(item => Object.isFrozen(item.target))).toBe(true)
  })

  it('matches the dsh-roost canonical nine-panel route inventory', () => {
    expect(ROOST_PRODUCT_PANEL_ITEMS.map(item => ({
      id: item.id,
      section: item.section,
      order: item.order,
    }))).toEqual(DSH_ROOST_PRODUCT_PANEL_ITEMS.map(item => ({
      id: item.panelId,
      section: item.section,
      order: item.order,
    })))

    for (const item of ROOST_PRODUCT_PANEL_ITEMS) {
      expect(item.target.section).toBe(item.section)
      if (item.target.page !== undefined) {
        const pages = DSH_ROOST_PRODUCT_PAGES[item.section]
        expect(pages).toBeDefined()
        expect(item.target.page).toBe(pages?.[0])
      }
    }
  })

  it('leaves ordinary plugin navigation unchanged when product panels are absent', async () => {
    const runtime = await SlotTestRuntime.create()
    runtimes.add(runtime)
    const locale = new LocaleRuntime(runtime.ctx)
    locale.setLocale('en')
    const selectPanel = vi.fn((activePanelId: MainPanelId | null) => {
      runtime.panelInfo.set({ activePanelId })
    })
    await runtime.mount({
      inject: ['slots'],
      apply(ctx: Context) {
        ctx.provide('shortcuts', { catalog: createSnapshotStore([]) } as never)
        ctx.provide('layout', {
          panelInfo: runtime.panelInfo,
          selectPanel,
          toggleSidebar: vi.fn(),
        } as never)
        ctx.provide('uiWorkspace', { startSession: vi.fn() } as never)
        ctx.provide('locale', locale)
        ctx.slots.installLocale(locale)
      },
    })
    function Frame({ renderSlot }: PropsRenderSlots<'sidebar' | 'main'>) {
      return (
        <>
          <aside>{renderSlot('sidebar', { collapsed: false, width: 300, drawer: false, animating: false })}</aside>
          <main>{renderSlot('main', {}, { entryKey: 'conversation' })}</main>
        </>
      )
    }
    await runtime.root.declare({
      sidebar: { kind: 'single', scope: 'root' },
      main: { kind: 'keyed', scope: 'root' },
    }, Frame)
    await runtime.mount({ inject: ['slots', 'layout', 'uiWorkspace', 'locale', 'shortcuts'], apply })
    const panel = await runtime.mount({
      inject: ['slots'],
      apply(ctx: Context) {
        ctx.slots.register({ name: 'main', key: 'ordinary' }, () => null)
        ctx.slots.register({
          name: 'sidebar.panellist', id: 'ordinary', order: 10, label: 'Ordinary',
        }, () => null)
      },
    })
    fireEvent.click(runtime.renderRoot().getByRole('button', { name: 'Ordinary' }))
    expect(selectPanel).toHaveBeenCalledExactlyOnceWith('ordinary')
    await panel.dispose()
  })

  it('moves focus without activating product routes and uses the same leave barrier on the brand', async () => {
    const { selectPanel, view } = await bench()
    const home = view.getByRole('button', { name: 'home' })
    const last = view.getByRole('button', { name: 'diagnostics' })
    home.focus()
    fireEvent.keyDown(home, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(view.getByRole('button', { name: 'sessions' }))
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    expect(document.activeElement).toBe(last)
    fireEvent.keyDown(last, { key: 'Home' })
    expect(document.activeElement).toBe(home)
    fireEvent.keyDown(home, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(last)
    expect(selectPanel).not.toHaveBeenCalled()
    const commit = deferred<{ committed: boolean }>()
    const requestPanel = vi.fn(() => commit.promise)
    ;(globalThis as Record<string, unknown>).__ROOST_PRODUCT_NAVIGATION_BRIDGE__ = { requestPanel }
    fireEvent.click(view.getByRole('button', { name: 'Roost · home' }))
    expect(requestPanel.mock.calls).toHaveLength(1)
    expect(selectPanel).not.toHaveBeenCalled()
    commit.resolve({ committed: true })
    await waitFor(() => { expect(selectPanel).toHaveBeenCalledExactlyOnceWith(ROOST_PRODUCT_PANEL_IDS.home) })
  })

  it('hides the Workspace tree on management pages and keeps it on Sessions', async () => {
    const { selectPanel, view } = await bench()
    fireEvent.click(view.getByRole('button', { name: 'home' }))
    expect(selectPanel).toHaveBeenLastCalledWith(ROOST_PRODUCT_PANEL_IDS.home)
    await waitFor(() => { expect(view.queryByTestId('workspace-tree')).toBeNull() })

    fireEvent.click(view.getByRole('button', { name: 'sessions' }))
    expect(selectPanel).toHaveBeenLastCalledWith(ROOST_PRODUCT_PANEL_IDS.sessions)
    expect(view.getByTestId('workspace-tree')).toBeTruthy()
  })

  it('keeps the current panel when the dirty-navigation bridge refuses a click', async () => {
    const { runtime, selectPanel, view } = await bench()
    runtime.panelInfo.set({ activePanelId: ROOST_PRODUCT_PANEL_IDS.sessions as MainPanelId })
    const commit = deferred<{ committed: boolean }>()
    ;(globalThis as Record<string, unknown>).__ROOST_PRODUCT_NAVIGATION_BRIDGE__ = {
      requestPanel: vi.fn(() => commit.promise),
    }

    fireEvent.click(view.getByRole('button', { name: 'home' }))
    expect(selectPanel).not.toHaveBeenCalled()
    commit.resolve({ committed: false })
    await waitFor(() => {
      expect(runtime.panelInfo.getSnapshot().activePanelId).toBe(ROOST_PRODUCT_PANEL_IDS.sessions)
    })
    expect(selectPanel).not.toHaveBeenCalled()
  })

  it('discards a stale barrier result and selects only the latest click', async () => {
    const { selectPanel, view } = await bench()
    const home = deferred<{ committed: boolean }>()
    const models = deferred<{ committed: boolean }>()
    ;(globalThis as Record<string, unknown>).__ROOST_PRODUCT_NAVIGATION_BRIDGE__ = {
      requestPanel: vi.fn((id: MainPanelId) => id === ROOST_PRODUCT_PANEL_IDS.home ? home.promise : models.promise),
    }

    fireEvent.click(view.getByRole('button', { name: 'home' }))
    fireEvent.click(view.getByRole('button', { name: 'models' }))
    home.resolve({ committed: true })
    await Promise.resolve()
    expect(selectPanel).not.toHaveBeenCalled()

    models.resolve({ committed: true })
    await waitFor(() => { expect(selectPanel).toHaveBeenCalledExactlyOnceWith(ROOST_PRODUCT_PANEL_IDS.models) })
  })

  it('renders product-owned footer status as clickable controls', async () => {
    const { runtime, view } = await bench()
    const click = vi.fn()
    const status = await runtime.mount({
      inject: ['slots'],
      apply(ctx: Context) {
        ctx.slots.inject('sidebar.footer.status', () => ctx.slots.register({
          name: 'sidebar.footer.status', id: 'service', order: 10,
        }, () => (
          <button type="button" data-tone="ready" onClick={click}>
            <span data-part="label">Service</span><span data-part="detail">Ready</span>
          </button>
        )))
      },
    })
    const service = view.getByRole('button', { name: 'ServiceReady' })
    fireEvent.click(service)
    expect(click).toHaveBeenCalledOnce()
    await status.dispose()
  })
})
