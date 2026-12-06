import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import * as DesktopAuthentication from '@deepseek-ai/dsh-host-authentication-desktop'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import {
  assertRoostClientGraph,
  assertRoostRuntimePayload,
  smokeRoostRuntime,
} from '../scripts/smoke-roost-runtime.ts'
import { verifyDesktopRuntime, writeDesktopRuntime } from '../src/runtime-tree.ts'
import { runtimeFixture, writePackage } from './runtime-fixture.ts'

const boundary = vi.hoisted(() => ({
  profile: '',
  environment: {} as NodeJS.ProcessEnv,
  start: vi.fn<() => Promise<{ url: string; injections: []; authenticationCookie: string }>>(),
  stop: vi.fn(async (_requireGraceful?: boolean) => {}),
  run: vi.fn<(_executable: string, _args: string[], _options: { cwd?: string }) => Promise<{ stdout: string; stderr: string }>>(),
}))
vi.mock('../src/host-process.ts', () => ({
  DesktopHostProcess: class {
    constructor(
      _node: string,
      _root: string,
      profile: string,
      options: { environment?: NodeJS.ProcessEnv },
    ) {
      boundary.profile = profile
      boundary.environment = options.environment ?? {}
    }

    start = boundary.start
    stop = boundary.stop
  },
}))
vi.mock('node:child_process', async (importOriginal) => {
  const { promisify } = await import('node:util')
  return {
    ...await importOriginal<typeof import('node:child_process')>(),
    execFile: Object.assign(vi.fn(), { [promisify.custom]: boundary.run }),
  }
})

afterEach(() => {
  boundary.start.mockReset()
  boundary.stop.mockClear()
  boundary.run.mockReset()
  vi.restoreAllMocks()
})

const requiredGraph = {
  available: true,
  ids: [
    'dsh-roost',
    '@deepseek-ai/dsh-client-ui-workspace',
    '@deepseek-ai/dsh-client-ui-settings-models',
    '@deepseek-ai/dsh-client-ui-model-selection',
    '@deepseek-ai/dsh-client-ui-user-questions',
    '@deepseek-ai/dsh-client-ui-reference',
  ],
  roostEntryPresent: true,
  roostFiberPresent: true,
}

it('requires Roost, workspace, model, question, and reference clients while rejecting generalized client surfaces', () => {
  expect(() => { assertRoostClientGraph(requiredGraph) }).not.toThrow()
  expect(() => {
    assertRoostClientGraph({
      ...requiredGraph,
      ids: requiredGraph.ids.filter(id => id !== '@deepseek-ai/dsh-client-ui-workspace'),
    })
  }).toThrow(/omits required package.*dsh-client-ui-workspace/u)
  expect(() => {
    assertRoostClientGraph({
      ...requiredGraph,
      ids: [...requiredGraph.ids, '@deepseek-ai/dsh-client-ui-sidebar-documentpreview'],
    })
  }).toThrow(/retained peripheral package.*dsh-client-ui-sidebar-documentpreview/u)
  for (const id of [
    '@deepseek-ai/dsh-client-ui-plugin-manager',
    '@deepseek-ai/dsh-client-ui-entry-customization',
    '@deepseek-ai/dsh-client-ui-brand-official',
    '@deepseek-ai/dsh-client-ui-open-in-app',
    '@deepseek-ai/dsh-client-ui-settings-account',
    '@deepseek-ai/dsh-client-ui-account-notifications',
    '@deepseek-ai/dsh-client-ui-agent-team',
    '@deepseek-ai/dsh-client-ui-subagent',
    '@deepseek-ai/dsh-client-ui-skill',
    '@deepseek-ai/dsh-client-ui-session-panel',
    '@deepseek-ai/dsh-client-ui-goal',
    '@deepseek-ai/dsh-client-ui-agent-preset',
    '@deepseek-ai/dsh-client-ui-settings-session-log',
    '@deepseek-ai/dsh-client-ui-settings-shell',
    '@deepseek-ai/dsh-client-ui-settings-agent-loop',
    '@deepseek-ai/dsh-client-ui-settings-subagent',
    '@deepseek-ai/dsh-client-ui-settings-web-search',
    '@deepseek-ai/dsh-client-ui-plan',
    '@deepseek-ai/dsh-client-ui-trajectory',
    '@deepseek-ai/dsh-client-ui-action-cards',
    '@deepseek-ai/dsh-client-ui-cordis',
    '@deepseek-ai/dsh-client-ui-deliverables',
  ]) {
    expect(() => {
      assertRoostClientGraph({ ...requiredGraph, ids: [...requiredGraph.ids, id] })
    }).toThrow(/retained peripheral package/u)
  }
  expect(() => {
    assertRoostClientGraph({ ...requiredGraph, roostFiberPresent: false })
  }).toThrow(/no active fiber/u)
})

it('checks archived Roost payload from the sealed descriptor without reading virtual ASAR paths', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-roost-payload-descriptor-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const fixture = runtimeFixture(root)
  const descriptor = {
    ...fixture,
    runtimeEdition: 'roost-lite' as const,
    sharedPackages: [
      ...fixture.sharedPackages,
      { name: 'dsh-roost', version: '1.0.0', path: 'node_modules/dsh-roost' },
    ],
    files: [
      ...fixture.files,
      { path: 'node_modules/dsh-roost/package.json', bytes: 1, sha256: 'a'.repeat(64), executable: false },
      {
        path: 'node_modules/@deepseek-ai/libreoffice-kit/package.json',
        bytes: 1,
        sha256: 'b'.repeat(64),
        executable: false,
      },
    ],
  }
  const archivedRoot = join(root, 'resources', 'app.asar', 'dsh')
  expect(() => { assertRoostRuntimePayload(archivedRoot, descriptor, { checkFilesystem: false }) }).not.toThrow()
  expect(() => {
    assertRoostRuntimePayload(archivedRoot, {
      ...descriptor,
      files: descriptor.files.filter(entry => entry.path !== 'node_modules/dsh-roost/package.json'),
    }, { checkFilesystem: false })
  }).toThrow(/omits node_modules\/dsh-roost\/package\.json/u)
  expect(() => {
    assertRoostRuntimePayload(archivedRoot, {
      ...descriptor,
      files: [
        ...descriptor.files,
        {
          path: 'node_modules/@deepseek-ai/libreoffice-kit-win32-x64/prebuilds.json',
          bytes: 1,
          sha256: 'c'.repeat(64),
          executable: false,
        },
      ],
    }, { checkFilesystem: false })
  }).toThrow(/retained Office engine payload/u)
  expect(() => {
    assertRoostRuntimePayload(join(root, 'prepared-runtime'), descriptor, { checkFilesystem: true })
  }).toThrow(/omits dsh-roost\/package\.json/u)
})

it('uses the real managed Roost profile, authenticated HTTP routes, plugin installation, and graceful teardown', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-roost-lite-smoke-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const fixture = runtimeFixture(root)
  const modules = join(root, 'node_modules')
  writePackage(modules, 'dsh-roost')
  writePackage(modules, '@deepseek-ai/libreoffice-kit')
  const target = { platform: 'win32' as const, arch: 'x64' }
  writeDesktopRuntime(
    root,
    fixture.release,
    [...fixture.sharedPackages.map(entry => entry.name), 'dsh-roost'],
    target,
    { runtimeEdition: 'roost-lite' },
  )
  const runtime = await verifyDesktopRuntime(root, fixture.release.version, target)

  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  const secret = Buffer.alloc(32, 9).toString('base64url')
  const cookie = `dsh-desktop-session=${secret}`
  await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 }).await()
  await ctx.plugin(Connection).await()
  await ctx.plugin(DesktopAuthentication, { readSecret: () => secret }).await()
  const requests: { path: string | undefined; cookie: string | undefined }[] = []
  ctx.on('webserver/request', async (request, _response, next) => {
    requests.push({ path: request.url, cookie: request.headers.cookie })
    await next()
  })
  ctx.effect(() => ctx.webServer.registerFallback({
    handler(request, response) {
      if (request.url === '/') response.end('<html>Roost fixture</html>')
      else if (request.url === '/desktop-roost-smoke-install') response.end('{}')
      else if (request.url === '/desktop-roost-smoke-installed') response.end('installed plugin ready')
      else if (request.url === '/roost/api/status') {
        response.setHeader('content-type', 'application/json')
        response.end('{"ok":true}')
      } else response.writeHead(404).end()
    },
  }))

  boundary.start.mockImplementation(async () => {
    const manifest = JSON.parse(readFileSync(join(boundary.profile, 'package.json'), 'utf8')) as {
      dsh: { profile: { bundles: string[] } }
    }
    expect(manifest.dsh.profile.bundles).toContain('dsh-roost')
    expect(boundary.environment.ROOST_DESKTOP_MANAGED).toBe('1')
    const home = resolve(boundary.profile, '..', '..')
    writeFileSync(join(home, 'roost-lite-client-graph.json'), JSON.stringify(requiredGraph))
    return { url: ctx.webServer.getOrigin(), injections: [], authenticationCookie: cookie }
  })
  boundary.run.mockImplementation(async (_executable, args, options) => {
    const home = options.cwd
    if (home === undefined) throw new Error('missing isolated Home')
    const installed = join(home, 'profiles', 'desktop', 'node_modules', 'desktop-roost-installed-smoke-plugin')
    if (args.includes('add')) cpSync(join(home, 'desktop-roost-installed-smoke-plugin'), installed, { recursive: true })
    else {
      if (!args.includes('remove')) throw new Error('unexpected package-manager operation')
      rmSync(installed, { recursive: true })
    }
    return { stdout: '', stderr: '' }
  })
  vi.spyOn(console, 'log').mockImplementation(() => {})

  const resources = join(root, 'runtime')
  mkdirSync(resources, { recursive: true })
  await smokeRoostRuntime(root, process.execPath, runtime, {}, resources)

  expect(requests.map(request => request.path)).toEqual([
    '/', '/desktop-roost-smoke-install', '/desktop-roost-smoke-installed', '/roost/api/status',
  ])
  expect(requests.every(request => request.cookie === cookie)).toBe(true)
  expect(boundary.stop).toHaveBeenCalledOnce()
  expect(boundary.stop).toHaveBeenCalledWith(true)
  const home = resolve(boundary.profile, '..', '..')
  expect(existsSync(home)).toBe(false)
})
