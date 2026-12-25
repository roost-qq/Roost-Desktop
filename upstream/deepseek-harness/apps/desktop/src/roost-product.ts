/** Early Roost Desktop product selection, cold-identity isolation, and display copy. */

import { win32 } from 'node:path'
import { valid } from 'semver'
import type { ResolvedProductPaths } from './roost/path-service.ts'
import { resolveProductPaths } from './roost/path-service.ts'
import { PRODUCT_CONFIG } from './roost/product-config.ts'

/** Electron operations that must complete before the shell reads product-owned paths. */
export interface RoostProductApplication {
  setName(name: string): void
  setAppUserModelId(id: string): void
  setPath(name: 'userData' | 'sessionData' | 'logs', path: string): void
}

/** A recognized packaged Roost release. */
export interface RoostDesktopProduct {
  readonly kind: 'roost'
  readonly appId: typeof PRODUCT_CONFIG.identity.appId
  readonly productName: typeof PRODUCT_CONFIG.identity.productName
  readonly productRelease: string
  readonly updateMode: 'manual'
  readonly isDevelopment: boolean
  readonly paths: ResolvedProductPaths
  readonly manifest: unknown
}

/** The unchanged upstream DeepSeek Harness product. */
export interface UpstreamDesktopProduct {
  readonly kind: 'upstream'
  readonly manifest: unknown
}

/** Either the isolated Roost product or unchanged upstream behavior. */
export type DesktopProduct = RoostDesktopProduct | UpstreamDesktopProduct

/** Inputs used to select and initialize a desktop product before path reads. */
export interface BootstrapDesktopProductOptions {
  readonly application: RoostProductApplication
  readonly environment: NodeJS.ProcessEnv
  readonly isPackaged: boolean
  readonly installationDirectory: string
  readonly manifest: unknown
  readonly platform: string
  readonly arch: string
  readonly preparePath?: (path: string) => void
}

interface RoostPackageMetadata {
  readonly productRelease: string
  readonly updateMode: 'manual'
}

const MANAGED_ENVIRONMENT_KEYS = new Set([
  'DSH_HOME',
  'DSH_ROOST_DATA',
  'ROOST_HOME',
  'ROOST_DESKTOP_MANAGED',
  'ROOST_DESKTOP_QQ_DIR',
  'ROOST_DESKTOP_WORKSPACE_ROOT',
  'ROOST_DESKTOP_PARENT_ORIGIN',
  'DSH_DESKTOP_USER_DATA_DIR',
])

interface RoostSelection {
  readonly kind: 'roost'
  readonly metadata: RoostPackageMetadata | undefined
}

interface UpstreamSelection {
  readonly kind: 'upstream'
}

type DesktopProductSelection = RoostSelection | UpstreamSelection

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function environmentValue(
  environment: Readonly<Record<string, string | undefined>>,
  key: string,
): string | undefined {
  const normalizedKey = key.toUpperCase()
  for (const [candidateKey, value] of Object.entries(environment)) {
    if (candidateKey.toUpperCase() === normalizedKey) return value
  }
  return undefined
}

function parsePackagedMetadata(manifest: unknown): RoostPackageMetadata | undefined {
  if (!isRecord(manifest)) throw new Error('desktop product: package metadata must be an object')
  const marker = manifest.roostDesktop
  if (marker === undefined) return undefined
  if (!isRecord(marker)) throw new Error('desktop product: roostDesktop metadata must be an object')

  const productRelease = marker.productRelease
  if (typeof productRelease !== 'string' || valid(productRelease) === null) {
    throw new Error('desktop product: roostDesktop.productRelease must be a semantic version')
  }
  if (marker.updateMode !== 'manual') {
    throw new Error('desktop product: roostDesktop.updateMode must be manual')
  }
  if (manifest.dshDesktopAppId !== PRODUCT_CONFIG.identity.appId) {
    throw new Error(`desktop product: dshDesktopAppId must be ${PRODUCT_CONFIG.identity.appId}`)
  }
  if (marker.product !== undefined && marker.product !== 'roost') {
    throw new Error('desktop product: roostDesktop.product must be roost')
  }
  if (marker.appId !== undefined && marker.appId !== PRODUCT_CONFIG.identity.appId) {
    throw new Error(`desktop product: roostDesktop.appId must be ${PRODUCT_CONFIG.identity.appId}`)
  }
  if (marker.productName !== undefined && marker.productName !== PRODUCT_CONFIG.identity.productName) {
    throw new Error(`desktop product: roostDesktop.productName must be ${PRODUCT_CONFIG.identity.productName}`)
  }

  return { productRelease, updateMode: 'manual' }
}

/**
 * Select Roost from a packaged marker or the explicit development opt-in.
 * @param options - Package metadata, packaged state, environment, and runtime platform.
 * @returns A recognized Roost release or the unchanged upstream product.
 */
export function selectDesktopProduct(
  options: Pick<BootstrapDesktopProductOptions, 'environment' | 'isPackaged' | 'manifest' | 'platform' | 'arch'>,
): DesktopProductSelection {
  const packagedMetadata = options.isPackaged ? parsePackagedMetadata(options.manifest) : undefined
  const developmentSelection = !options.isPackaged
    && environmentValue(options.environment, 'DSH_DESKTOP_PRODUCT') === 'roost'
  if (packagedMetadata === undefined && !developmentSelection) return { kind: 'upstream' }

  if (options.platform !== 'win32' || options.arch !== 'x64') {
    throw new Error('desktop product: Roost Desktop requires win32 x64')
  }

  return { kind: 'roost', metadata: packagedMetadata }
}

/**
 * Set the Electron identity and isolated paths before any product-owned path read.
 * @param options - Product metadata, Electron application, environment, and installation root.
 * @returns The selected product and its canonical path set when Roost is active.
 */
export function bootstrapDesktopProduct(options: BootstrapDesktopProductOptions): DesktopProduct {
  const selection = selectDesktopProduct(options)
  if (selection.kind === 'upstream') return { kind: 'upstream', manifest: options.manifest }

  const explicitRoot = environmentValue(options.environment, 'ROOST_DESKTOP_DATA_ROOT')
  const paths = resolveProductPaths({
    environment: options.environment,
    installationDirectory: options.installationDirectory,
    diagnosticId: 'desktop-product:roost',
    ...(explicitRoot === undefined ? {} : { dataRoot: explicitRoot }),
  })

  options.application.setName(PRODUCT_CONFIG.identity.productName)
  options.application.setAppUserModelId(PRODUCT_CONFIG.identity.appId)
  for (const path of [paths.shell, paths.sessionData, paths.logs, paths.roostHome]) options.preparePath?.(path)
  options.application.setPath('userData', paths.shell)
  options.application.setPath('sessionData', paths.sessionData)
  options.application.setPath('logs', paths.logs)

  for (const key of Object.keys(options.environment)) {
    if (MANAGED_ENVIRONMENT_KEYS.has(key.toUpperCase())) {
      Reflect.deleteProperty(options.environment, key)
    }
  }
  Object.assign(options.environment, paths.environmentOverrides)
  options.environment.ROOST_DESKTOP_MANAGED = '1'
  options.environment.ROOST_DESKTOP_PARENT_ORIGIN = 'dsh-app://app'
  options.environment.DSH_DESKTOP_USER_DATA_DIR = paths.shell

  return {
    kind: 'roost',
    appId: PRODUCT_CONFIG.identity.appId,
    productName: PRODUCT_CONFIG.identity.productName,
    productRelease: selection.metadata?.productRelease ?? 'development',
    updateMode: 'manual',
    isDevelopment: !options.isPackaged,
    paths,
    manifest: options.manifest,
  }
}

/**
 * Resolve the only accepted packaged QQ program path or the explicit development path.
 * @param product - Recognized Roost product.
 * @param environment - Desktop process environment.
 * @param resourcesPath - Installed Electron resources directory.
 * @returns Absolute QQ program directory owned by this release or the explicit development workspace.
 */
export function resolveRoostProgramDirectory(
  product: RoostDesktopProduct,
  environment: Readonly<Record<string, string | undefined>>,
  resourcesPath: string,
): string {
  if (!product.isDevelopment) return win32.join(resourcesPath, 'roost-qq')
  const programDirectory = environmentValue(environment, 'ROOST_DESKTOP_SEED_DIR')?.trim()
  if (programDirectory === undefined || programDirectory.length === 0) {
    throw new Error('desktop product: ROOST_DESKTOP_SEED_DIR is required for a Roost development launch')
  }
  if (!win32.isAbsolute(programDirectory)) {
    throw new Error('desktop product: ROOST_DESKTOP_SEED_DIR must be an absolute Windows path')
  }
  return programDirectory
}

/**
 * Replace the upstream product token in locale-owned copy for the active product.
 * @param product - Current desktop product.
 * @param message - Existing localized DeepSeek Harness copy.
 * @returns The same copy for upstream, or copy naming Roost Desktop.
 */
export function desktopProductMessage(product: DesktopProduct, message: string): string {
  return product.kind === 'roost' ? message.replaceAll('DeepSeek Harness', product.productName) : message
}

/**
 * Keep Roost independent of the upstream account welcome flow.
 * @param product - Current desktop product.
 * @param upstreamNeedsWelcome - Whether upstream's credential state requests the welcome page.
 * @returns Whether the welcome window should be opened.
 */
export function shouldShowDesktopWelcome(product: DesktopProduct, upstreamNeedsWelcome: boolean): boolean {
  return product.kind !== 'roost' && upstreamNeedsWelcome
}

/**
 * Return the product-owned native window title.
 * @param product - Current desktop product.
 * @param upstreamTitle - Upstream's document title.
 * @returns Roost branding or the unchanged upstream title.
 */
export function desktopWindowTitle(product: DesktopProduct, upstreamTitle = 'DeepSeek Harness'): string {
  return product.kind === 'roost' ? product.productName : upstreamTitle
}

/** Product and core versions shown by native About surfaces. */
export type DesktopAboutVersion =
  | { readonly version: string; readonly coreVersion?: undefined }
  | { readonly version: string; readonly coreVersion: string }

/**
 * Keep the independent Roost release visible alongside the unchanged DSH core version.
 * @param product - Current desktop product.
 * @param coreVersion - Version reported by Electron package metadata.
 * @returns Product version data for native About surfaces.
 */
export function desktopAboutVersion(product: DesktopProduct, coreVersion: string): DesktopAboutVersion {
  return product.kind === 'roost'
    ? { version: product.productRelease, coreVersion }
    : { version: coreVersion }
}
