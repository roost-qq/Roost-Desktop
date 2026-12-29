/** Stable renderer bridge from the Roost product shell to DSH navigation. */

import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'

/** Renderer-global navigation operations owned by the DSH settings surface. */
export interface RoostDshNavigationBridge {
  openModelSettings(section?: string): boolean | Promise<boolean>
  /** Observe settings dismissal without exposing any settings or credentials. */
  subscribeSettingsClosed?(listener: () => void): () => void
  selectPanel(panelId: MainPanelId): boolean | void | Promise<boolean>
  getActivePanelId(): MainPanelId | null
}

/** Callbacks wrapped by the settings-owned global navigation bridge. */
export interface InstallRoostDshNavigationBridgeOptions {
  readonly openModelSettings: (section?: string) => boolean | Promise<boolean>
  readonly subscribeSettingsClosed?: (listener: () => void) => () => void
  readonly selectPanel: (panelId: MainPanelId) => boolean | void | Promise<boolean>
  readonly getActivePanelId: () => MainPanelId | null
}

/** Cross-plugin service used by the settings owner to install the page bridge. */
export interface RoostDshNavigationInstaller {
  /**
   * Expose settings and panel navigation to the Roost renderer.
   * @param options - Callbacks owned by the mounted settings and layout plugins.
   * @returns An idempotent disposer that unsubscribes listeners and restores the previous bridge if this installation is still current.
   */
  install(options: InstallRoostDshNavigationBridgeOptions): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Settings owns the callback while this plugin owns the global bridge lifecycle. */
    roostDshNavigation: RoostDshNavigationInstaller
  }
}

declare global {
  var __ROOST_DSH_NAVIGATION_BRIDGE__: RoostDshNavigationBridge | undefined
}

const BRIDGE_KEY = '__ROOST_DSH_NAVIGATION_BRIDGE__'

/**
 * Install the app-owned navigation bridge and restore any previous value on
 * dispose. Reinstalling replaces this contribution without stacking listeners.
 * @param options - settings and layout callbacks exposed to the product renderer.
 * @returns an idempotent disposer that restores the prior bridge value.
 */
export function installRoostDshNavigationBridge(
  options: InstallRoostDshNavigationBridgeOptions,
): () => void {
  const previous = globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__
  const subscriptions = new Set<() => void>()
  let disposed = false
  const bridge: RoostDshNavigationBridge = Object.freeze({
    openModelSettings: (section = 'models') => options.openModelSettings(section),
    subscribeSettingsClosed: (listener: () => void) => {
      if (disposed || !options.subscribeSettingsClosed) return () => {}
      const remove = options.subscribeSettingsClosed(listener)
      const unsubscribe = (): void => {
        if (subscriptions.delete(unsubscribe)) remove()
      }
      subscriptions.add(unsubscribe)
      return unsubscribe
    },
    selectPanel: (panelId: MainPanelId) => options.selectPanel(panelId),
    getActivePanelId: () => options.getActivePanelId(),
  })
  globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__ = bridge

  return () => {
    if (disposed) return
    disposed = true
    for (const unsubscribe of subscriptions) unsubscribe()
    if (globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__ !== bridge) return
    if (previous === undefined) Reflect.deleteProperty(globalThis, BRIDGE_KEY)
    else globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__ = previous
  }
}
