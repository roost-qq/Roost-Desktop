/** Fixed identity packaged and consumed by Roost Desktop. */
export interface RoostDesktopProduct {
  readonly product: 'roost'
  readonly appId: 'com.roost.desktop'
  readonly productName: 'Roost Desktop'
  /** Product release independent of the upstream DSH source version. */
  readonly productRelease: '0.4.0-beta.10'
  readonly updateMode: 'manual'
}

/** Fixed identity packaged in Roost Desktop. */
export const ROOST_DESKTOP_PRODUCT: RoostDesktopProduct

/** Runtime metadata contract consumed by the Roost Desktop main process. */
export const ROOST_DESKTOP_METADATA: Readonly<{
  productRelease: '0.4.0-beta.10'
  updateMode: 'manual'
}>

/**
 * Select Roost Desktop only when its product marker is explicit.
 * @param environment Packaging or packaged-application environment.
 * @returns The fixed Roost identity, or undefined for non-Roost builds.
 */
export function resolveRoostDesktopProduct(environment: NodeJS.ProcessEnv): RoostDesktopProduct | undefined

/**
 * Reject Roost packaging outside its fixed Windows x64 unsigned mode.
 * @param environment Packaging environment.
 * @param target Requested build target.
 * @param options Requested signing mode.
 * @returns The fixed Roost identity when explicitly selected.
 */
export function validateRoostDesktopProduct(
  environment: NodeJS.ProcessEnv,
  target: { platform: NodeJS.Platform, arch: string },
  options: { unsigned: boolean },
): RoostDesktopProduct | undefined

/**
 * Create an isolated Roost packaging environment without reading release dotenv files.
 * @param environment Parent environment retained for build tools and networking.
 * @returns Environment containing the fixed Roost identity and unsigned mode.
 */
export function roostDesktopBuildEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv

/**
 * Resolve the explicit absolute seed source passed to a Roost build.
 * @param environment Packaging environment.
 * @returns Absolute seed directory waiting for the beforePack inventory check.
 */
export function resolveRoostDesktopSeedDirectory(environment: NodeJS.ProcessEnv): string

/**
 * Validate the seed resource independently from the dsh runtime before electron-builder packs it.
 * @param directory Absolute seed source directory.
 * @returns Validated managed file count and seed version.
 */
export function validateRoostDesktopSeedDirectory(
  directory: string,
): Promise<{ fileCount: number, version: string }>
