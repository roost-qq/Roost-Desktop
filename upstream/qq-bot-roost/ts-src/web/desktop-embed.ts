export const DESKTOP_MANAGED_ENV = 'ROOST_DESKTOP_MANAGED';
export const DESKTOP_PARENT_ORIGIN_ENV = 'ROOST_DESKTOP_PARENT_ORIGIN';

const DEFAULT_FRAME_ANCESTORS = "frame-ancestors 'none'";
const DESKTOP_APP_ORIGIN = 'dsh-app://app';

/**
 * Return the exact Desktop parent origin.
 *
 * The Host-provided value is trusted only when the child was explicitly marked
 * as Desktop-managed. Managed Desktop may provide its fixed application origin;
 * other callers may provide one canonical loopback HTTP(S) origin. Paths,
 * credentials, query strings, fragments, default ports, and arbitrary custom
 * scheme hosts are rejected.
 */
export function desktopParentOrigin(env: Record<string, unknown> = process.env): string | null {
  if (env?.[DESKTOP_MANAGED_ENV] !== '1') return null;
  const raw = String(env?.[DESKTOP_PARENT_ORIGIN_ENV] ?? '').trim();
  if (!raw) return null;
  if (raw === DESKTOP_APP_ORIGIN) return raw;
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (!url.port || !/^\d+$/.test(url.port)) return null;
    const port = Number(url.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return null;
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return raw === url.origin ? raw : null;
  } catch {
    return null;
  }
}

export interface DesktopFramePolicy {
  readonly contentSecurityPolicy: string
  readonly xFrameOptions: 'DENY' | null
  readonly frameAncestorOrigin: string | null
}

/** Change only frame-ancestors/XFO for a valid managed Desktop parent. */
export function desktopFramePolicy(
  mainCsp: string,
  env: Record<string, unknown> = process.env,
): DesktopFramePolicy {
  const origin = desktopParentOrigin(env);
  if (!origin || !mainCsp.includes(DEFAULT_FRAME_ANCESTORS)) {
    return {
      contentSecurityPolicy: mainCsp,
      xFrameOptions: 'DENY',
      frameAncestorOrigin: null,
    };
  }
  return {
    contentSecurityPolicy: mainCsp.replace(
      DEFAULT_FRAME_ANCESTORS,
      `frame-ancestors ${origin}`,
    ),
    xFrameOptions: null,
    frameAncestorOrigin: origin,
  };
}
