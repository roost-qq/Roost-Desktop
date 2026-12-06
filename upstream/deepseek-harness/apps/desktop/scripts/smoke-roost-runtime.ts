/** Exercise the packaged Roost lite runtime without starting Roost core, QQ, or a model request. */

import { execFile } from 'node:child_process'
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { runtimeArchivePath } from '../../desktop-host/src/cli.ts'
import { DesktopHostProcess } from '../src/host-process.ts'
import { applyRoostProfileDefaults, createPluginProfile } from '../src/project-manager.ts'
import type { DesktopRuntimeDescriptor } from '../src/runtime-tree.ts'

const ROOST_BUNDLE = 'dsh-roost'
const REQUIRED_CLIENT_PACKAGES = [
  ROOST_BUNDLE,
  '@deepseek-ai/dsh-client-ui-workspace',
  '@deepseek-ai/dsh-client-ui-settings-models',
  '@deepseek-ai/dsh-client-ui-model-selection',
  '@deepseek-ai/dsh-client-ui-user-questions',
  '@deepseek-ai/dsh-client-ui-reference',
] as const
const ABSENT_CLIENT_PACKAGES = [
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
  '@deepseek-ai/dsh-client-ui-sidebar-documentpreview',
  '@deepseek-ai/dsh-client-ui-sidebar-browser',
  '@deepseek-ai/dsh-client-remote-connection',
  '@deepseek-ai/dsh-client-ui-connector-account',
  '@deepseek-ai/dsh-client-ui-schedule',
  '@deepseek-ai/dsh-client-ui-jobs',
  '@deepseek-ai/dsh-client-ui-workflow-run',
  '@deepseek-ai/dsh-client-ui-message-feedback',
  '@deepseek-ai/dsh-client-product-analytics',
  '@deepseek-ai/dsh-client-ui-creation-recommendations',
  '@deepseek-ai/dsh-client-ui-plugin-recommendations',
] as const

/** Minimal graph facts retained from the Host observer plugin. */
export interface RoostClientGraphSnapshot {
  readonly available: boolean
  readonly ids: readonly string[]
  readonly roostEntryPresent: boolean
  readonly roostFiberPresent: boolean
}

/** Select whether a sealed runtime payload also has a directly readable filesystem tree. */
export interface RoostRuntimePayloadAssertionOptions {
  readonly checkFilesystem?: boolean
}

/**
 * Assert essential Roost payload and all omitted Office engines from a sealed descriptor.
 * Prepared directories are additionally checked on disk; ASAR-contained runtimes rely on
 * the archive integrity already verified by `verifyRuntimeArchive`.
 * @param root - Prepared directory or ASAR-contained dsh directory.
 * @param runtime - Verified runtime descriptor.
 * @param options - Enables direct filesystem checks for a prepared directory.
 * @throws Error when a required payload is absent or an Office engine is retained.
 */
export function assertRoostRuntimePayload(
  root: string,
  runtime: DesktopRuntimeDescriptor,
  options: RoostRuntimePayloadAssertionOptions = {},
): void {
  if (runtime.runtimeEdition !== 'roost-lite') throw new Error('desktop runtime: Roost smoke requires the roost-lite marker')
  if (!runtime.sharedPackages.some(entry => entry.name === ROOST_BUNDLE)) {
    throw new Error('desktop runtime: Roost lite runtime omits the dsh-roost shared package')
  }
  const files = new Set(runtime.files.map(entry => entry.path))
  for (const required of [
    'node_modules/dsh-roost/package.json',
    'node_modules/@deepseek-ai/libreoffice-kit/package.json',
  ]) {
    if (!files.has(required)) throw new Error(`desktop runtime: Roost lite runtime omits ${required}`)
  }
  const officeEngines = [...files].filter(path => (
    /(?:^|\/)node_modules\/@deepseek-ai\/libreoffice-kit-[^/]+(?:\/|$)/u.test(path)
  ))
  if (officeEngines.length > 0) {
    throw new Error(`desktop runtime: Roost lite runtime retained Office engine payload: ${officeEngines[0]}`)
  }
  if (options.checkFilesystem !== true) return
  if (!existsSync(join(root, 'node_modules', ROOST_BUNDLE, 'package.json'))) {
    throw new Error('desktop runtime: prepared Roost lite runtime omits dsh-roost/package.json')
  }
  const deepseekModules = join(root, 'node_modules', '@deepseek-ai')
  if (!existsSync(join(deepseekModules, 'libreoffice-kit', 'package.json'))) {
    throw new Error('desktop runtime: prepared Roost lite runtime omits the LibreOffice JavaScript wrapper')
  }
  const retainedEngines = readdirSync(deepseekModules, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith('libreoffice-kit-'))
  if (retainedEngines.length > 0) {
    throw new Error(`desktop runtime: prepared Roost lite runtime retained Office engine(s): ${retainedEngines.map(entry => entry.name).join(', ')}`)
  }
}

/**
 * Require essential clients and reject clients outside the Roost product surface.
 * @param graph - Snapshot produced by the Host observer inside the isolated profile.
 * @throws Error when the graph is unavailable, omits a required client, or retains a forbidden client.
 */
export function assertRoostClientGraph(graph: RoostClientGraphSnapshot): void {
  if (!graph.available) throw new Error('desktop runtime: Roost client graph is unavailable')
  const ids = new Set(graph.ids)
  const missing = REQUIRED_CLIENT_PACKAGES.filter(name => !ids.has(name))
  if (missing.length > 0) {
    throw new Error(`desktop runtime: Roost client graph omits required package(s): ${missing.join(', ')}`)
  }
  const unexpected = ABSENT_CLIENT_PACKAGES.filter(name => ids.has(name))
  if (unexpected.length > 0) {
    throw new Error(`desktop runtime: Roost client graph retained peripheral package(s): ${unexpected.join(', ')}`)
  }
  if (!graph.roostEntryPresent || !graph.roostFiberPresent) {
    throw new Error('desktop runtime: Roost loader entry is absent or has no active fiber')
  }
}

async function waitForClientGraph(path: string, timeoutMs = 30_000): Promise<RoostClientGraphSnapshot> {
  const deadline = performance.now() + timeoutMs
  let lastError: unknown
  while (performance.now() < deadline) {
    try {
      const value = JSON.parse(await readFile(path, 'utf8')) as Partial<RoostClientGraphSnapshot>
      if (typeof value.available !== 'boolean' || !Array.isArray(value.ids)
        || typeof value.roostEntryPresent !== 'boolean' || typeof value.roostFiberPresent !== 'boolean') {
        throw new Error('invalid observer snapshot')
      }
      return value as RoostClientGraphSnapshot
    } catch (error) {
      lastError = error
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  const detail = lastError instanceof Error ? `: ${lastError.message}` : ''
  throw new Error(`desktop runtime: Roost client graph was not available within ${String(timeoutMs)} ms${detail}`)
}

function observerSource(snapshotPath: string, installedPlugin: string): string {
  return `
import { writeFile } from 'node:fs/promises'

export const inject = ['webServer', 'pluginManager', 'loader', 'clientModules']

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-roost-smoke-install',
    async handler(_request, response) {
      try {
        response.end(JSON.stringify(await ctx.pluginManager.installBundle(${JSON.stringify(installedPlugin)})))
      } catch (error) {
        response.statusCode = 500
        response.end(String(error?.stack ?? error))
      }
    } }))

  void (async () => {
    await ctx.loader.await()
    const graph = ctx.clientModules.graph()
    const ids = graph.entries.map(entry => entry.id)
    const roostEntry = [...ctx.loader.entries()].find(entry =>
      entry.id === 'roost' || entry.options?.id === 'roost' || entry.options?.name === 'dsh-roost')
    await writeFile(${JSON.stringify(snapshotPath)}, JSON.stringify({
      available: true,
      ids,
      roostEntryPresent: roostEntry !== undefined,
      roostFiberPresent: roostEntry?.fiber !== undefined,
    }))
  })().catch(async error => {
    await writeFile(${JSON.stringify(snapshotPath)}, JSON.stringify({
      available: false,
      ids: [],
      roostEntryPresent: false,
      roostFiberPresent: false,
      error: String(error?.message ?? error),
    }))
  })
}
`
}

/**
 * Run the packaged Roost profile with real Host composition, plugin installation, client graph, and status checks.
 * @param root - Materialized dsh runtime.
 * @param node - Prepared target Electron executable.
 * @param runtime - Verified runtime descriptor carrying the Roost lite edition.
 * @param environment - Credential-scrubbed build environment and private native cache.
 * @param resourcesRuntime - Bundled interpreters outside the application archive.
 * @returns Resolves only after the Roost surface passes and the Host closes gracefully.
 */
export async function smokeRoostRuntime(
  root: string, node: string, runtime: DesktopRuntimeDescriptor, environment: NodeJS.ProcessEnv, resourcesRuntime: string,
): Promise<void> {
  assertRoostRuntimePayload(root, runtime, { checkFilesystem: runtimeArchivePath(root) === undefined })
  const home = mkdtempSync(join(tmpdir(), 'dsh-desktop-roost-smoke-'))
  const profile = join(home, 'profiles', 'desktop')
  const hostEnvironment = {
    ...Object.fromEntries(Object.entries(environment).filter(([name]) => (
      !/^(?:npm|pnpm|corepack)_/iu.test(name)
      && !/^(?:DEEPSEEK|OPENAI|ANTHROPIC|GOOGLE|GEMINI|AZURE)_/u.test(name)
    ))),
    DSH_HOME: home,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: home,
    XDG_CACHE_HOME: home,
    XDG_STATE_HOME: home,
    APPDATA: join(home, 'appdata', 'roaming'),
    LOCALAPPDATA: join(home, 'appdata', 'local'),
    TEMP: join(home, 'temp'),
    TMP: join(home, 'temp'),
    ROOST_HOME: join(home, 'roost'),
    DSH_ROOST_DATA: join(home, 'roost-data'),
    ROOST_DESKTOP_MANAGED: '1',
    npm_config_userconfig: join(home, 'npmrc'),
    npm_config_globalconfig: join(home, 'npmrc'),
    npm_config_store_dir: join(home, 'store'),
    npm_config_enable_global_virtual_store: 'false',
  }
  const host = new DesktopHostProcess(node, root, profile, {
    environment: hostEnvironment,
    primaryRuntime: join(resourcesRuntime, 'primary-runtime'),
    packageManager: {
      pnpm: join(resourcesRuntime, 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.mjs'),
      nodeBin: join(resourcesRuntime, 'bin'),
    },
  })
  const clientGraphPath = join(home, 'roost-lite-client-graph.json')
  let timer: ReturnType<typeof setTimeout> | undefined
  let started = false
  let stopped = false
  let failure: unknown
  try {
    writeFileSync(join(home, 'npmrc'), '')
    mkdirSync(hostEnvironment.TEMP, { recursive: true })
    createPluginProfile(profile, [ROOST_BUNDLE])
    applyRoostProfileDefaults(profile)
    const profileManifest = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8')) as {
      dsh?: { profile?: { bundles?: string[] } }
    }
    if (!profileManifest.dsh?.profile?.bundles?.includes(ROOST_BUNDLE)) {
      throw new Error('desktop runtime: Roost profile does not select dsh-roost')
    }

    const installedName = 'desktop-roost-installed-smoke-plugin'
    const installedPlugin = join(home, installedName)
    mkdirSync(installedPlugin)
    writeFileSync(join(installedPlugin, 'package.json'), JSON.stringify({
      name: installedName,
      version: '1.0.0',
      type: 'module',
      exports: './index.js',
      dsh: { bundle: { patch: './bundle.yml' } },
    }))
    writeFileSync(join(installedPlugin, 'index.js'), `
export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/desktop-roost-smoke-installed',
    handler(_request, response) { response.end('installed plugin ready') } }))
}
`)
    writeFileSync(join(installedPlugin, 'bundle.yml'), `- insert:\n    - id: ${installedName}\n      name: ${installedName}\n      inject: [webServer]\n`)
    appendFileSync(join(profile, 'pnpm-workspace.yaml'), 'offline: true\nupdateNotifier: false\n')

    const cli = join(root, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
    const runCli = (args: string[]) => promisify(execFile)(node,
      ['--expose-internals', cli, 'plugin', '--profile', 'desktop', ...args],
      { cwd: home, env: { ...hostEnvironment, ELECTRON_RUN_AS_NODE: '1' }, timeout: 120_000, windowsHide: true })
    await runCli(['add', `file:${installedPlugin}`, '--offline', '--ignore-scripts'])
    const installedEntry = join(profile, 'node_modules', installedName, 'index.js')
    if (readFileSync(installedEntry, 'utf8') !== readFileSync(join(installedPlugin, 'index.js'), 'utf8')) {
      throw new Error('desktop runtime: CLI did not install the local Roost smoke plugin')
    }
    await runCli(['remove', installedName])
    if (existsSync(installedEntry)) throw new Error('desktop runtime: CLI did not remove the local Roost smoke plugin')
    console.log('desktop runtime: Roost CLI offline plugin installation and removal passed')

    const observerName = 'desktop-roost-smoke-plugin'
    const observer = join(home, observerName)
    mkdirSync(observer)
    const cordis = runtime.sharedPackages.find(entry => entry.name === '@deepseek-ai/cordis')
    if (cordis === undefined) throw new Error('desktop runtime: missing shared Cordis package')
    writeFileSync(join(observer, 'package.json'), JSON.stringify({
      name: observerName,
      version: '1.0.0',
      type: 'module',
      exports: './index.js',
      peerDependencies: { '@deepseek-ai/cordis': cordis.version },
      dsh: { bundle: { patch: './bundle.yml' } },
    }))
    writeFileSync(join(observer, 'index.js'), observerSource(clientGraphPath, installedPlugin))
    writeFileSync(join(observer, 'bundle.yml'),
      '- insert:\n    - id: desktop-roost-smoke-plugin\n      name: desktop-roost-smoke-plugin\n      inject: [webServer, pluginManager, loader, clientModules]\n')
    cpSync(observer, join(profile, 'node_modules', observerName), { recursive: true })
    const manifest = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    manifest.dependencies = { ...manifest.dependencies, [observerName]: `file:${observer}` }
    manifest.dsh.profile.bundles.push(observerName)
    writeFileSync(join(profile, 'package.json'), JSON.stringify(manifest))
    appendFileSync(join(profile, 'cordis.patch.yml'),
      '\n- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n')

    started = true
    const ready = await Promise.race([host.start(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(new Error('desktop runtime: Roost Host readiness exceeded 120 seconds')) }, 120_000)
    })])
    clearTimeout(timer)
    timer = undefined
    const cookie = ready.authenticationCookie

    const frontend = await fetch(new URL('/', ready.url), { headers: { cookie }, signal: AbortSignal.timeout(30_000) })
    if (frontend.status !== 200 || !(await frontend.text()).includes('<html')) {
      throw new Error('desktop runtime: Roost frontend smoke failed')
    }
    const installation = await fetch(new URL('/desktop-roost-smoke-install', ready.url), {
      headers: { cookie }, signal: AbortSignal.timeout(120_000),
    })
    const installationResult = await installation.text()
    const installed = await fetch(new URL('/desktop-roost-smoke-installed', ready.url), {
      headers: { cookie }, signal: AbortSignal.timeout(30_000),
    })
    if (!installation.ok || !installed.ok || await installed.text() !== 'installed plugin ready') {
      throw new Error(`desktop runtime: Roost Host pluginManager.installBundle failed: ${installationResult}`)
    }

    const graph = await waitForClientGraph(clientGraphPath)
    assertRoostClientGraph(graph)
    if (!graph.roostEntryPresent) throw new Error('desktop runtime: Roost loader entry is absent')

    const status = await fetch(new URL('/roost/api/status', ready.url), {
      headers: { cookie }, redirect: 'manual', signal: AbortSignal.timeout(10_000),
    })
    if (status.status !== 200) throw new Error(`desktop runtime: Roost status returned HTTP ${String(status.status)}`)
    const statusBody: unknown = await status.json()
    if (statusBody === null || typeof statusBody !== 'object' || Array.isArray(statusBody)) {
      throw new Error('desktop runtime: Roost status did not return a JSON object')
    }
    console.log(`desktop runtime: Roost status HTTP 200; client graph ${String(graph.ids.length)} entries; required clients present`)

    await host.stop(true)
    stopped = true
  } catch (error) {
    failure = error
  } finally {
    clearTimeout(timer)
    if (started && !stopped) {
      try {
        await host.stop()
      } catch (error) {
        failure = failure === undefined ? error
          : new AggregateError([failure, error], 'Roost smoke failure and Host cleanup both failed')
      }
    }
    try {
      await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
    } catch (error) {
      failure = failure === undefined ? error
        : new AggregateError([failure, error], 'Roost smoke failure and fixture cleanup both failed')
    }
  }
  if (failure !== undefined) throw failure
}
