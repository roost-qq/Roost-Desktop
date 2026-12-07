// Product navigation is owned by the app integration layer. Keeping this
// module as a re-export gives product views a stable local import while
// ensuring route, page, and legacy-tab data have a single source of truth.
export {
  SECTION_ORDER,
  LEGACY_PANEL_ID,
  LEGACY_DESKTOP_PANEL_ID,
  PRODUCT_PANEL_PREFIX,
  panelIdForSection,
  PANEL_BY_SECTION,
  SECTION_BY_PANEL,
  PRODUCT_PANEL_IDS,
  PRODUCT_PANEL_ID_LIST,
  PRODUCT_SECTION_IDS,
  PRODUCT_PANEL_ITEMS,
  PRODUCT_SECTIONS,
  PRODUCT_PAGES,
  PRODUCT_LEGACY_TAB_MAP,
  normalizeProductRoute,
  createProductLegacyRoute,
  buildLegacyRoute,
  buildLegacyProductRoute,
  legacyTabMap,
  createProductRoutes,
  routeForPanel,
  initialLegacyTabForSection,
  readInitialProductRoute,
  readInitialProductRouteIntent,
  hasExplicitProductRoute,
  mergeProductRoute,
  isProductPanelId,
  normalizeGroup,
} from '../app/product-routes.js'

export const PRODUCT_ROUTE_OWNER = '../app/product-routes.js'

