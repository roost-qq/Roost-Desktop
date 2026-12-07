/** Serialize packaging runs that write one Desktop target output tree. */

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const DEFAULT_LOCK_ROOT = resolve(import.meta.dirname, '..', '.desktop-build', 'locks')

interface DesktopPackageTargetLockRecord {
  readonly ownerToken: string
  readonly pid: number
}

/** Options for a Desktop package target lock used by tests and the package entry. */
export interface DesktopPackageTargetLockOptions {
  /** Directory containing target lock files. */
  readonly directory?: string
}

/** The requested target is already owned by another package process. */
export class DesktopPackageTargetBusyError extends Error {
  readonly code = 'DESKTOP_PACKAGE_TARGET_BUSY'
  readonly target: string
  readonly lockPath: string

  /** Record the target whose exclusive ownership could not be acquired. */
  constructor(target: string, lockPath: string) {
    super(`desktop package: ${target} is busy; another package owns ${lockPath}`)
    this.name = 'DesktopPackageTargetBusyError'
    this.target = target
    this.lockPath = lockPath
  }
}

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error
}

/**
 * Hold one target's exclusive package lock for the complete packaging operation.
 * The `wx`-created lock records a unique owner token and PID. Contention fails
 * immediately and never takes over or removes an existing lock. Release removes
 * the file only while it still contains this invocation's complete owner record.
 * @param target - Fixed Desktop target name.
 * @param operation - Complete target build and packaging work.
 * @param options - Optional lock directory override for focused tests.
 * @returns The operation result.
 */
export async function withDesktopPackageTargetLock<T>(
  target: string,
  operation: () => Promise<T>,
  options: DesktopPackageTargetLockOptions = {},
): Promise<T> {
  const directory = options.directory ?? DEFAULT_LOCK_ROOT
  const lockPath = join(directory, `${target}.lock`)
  const record: DesktopPackageTargetLockRecord = { ownerToken: randomUUID(), pid: process.pid }
  const serializedRecord = `${JSON.stringify(record)}\n`
  mkdirSync(directory, { recursive: true })
  try {
    writeFileSync(lockPath, serializedRecord, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (isErrnoException(error) && error.code === 'EEXIST') throw new DesktopPackageTargetBusyError(target, lockPath)
    throw error
  }

  let operationError: unknown
  let operationFailed = false
  try {
    return await operation()
  } catch (error) {
    operationError = error
    operationFailed = true
    throw error
  } finally {
    try {
      if (readFileSync(lockPath, 'utf8') === serializedRecord) rmSync(lockPath, { force: true })
    } catch (error) {
      if (!isErrnoException(error) || error.code !== 'ENOENT') {
        if (operationFailed) {
          throw new AggregateError([operationError, error], `desktop package: ${target} operation and lock cleanup both failed`)
        }
        throw error
      }
    }
  }
}
