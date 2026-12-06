/** Central parsing for Roost Desktop filesystem roots and child-process isolation. */

import { win32 } from 'node:path'
import {
  createProductError,
  type DiagnosticValue,
  type ProductError,
  type ProductErrorCode,
} from './errors.ts'
import { PRODUCT_CONFIG } from './product-config.ts'

const PROTECTED_CHILD_ENVIRONMENT_KEYS = new Set([
  'DSH_HOME',
  'DSH_ROOST_DATA',
  'ROOST_HOME',
])

/** Inputs used to validate the installation and data roots. */
export interface PathServiceOptions {
  readonly environment: Readonly<Record<string, string | undefined>>
  readonly installationDirectory: string
  readonly dataRoot?: string
  readonly diagnosticId: string
}

/** Environment values inherited by every managed child process. */
export interface PathEnvironmentOverrides {
  readonly DSH_HOME: string
  readonly DSH_ROOST_DATA: string
  readonly ROOST_HOME: string
}

/** All product-owned filesystem paths derived from one data root. */
export interface ResolvedProductPaths {
  readonly dataRoot: string
  readonly shell: string
  readonly sessionData: string
  readonly dshHome: string
  readonly dshRoostData: string
  readonly roostHome: string
  readonly desktop: string
  readonly logs: string
  readonly backups: string
  readonly staging: string
  readonly updates: string
  readonly environmentOverrides: PathEnvironmentOverrides
  readonly childEnvironment: Readonly<Record<string, string>>
}

interface PathFailure {
  readonly code: ProductErrorCode
  readonly reason: string
  readonly details?: Readonly<Record<string, DiagnosticValue>>
}

/** A stable startup error that also carries its serializable product-error representation. */
export class PathServiceError extends Error implements ProductError {
  readonly code: ProductErrorCode
  readonly stage = 'startup'
  readonly reason: string
  readonly retryable = false
  readonly diagnosticId: string
  readonly details?: Readonly<Record<string, DiagnosticValue>>
  readonly contract: ProductError

  /**
   * @param failure - Validated failure code and safe diagnostic details.
   * @param diagnosticId - Stable support identifier for this startup path.
   */
  constructor(failure: PathFailure, diagnosticId: string) {
    super(failure.reason)
    this.name = 'PathServiceError'
    this.code = failure.code
    this.reason = failure.reason
    this.diagnosticId = diagnosticId
    if (failure.details !== undefined) this.details = failure.details
    this.contract = createProductError({
      code: failure.code,
      stage: this.stage,
      reason: failure.reason,
      retryable: this.retryable,
      diagnosticId,
      ...(failure.details === undefined ? {} : { details: failure.details }),
    })
  }
}

/**
 * Resolve isolated paths through the canonical path rules.
 * @param options - Process environment, installation root, optional explicit data root, and diagnostic ID.
 * @returns Frozen product paths and child environment overrides.
 */
export function resolveProductPaths(
  options: PathServiceOptions,
): ResolvedProductPaths {
  const diagnosticId = options.diagnosticId.trim()
  if (diagnosticId.length === 0) {
    throw new TypeError('PathService diagnosticId must not be empty.')
  }

  const installationDirectory = normalizeAbsoluteWindowsPath(
    options.installationDirectory,
    'installationDirectory',
    diagnosticId,
  )
  const dataRoot = resolveDataRoot(options, diagnosticId)

  if (
    isSameOrNested(installationDirectory, dataRoot) ||
    isSameOrNested(dataRoot, installationDirectory)
  ) {
    throw pathError(
      {
        code: 'INSTALL_DATA_CONFLICT',
        reason:
          'The product data root and installation directory must not overlap.',
        details: {
          installationDirectory,
          dataRoot,
        },
      },
      diagnosticId,
    )
  }

  const environmentOverrides: PathEnvironmentOverrides = Object.freeze({
    DSH_HOME: win32.join(dataRoot, 'dsh-home'),
    DSH_ROOST_DATA: win32.join(dataRoot, 'dsh-roost'),
    ROOST_HOME: win32.join(dataRoot, 'services', 'roost'),
  })

  return Object.freeze({
    dataRoot,
    shell: win32.join(dataRoot, 'shell'),
    sessionData: win32.join(dataRoot, 'shell', 'session'),
    dshHome: environmentOverrides.DSH_HOME,
    dshRoostData: environmentOverrides.DSH_ROOST_DATA,
    roostHome: environmentOverrides.ROOST_HOME,
    desktop: win32.join(dataRoot, 'desktop'),
    logs: win32.join(dataRoot, 'logs'),
    backups: win32.join(dataRoot, 'backups'),
    staging: win32.join(dataRoot, 'staging'),
    updates: win32.join(dataRoot, 'updates'),
    environmentOverrides,
    childEnvironment: createChildEnvironment(
      options.environment,
      environmentOverrides,
    ),
  })
}

/** Compatibility facade for callers that use the service-style API. */
export const PathService = Object.freeze({ resolve: resolveProductPaths })

/** Compatibility type for path-service consumers. */
export type PathService = typeof PathService

function resolveDataRoot(
  options: PathServiceOptions,
  diagnosticId: string,
): string {
  if (options.dataRoot !== undefined) {
    return normalizeAbsoluteWindowsPath(
      options.dataRoot,
      'dataRoot',
      diagnosticId,
    )
  }

  const localAppData = findEnvironmentValue(options.environment, 'LOCALAPPDATA')
  if (localAppData === undefined || localAppData.trim().length === 0) {
    throw pathError(
      {
        code: 'PATH_INVALID',
        reason:
          'LOCALAPPDATA or an explicit absolute dataRoot is required; no home-directory fallback is allowed.',
      },
      diagnosticId,
    )
  }

  const normalizedLocalAppData = normalizeAbsoluteWindowsPath(
    localAppData,
    'LOCALAPPDATA',
    diagnosticId,
  )
  return win32.join(
    normalizedLocalAppData,
    PRODUCT_CONFIG.paths.localAppDataDirectoryName,
  )
}

function normalizeAbsoluteWindowsPath(
  value: string,
  fieldName: string,
  diagnosticId: string,
): string {
  const trimmed = value.trim()
  if (
    trimmed.length === 0 ||
    trimmed.includes('\0') ||
    !isWindowsAbsoluteRoot(trimmed)
  ) {
    throw pathError(
      {
        code: 'PATH_INVALID',
        reason: `${fieldName} must be an absolute Windows path.`,
        details: {
          field: fieldName,
          value,
        },
      },
      diagnosticId,
    )
  }

  return win32.normalize(trimmed)
}

function isWindowsAbsoluteRoot(value: string): boolean {
  if (/^[A-Za-z]:[\\/]/u.test(value)) {
    return true
  }

  if (/^\\\\[?.][\\/]/u.test(value)) {
    return true
  }

  return /^\\\\[^\\/]+[\\/][^\\/]+/u.test(value)
}

function isSameOrNested(parent: string, child: string): boolean {
  const relative = win32.relative(parent.toLowerCase(), child.toLowerCase())
  return (
    relative === '' ||
    (relative !== '..' &&
      !relative.startsWith(`..${win32.sep}`) &&
      !win32.isAbsolute(relative))
  )
}

function findEnvironmentValue(
  environment: Readonly<Record<string, string | undefined>>,
  key: string,
): string | undefined {
  const normalizedKey = key.toUpperCase()
  for (const [candidateKey, value] of Object.entries(environment)) {
    if (candidateKey.toUpperCase() === normalizedKey) {
      return value
    }
  }
  return undefined
}

function createChildEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
  overrides: PathEnvironmentOverrides,
): Readonly<Record<string, string>> {
  const childEnvironment: Record<string, string> = {}

  for (const [key, value] of Object.entries(environment)) {
    if (
      value !== undefined &&
      !PROTECTED_CHILD_ENVIRONMENT_KEYS.has(key.toUpperCase())
    ) {
      childEnvironment[key] = value
    }
  }

  Object.assign(childEnvironment, overrides)
  return Object.freeze(childEnvironment)
}

function pathError(failure: PathFailure, diagnosticId: string): PathServiceError {
  return new PathServiceError(failure, diagnosticId)
}
