import { isAbsolute, win32 } from 'node:path';
import { timingSafeEqual } from 'node:crypto';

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

/** Desktop reads code only from the installation, even if a previous release left files in ROOST_HOME. */
export function roostProgramDirectory(dataDirectory, env = process.env) {
  if (!isDesktopManaged(env)) return dataDirectory;
  const program = String(env.ROOST_DESKTOP_QQ_DIR || '').trim();
  return isAbsolute(program) ? program : null;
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

// The Host has already authenticated the cookie. Only Electron main receives its value over IPC.
export function isDesktopSessionRequest(headers) {
  const cookie = headers?.cookie;
  const proof = headers?.['x-roost-desktop-auth'];
  if (typeof cookie !== 'string' || !/^dsh-desktop-session=[A-Za-z0-9_-]{43}$/.test(cookie)) return false;
  if (typeof proof !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proof)) return false;
  return timingSafeEqual(Buffer.from(cookie.slice(cookie.indexOf('=') + 1)), Buffer.from(proof));
}

const pendingSessions = new WeakMap();

/**
 * A saved local port can now belong to another Roost installation. Only the
 * owned child's authenticated panel can tell us which host port was bound.
 * Keep the resolved address in memory, never overwrite the saved pairing.
 */
export function createDesktopHostTarget(setup, config) {
  let target = null;
  let revision = 0;
  const local = () => {
    try {
      const url = new URL(config().url);
      return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    } catch { return false; }
  };
  const current = () => {
    if (!local()) return config().url || '';
    if (!target || target.generation !== setup.desktopChildGeneration()) return '';
    return target.url;
  };
  async function discover() {
    const request = ++revision;
    target = null;
    const generation = setup.desktopChildGeneration();
    if (generation == null || !config().enabled || !config().token) return false;
    const host = await setup.api('/api/host', { signal: AbortSignal.timeout(3500) });
    const port = host?.state?.port;
    if (request !== revision || generation !== setup.desktopChildGeneration()
      || !host?.cfg?.enabled || !host.cfg.tokenSet || host.state?.state !== 'running'
      || !Number.isInteger(port) || port <= 0 || port > 65535) return false;
    target = { generation, url: 'http://127.0.0.1:' + port };
    return true;
  }
  return { local, current, discover };
}

/** Request the current short-lived session and bound port on the owned Roost child pipe. */
export function readDesktopPanelSession(child) {
  if (!child?.connected) return Promise.reject(new Error('受管面板的进程通道不可用'));
  const pending = pendingSessions.get(child);
  if (pending) return pending;
  const task = new Promise((resolve, reject) => {
    const fail = () => finish(new Error('受管面板未返回有效会话'));
    const receive = (message) => {
      if (message?.type !== 'roost-panel-session') return;
      if (!Number.isInteger(message.port) || message.port < 1 || message.port > 65535
        || typeof message.sid !== 'string' || !/^[0-9a-f]{64}$/.test(message.sid)) return fail();
      finish(null, { url: `http://127.0.0.1:${message.port}/`, cookie: `roost_sid=${message.sid}` });
    };
    const timer = setTimeout(fail, 1500);
    function finish(error, session) {
      clearTimeout(timer);
      child.off('message', receive);
      child.off('disconnect', fail);
      child.off('exit', fail);
      if (error) reject(error);
      else resolve(session);
    }
    child.on('message', receive);
    child.once('disconnect', fail);
    child.once('exit', fail);
    try {
      child.send({ type: 'roost-panel-session' }, (error) => { if (error) fail(); });
    } catch { fail(); }
  }).finally(() => pendingSessions.delete(child));
  pendingSessions.set(child, task);
  return task;
}

