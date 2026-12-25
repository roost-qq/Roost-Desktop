/** Node 24 --experimental-transform-types packaging/desktop-profile-check.mjs [win-unpacked] [report.json]
 * Regression for #3. Exercise actual Host resolution, including a second launch
 * with the same profile. All conflicting packages are generated offline.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { DesktopHostProcess } from '../upstream/deepseek-harness/apps/desktop/src/host-process.ts'
import { applyRoostProfileDefaults, createPluginProfile } from '../upstream/deepseek-harness/apps/desktop/src/project-manager.ts'
import { renderBlock } from '../upstream/dsh-roost/src/ext-patch.js'

const root = resolve(import.meta.dirname, '..')
const folder = resolve(process.argv[2] || join(root, 'upstream/deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked'))
const target = resolve(process.argv[3] || join(root, 'reports/desktop-profile-check.json'))
const resources = join(folder, 'resources')
const runtime = join(resources, 'runtime')
const readJson = async file => JSON.parse(await readFile(file, 'utf8'))
const plugin = (await readJson(join(root, 'upstream/dsh-roost/package.json'))).version
const framework = (await readJson(join(root, 'upstream/qq-bot-roost/package.json'))).version
const entry = join(resources, 'app.asar/dsh/node_modules/dsh-roost/src/host.js')
const program = join(resources, 'roost-qq')
assert.equal((await readJson(join(program, 'package.json'))).version, framework)
const report = {
  scope: 'Packaged Host, disposable profiles, no QQ login or model calls. Loopback HTTP only.',
  appSha256: createHash('sha256').update(await readFile(join(resources, 'app.asar'))).digest('hex'),
  expected: { plugin, framework }, cases: [],
}

// This preload observes actual module loads without changing resolution. A
// successful version comparison alone cannot distinguish same-version copies.
const preload = String.raw`
  const net = require('node:net')
  const fs = require('node:fs')
  const { fileURLToPath } = require('node:url')
  const connect = net.Socket.prototype.connect
  net.Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0]
    const host = typeof options === 'object' ? options.host : typeof args[1] === 'string' ? args[1] : undefined
    if (host && !['127.0.0.1', 'localhost', '::1'].includes(host)) throw Error('Network disabled for desktop profile check')
    return connect.apply(this, args)
  }
  require('node:module').registerHooks({
    load(url, context, next) {
      if (url.startsWith('file:') && new URL(url).pathname.endsWith('/dsh-roost/src/host.js')) {
        fs.appendFileSync(process.env.PROFILE_CHECK_LOADS, fileURLToPath(url) + '\n')
      }
      return next(url, context)
    },
  })
`

async function seed(dir, scenario) {
  const home = join(dir, 'dsh-home')
  const profile = join(home, 'profiles/desktop')
  const data = join(dir, 'dsh-roost')
  const user = join(dir, 'services/roost')
  const temp = join(dir, 'temp')
  const hook = join(dir, 'loopback.cjs')
  await mkdir(temp, { recursive: true })
  await writeFile(hook, preload)
  createPluginProfile(profile, ['dsh-roost'])
  applyRoostProfileDefaults(profile)
  const manifest = await readJson(join(profile, 'package.json'))
  const patch = await readFile(join(profile, 'cordis.patch.yml'), 'utf8')
  const preserved = new Map()
  const files = async (base, entries) => {
    for (const [name, text] of Object.entries(entries)) {
      const file = join(base, name)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, text)
      preserved.set(file, text)
    }
  }
  // Use the same package name, entry and bundle structure as the upstream
  // builds. A synthetic no-op entry makes an accidental import observable
  // without executing legacy startup code or contacting external services.
  const localVersion = scenario === 'same-version' ? plugin : '1.4.13'
  if (scenario !== 'clean') {
    if (scenario !== 'undeclared') manifest.dependencies['dsh-roost'] = localVersion
    await files(join(profile, 'node_modules/dsh-roost'), {
      'package.json': scenario === 'damaged' ? '{"name":"dsh-roost",' : JSON.stringify({
        name: 'dsh-roost', version: localVersion, type: 'module', main: 'src/host.js',
        exports: { '.': './src/host.js', './package.json': './package.json' },
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      }),
      'cordis.patch.yml': '- insert:\n    - id: roost\n      name: dsh-roost\n',
      'src/host.js': 'export const name = "roost"\nexport function apply() {}\n',
    })
  }
  manifest.dependencies['profile-fixture'] = '1.0.0'
  await files(join(profile, 'node_modules/profile-fixture'), {
    'package.json': JSON.stringify({ name: 'profile-fixture', version: '1.0.0', type: 'module', main: 'index.js' }),
    'index.js': `import { writeFileSync } from 'node:fs'
export function apply() { writeFileSync(process.env.PROFILE_CHECK_THIRD_PARTY, 'active') }
`,
  })
  await files(profile, {
    'package.json': JSON.stringify(manifest, null, 2) + '\n',
    'cordis.patch.yml': patch + `
- id: webserver
  config:
    host: 127.0.0.1
    port: 0
- insert:
    - id: profile-fixture
      name: profile-fixture

${renderBlock([])}
`,
  })
  await files(data, { 'notes/keep.txt': 'user note' })
  // Host adds defaults to this file on first use. Check the original settings
  // after each shutdown and compare all user-owned files byte for byte.
  await writeFile(join(data, 'config.json'), JSON.stringify({
    enabled: false, dryRun: true, roostHost: { enabled: false, autoStart: false },
  }))
  await files(user, {
    'package.json': '{"name":"qq-bot-roost","version":"1.2.7"}',
    'src/main.js': 'throw Error("unexpected legacy QQ launcher")\n',
    'plugins/sample/plugin.json': '{"id":"sample","enabled":false}',
    'data/keep.txt': 'user data',
  })
  const environment = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(pathext|systemroot|windir|comspec|programdata|programfiles(?:\(x86\))?|systemdrive|os|processor_architecture)$/i.test(key))),
    PATH: [join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(';'),
    HOME: dir, USERPROFILE: dir, DSH_HOME: home, DSH_ROOST_DATA: data,
    APPDATA: join(dir, 'roaming'), LOCALAPPDATA: join(dir, 'local'), TEMP: temp, TMP: temp,
    XDG_CONFIG_HOME: dir, XDG_STATE_HOME: dir, XDG_CACHE_HOME: dir, NARB_NATIVE_CACHE_DIR: join(dir, 'cache'),
    ROOST_DESKTOP_MANAGED: '1', ROOST_HOME: user, ROOST_DESKTOP_QQ_DIR: program,
    NODE_OPTIONS: '--require "' + hook.replaceAll('\\', '/') + '"',
  }
  return { dir, profile, environment, preserved }
}

async function launch({ dir, profile, environment, preserved }, result) {
  const loads = join(dir, 'loads-' + result.restart)
  const thirdParty = join(dir, 'third-party-' + result.restart)
  await writeFile(loads, '')
  const host = new DesktopHostProcess(join(folder, 'Roost Desktop.exe'), join(resources, 'app.asar/dsh'), profile, {
    environment: { ...environment, PROFILE_CHECK_LOADS: loads, PROFILE_CHECK_THIRD_PARTY: thirdParty },
    primaryRuntime: join(runtime, 'primary-runtime'),
    packageManager: { pnpm: join(runtime, 'primary-runtime/dependencies/pnpm/bin/pnpm.mjs'), nodeBin: join(runtime, 'bin') },
  })
  let timer
  try {
    const ready = await Promise.race([host.start(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Desktop Host startup timed out')), 90000)
    })])
    clearTimeout(timer)
    const get = async path => {
      const url = new URL('/roost/api' + path, ready.url)
      assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      const response = await fetch(url, {
        signal: AbortSignal.timeout(15000), redirect: 'error',
        headers: { cookie: ready.authenticationCookie, 'sec-fetch-site': 'same-origin' },
      })
      result[path] = response.status
      if (response.status === 200) return response.json()
      await response.body?.cancel()
    }
    const info = await get('/support/info')
    const setup = await get('/setup')
    result.plugin = info?.version
    result.framework = setup?.version
    assert.equal(info?.ok, true, '/support/info HTTP ' + result['/support/info'])
    assert.equal(info.version, plugin)
    assert.equal(info.frameworkVersion, framework)
    assert.equal(info.frameworkRunning, false)
    assert.equal(info.dataDir, environment.DSH_ROOST_DATA)
    assert.ok(setup?.installed && setup.desktopManaged && setup.verifyIdentity, '/setup HTTP ' + result['/setup'])
    assert.equal(setup.version, framework)
    assert.equal(setup.dir, environment.ROOST_HOME)
    assert.equal(setup.running, false)
  } finally {
    clearTimeout(timer)
    await host.stop(true)
    const paths = (await readFile(loads, 'utf8')).split(/\r?\n/).filter(Boolean)
    result.loaded = [...new Set(paths.map(path => relative(resources, path).replaceAll('\\', '/')))]
    result.thirdPartyActive = (await readFile(thirdParty, 'utf8').catch(() => '')) === 'active'
    for (const [file, text] of preserved) assert.equal(await readFile(file, 'utf8'), text, relative(dir, file))
    const cfg = await readJson(join(environment.DSH_ROOST_DATA, 'config.json'))
    assert.deepEqual([cfg.enabled, cfg.dryRun, cfg.roostHost.enabled, cfg.roostHost.autoStart], [false, true, false, false])
    result.userFilesIntact = true
  }
  assert.deepEqual(result.loaded, [relative(resources, entry).replaceAll('\\', '/')])
  assert.equal(result.thirdPartyActive, true)
}

const stage = join(root, 'staging')
await mkdir(stage, { recursive: true })
const sandbox = await mkdtemp(join(stage, '升级 profile-'))
const output = process.stdout.write
process.stdout.write = () => true
try {
  for (const scenario of ['clean', 'old', 'undeclared', 'same-version', 'damaged']) {
    const fixture = await seed(join(sandbox, scenario), scenario)
    const test = { scenario, launches: [] }
    report.cases.push(test)
    for (const restart of [false, true]) {
      const result = { restart }
      test.launches.push(result)
      try {
        await launch(fixture, result)
      } catch (error) {
        result.failure = error.message.slice(0, 1000)
        process.exitCode = 1
        break
      }
    }
    console.error(scenario + ': ' + (test.launches.at(-1).failure || 'passed'))
  }
  report.passed = !process.exitCode
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, JSON.stringify(report, null, 2) + '\n')
} finally {
  process.stdout.write = output
  assert.equal(dirname(sandbox), stage)
  await rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
