/**
 * Roost Desktop's navigation contract and selection policy. The dsh-roost
 * product plugin owns every main/panellist registration; ui-sidebar only
 * recognizes those already-registered ids and coordinates dirty navigation.
 */

import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'

/** The nine stable product sections accepted by Roost navigation. */
export type RoostProductSection =
  | 'home'
  | 'sessions'
  | 'connections'
  | 'models'
  | 'plugins'
  | 'persona-memory'
  | 'permissions'
  | 'settings'
  | 'diagnostics'

/** Structured route intent, independent of browser URLs and server routes. */
export interface RoostProductNavigationTarget {
  readonly section: RoostProductSection
  readonly page?: string
  readonly scope?: unknown
}

/** One canonical product panel identity. Product copy is owned by dsh-roost. */
export interface RoostProductPanelItem {
  readonly id: MainPanelId
  readonly section: RoostProductSection
  readonly order: number
  readonly target: RoostProductNavigationTarget
}

/** Canonical id constants consumed by the product registrations. */
export const ROOST_PRODUCT_PANEL_IDS = Object.freeze({
  home: 'roost-product-home',
  sessions: 'roost-product-sessions',
  connections: 'roost-product-connections',
  models: 'roost-product-models',
  plugins: 'roost-product-plugins',
  personaMemory: 'roost-product-persona-memory',
  permissions: 'roost-product-permissions',
  settings: 'roost-product-settings',
  diagnostics: 'roost-product-diagnostics',
} as const)

/**
 * The single cross-package source of truth for product panel ids, section
 * order, and initial route targets. Display labels stay in dsh-roost's
 * locale dictionaries and are supplied by its registrations.
 */
export const ROOST_PRODUCT_PANEL_ITEMS: readonly RoostProductPanelItem[] = Object.freeze([
  Object.freeze({
    id: ROOST_PRODUCT_PANEL_IDS.home as MainPanelId,
    section: 'home',
    order: 10,
    target: Object.freeze({ section: 'home', page: 'dashboard' }),
  }),
  Object.freeze({
    id: ROOST_PRODUCT_PANEL_IDS.sessions as MainPanelId,
    section: 'sessions',
    order: 20,
    target: Object.freeze({ section: 'sessions' }),
  }),
  Object.freeze({
    id: ROOST_PRODUCT_PANEL_IDS.connections as MainPanelId,
    section: 'connections',
    order: 30,
    target: Object.freeze({ section: 'connections' }),
  }),
  Object.freeze({
    id: ROOST_PRODUCT_PANEL_IDS.models as MainPanelId,
    section: 'models',
    order: 40,
    target: Object.freeze({ section: 'models' }),
  }),
  Object.freeze({
    id: ROOST_PRODUCT_PANEL_IDS.plugins as MainPanelId,
    section: 'plugins',
    order: 50,
    target: Object.freeze({ section: 'plugins' }),
  }),
  Object.freeze({
    id: ROOST_PRODUCT_PANEL_IDS.personaMemory as MainPanelId,
    section: 'persona-memory',
    order: 60,
    target: Object.freeze({ section: 'persona-memory' }),
  }),
  Object.freeze({
    id: ROOST_PRODUCT_PANEL_IDS.permissions as MainPanelId,
    section: 'permissions',
    order: 70,
    target: Object.freeze({ section: 'permissions' }),
  }),
  Object.freeze({
    id: ROOST_PRODUCT_PANEL_IDS.settings as MainPanelId,
    section: 'settings',
    order: 80,
    target: Object.freeze({ section: 'settings' }),
  }),
  Object.freeze({
    id: ROOST_PRODUCT_PANEL_IDS.diagnostics as MainPanelId,
    section: 'diagnostics',
    order: 90,
    target: Object.freeze({ section: 'diagnostics' }),
  }),
])

const PRODUCT_PANEL_IDS: ReadonlySet<string> = new Set<string>(ROOST_PRODUCT_PANEL_ITEMS.map(item => item.id))
const MANAGEMENT_PANEL_IDS = new Set<string>(ROOST_PRODUCT_PANEL_ITEMS
  .filter(item => item.section !== 'sessions')
  .map(item => item.id))

/** Whether a panel id belongs to the canonical product navigation. */
export function isRoostProductPanelId(id: string | null): id is MainPanelId {
  return id !== null && PRODUCT_PANEL_IDS.has(id)
}

/** Whether the active product section hides the Workspace and Session browser. */
export function isRoostProductManagementPanel(id: string | null): boolean {
  return id !== null && MANAGEMENT_PANEL_IDS.has(id)
}

/** One status link registered by the product plugin above Settings. */
export interface RoostProductFooterStatus {
  readonly label: string
  readonly detail: string
  readonly tone?: 'neutral' | 'ready' | 'attention' | 'error'
}

/** The two optional reactive status sources owned by the product plugin. */
export interface RoostProductFooterStatusSources {
  readonly service?: import('@deepseek-ai/dsh-client-store').ObservableSnapshot<RoostProductFooterStatus>
  readonly models?: import('@deepseek-ai/dsh-client-store').ObservableSnapshot<RoostProductFooterStatus>
}

/** Result expected from the product runtime's dirty-navigation barrier. */
export interface RoostProductPanelCommit {
  readonly committed: boolean
  readonly route?: unknown
  readonly outcome?: unknown
}

/** The app-owned bridge used before a product panel may be selected. */
export interface RoostProductNavigationBridge {
  requestPanel(panelId: MainPanelId): Promise<RoostProductPanelCommit>
  getPending?(): unknown
  resolvePending?(decision: 'save' | 'discard'): unknown
  cancelPending?(): unknown
}

const PRODUCT_NAVIGATION_BRIDGE_KEY = '__ROOST_PRODUCT_NAVIGATION_BRIDGE__'

/**
 * Return the product runtime's barrier bridge when its shape is safe to use.
 * The global is app-owned and may be absent in ordinary plugin mode.
 */
export function getRoostProductNavigationBridge(): RoostProductNavigationBridge | undefined {
  const candidate = (globalThis as Record<string, unknown>)[PRODUCT_NAVIGATION_BRIDGE_KEY]
  if (typeof candidate !== 'object' || candidate === null) return undefined
  const requestPanel = (candidate as { requestPanel?: unknown }).requestPanel
  if (typeof requestPanel !== 'function') return undefined
  return candidate as RoostProductNavigationBridge
}

/**
 * Select a product panel through the app-owned dirty barrier.
 *
 * `isLatest` is called after the asynchronous barrier resolves. A stale
 * request is discarded before the layout is touched, so a slower earlier
 * request can never replace the user's latest choice. Without a product
 * bridge, selection keeps the ordinary immediate behavior.
 */
export async function navigateRoostProductPanel(
  id: MainPanelId,
  selectPanel: (id: MainPanelId) => void,
  isLatest: () => boolean = () => true,
): Promise<boolean> {
  const bridge = getRoostProductNavigationBridge()
  if (bridge === undefined) {
    if (!isLatest()) return false
    selectPanel(id)
    return true
  }

  // The app-owned global bridge can return a value outside its TypeScript declaration.
  let result: { readonly committed: unknown }
  try {
    result = await bridge.requestPanel(id)
  } catch {
    return false
  }
  if (!isLatest() || result.committed !== true) return false
  selectPanel(id)
  return true
}
