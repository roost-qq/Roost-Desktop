/** Structured product failures shared by Roost startup services. */

/** Stable product failure codes. */
export const PRODUCT_ERROR_CODES = Object.freeze([
  'RUNTIME_INVALID',
  'PATH_INVALID',
  'INSTALL_DATA_CONFLICT',
  'PROFILE_BUSY',
  'HOST_START_FAILED',
  'PLUGIN_LOAD_FAILED',
  'ROOST_START_FAILED',
  'INSTANCE_CONFLICT',
  'QQ_AUTH_FAILED',
  'MODEL_CHECK_FAILED',
  'DIRECT_LINK_FAILED',
  'SAVE_PENDING',
  'MIGRATION_FAILED',
] as const)

/** A stable product failure code. */
export type ProductErrorCode = (typeof PRODUCT_ERROR_CODES)[number]

/** Product lifecycle stage that owns a failure. */
export type ProductErrorStage =
  | 'install'
  | 'startup'
  | 'runtime'
  | 'host'
  | 'roost'
  | 'qq'
  | 'model'
  | 'shutdown'
  | 'migration'
  | 'update'

/** An immutable diagnostic array. */
export interface DiagnosticArray extends ReadonlyArray<DiagnosticValue> {}

/** A diagnostic object with serializable values. */
export interface DiagnosticObject {
  readonly [key: string]: DiagnosticValue
}

/** A value safe to include in a product diagnostic. */
export type DiagnosticValue =
  | string
  | number
  | boolean
  | null
  | DiagnosticArray
  | DiagnosticObject

/** User-safe and support-addressable product failure data. */
export interface ProductError {
  readonly code: ProductErrorCode
  readonly stage: ProductErrorStage
  readonly reason: string
  readonly retryable: boolean
  readonly diagnosticId: string
  readonly details?: DiagnosticObject
}

/** Fields required to create a product error. */
export interface CreateProductErrorInput {
  readonly code: ProductErrorCode
  readonly stage: ProductErrorStage
  readonly reason: string
  readonly retryable: boolean
  readonly diagnosticId: string
  readonly details?: DiagnosticObject
}

/**
 * Validate and freeze product failure data.
 * @param input - Failure code, lifecycle stage, and diagnostic identifiers.
 * @returns Immutable product error data.
 */
export function createProductError(input: CreateProductErrorInput): ProductError {
  if (input.reason.trim().length === 0) {
    throw new TypeError('Product error reason must not be empty.')
  }

  if (input.diagnosticId.trim().length === 0) {
    throw new TypeError('Product error diagnosticId must not be empty.')
  }

  return Object.freeze({
    code: input.code,
    stage: input.stage,
    reason: input.reason,
    retryable: input.retryable,
    diagnosticId: input.diagnosticId,
    ...(input.details === undefined ? {} : { details: input.details }),
  })
}
