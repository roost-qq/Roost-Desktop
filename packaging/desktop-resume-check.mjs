/** node --experimental-transform-types packaging/desktop-resume-check.mjs [win-unpacked] [report.json]
 * Exercise four graceful Desktop Host lifecycles on one isolated, paired profile.
 * The disposable child uses the packaged protocol server, panel and IPC handlers.
 * No real QQ gateway, AppSecret, model API key or user data is involved.
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { DesktopHostProcess } from '../upstream/deepseek-harness/apps/desktop/src/host-process.ts'
import { applyRoostProfileDefaults, createPluginProfile, installationWorkspaces } from '../upstream/deepseek-harness/apps/desktop/src/project-manager.ts'

const root = resolve(import.meta.dirname, '..')
const folder = resolve(process.argv[2] || join(root, 'upstream/deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked'))
const report = resolve(process.argv[3] || join(root, 'reports/desktop-resume-check.json'))
const resources = join(folder, 'resources')
const runtime = join(resources, 'runtime')
const evidence = {
  appSha256: createHash('sha256').update(await readFile(join(resources, 'app.asar'))).digest('hex'),
  scope: 'Isolated packaged Desktop Host, real managed IPC and loopback panel, one synthetic QQ bot, autoStart=false.',
  launches: [],
}
const stage = join(root, 'staging')
await mkdir(stage, { recursive: true })
const sandbox = await mkdtemp(join(stage, 'desktop-resume-'))
const program = join(sandbox, 'resources/roost-qq')
const user = join(sandbox, 'services/roost')
const home = join(sandbox, 'dsh-home')
const profile = join(home, 'profiles/desktop')
const data = join(sandbox, 'dsh-roost')
const temp = join(sandbox, 'temp')
const installation = join(sandbox, 'installation')
const marker = join(user, 'starts.txt')
const takeover = join(user, 'phone-takeover')
const appId = '123456789'
const bot = { id: 'main', enabled: true, appId, host: { enabled: true, host: '127.0.0.1', token: randomUUID() } }

// Replace only the launcher's gateway lifecycle. Capture *every* child start,
// even an unexpected attempt that fails before the panel is ready.
const launcher = `
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { startWebServer } from './web/server.js'
import { HostBridge } from './host/index.js'
import { createHostServer } from './host/server.js'
process.once('disconnect', () => process.exit(0))
globalThis.fetch = async () => { throw new Error('Offline QQ fixture') }
appendFileSync('starts.txt', 'start\\n')
const globalCfg = JSON.parse(readFileSync('config/bot.json', 'utf8'))
const cfg = JSON.parse(readFileSync('config/bots/main.json', 'utf8'))
const bot = {
  id: cfg.id, name: 'Local test', cfg, mock: true, online: true, takenOver: false, state: 'online',
  async goOnline() { appendFileSync('starts.txt', 'unexpected-login\\n') },
}
bot.host = new HostBridge({
  runtime: bot, cfg: cfg.host, botId: bot.id,
  createServer: options => createHostServer({ ...options, port: 0, ws: null }),
})
await bot.host.start()
if (bot.host.state !== 'running') throw new Error('Local fixture bridge failed to start')
const panel = await startWebServer({ globalCfg, runtimes: [bot], mock: true })
if (!panel) throw new Error('Local fixture panel failed to start')
panel.server.prependListener('request', () => {
  if (existsSync('phone-takeover')) Object.assign(bot, { state: 'offline', online: false, takenOver: true })
})
`

const environment = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(pathext|systemroot|windir|comspec|programdata|programfiles(?:\(x86\))?|systemdrive|os|processor_architecture)$/i.test(key))),
  PATH: [join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(';'),
  DSH_HOME: home, DSH_ROOST_DATA: data, HOME: sandbox, USERPROFILE: sandbox,
  APPDATA: join(sandbox, 'roaming'), LOCALAPPDATA: join(sandbox, 'local'),
  TEMP: temp, TMP: temp, XDG_CACHE_HOME: sandbox, XDG_CONFIG_HOME: sandbox, XDG_STATE_HOME: sandbox,
  NARB_NATIVE_CACHE_DIR: join(sandbox, 'cache'), ROOST_DESKTOP_MANAGED: '1',
  ROOST_HOME: user, ROOST_DESKTOP_QQ_DIR: program,
}

async function checkStarts(expected, stage) {
  assert.equal(await readFile(marker, 'utf8'), 'start\n'.repeat(expected), stage + ': unexpected QQ launches or logins')
}

async function launch(stage, expectOnline, childCount, action) {
  const host = new DesktopHostProcess(join(folder, 'Roost Desktop.exe'), join(resources, 'app.asar/dsh'), profile, {
    environment, primaryRuntime: join(runtime, 'primary-runtime'),
    packageManager: { pnpm: join(runtime, 'primary-runtime/dependencies/pnpm/bin/pnpm.mjs'), nodeBin: join(runtime, 'bin') },
  })
  let timer
  try {
    const ready = await Promise.race([host.start(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(stage + ': host startup timeout')), 90000)
    })])
    clearTimeout(timer)
    const request = async (path, post = false) => {
      const url = new URL('/roost/api' + path, ready.url)
      assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      const response = await fetch(url, {
        redirect: 'error', signal: AbortSignal.timeout(35000),
        headers: { cookie: ready.authenticationCookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
        ...(post ? { method: 'POST', body: '{}' } : {}),
      })
      assert.equal(response.status, 200, stage + ': ' + path)
      return response.json()
    }
    const setup = async () => {
      const state = await request('/setup')
      assert.ok(state.installed && state.desktopManaged && state.hasCreds, stage + ': missing fixture configuration')
      assert.equal(state.roostAutoStart, false, stage + ': must not rewrite explicit autoStart')
      return state
    }
    const account = async () => {
      const { bots } = await request('/account/bots')
      assert.equal(bots?.length, 1, stage)
      assert.equal(bots[0].id, 'main')
      assert.equal(bots[0].appId, appId)
      return bots[0]
    }
    const online = async () => {
      const deadline = Date.now() + 30000
      do {
        if ((await setup()).running && (await request('/roost/pair')).self?.subscribed) {
          const bot = await account()
          assert.equal(bot.online, true, stage)
          assert.equal(bot.takenOver, false, stage)
          return
        }
        await delay(200)
      } while (Date.now() < deadline)
      throw new Error(stage + ': expected paired QQ to come online')
    }
    if (expectOnline) await online()
    else {
      assert.equal((await setup()).running, false, stage)
      await delay(1600)
      assert.equal((await setup()).running, false, stage)
    }
    await checkStarts(childCount, stage)
    if (action === 'stop') {
      assert.equal((await request('/setup/stop', true)).ok, true)
      assert.equal((await setup()).running, false)
    } else if (action === 'start' || action === 'takeover') {
      assert.equal((await request('/setup/start', true)).ok, true)
      await online()
      childCount++
      if (action === 'takeover') {
        await writeFile(takeover, 'phone', { flag: 'wx' })
        const bot = await account()
        assert.equal(bot.online, false)
        assert.equal(bot.takenOver, true)
        assert.equal((await setup()).running, true, 'The service must still be running during takeover')
      }
    }
  } finally {
    clearTimeout(timer)
    await host.stop(true)
  }
  await checkStarts(childCount, stage)
  evidence.launches.push({ stage, onlineAtStart: expectOnline, action, childCount, gracefulExit: true })
}

const output = process.stdout.write
process.stdout.write = () => true
try {
  await Promise.all([temp, data, installation, join(user, 'config/bots')].map(dir => mkdir(dir, { recursive: true })))
  environment.ROOST_DESKTOP_WORKSPACE_ROOT = installationWorkspaces(installation)
  assert.ok(environment.ROOST_DESKTOP_WORKSPACE_ROOT)
  await cp(join(resources, 'roost-qq'), program, { recursive: true })
  await writeFile(join(program, 'src/main.js'), launcher)
  const reserve = createServer()
  reserve.listen(0, '127.0.0.1')
  await once(reserve, 'listening')
  const port = reserve.address().port
  await new Promise(resolve => reserve.close(resolve))
  await writeFile(marker, '')
  await writeFile(join(user, 'config/bot.json'), JSON.stringify({ webui: { host: '127.0.0.1', port, portTries: 5 } }))
  await writeFile(join(user, 'config/bots/main.json'), JSON.stringify(bot))
  await writeFile(join(data, 'config.json'), JSON.stringify({
    server: { token: randomUUID() },
    roostHost: { enabled: true, autoStart: false, url: 'http://127.0.0.1:6807', token: bot.host.token, transport: 'sse' },
  }))
  createPluginProfile(profile, ['dsh-roost'])
  applyRoostProfileDefaults(profile, environment.ROOST_DESKTOP_WORKSPACE_ROOT)
  await appendFile(join(profile, 'cordis.patch.yml'), '\n- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n')
  await launch('fresh', false, 0, 'start')
  await launch('after-online-exit', true, 2, 'stop')
  await launch('after-manual-stop', false, 2, 'takeover')
  await launch('after-phone-takeover', false, 3, 'none')
  evidence.status = 'passed'
  await mkdir(dirname(report), { recursive: true })
  await writeFile(report, JSON.stringify(evidence, null, 2) + '\n')
} finally {
  process.stdout.write = output
  assert.equal(dirname(sandbox), stage)
  await rm(sandbox, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 })
}
console.log('Desktop resume checks passed:', evidence.launches.length, 'graceful launches')
