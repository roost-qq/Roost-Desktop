/** Resolve the product-specific directories and executable inside a packaged Desktop artifact. */

import { join } from 'node:path'
import { resolveRoostDesktopProduct } from './roost-product-environment.mjs'

type DesktopTargetName = 'mac-arm64' | 'mac-x64' | 'win-x64'

/** Product paths exposed to packaged runtime smoke tests. */
export interface PackagedRuntimePaths {
  readonly application: string
  readonly resources: string
  readonly executable: string
}

/**
 * Resolve packaged paths for the selected Desktop product.
 * @param artifacts - Target artifact directory.
 * @param target - Desktop target name.
 * @param environment - Environment used to select an optional product.
 * @returns The application root, resources directory, and executable.
 */
export function packagedRuntimePaths(
  artifacts: string,
  target: DesktopTargetName,
  environment: NodeJS.ProcessEnv = process.env,
): PackagedRuntimePaths {
  const productName = resolveRoostDesktopProduct(environment)?.productName ?? 'DeepSeek Harness'
  const windows = target === 'win-x64'
  const application = windows
    ? join(artifacts, 'win-unpacked')
    : join(artifacts, target === 'mac-arm64' ? 'mac-arm64' : 'mac', `${productName}.app`, 'Contents')
  return {
    application,
    resources: join(application, windows ? 'resources' : 'Resources'),
    executable: windows ? join(application, `${productName}.exe`) : join(application, 'MacOS', productName),
  }
}
