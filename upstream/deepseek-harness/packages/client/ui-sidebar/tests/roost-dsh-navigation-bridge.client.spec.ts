// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import {
  installRoostDshNavigationBridge, type RoostDshNavigationBridge,
} from '../src/client/index.ts'

afterEach(() => {
  Reflect.deleteProperty(globalThis, '__ROOST_DSH_NAVIGATION_BRIDGE__')
})

describe('Roost DSH navigation bridge', () => {
  it('forwards the real settings/models opener and restores the previous bridge', async () => {
    const previous: RoostDshNavigationBridge = Object.freeze({
      openModelSettings: () => false,
      selectPanel: () => false,
      getActivePanelId: () => null,
    })
    globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__ = previous
    const openModelSettings = vi.fn(() => true)
    const selectPanel = vi.fn(async () => true)
    const dispose = installRoostDshNavigationBridge({
      openModelSettings,
      selectPanel,
      getActivePanelId: () => 'roost-product-home' as MainPanelId,
    })
    const bridge = globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__
    if (bridge === undefined) throw new Error('bridge was not installed')

    await expect(Promise.resolve(bridge.openModelSettings())).resolves.toBe(true)
    expect(openModelSettings).toHaveBeenCalledExactlyOnceWith('models')
    expect(await bridge.selectPanel('roost-product-models' as MainPanelId)).toBe(true)
    expect(selectPanel).toHaveBeenCalledWith('roost-product-models')
    expect(bridge.getActivePanelId()).toBe('roost-product-home')

    dispose()
    expect(globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__).toBe(previous)
  })

  it('does not overwrite a newer bridge when an old installer disposes', () => {
    const first = installRoostDshNavigationBridge({
      openModelSettings: () => false,
      selectPanel: () => false,
      getActivePanelId: () => null,
    })
    const firstBridge = globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__
    const second = installRoostDshNavigationBridge({
      openModelSettings: () => true,
      selectPanel: () => true,
      getActivePanelId: () => null,
    })
    const current = globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__
    first()
    expect(globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__).toBe(current)
    second()
    expect(globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__).toBe(firstBridge)
  })
})
