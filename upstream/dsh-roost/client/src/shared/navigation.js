import { ok, refused } from './outcome.js';

/** Stable product panels. Existing panel ids remain compatibility routes. */
export const P0_PANEL_IDS = Object.freeze({
  home: 'roost-product-home',
  sessions: 'roost-product-sessions',
  connections: 'roost-product-connections',
  models: 'roost-product-models',
  personaMemory: 'roost-product-persona-memory',
  permissions: 'roost-product-permissions',
  settings: 'roost-product-settings',
  diagnostics: 'roost-product-diagnostics',
});

export const NAVIGATION_TARGETS = Object.freeze({
  advancedManagement: Object.freeze({ panelId: 'roost-desktop' }),
  modelSettings: Object.freeze({ kind: 'dsh-settings', section: 'models' }),
});

/**
 * Build a navigation adapter over the layout methods supplied by the product
 * shell. It performs no registration and never touches navigation persistence.
 */
export function createNavigationServices({ location } = {}) {
  function open(target, adapters = {}) {
    const resolved = resolveTarget(target);
    if (!resolved) {
      return refused('未知的产品导航目标', { field: 'target' });
    }

    if (resolved.kind === 'dsh-settings') {
      const handler = adapters.openDshModelSettings ?? location?.openDshModelSettings;
      if (typeof handler !== 'function') {
        return refused('桌面壳没有提供 openDshModelSettings，无法打开 DSH 供应商设置', {
          field: 'openDshModelSettings',
        });
      }
      const handled = handler(resolved.section);
      return settleAdapter(handled, resolved, 'openDshModelSettings', 'DSH 供应商设置');
    }

    if (resolved.route) {
      const handler = adapters.route ?? location?.route;
      if (typeof handler !== 'function') {
        return refused('桌面壳没有提供 route(route)，无法打开产品页面', { field: 'route' });
      }
      return settleAdapter(handler(resolved.route), resolved, 'route', '产品页面');
    }

    if (resolved.panelId) {
      const selectPanel = adapters.selectPanel
        ?? location?.selectPanel
        ?? location?.openPanel;
      if (typeof selectPanel !== 'function') {
        return refused('当前桌面壳没有提供面板切换方法', { field: 'selectPanel' });
      }
      return settleAdapter(selectPanel(resolved.panelId), resolved, 'selectPanel', `面板 ${resolved.panelId}`);
    }

    return refused('导航目标既没有面板也没有路由', { field: 'target' });
  }

  return Object.freeze({
    targets: NAVIGATION_TARGETS,
    open,
    openModelSettings: (adapters) => open(NAVIGATION_TARGETS.modelSettings, adapters),
    openAdvancedManagement: (adapters) => open(NAVIGATION_TARGETS.advancedManagement, adapters),
  });
}

function resolveTarget(target) {
  if (typeof target === 'string') {
    if (Object.hasOwn(NAVIGATION_TARGETS, target)) return NAVIGATION_TARGETS[target];
    if (Object.values(P0_PANEL_IDS).includes(target) || target === 'roost-desktop') {
      return Object.freeze({ panelId: target });
    }
    return null;
  }
  if (!target || typeof target !== 'object') return null;
  if (target.kind === 'dsh-settings') return target;
  if (target.route) return target;
  if (target.panelId) return Object.freeze({ panelId: String(target.panelId) });
  if (target.section) {
    return Object.freeze({
      route: Object.freeze({
        section: String(target.section),
        page: target.page ? String(target.page) : '',
        scope: target.scope,
      }),
    });
  }
  return null;
}

function settleAdapter(handled, target, via, label) {
  if (handled && typeof handled.then === 'function') {
    return handled.then(
      (result) => result === false
        ? refused(`无法打开${label}`, { field: via })
        : ok(Object.freeze({ target, via })),
      (error) => refused(`打开${label}失败：${error?.message || error}`, { field: via }),
    );
  }
  if (handled === false) return refused(`无法打开${label}`, { field: via });
  return ok(Object.freeze({ target, via }));
}
