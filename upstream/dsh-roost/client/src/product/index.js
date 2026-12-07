import { createUi } from './ui.js'
import { createHomePages } from './home-pages.js'
import { createConnectionView } from './connection-view.js'
import { createCoreViews } from './core-views.js'
import { createContentPanels } from './content-panels.js'
import { createPermissionPanel } from './permission-panel.js'
import { createSettingsPanel } from './settings-panel.js'
import { createDiagnosticsPanel } from './diagnostics-panel.js'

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
  mergeProductRoute,
  isProductPanelId,
  normalizeGroup,
  PRODUCT_ROUTE_OWNER,
} from './navigation.js'

export function createProductViews({ React, services, legacy, navigate } = {}) {
  if (!React?.createElement) {
    throw new TypeError('createProductViews requires the external React module')
  }

  const ui = createUi(React)
  const home = createHomePages(React, ui)
  const connections = createConnectionView(React, ui)
  const core = createCoreViews(React, ui)
  const content = createContentPanels(React, ui)
  const permissions = createPermissionPanel(React, ui)
  const settings = createSettingsPanel(React, ui)
  const diagnostics = createDiagnosticsPanel(React, ui)
  const h = React.createElement

  const viewProps = (props = {}) => ({
      ...props,
      services: props.services || services,
      legacy: props.legacy || legacy,
      navigate: props.navigate || navigate,
      embedded: true,
  })
  const bind = (Component) => function ProductView(props = {}) {
    return h(Component, viewProps(props))
  }
  function HomeView(props = {}) {
    return h(home.HomeSection, viewProps(props))
  }

  return Object.freeze({
    'roost-product-home': HomeView,
    'roost-product-sessions': bind(core.SessionsPanel),
    'roost-product-connections': bind(connections.ConnectionPanel),
    'roost-product-models': bind(core.ModelsPanel),
    'roost-product-plugins': bind(core.PluginsPanel),
    'roost-product-persona-memory': bind(content.PersonaMemoryPanel),
    'roost-product-permissions': bind(permissions.PermissionPanel),
    'roost-product-settings': bind(settings.SettingsPanel),
    'roost-product-diagnostics': bind(diagnostics.DiagnosticsPanel),
  })
}

