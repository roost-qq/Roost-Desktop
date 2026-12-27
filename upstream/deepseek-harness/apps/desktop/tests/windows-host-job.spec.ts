import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DesktopHostProcess } from '../src/host-process.ts'
import {
  createWindowsHostJob,
  ROOST_DESKTOP_HOST_JOB_NAME,
  WINDOWS_HOST_JOB_BOOTSTRAP_SOURCE,
  windowsHostJobArguments,
  windowsHostJobEnabled,
  windowsHostJobEnvironment,
  type WindowsJobKoffi,
} from '../src/windows-host-job.ts'

const roots: string[] = []
const hosts: DesktopHostProcess[] = []

function temporaryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-windows-host-job-'))
  roots.push(root)
  return root
}

function writeKoffi(runtime: string): void {
  const packageRoot = join(runtime, 'node_modules', 'koffi')
  mkdirSync(packageRoot, { recursive: true })
  writeFileSync(join(packageRoot, 'package.json'), '{"name":"koffi","main":"index.cjs"}\n')
  writeFileSync(join(packageRoot, 'index.cjs'), `
const { appendFileSync } = require('node:fs')
const { join } = require('node:path')
const log = process.env.ROOST_TEST_JOB_LOG ?? join(__dirname, '..', '..', 'job.log')
const record = name => appendFileSync(log, process.pid + ':' + name + '\\n')
module.exports = {
  pointer: () => 'void *',
  load: () => ({
    func: (_convention, name) => (...args) => {
      record(name)
      if (name === 'CreateJobObjectW' || name === 'OpenJobObjectW') return 1n
      if (name === 'GetCurrentProcess') return 2n
      if (name === 'SetInformationJobObject' || name === 'AssignProcessToJobObject'
        || name === 'CloseHandle') return 1
      if (name === 'GetLastError') return 123
      throw new Error('unexpected Win32 binding: ' + name)
    },
  }),
}
`)
}

function runtimeWithEntry(entrySource: string): { readonly runtime: string; readonly logPath: string } {
  const runtime = temporaryRoot()
  const logPath = join(runtime, 'job.log')
  writeFileSync(join(runtime, 'package.json'), '{"name":"managed-test-runtime","type":"module"}\n')
  writeKoffi(runtime)
  const packageRoot = join(runtime, 'node_modules', '@deepseek-ai', 'dsh-desktop-host')
  mkdirSync(join(packageRoot, 'lib'), { recursive: true })
  writeFileSync(join(packageRoot, 'package.json'), '{"name":"@deepseek-ai/dsh-desktop-host","type":"module"}\n')
  writeFileSync(join(packageRoot, 'lib', 'index.js'), entrySource)
  return { runtime, logPath }
}

function jobEvents(logPath: string): string[] {
  return readFileSync(logPath, 'utf8').trim().split(/\r?\n/u).map(line => line.slice(line.indexOf(':') + 1))
}

function fakeParentKoffi(results: {
  readonly create?: bigint | object | null
  readonly configure?: number
  readonly close?: number
} = {}): {
  readonly koffi: WindowsJobKoffi
  readonly create: ReturnType<typeof vi.fn>
  readonly configure: ReturnType<typeof vi.fn>
  readonly close: ReturnType<typeof vi.fn>
  readonly information: () => Buffer
} {
  let information = Buffer.alloc(0)
  const create = vi.fn(() => results.create === undefined ? 50n : results.create)
  const configure = vi.fn((_job: unknown, _infoClass: unknown, info: unknown) => {
    if (!Buffer.isBuffer(info)) throw new TypeError('expected Job information buffer')
    information = Buffer.from(info)
    return results.configure ?? 1
  })
  const close = vi.fn(() => results.close ?? 1)
  return {
    koffi: {
      load: () => ({
        func: (_convention: string, name: string) => {
          if (name === 'CreateJobObjectW') return create
          if (name === 'SetInformationJobObject') return configure
          if (name === 'CloseHandle') return close
          if (name === 'GetLastError') return () => 87
          throw new Error(`unexpected binding ${name}`)
        },
      }),
    },
    create,
    configure,
    close,
    information: () => information,
  }
}

afterEach(async () => {
  await Promise.all(hosts.splice(0).map(host => host.stop()))
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('Windows Host Job', () => {
  it.each([
    [{ ROOST_DESKTOP_MANAGED: '1' }, 'win32', true],
    [{ ROOST_DESKTOP_MANAGED: '1' }, 'darwin', false],
    [{ ROOST_DESKTOP_MANAGED: 'true' }, 'win32', false],
    [{}, 'win32', false],
  ] as const)('enables only for the exact managed marker on Windows', (environment, platform, expected) => {
    expect(windowsHostJobEnabled(environment, platform)).toBe(expected)
  })

  it('preserves the entry and its runtime/profile argument positions after a fixed bootstrap', () => {
    const args = windowsHostJobArguments(['--expose-internals', '--inspect=127.0.0.1:9'], 'host entry',
      ['runtime', 'profile', '', 'pnpm', 'node'])
    expect(args.slice(0, 3)).toEqual(['--expose-internals', '--inspect=127.0.0.1:9', '--eval'])
    expect(args[3]).toBe(WINDOWS_HOST_JOB_BOOTSTRAP_SOURCE)
    expect(args.slice(4)).toEqual(['--', 'host entry', 'runtime', 'profile', '', 'pnpm', 'node'])
  })

  it('adds the Job name without changing the caller environment', () => {
    const environment = { PATH: 'runtime-path' }
    expect(windowsHostJobEnvironment(environment, 'Local\\RoostDesktop-test')).toEqual({
      PATH: 'runtime-path',
      [ROOST_DESKTOP_HOST_JOB_NAME]: 'Local\\RoostDesktop-test',
    })
    expect(environment).toEqual({ PATH: 'runtime-path' })
  })

  it('creates a named 144-byte kill-on-close Job and closes its final parent handle once', () => {
    const fake = fakeParentKoffi()
    const job = createWindowsHostJob('ignored', {
      createJobName: () => 'Local\\RoostDesktop-fixed',
      loadKoffi: () => fake.koffi,
    })
    expect(job.jobName).toBe('Local\\RoostDesktop-fixed')
    expect(fake.create).toHaveBeenCalledWith(null, job.jobName)
    expect(fake.information()).toHaveLength(144)
    expect(fake.information().readUInt32LE(16)).toBe(0x2000)
    job.close()
    job.close()
    expect(fake.close).toHaveBeenCalledOnce()
  })

  it('creates unique Local names with the production generator', () => {
    const fake = fakeParentKoffi()
    const first = createWindowsHostJob('ignored', { loadKoffi: () => fake.koffi })
    const second = createWindowsHostJob('ignored', { loadKoffi: () => fake.koffi })
    expect(first.jobName).toMatch(/^Local\\RoostDesktop-[0-9a-f-]{36}$/u)
    expect(second.jobName).not.toBe(first.jobName)
    first.close()
    second.close()
  })

  it.each([
    [{ create: null }, 'CreateJobObjectW'],
    [{ configure: 0 }, 'SetInformationJobObject'],
    [{ close: 0 }, 'CloseHandle'],
  ] as const)('reports a failed native operation and closes a created handle', (results, operation) => {
    const fake = fakeParentKoffi(results)
    if (operation === 'CloseHandle') {
      const job = createWindowsHostJob('ignored', { loadKoffi: () => fake.koffi })
      expect(() => { job.close() }).toThrow(`${operation} failed (Win32 87)`)
      return
    }
    expect(() => createWindowsHostJob('ignored', { loadKoffi: () => fake.koffi }))
      .toThrow(`${operation} failed (Win32 87)`)
    if (operation === 'SetInformationJobObject') expect(fake.close).toHaveBeenCalledOnce()
  })

  it('joins the Job before running the Host entry as main with a file Worker after top-level await', async () => {
    const { runtime, logPath } = runtimeWithEntry(`
import { appendFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
await new Promise(resolve => setTimeout(resolve, 0))
if (import.meta.main) {
  const workerFlags = await new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url))
    worker.once('message', resolve)
    worker.once('error', reject)
  })
  appendFileSync(process.env.ROOST_TEST_JOB_LOG, process.pid + ':host-execArgv:' + JSON.stringify(process.execArgv) + '\\n')
  appendFileSync(process.env.ROOST_TEST_JOB_LOG, process.pid + ':worker-execArgv:' + JSON.stringify(workerFlags) + '\\n')
  appendFileSync(process.env.ROOST_TEST_JOB_LOG, process.pid + ':ready\\n')
  process.send?.({ type: 'ready' }, () => process.disconnect())
}
`)
    writeFileSync(join(runtime, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'worker.mjs'), `
import { parentPort } from 'node:worker_threads'
parentPort.postMessage(process.execArgv)
`)
    const logRuntime = { ...process.env, ROOST_TEST_JOB_LOG: logPath }
    const originalNodeFlags = ['--expose-internals', '--inspect=127.0.0.1:0']
    const args = windowsHostJobArguments(originalNodeFlags, join(runtime, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js'),
      [runtime, runtime, ''])
    const { spawn } = await import('node:child_process')
    const child = spawn(process.execPath, args, {
      cwd: runtime,
      env: windowsHostJobEnvironment(logRuntime, 'Local\\RoostDesktop-bootstrap'),
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    if (child.stderr === null) throw new Error('bootstrap child stderr was not piped')
    const stderr: Buffer[] = []
    const messages: unknown[] = []
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    child.on('message', message => messages.push(message))
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', (code) => { resolve(code) })
    })
    expect(exitCode, Buffer.concat(stderr).toString()).toBe(0)
    expect(messages).toEqual([{ type: 'ready' }])
    const events = jobEvents(logPath)
    expect(events.slice(0, 5)).toEqual([
      'OpenJobObjectW', 'GetCurrentProcess', 'AssignProcessToJobObject', 'CloseHandle',
      `host-execArgv:${JSON.stringify(originalNodeFlags)}`,
    ])
    const workerEvent = events[5]
    if (workerEvent === undefined) throw new Error('Worker process.execArgv was not recorded')
    const workerFlags: unknown = JSON.parse(workerEvent.slice('worker-execArgv:'.length))
    if (!Array.isArray(workerFlags)) throw new Error('Worker process.execArgv was not an array')
    expect(workerFlags).not.toContain('--input-type=module')
    expect(workerFlags.slice(0, originalNodeFlags.length)).toEqual(originalNodeFlags)
    expect(events[6]).toBe('ready')
  })

  it.each([
    ['assignment', { ASSIGN: '0', CLOSE: '1' }, 'AssignProcessToJobObject'],
    ['close', { ASSIGN: '1', CLOSE: '0' }, 'CloseHandle'],
  ])('stops before business import when bootstrap %s fails', async (_label, results, operation) => {
    const { runtime, logPath } = runtimeWithEntry(`
import { appendFileSync } from 'node:fs'
appendFileSync(process.env.ROOST_TEST_JOB_LOG, process.pid + ':entry\\n')
`)
    const koffiPath = join(runtime, 'node_modules', 'koffi', 'index.cjs')
    const source = readFileSync(koffiPath, 'utf8')
      .replace("if (name === 'SetInformationJobObject' || name === 'AssignProcessToJobObject'\n        || name === 'CloseHandle') return 1",
        `if (name === 'AssignProcessToJobObject') return ${results.ASSIGN}\n      if (name === 'SetInformationJobObject' || name === 'CloseHandle') return ${operation === 'CloseHandle' ? results.CLOSE : '1'}`)
    writeFileSync(koffiPath, source)
    const args = windowsHostJobArguments([], join('node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js'),
      [runtime, runtime, ''])
    const { spawn } = await import('node:child_process')
    const child = spawn(process.execPath, args, {
      cwd: runtime,
      env: windowsHostJobEnvironment({ ...process.env, ROOST_TEST_JOB_LOG: logPath }, 'Local\\RoostDesktop-bootstrap'),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const stderr: Buffer[] = []
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', () => { resolve() })
    })
    expect(Buffer.concat(stderr).toString()).toContain(`${operation} failed`)
    expect(jobEvents(logPath)).not.toContain('entry')
  })

  it.runIf(process.platform === 'win32')('creates the Job before spawn and releases it when the Host exits', async () => {
    const { runtime, logPath } = runtimeWithEntry(`
import { appendFileSync } from 'node:fs'
appendFileSync(process.env.ROOST_TEST_JOB_LOG, process.pid + ':entry\\n')
process.send({ type: 'starting', runId: 'c254ab28-97c9-4382-95e6-2db9c66f98c8' })
process.on('message', message => {
  if (message.type === 'desktop-auth') process.send({ type: 'ready', url: 'http://127.0.0.1:3080/' })
  if (message.type === 'shutdown') process.send({ type: 'shutdown-complete' }, () => process.disconnect())
})
`)
    const host = new DesktopHostProcess(process.execPath, runtime, runtime, {
      environment: { ...process.env, ROOST_DESKTOP_MANAGED: '1', ROOST_TEST_JOB_LOG: logPath },
    })
    hosts.push(host)
    await host.start()
    const eventsBeforeStop = jobEvents(logPath)
    expect(eventsBeforeStop.slice(0, 7)).toEqual([
      'CreateJobObjectW', 'SetInformationJobObject', 'OpenJobObjectW', 'GetCurrentProcess',
      'AssignProcessToJobObject', 'CloseHandle', 'entry',
    ])
    await host.stop()
    expect(jobEvents(logPath).at(-1)).toBe('CloseHandle')
  })

  it.runIf(process.platform === 'win32')('reaps the child and releases its Job if channel setup throws after spawn', async () => {
    const { runtime, logPath } = runtimeWithEntry('setInterval(() => {}, 1000)')
    const failure = new Error('channel setup failed')
    const onFailure = vi.fn()
    const host = new DesktopHostProcess(process.execPath, runtime, runtime, {
      environment: { ...process.env, ROOST_DESKTOP_MANAGED: '1', ROOST_TEST_JOB_LOG: logPath },
      channels: [{ attach: () => { throw failure } }],
      onFailure,
    })
    hosts.push(host)
    await expect(host.start()).rejects.toBe(failure)
    await host.stop()
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(failure)
    const events = readFileSync(logPath, 'utf8').trim().split(/\r?\n/u)
    expect(events.filter(event => event === `${String(process.pid)}:CloseHandle`)).toHaveLength(1)
  })

  it.runIf(process.platform === 'win32')('releases the Job when the Host executable cannot spawn', async () => {
    const { runtime, logPath } = runtimeWithEntry('')
    const host = new DesktopHostProcess(join(runtime, 'missing-node.exe'), runtime, runtime, {
      environment: { ...process.env, ROOST_DESKTOP_MANAGED: '1', ROOST_TEST_JOB_LOG: logPath },
    })
    hosts.push(host)
    await expect(host.start()).rejects.toThrow()
    await host.stop()
    expect(jobEvents(logPath)).toEqual(['CreateJobObjectW', 'SetInformationJobObject', 'CloseHandle'])
  })
})
