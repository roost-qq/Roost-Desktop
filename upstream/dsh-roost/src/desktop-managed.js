import { isAbsolute, win32 } from 'node:path';

export const DESKTOP_MANAGED_ENV = 'ROOST_DESKTOP_MANAGED';
export const DESKTOP_MANAGED_HOME_ENV = 'ROOST_HOME';
export const DESKTOP_PARENT_ORIGIN_ENV = 'ROOST_DESKTOP_PARENT_ORIGIN';

export function isDesktopManaged(env = process.env) {
  return String(env?.[DESKTOP_MANAGED_ENV] ?? '').trim() === '1';
}

export function desktopManagedRoostHome(env = process.env) {
  if (!isDesktopManaged(env)) return null;

  const home = String(env?.[DESKTOP_MANAGED_HOME_ENV] ?? '').trim();
  if (!home || (!isAbsolute(home) && !win32.isAbsolute(home))) {
    throw new Error(
      `Roost Desktop 统一管理核心；受管模式要求 ${DESKTOP_MANAGED_HOME_ENV} 为绝对路径。`,
    );
  }
  return home;
}

export function applyDesktopManagedConfig(config, env = process.env) {
  const roostHome = desktopManagedRoostHome(env);
  if (!roostHome) return config;

  const currentSetup =
    config?.setup && typeof config.setup === 'object' && !Array.isArray(config.setup)
      ? config.setup
      : {};

  return {
    ...config,
    setup: {
      ...currentSetup,
      roostDir: roostHome,
      verifyIdentity: true,
      frameworkAutoUpdate: false,
    },
  };
}

export function desktopManagedCoreMessage(action) {
  return `Roost Desktop 统一管理核心，受管模式不允许${action}。`;
}

