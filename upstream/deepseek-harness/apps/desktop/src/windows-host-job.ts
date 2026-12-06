/** Windows Job Object ownership for a managed Roost Host process tree. */

import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'

/** Environment field carrying the parent-created Job name into the fixed bootstrap. */
export const ROOST_DESKTOP_HOST_JOB_NAME = 'ROOST_DESKTOP_HOST_JOB_NAME'

/** Parent-side Job handle retained for the Host lifetime. */
export interface WindowsHostJob {
  readonly jobName: string
  /** Close the final parent handle; the OS terminates remaining members when this throws no error. */
  close(): void
}

/** Test seam for the Win32 API module resolved from the packaged runtime. */
export interface WindowsHostJobOptions {
  readonly createJobName?: () => string
  readonly loadKoffi?: (runtimeDir: string) => WindowsJobKoffi
}

/** A checked Win32 invocation failure. */
export class WindowsHostJobError extends Error {
  /**
   * @param api - failing Win32 function.
   * @param win32Code - exact GetLastError value.
   */
  constructor(readonly api: string, readonly win32Code: number) {
    super(`${api} failed (Win32 ${win32Code})`)
    this.name = 'WindowsHostJobError'
  }
}

type NativeHandle = bigint | object
type NativeCall = (...args: readonly unknown[]) => unknown

/** Minimal Koffi library surface used by the parent-side bindings. */
export interface WindowsNativeLibrary {
  func(convention: '__stdcall', name: string, result: string, parameters: readonly string[]): NativeCall
}

/** The Koffi surface used to create and join the Host Job. */
export interface WindowsJobKoffi {
  load(file: string): WindowsNativeLibrary
}

interface ParentBindings {
  readonly createJobObjectW: (attributes: null, name: string) => NativeHandle | null
  readonly setInformationJobObject: (job: NativeHandle, infoClass: number, information: Buffer, length: number) => number
  readonly closeHandle: (handle: NativeHandle) => number
  readonly getLastError: () => number
}

const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION = 9
const JOB_OBJECT_EXTENDED_LIMIT_SIZE = 144
const JOB_OBJECT_EXTENDED_LIMIT_FLAGS_OFFSET = 16

/**
 * Enable managed recovery only for the explicit Roost marker on Windows.
 * @param environment - environment inherited by the Host.
 * @param platform - current Node platform.
 * @returns true only for the exact managed marker on win32.
 */
export function windowsHostJobEnabled(
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): boolean {
  return platform === 'win32' && environment.ROOST_DESKTOP_MANAGED === '1'
}

/**
 * Put the fixed bootstrap ahead of the existing Host entry while preserving entry arguments.
 * @param nodeArguments - Node and inspector flags, in their original order.
 * @param entry - Host entry file.
 * @param entryArguments - runtime, profile, and feature arguments consumed by the Host.
 * @returns arguments whose `process.argv[1]` remains the Host entry.
 */
export function windowsHostJobArguments(
  nodeArguments: readonly string[],
  entry: string,
  entryArguments: readonly string[],
): string[] {
  return [...nodeArguments, '--eval', WINDOWS_HOST_JOB_BOOTSTRAP_SOURCE,
    '--', entry, ...entryArguments]
}

/**
 * Add the parent-created Job name to the Host environment.
 * @param environment - complete Host environment.
 * @param jobName - name returned by {@link createWindowsHostJob}.
 * @returns a copy carrying the fixed bootstrap's Job name.
 */
export function windowsHostJobEnvironment(
  environment: NodeJS.ProcessEnv,
  jobName: string,
): NodeJS.ProcessEnv {
  return { ...environment, [ROOST_DESKTOP_HOST_JOB_NAME]: jobName }
}

function kernel32Bindings(runtimeDir: string, options: WindowsHostJobOptions): ParentBindings {
  const koffi = (options.loadKoffi ?? loadRuntimeKoffi)(runtimeDir)
  const kernel32 = koffi.load('kernel32.dll')
  const bind = (name: string, result: string, parameters: readonly string[]): NativeCall =>
    kernel32.func('__stdcall', name, result, parameters)
  const createJobObjectW = bind('CreateJobObjectW', 'void *', ['void *', 'str16'])
  const setInformationJobObject = bind('SetInformationJobObject', 'int', ['void *', 'int', 'void *', 'uint32'])
  const closeHandle = bind('CloseHandle', 'int', ['void *'])
  const getLastError = bind('GetLastError', 'uint32', [])
  return {
    createJobObjectW(attributes, name) {
      const result = createJobObjectW(attributes, name)
      if (result === null || typeof result === 'bigint' || typeof result === 'object') return result
      throw new TypeError('CreateJobObjectW returned a non-handle value')
    },
    setInformationJobObject(job, infoClass, information, length) {
      const result = setInformationJobObject(job, infoClass, information, length)
      if (typeof result === 'number') return result
      throw new TypeError('SetInformationJobObject returned a non-integer value')
    },
    closeHandle(handle) {
      const result = closeHandle(handle)
      if (typeof result === 'number') return result
      throw new TypeError('CloseHandle returned a non-integer value')
    },
    getLastError() {
      const result = getLastError()
      if (typeof result === 'number') return result
      throw new TypeError('GetLastError returned a non-integer value')
    },
  }
}

function loadRuntimeKoffi(runtimeDir: string): WindowsJobKoffi {
  return createRequire(join(runtimeDir, 'package.json'))('koffi') as WindowsJobKoffi
}

function closeAfterFailure(api: ParentBindings, handle: NativeHandle, failure: WindowsHostJobError): never {
  try {
    if (api.closeHandle(handle) === 0) throw new WindowsHostJobError('CloseHandle', api.getLastError())
  } catch (closeFailure: unknown) {
    throw new AggregateError([failure, closeFailure], 'Windows Host Job cleanup failed')
  }
  throw failure
}

/**
 * Create a named, non-inheritable Job configured to terminate all members when its final handle closes.
 * @param runtimeDir - packaged dsh runtime containing the Koffi closure.
 * @param options - test seams; production defaults resolve Koffi only from `runtimeDir`.
 * @returns the parent-owned Job handle and its bootstrap name.
 */
export function createWindowsHostJob(
  runtimeDir: string,
  options: WindowsHostJobOptions = {},
): WindowsHostJob {
  const api = kernel32Bindings(runtimeDir, options)
  const jobName = (options.createJobName ?? (() => `Local\\RoostDesktop-${randomUUID()}`))()
  const handle = api.createJobObjectW(null, jobName)
  if (handle === null) throw new WindowsHostJobError('CreateJobObjectW', api.getLastError())

  const information = Buffer.alloc(JOB_OBJECT_EXTENDED_LIMIT_SIZE)
  information.writeUInt32LE(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_OBJECT_EXTENDED_LIMIT_FLAGS_OFFSET)
  if (api.setInformationJobObject(
    handle,
    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
    information,
    information.length,
  ) === 0) {
    closeAfterFailure(api, handle, new WindowsHostJobError('SetInformationJobObject', api.getLastError()))
  }

  let closed = false
  return {
    jobName,
    close(): void {
      if (closed) return
      if (api.closeHandle(handle) === 0) throw new WindowsHostJobError('CloseHandle', api.getLastError())
      closed = true
    },
  }
}

/**
 * Fixed child bootstrap. It joins the existing user Job before importing any Host business code.
 * The Job name arrives through the environment, so the source and argv structure stay constant.
 */
export const WINDOWS_HOST_JOB_BOOTSTRAP_SOURCE = String.raw`
import { createRequire, runMain } from 'node:module'
import { join } from 'node:path'

  const runtimeDir = process.argv[2]
  const entry = process.argv[1]
  const jobName = process.env.ROOST_DESKTOP_HOST_JOB_NAME
  if (entry === undefined || runtimeDir === undefined || jobName === undefined) {
    throw new Error('Roost Host Job bootstrap received incomplete arguments')
  }
  const koffi = createRequire(join(runtimeDir, 'package.json'))('koffi')
  const kernel32 = koffi.load('kernel32.dll')
  const voidPointer = koffi.pointer('void')
  const bind = (name, result, parameters) => kernel32.func('__stdcall', name, result, parameters)
  const openJobObjectW = bind('OpenJobObjectW', voidPointer, ['uint32', 'int', 'str16'])
  const assignProcessToJobObject = bind('AssignProcessToJobObject', 'int', ['void *', 'void *'])
  const getCurrentProcess = bind('GetCurrentProcess', voidPointer, [])
  const closeHandle = bind('CloseHandle', 'int', ['void *'])
  const getLastError = bind('GetLastError', 'uint32', [])
  const fail = (api) => { throw new Error(api + ' failed (Win32 ' + getLastError() + ')') }

  const job = openJobObjectW(0x0001, 0, jobName)
  if (job === null) fail('OpenJobObjectW')
  let assigned = false
  try {
    if (assignProcessToJobObject(job, getCurrentProcess()) === 0) fail('AssignProcessToJobObject')
    assigned = true
  } finally {
    if (closeHandle(job) === 0) {
      if (assigned) fail('CloseHandle')
      else {
        const code = getLastError()
        throw new Error('CloseHandle failed (Win32 ' + code + ') after OpenJobObjectW failure')
      }
    }
  }
  // Restore the caller-owned Node flags before the Host creates workers.
  const bootstrapFlags = process.execArgv.slice(-2)
  if (bootstrapFlags[0] !== '--eval' ||
    !bootstrapFlags[1]?.startsWith("\nimport { createRequire, runMain } from 'node:module'")) {
    throw new Error('Roost Host Job bootstrap received an unexpected process.execArgv layout')
  }
  process.execArgv.splice(-2, 2)
  runMain(entry)
`
