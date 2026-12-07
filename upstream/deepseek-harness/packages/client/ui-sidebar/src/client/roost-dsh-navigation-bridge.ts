/** Stable renderer bridge from the Roost product shell to DSH navigation. */

import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'

/** Renderer-global navigation operations owned by the DSH settings surface. */
export interface RoostDshNavigationBridge {
  openModelSettings(section?: string): boolean | Promise<boolean>
  selectPanel(panelId: MainPanelId): boolean | void | Promise<boolean>
  getActivePanelId(): MainPanelId | null
}

/** Callbacks wrapped by the settings-owned global navigation bridge. */
export interface InstallRoostDshNavigationBridgeOptions {
  readonly openModelSettings: (section?: string) => boolean | Promise<boolean>
  readonly selectPanel: (panelId: MainPanelId) => boolean | void | Promise<boolean>
  readonly getActivePanelId: () => MainPanelId | null
}

/** Cross-plugin service used by the settings owner to install the page bridge. */
export interface RoostDshNavigationInstaller {
  install(options: InstallRoostDshNavigationBridgeOptions): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Settings owns the callback while this plugin owns the global bridge lifecycle. */
    roostDshNavigation: RoostDshNavigationInstaller
  }
}

declare global {
  // eslint-disable-next-line no-var -- TypeScript represents global properties with `var`.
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
  const bridge: RoostDshNavigationBridge = Object.freeze({
    openModelSettings: (section = 'models') => options.openModelSettings(section),
    selectPanel: (panelId: MainPanelId) => options.selectPanel(panelId),
    getActivePanelId: () => options.getActivePanelId(),
  })
  globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__ = bridge

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__ !== bridge) return
    if (previous === undefined) Reflect.deleteProperty(globalThis, BRIDGE_KEY)
    else globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__ = previous
  }
}
