/**
 * Run with Node 24 --experimental-transform-types, a win-unpacked folder
 * and the .rku asset. No GUI, account, real service or online feed is used.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { mockServer, textEvents } from '../upstream/deepseek-harness/packages/llm/llm-deepseek/tests/mock-server.ts'
import { seedPanel, exercisePanel } from './phase4-host-check.mjs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { DesktopHostProcess } from '../upstream/deepseek-harness/apps/desktop/src/host-process.ts'
import { applyRoostProfileDefaults, createPluginProfile, installationWorkspaces } from '../upstream/deepseek-harness/apps/desktop/src/project-manager.ts'
import { materializeRoostSeed } from '../upstream/deepseek-harness/apps/desktop/src/roost-seed.ts'
import { KERNEL, unpackKernel } from '../upstream/dsh-roost/src/desktop-kernel.js'

// Optionally supply a private manifest, the asar module and a receipt path
// to exercise an already extracted released shell against a real candidate.
const [folder, asset, manifest, asarPath, reportPath] = process.argv.slice(2)
const sha = data => createHash('sha256').update(data).digest('hex')
const resources = resolve(folder, 'resources')
const runtime = join(resources, 'runtime')
const metadata = JSON.parse(await readFile(manifest || new URL('../product/kernel.json', import.meta.url)))
const payload = await readFile(asset)
unpackKernel(payload, metadata)
const source = await readFile(new URL('../upstream/dsh-roost/src/desktop-kernel.js', import.meta.url), 'utf8')

function releasedLauncher() {
  const archive = join(resources, 'app.asar')
  const asar = createRequire(import.meta.url)(resolve(asarPath))
  const entry = file => asar.extractFile(archive, file.split('/').join(sep))
  const version = JSON.parse(entry('package.json')).roostDesktop.productRelease
  const sameRelease = 'v' + version === metadata.tag
  const fromLink = version === '0.3.0-beta.3' && metadata.tag === 'v0.3.0-beta.4'
  const installationRoot = sameRelease || fromLink
  const previous = process.argv.includes('--from-ui3')
  if (previous) assert.ok(installationRoot && metadata.build === 2026121404)
  const bundled = sameRelease && !previous
  if (!installationRoot) assert.equal(version, '0.2.0-beta.2')
  const shellBuild = bundled ? metadata.build : fromLink ? 2026121901 : previous ? 2026121403 : 2026121202
  const main = entry('lib/main.js').toString()
  const imports = main.match(/^import [^\r\n]+ from "node:(?:fs|fs\/promises|path|crypto|https|zlib)";$/gm)
  const region = name => {
    const start = main.indexOf('//#region ' + name)
    const end = main.indexOf('//#endregion', start)
    assert.ok(start !== -1 && end > start)
    return main.slice(start, end)
  }
  const kernel = region('../../../dsh-roost/src/desktop-kernel.js')
  assert.ok(kernel.includes('build: ' + shellBuild + ','))
  return { version, bundled, installationRoot, shellBuild, client: entry('dsh/node_modules/dsh-roost/client/client.js'),
    plugin: entry('dsh/node_modules/dsh-roost/src/desktop-kernel.js'),
    shell: [...imports, region('lib/types/roost-seed.js'), kernel,
      'export { prepareDesktopKernel, materializeRoostSeed };'].join('\n') }
}

async function run(kind, meta, bytes, launcher, released) {
  const sandbox = await mkdtemp(join(tmpdir(), 'roost-kernel-smoke-'))
  const roost = join(sandbox, 'services/roost')
  const profile = join(sandbox, 'profiles/desktop')
  const seed = join(resources, 'roost-seed')
  let host
  let model
  let timer
  try {
    const file = join(sandbox, 'launcher.mjs')
    await writeFile(file, launcher)
    const installed = await import(pathToFileURL(file))
    const bundled = released?.bundled === true
    let prepare = installed.prepareDesktopKernel
    let materialize = materializeRoostSeed
    const receipt = { kind, build: meta.build, sha256: meta.sha256 }
    if (released) {
      const shell = join(sandbox, 'shell.mjs')
      await writeFile(shell, released.shell)
      const mod = await import(pathToFileURL(shell))
      prepare = mod.prepareDesktopKernel
      materialize = mod.materializeRoostSeed
      receipt.desktop = released.version
      receipt.bundledBuild = installed.KERNEL.build
      receipt.asarSha256 = sha(await readFile(join(resources, 'app.asar')))
      receipt.channel = bundled ? 'built-in kernel, no external update' : 'isolated feed using release URLs and local candidate bytes'
      receipt.protection = bundled ? 'not used' : 'fixture, not Windows safeStorage'
      assert.equal(installed.KERNEL.build, released.shellBuild)
    }
    let interrupt = Boolean(released)
    const mock = async (url, options) => {
      if (url === 'https://raw.githubusercontent.com/roost-qq/Roost-Desktop/main/product/kernel.json') {
        return Response.json(meta)
      }
      if (url === 'https://github.com/roost-qq/Roost-Desktop/releases/download/' + meta.tag + '/roost-kernel-' + meta.build + '.rku') {
        if (interrupt) {
          interrupt = false
          return new Response(bytes.subarray(0, 1024))
        }
        return new Response(bytes)
      }
      assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
      return fetch(url, options)
    }
    const updater = installed.createKernelUpdater(roost, mock)
    if (!bundled) {
      assert.equal((await updater.status()).state, 'update')
      if (released) {
        await assert.rejects(updater.install(meta.build))
        assert.equal((await updater.status()).state, 'update')
        receipt.interruptedDownloadRejected = true
      }
      await updater.install(meta.build)
      assert.equal((await updater.status()).state, 'pending')
    }
    // Stand-in only for Electron's user-bound storage, which requires a GUI.
    const protection = {
      encryptString: s => Buffer.from('fixture/' + s),
      decryptString: b => { assert.equal(b.toString().slice(0, 8), 'fixture/'); return b.toString().slice(8) },
    }
    const offline = async () => { throw Error('isolated offline test') }
    if (released && !bundled) {
      assert.equal((await prepare(roost, seed, materialize, offline, protection)).root, undefined)
      assert.equal((await updater.status()).state, 'pending')
      const abandoned = await prepare(roost, seed, materialize, mock, protection)
      assert.ok(abandoned.confirm)
      const fallback = await prepare(roost, seed, materialize, offline, protection)
      assert.equal(fallback.root, undefined)
      assert.equal((await updater.status()).rolledBack, true)
      receipt.pendingSurvivedOffline = true
      receipt.unconfirmedTrialRolledBack = true
      await updater.install(meta.build)
    }
    const trial = await prepare(roost, seed, materialize, mock, protection)
    if (bundled) assert.equal(trial.root, undefined)
    else assert.ok(trial.root && trial.confirm)
    const config = join(roost, 'config')
    await mkdir(config, { recursive: true })
    await writeFile(join(config, 'keep.txt'), 'preserve')
    const temp = join(sandbox, 'temp')
    await mkdir(temp)
    createPluginProfile(profile, ['dsh-roost'])
    const installation = join(sandbox, 'Roost Desktop')
    await mkdir(installation)
    const workspaceRoot = released?.installationRoot ? installationWorkspaces(installation) : undefined
    if (released?.installationRoot) assert.equal(workspaceRoot, join(installation, 'workspaces'))
    applyRoostProfileDefaults(profile, workspaceRoot)
    await appendFile(join(profile, 'cordis.patch.yml'), '\n- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n')
    const reproduce = process.argv.includes('--reproduce-missing-workspace')
    if (reproduce) assert.ok(bundled && meta.build === 2026121403)
    if (released) model = await mockServer(Array.from({ length: 6 }, () => ({ kind: 'sse', events: textEvents })))
    const environment = {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        /^(path|pathext|systemroot|windir|comspec|programdata|programfiles(?:\(x86\))?|systemdrive|os|processor_architecture)$/i.test(key))),
      DSH_HOME: sandbox, HOME: sandbox, USERPROFILE: sandbox,
      // Keep the synthetic credential local and disable external model discovery.
      DEEPSEEK_BASE_URL: model?.url ?? 'http://127.0.0.1:1',
      XDG_CACHE_HOME: sandbox, XDG_CONFIG_HOME: sandbox, XDG_STATE_HOME: sandbox,
      APPDATA: join(sandbox, 'roaming'), LOCALAPPDATA: join(sandbox, 'local'),
      NARB_NATIVE_CACHE_DIR: join(sandbox, 'cache'), TEMP: temp, TMP: temp,
      ROOST_HOME: roost, DSH_ROOST_DATA: join(sandbox, 'roost-data'),
      ...(workspaceRoot ? { ROOST_DESKTOP_WORKSPACE_ROOT: workspaceRoot } : {}),
      ROOST_DESKTOP_MANAGED: '1', ...(trial.root ? { ROOST_DESKTOP_KERNEL_ROOT: trial.root } : {}),
    }
    if (released) {
      await seedPanel(environment.DSH_ROOST_DATA)
      const client = bundled ? released.client : await readFile(join(trial.root, 'node_modules/dsh-roost/client/client.js'))
      receipt.clientSha256 = sha(client)
      assert.equal(sha(await readFile(new URL('../upstream/dsh-roost/client/client.js', import.meta.url))), receipt.clientSha256)
    }
    const startHost = async () => {
      host = new DesktopHostProcess(resolve(folder, 'Roost Desktop.exe'), join(resources, 'app.asar/dsh'), profile, {
        environment, primaryRuntime: join(runtime, 'primary-runtime'),
        packageManager: {
          pnpm: join(runtime, 'primary-runtime/dependencies/pnpm/bin/pnpm.mjs'),
          nodeBin: join(runtime, 'bin'),
        },
      })
      const ready = await Promise.race([host.start(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Packaged host readiness timeout')), 90000)
      })])
      clearTimeout(timer)
      return ready
    }
    const qqRoot = workspaceRoot ? join(workspaceRoot, 'Roost-QQ') : join(environment.DSH_ROOST_DATA, 'workspace')
    assert.ok(resolve(qqRoot).startsWith(resolve(sandbox) + sep))
    const removeFromService = async name => {
      const keep = join(sandbox, name)
      await writeFile(join(qqRoot, '工作区保留.txt'), name, { flag: 'wx' })
      await rename(qqRoot, keep)
      assert.equal(await readFile(join(keep, '工作区保留.txt'), 'utf8'), name)
      await assert.rejects(stat(qqRoot), { code: 'ENOENT' })
    }
    const sessionId = async () => JSON.parse(await readFile(join(environment.DSH_ROOST_DATA, 'sessions.json'), 'utf8')).chats.selftest.sessionId
    const selftest = async target => {
      const address = new URL('/roost/api/selftest', target.url)
      assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname))
      const result = await fetch(address, {
        method: 'POST', body: '{}', redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { cookie: target.authenticationCookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      })
      return result.json()
    }
    let firstSession
    const ready = await startHost()
    if (bundled) {
      const response = await fetch(new URL('/roost/api/desktop/kernel', ready.url), {
        headers: { cookie: ready.authenticationCookie, 'sec-fetch-site': 'same-origin' }, signal: AbortSignal.timeout(8000),
      })
      assert.equal((await response.json()).build, meta.build)
    } else await trial.confirm(ready.url, ready.authenticationCookie)
    if (released) {
      await exercisePanel(environment.DSH_ROOST_DATA, ready, receipt)
      const root = qqRoot
      const headers = { cookie: ready.authenticationCookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }
      const request = async (path, init = {}) => {
        const response = await fetch(new URL('/roost/api/workspace' + path, ready.url), {
          headers, ...init, signal: AbortSignal.timeout(10000),
        })
        assert.equal(response.status, 200)
        return response.json()
      }
      const before = await request('')
      assert.equal(before.current, null)
      assert.equal(resolve(before.targetDirectory), resolve(root))
      const configPath = join(environment.DSH_ROOST_DATA, 'config.json')
      const expected = JSON.parse(await readFile(configPath, 'utf8'))
      const made = await request('/rename', { method: 'POST', body: JSON.stringify({ title: '隔离工作区' }) })
      assert.equal(made.ok, true)
      expected.workspace = { name: '隔离工作区' }
      assert.deepEqual(JSON.parse(await readFile(configPath, 'utf8')), expected)
      const current = (await request('')).current
      assert.equal(resolve(current.path), resolve(root))
      receipt.workspace = { mode: workspaceRoot ? 'installation' : 'legacy', hasId: Boolean(current.id), pathVerified: true, changedKeys: ['workspace.name'] }
      const initialTurn = await selftest(ready)
      assert.equal(initialTurn.ok, false)
      assert.match(initialTurn.message, /MISSING_CREDENTIAL/)
      assert.equal(model.requests.length, 0)
      firstSession = await sessionId()
      assert.ok(firstSession)
    }
    await host.stop(true)
    host = null
    const active = await prepare(roost, seed, materialize, assert.fail, protection)
    assert.equal(active.root, trial.root)
    assert.equal(active.confirm, undefined)
    assert.equal(await readFile(join(config, 'keep.txt'), 'utf8'), 'preserve')
    if (released) {
      await removeFromService('before-restart')
      // This home is newly created by mkdtemp, never a user's profile.
      const credentialPath = join(sandbox, '.credentials.yaml')
      const initial = await readFile(credentialPath, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error
        return ''
      })
      assert.ok(!/^refs:/m.test(initial))
      await appendFile(credentialPath, (initial ? '\n' : 'version: 1\n') +
        'refs:\n  DEEPSEEK_API_KEY: roost-offline-fixture\n', { mode: 0o600 })
      const next = await startHost()
      await exercisePanel(environment.DSH_ROOST_DATA, next, receipt, true)
      const restored = await fetch(new URL('/roost/api/workspace', next.url), {
        headers: { cookie: next.authenticationCookie, 'sec-fetch-site': 'same-origin' }, signal: AbortSignal.timeout(10000),
      })
      const workspace = await restored.json()
      assert.equal(workspace.current.title, '隔离工作区')
      assert.equal(resolve(workspace.current.path), resolve(workspace.targetDirectory))
      receipt.workspace.reopened = true
      const availableOnStart = await stat(qqRoot).then(s => s.isDirectory(), e => {
        if (e.code !== 'ENOENT') throw e
        return false
      })
      if (workspaceRoot) assert.equal(availableOnStart, !reproduce)
      const resumed = await selftest(next)
      if (reproduce) {
        assert.equal(resumed.ok, false)
        assert.match(resumed.message, /working-directory: directory does not exist/)
        assert.equal(model.requests.length, 0)
      } else {
        assert.equal(resumed.reply, 'hello', 'restored private session: ' + (resumed.message || 'unexpected reply'))
        assert.equal(await sessionId(), firstSession)
        assert.ok((await stat(qqRoot)).isDirectory())
        await removeFromService('during-runtime')
        const live = await selftest(next)
        assert.equal(live.reply, 'hello', 'live session: ' + (live.message || 'unexpected reply'))
        assert.ok((await stat(qqRoot)).isDirectory())
        assert.equal(await readFile(join(sandbox, 'during-runtime', '工作区保留.txt'), 'utf8'), 'during-runtime')
        assert.equal(model.requests.length, 2)
      }
      assert.equal(await sessionId(), firstSession)
      assert.equal(await readFile(join(sandbox, 'before-restart', '工作区保留.txt'), 'utf8'), 'before-restart')
      receipt.sessionRecovery = { availableOnStart, sessionIdPreserved: true, missingCredentialBeforeRestart: true,
        originalErrorReproduced: reproduce, recoveredOnResume: !reproduce, recoveredWhileRunning: !reproduce,
        model: 'local HTTP fixture', replies: model.requests.length, originalFilesPreserved: true }
      await host.stop(true)
      host = null
    }
    Object.assign(receipt, { confirmed: true, offlineReuse: true })
    if (released && reportPath) await writeFile(reportPath, JSON.stringify(receipt, null, 2) + '\n')
    console.log(JSON.stringify(receipt))
  } finally {
    clearTimeout(timer)
    await model?.close()
    try { await host?.stop() } finally {
      await rm(sandbox, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  }
}

// First run the exact release bytes with a simulated older shell baseline.
const changeBuild = (code, build) => code.replace('build: ' + KERNEL.build, 'build: ' + build)
if (asarPath) {
  const released = releasedLauncher()
  await run(released.bundled ? 'candidate-installer' : 'released-shell', metadata, payload, released.plugin, released)
} else {
  await run('release-payload', metadata, payload, changeBuild(source, KERNEL.build - 1))

  // A second, synthetic fixture must return a different build through the real
  // Host. This fails if app-boot silently falls back to the bundled plugin.
  const doc = JSON.parse(gunzipSync(payload))
  doc.build++
  const entry = doc.files.find(([path]) => path === 'node_modules/dsh-roost/src/desktop-kernel.js')
  entry[1] = Buffer.from(changeBuild(Buffer.from(entry[1], 'base64').toString(), doc.build)).toString('base64')
  const synthetic = gzipSync(JSON.stringify(doc))
  await run('synthetic-next-build', {
    ...metadata, build: doc.build, size: synthetic.length,
    sha256: createHash('sha256').update(synthetic).digest('hex'),
  }, synthetic, source)
}
