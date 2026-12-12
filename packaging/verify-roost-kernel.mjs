/**
 * Run with Node 24 --experimental-transform-types, a win-unpacked folder
 * and the .rku asset. No GUI, account, real service or online feed is used.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { DesktopHostProcess } from '../upstream/deepseek-harness/apps/desktop/src/host-process.ts'
import { applyRoostProfileDefaults, createPluginProfile } from '../upstream/deepseek-harness/apps/desktop/src/project-manager.ts'
import { materializeRoostSeed } from '../upstream/deepseek-harness/apps/desktop/src/roost-seed.ts'
import { KERNEL, unpackKernel } from '../upstream/dsh-roost/src/desktop-kernel.js'

const [folder, asset] = process.argv.slice(2)
const resources = resolve(folder, 'resources')
const runtime = join(resources, 'runtime')
const metadata = JSON.parse(await readFile(new URL('../product/kernel.json', import.meta.url)))
const payload = await readFile(asset)
unpackKernel(payload, metadata)
const source = await readFile(new URL('../upstream/dsh-roost/src/desktop-kernel.js', import.meta.url), 'utf8')

async function run(kind, meta, bytes, launcher) {
  const sandbox = await mkdtemp(join(tmpdir(), 'roost-kernel-smoke-'))
  const roost = join(sandbox, 'services/roost')
  const profile = join(sandbox, 'profiles/desktop')
  const seed = join(resources, 'roost-seed')
  let host
  let timer
  try {
    const file = join(sandbox, 'launcher.mjs')
    await writeFile(file, launcher)
    const { prepareDesktopKernel, createKernelUpdater } = await import(pathToFileURL(file))
    const mock = async (url, options) => {
      if (url === 'https://raw.githubusercontent.com/roost-qq/Roost-Desktop/main/product/kernel.json') {
        return Response.json(meta)
      }
      if (url === 'https://github.com/roost-qq/Roost-Desktop/releases/download/' + meta.tag + '/roost-kernel-' + meta.build + '.rku') {
        return new Response(bytes)
      }
      assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
      return fetch(url, options)
    }
    const updater = createKernelUpdater(roost, mock)
    assert.equal((await updater.status()).state, 'update')
    await updater.install(meta.build)
    assert.equal((await updater.status()).state, 'pending')
    // Stand-in only for Electron's user-bound storage, which requires a GUI.
    const protection = {
      encryptString: s => Buffer.from('fixture/' + s),
      decryptString: b => { assert.equal(b.toString().slice(0, 8), 'fixture/'); return b.toString().slice(8) },
    }
    const trial = await prepareDesktopKernel(roost, seed, materializeRoostSeed, mock, protection)
    assert.ok(trial.root && trial.confirm)
    const config = join(roost, 'config')
    await mkdir(config, { recursive: true })
    await writeFile(join(config, 'keep.txt'), 'preserve')
    const temp = join(sandbox, 'temp')
    await mkdir(temp)
    createPluginProfile(profile, ['dsh-roost'])
    applyRoostProfileDefaults(profile)
    await appendFile(join(profile, 'cordis.patch.yml'), '\n- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n')
    const environment = {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        /^(path|pathext|systemroot|windir|comspec|programdata|programfiles(?:\(x86\))?|systemdrive|os|processor_architecture)$/i.test(key))),
      DSH_HOME: sandbox, HOME: sandbox, USERPROFILE: sandbox,
      XDG_CACHE_HOME: sandbox, XDG_CONFIG_HOME: sandbox, XDG_STATE_HOME: sandbox,
      APPDATA: join(sandbox, 'roaming'), LOCALAPPDATA: join(sandbox, 'local'),
      NARB_NATIVE_CACHE_DIR: join(sandbox, 'cache'), TEMP: temp, TMP: temp,
      ROOST_HOME: roost, DSH_ROOST_DATA: join(sandbox, 'roost-data'),
      ROOST_DESKTOP_MANAGED: '1', ROOST_DESKTOP_KERNEL_ROOT: trial.root,
    }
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
    await trial.confirm(ready.url, ready.authenticationCookie)
    await host.stop(true)
    host = null
    const active = await prepareDesktopKernel(roost, seed, materializeRoostSeed, assert.fail, protection)
    assert.equal(active.root, trial.root)
    assert.equal(active.confirm, undefined)
    assert.equal(await readFile(join(config, 'keep.txt'), 'utf8'), 'preserve')
    console.log(JSON.stringify({ kind, build: meta.build, sha256: meta.sha256, confirmed: true, offlineReuse: true }))
  } finally {
    clearTimeout(timer)
    try { await host?.stop() } finally {
      await rm(sandbox, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  }
}

// First run the exact release bytes with a simulated older shell baseline.
const changeBuild = (code, build) => code.replace('build: ' + KERNEL.build, 'build: ' + build)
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
