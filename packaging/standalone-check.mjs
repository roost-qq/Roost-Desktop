/** Verify the packaged app twice on an isolated legacy-shaped profile without real QQ or model calls.
 * Node 24 --experimental-transform-types packaging/standalone-check.mjs <win-unpacked> <report.json>
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { DesktopHostProcess } from '../upstream/deepseek-harness/apps/desktop/src/host-process.ts'
import { applyRoostProfileDefaults, createPluginProfile } from '../upstream/deepseek-harness/apps/desktop/src/project-manager.ts'
import { seedPanel, exercisePanel } from './phase4-host-check.mjs'

const root = resolve(import.meta.dirname, '..')
const folder = resolve(process.argv[2] || join(root, 'upstream/deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked'))
const target = process.argv[3] || join(root, 'reports/standalone-check.json')
const resources = join(folder, 'resources')
const runtime = join(resources, 'runtime')
const program = join(resources, 'roost-qq')
const stage = join(root, 'staging')
await mkdir(stage, { recursive: true })
const profileRoot = await mkdtemp(join(stage, '桌面版 升级-'))
const home = join(profileRoot, 'dsh-home')
const profile = join(home, 'profiles/desktop')
const user = join(profileRoot, 'services/roost')
const data = join(profileRoot, 'dsh-roost')
const stale = join(profileRoot, 'old-package')
const preserved = new Map([
  [join(user, 'src/main.js'), "throw Error('unexpected legacy launcher')\n"],
  [join(user, 'package.json'), '{"name":"qq-bot-roost","version":"1.2.7"}'],
  [join(user, 'plugins/sample/plugin.json'), '{"id":"sample","enabled":false}'],
  [join(user, 'data/fixture.txt'), 'preserve data'],
  [join(user, 'config/bots/reserved.json'), '{"id":"reserved","enabled":false}'],
  [join(stale, 'node_modules/dsh-roost/src/host.js'), "throw Error('external package')\n"],
])
const evidence = {
  appSha256: createHash('sha256').update(await readFile(join(resources, 'app.asar'))).digest('hex'),
  scope: 'Isolated synthetic files, packaged desktop host and authenticated APIs. No user profile, QQ or external model.',
  launches: [],
}

// Drive the actual launcher inside the packaged ASAR with an empty search path.
// Use a separate fixture so no synthetic extension is visible to the profile.
async function checkExtensions() {
  const launcher = join(resources, 'app.asar/dsh/node_modules/dsh-roost/src/ext-launcher.mjs')
  const dir = join(profileRoot, '测试 扩展')
  const ext = join(dir, 'extensions/fixture')
  await mkdir(ext, { recursive: true })
  await mkdir(join(dir, 'secrets'))
  await writeFile(join(dir, 'secrets/fixture.json'), JSON.stringify({ token: 'fixture-only' }))
  evidence.extensions = []
  for (const [command, file, script, executable] of [
    ['node', 'run.mjs',
      'console.log(JSON.stringify([process.execPath,process.argv[2],process.env.ROOST_PARENT_SECRET,process.env.ELECTRON_RUN_AS_NODE,process.env.ROOST_API_TOKEN==="fixture-only"]))',
      'node/bin/node.exe'],
    ['python3', 'run.py',
      'import os,sys,json; print(json.dumps([sys.executable,sys.argv[1],os.getenv("ROOST_PARENT_SECRET"),os.getenv("ELECTRON_RUN_AS_NODE"),os.getenv("ROOST_API_TOKEN")=="fixture-only"]))',
      'python/python.exe'],
  ]) {
    await writeFile(join(ext, 'plugin.json'), JSON.stringify({ transport: 'stdio', command, args: [file, '中文 参数'] }))
    await writeFile(join(ext, file), script)
    const result = spawnSync(join(folder, 'Roost Desktop.exe'), [launcher], {
      cwd: dir, windowsHide: true, timeout: 15000, encoding: 'utf8',
      env: {
        ROOST_EXT_ID: 'fixture', ROOST_LAUNCHER_DIR: dir, ELECTRON_RUN_AS_NODE: '1',
        PATH: '', SystemRoot: process.env.SystemRoot, ROOST_PARENT_SECRET: 'not-forwarded',
      },
    })
    assert.equal(result.status, 0, result.stderr || result.error?.message)
    assert.deepEqual(JSON.parse(result.stdout), [
      join(runtime, 'primary-runtime/dependencies', executable), '中文 参数', null, null, true,
    ])
    evidence.extensions.push({ command, bundled: true, isolated: true })
  }
}

async function check(restart) {
  const environment = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(path|pathext|systemroot|windir|comspec|programdata|programfiles(?:\(x86\))?|systemdrive|os|processor_architecture)$/i.test(key))),
    DSH_HOME: home, DSH_ROOST_DATA: data, HOME: profileRoot, USERPROFILE: profileRoot,
    APPDATA: join(profileRoot, 'roaming'), LOCALAPPDATA: join(profileRoot, 'local'),
    TEMP: join(profileRoot, 'temp'), TMP: join(profileRoot, 'temp'), XDG_CACHE_HOME: join(profileRoot, 'cache'),
    ROOST_DESKTOP_MANAGED: '1', ROOST_HOME: user, ROOST_DESKTOP_QQ_DIR: program,
    ROOST_DESKTOP_KERNEL_ROOT: stale,
    ...(restart ? { DEEPSEEK_API_KEY: 'roost-offline-fixture' } : {}),
  }
  const host = new DesktopHostProcess(join(folder, 'Roost Desktop.exe'), join(resources, 'app.asar/dsh'), profile, {
    environment, primaryRuntime: join(runtime, 'primary-runtime'),
    packageManager: { pnpm: join(runtime, 'primary-runtime/dependencies/pnpm/bin/pnpm.mjs'), nodeBin: join(runtime, 'bin') },
  })
  try {
    const ready = await host.start()
    const get = async (path, status = 200) => {
      const url = new URL('/roost/api' + path, ready.url)
      assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      const response = await fetch(url, {
        signal: AbortSignal.timeout(15000), redirect: 'error',
        headers: { cookie: ready.authenticationCookie, 'sec-fetch-site': 'same-origin' },
      })
      assert.equal(response.status, status, path)
      if (status === 200) return await response.json()
      await response.body?.cancel()
    }
    const service = await get('/setup')
    assert.ok(service.installed && service.desktopManaged && service.verifyIdentity)
    assert.equal(service.version, JSON.parse(await readFile(join(program, 'package.json'))).version)
    assert.equal(service.running, false)
    for (const path of ['/desktop/kernel', '/desktop/component-updates', '/setup/install', '/setup/reinstall', '/update/check', '/update/apply']) await get(path, 404)
    for (const path of ['/review/log', '/tasks', '/memory/backlog']) assert.equal((await get(path)).ok, true, path)
    await exercisePanel(data, ready, evidence, restart)
    evidence.launches.push({ restart, framework: service.version, staleOverrideIgnored: true, obsoleteRoutesAbsent: true })
  } finally {
    await host.stop(true)
  }
}

const output = process.stdout.write
process.stdout.write = () => true
try {
  for (const [path, contents] of preserved) {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, contents, { flag: 'wx' })
  }
  await mkdir(join(profileRoot, 'temp'))
  await seedPanel(data)
  createPluginProfile(profile, ['dsh-roost'])
  applyRoostProfileDefaults(profile)
  await appendFile(join(profile, 'cordis.patch.yml'), '\n- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n')
  await check(false)
  await check(true)
  await checkExtensions()
  for (const [path, contents] of preserved) assert.equal(await readFile(path, 'utf8'), contents, path)
  evidence.userFilesIntact = true
  await writeFile(target, JSON.stringify(evidence, null, 2) + '\n')
} finally {
  process.stdout.write = output
  assert.equal(dirname(profileRoot), stage)
  await rm(profileRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
console.log('Standalone upgrade and restart passed')
