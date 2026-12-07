import { API_METHODS, API_BASE, createApi } from './api.js';
import { createConfigDraft } from './config-draft.js';
import { createDesktopStatusReader, shapeDesktopStatus } from '../../../src/desktop-status.js';
import { createDiagnosticsServices } from './diagnostics.js';
import { createDirtyForms } from './dirty-forms.js';
import {
  NAVIGATION_TARGETS,
  P0_PANEL_IDS,
  createNavigationServices,
} from './navigation.js';
import { createOnboardingServices } from './onboarding.js';
import {
  cancelled,
  cleanMessage,
  conflict,
  ok,
  refused,
  unavailable,
} from './outcome.js';
import { createRequestScope, requestKey } from './request-scope.js';
import { createScopeContext, normalizeScope, scopeKey } from './scope-context.js';

export { API_BASE, API_METHODS, createApi };
export {
  cancelled,
  cleanMessage,
  conflict,
  ok,
  refused,
  unavailable,
};
export { createConfigDraft };
export { createDesktopStatusReader, shapeDesktopStatus };
export { createDiagnosticsServices };
export { createDirtyForms };
export { NAVIGATION_TARGETS, P0_PANEL_IDS, createNavigationServices };
export { createOnboardingServices };
export { createRequestScope, requestKey };
export { createScopeContext, normalizeScope, scopeKey };

/**
 * Build all product client services without loading persisted user state.
 * The final product app owns mounting, registration, and disposal.
 */
export function createClientServices({
  fetch,
  now = Date.now,
  location,
  navigationAdapters = location,
} = {}) {
  const requestScope = createRequestScope({ now });
  const api = createApi({ fetch, now, requestScope });
  const scopeContext = createScopeContext();
  const dirtyForms = createDirtyForms({ now });
  const diagnostics = createDiagnosticsServices({ now });
  const desktopStatus = createDesktopStatusReader({ api, now });
  const navigation = createNavigationServices({ location: navigationAdapters });
  const onboarding = createOnboardingServices({ api });

  return Object.freeze({
    api,
    requestScope,
    configDraft: (options = {}) => createConfigDraft(options),
    scopeContext,
    dirtyForms,
    diagnostics,
    desktopStatus,
    navigation,
    navigationAdapters,
    modelSettings: Object.freeze({
      open: (adapters) => navigation.openModelSettings(adapters),
    }),
    onboarding,
    dispose() {
      requestScope.dispose();
      scopeContext.dispose();
      dirtyForms.dispose();
      desktopStatus.dispose();
    },
  });
}
