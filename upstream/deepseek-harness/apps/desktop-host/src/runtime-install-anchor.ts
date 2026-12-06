/** Select the package manifest that anchors Desktop profile runtime resolution. */

import { join } from 'node:path'

/**
 * Resolve the installation manifest used to load Desktop profile dependencies.
 * @param runtimeDir - packaged Desktop runtime directory.
 * @param environment - process environment containing the Desktop product marker.
 * @returns the runtime-root manifest for Roost-managed builds, otherwise the existing CLI manifest.
 */
export function resolveDesktopInstallAnchor(
  runtimeDir: string,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  if (environment.ROOST_DESKTOP_MANAGED === '1') return join(runtimeDir, 'package.json')
  return join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
}
