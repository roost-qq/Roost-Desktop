/** node --experimental-transform-types packaging/desktop-model-check.mjs [win-unpacked] [report.json]
 * Exercise the packaged host's wizard receipts with disposable file credentials.
 * Only explicit pings may reach the loopback Messages fixture.
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { DesktopHostProcess } from '../upstream/deepseek-harness/apps/desktop/src/host-process.ts'
import { applyRoostProfileDefaults, createPluginProfile, installationWorkspaces } from '../upstream/deepseek-harness/apps/desktop/src/project-manager.ts'
import { mockServer, textEvents } from '../upstream/deepseek-harness/packages/llm/llm-deepseek/tests/mock-server.ts'

const root = resolve(import.meta.dirname, '..')
const folder = resolve(process.argv[2] || join(root, 'upstream/deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked'))
const target = resolve(process.argv[3] || join(root, 'reports/desktop-model-check.json'))
const resources = join(folder, 'resources')
const runtime = join(resources, 'runtime')
const selection = { provider: 'deepseek-official', model: 'deepseek-flash' }
const receipt = {
  scope: 'Packaged desktop host. Temporary credentials and loopback HTTP 401 / SSE replies only. No QQ.',
  appSha256: createHash('sha256').update(await readFile(join(resources, 'app.asar'))).digest('hex'),
  launches: 0, checks: [],
}
const staging = join(root, 'staging')
await mkdir(staging, { recursive: true })
const sandbox = await mkdtemp(join(staging, 'model-test-'))
const home = join(sandbox, 'home')
const profile = join(home, 'profiles/desktop')
const data = join(sandbox, 'dsh-roost')
const evidence = join(data, 'desktop/model-test.json')
const temp = join(sandbox, 'temp')
const hook = join(sandbox, 'loopback-only.cjs')
const credentials = Array.from({ length: 3 }, () => 'fixture-' + randomUUID())
const workspace = join(sandbox, 'installation')
const replaceCredential = async (key, previous) => {
  const filename = join(home, '.credentials.yaml')
  // Preserve the host's own session records. Deleting them would trigger a
  // second, unrelated credential write on the next start.
  let next = 'version: 1\nrefs:\n  DEEPSEEK_API_KEY: ' + key + '\n'
  if (previous) {
    const before = await readFile(filename, 'utf8')
    assert.equal(before.split(previous).length, 2, 'Expected exactly one old fixture reference')
    next = before.replace(previous, key)
  }
  await writeFile(filename + '.new', next, { flag: 'wx', mode: 0o600 })
  await rename(filename + '.new', filename)
}
function assertRedacted(text) {
  assert.ok(!credentials.some(key => text.includes(key)), 'Fixture credential leaked into response or receipt')
}
async function readEvidence() {
  const raw = await readFile(evidence, 'utf8')
  assertRedacted(raw)
  return JSON.parse(raw)
}

let model
let sent = 0
async function launch(check) {
  const marker = join(sandbox, 'guard-' + ++receipt.launches)
  const environment = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) =>
      /^(pathext|systemroot|windir|comspec|programdata|programfiles(?:\(x86\))?|systemdrive|os|processor_architecture)$/i.test(name))),
    PATH: [join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(';'),
    HOME: sandbox, USERPROFILE: sandbox, DSH_HOME: home, DSH_ROOST_DATA: data,
    LOCALAPPDATA: join(sandbox, 'local'), APPDATA: join(sandbox, 'roaming'), TEMP: temp, TMP: temp,
    XDG_CONFIG_HOME: sandbox, XDG_STATE_HOME: sandbox, XDG_CACHE_HOME: sandbox, NARB_NATIVE_CACHE_DIR: join(sandbox, 'cache'),
    ROOST_DESKTOP_MANAGED: '1', ROOST_HOME: join(sandbox, 'services/roost'),
    ROOST_DESKTOP_QQ_DIR: join(resources, 'roost-qq'), ROOST_DESKTOP_WORKSPACE_ROOT: installationWorkspaces(workspace),
    DEEPSEEK_BASE_URL: model.url, NODE_OPTIONS: '--require "' + hook.replaceAll('\\', '/') + '"', OFFLINE_CHECK_MARKER: marker,
  }
  const host = new DesktopHostProcess(join(folder, 'Roost Desktop.exe'), join(resources, 'app.asar/dsh'), profile, {
    environment, primaryRuntime: join(runtime, 'primary-runtime'),
    packageManager: { pnpm: join(runtime, 'primary-runtime/dependencies/pnpm/bin/pnpm.mjs'), nodeBin: join(runtime, 'bin') },
  })
  let timeout
  try {
    const ready = await Promise.race([host.start(), new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Desktop host startup timed out')), 90000)
    })])
    clearTimeout(timeout)
    assert.equal(await readFile(marker, 'utf8'), 'active')
    const endpoint = new URL('/roost/api/quick', ready.url)
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname))
    const quick = async (op, arg) => {
      const response = await fetch(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(16000),
        headers: { cookie: ready.authenticationCookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
        body: JSON.stringify({ op, arg, viaExt: '@panel' }),
      })
      assert.equal(response.status, 200, op)
      const raw = await response.text()
      assertRedacted(raw)
      return JSON.parse(raw)
    }
    const inspect = async (stage, expected, revision) => {
      const snapshot = await quick('model.get', {})
      assert.equal(snapshot.ok, true)
      assert.equal(snapshot.effective.provider, selection.provider)
      assert.equal(snapshot.effective.model, selection.model)
      assert.equal(snapshot.routeCredentials[selection.provider], 'configured')
      const current = snapshot.wizardModel
      assert.match(current.revision, /^[0-9a-f]{64}$/)
      assert.equal(current.test, expected, stage)
      if (revision) assert.equal(current.revision, revision, stage)
      assert.equal(model.requests.length, sent, 'Loading status or restarting requested a model')
      receipt.checks.push({ stage, launch: receipt.launches, test: current.test, revision: current.revision })
      return current.revision
    }
    const ping = async (key, success) => {
      const result = await quick('model.ping', selection)
      assert.equal(model.requests.length, ++sent, 'Expected exactly one loopback inference')
      const headers = model.headers.at(-1)
      assert.ok(headers['x-api-key'] === key || headers.authorization === 'Bearer ' + key, 'Unexpected fixture credential')
      assert.equal(result.ok, success, 'Unexpected model.ping result')
      if (success) assert.equal(result.text, 'hello')
      else assert.equal(result.code, 'MODEL_AUTH')
    }
    await check(inspect, ping)
  } finally {
    clearTimeout(timeout)
    await host.stop(true)
  }
}

const output = process.stdout.write
process.stdout.write = () => true
try {
  await Promise.all([data, temp, workspace, join(sandbox, 'services/roost')].map(dir => mkdir(dir, { recursive: true })))
  // Fail closed if an adapter were to ignore the fixture endpoint. This hook is
  // scoped to the disposable Node-mode host. It leaves local IPC untouched.
  await writeFile(hook, `
    const net = require('node:net')
    const connect = net.Socket.prototype.connect
    net.Socket.prototype.connect = function (...args) {
      const options = Array.isArray(args[0]) ? args[0][0] : args[0]
      const host = typeof options === 'object' ? options.host : typeof args[1] === 'string' ? args[1] : undefined
      if (host && !['127.0.0.1', 'localhost', '::1'].includes(host)) throw Error('External network disabled for model test')
      return connect.apply(this, args)
    }
    require('node:fs').writeFileSync(process.env.OFFLINE_CHECK_MARKER, 'active')
  `)
  model = await mockServer([
    { kind: 'http-error', status: 401, body: JSON.stringify({ type: 'error',
      error: { type: 'authentication_error', message: 'Authentication Fails. Invalid API key ' + credentials[0] } }) },
    { kind: 'sse', events: textEvents }, { kind: 'sse', events: textEvents },
  ])
  assert.equal(new URL(model.url).hostname, '127.0.0.1')
  createPluginProfile(profile, ['dsh-roost'])
  applyRoostProfileDefaults(profile, installationWorkspaces(workspace))
  await appendFile(join(profile, 'cordis.patch.yml'), '\n- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n')
  await writeFile(join(data, 'config.json'), JSON.stringify({
    enabled: false, dryRun: true, model: { default: selection }, roostHost: { enabled: false, autoStart: false },
  }))
  await replaceCredential(credentials[0])
  let first, second
  await launch(async (inspect, ping) => {
    first = await inspect('initial', 'untested')
    await ping(credentials[0], false)
    await inspect('authentication rejected', 'failed', first)
  })
  await launch(async (inspect, ping) => {
    await inspect('failed result survived restart', 'failed', first)
    await ping(credentials[0], true)
    await inspect('successful retry', 'passed', first)
  })
  await launch(async (inspect, ping) => {
    await inspect('success survived restart', 'passed', first)
    const generation = (await readEvidence()).generation
    await replaceCredential(credentials[1], credentials[0])
    const deadline = Date.now() + 8000
    while ((await readEvidence()).generation === generation) {
      assert.ok(Date.now() < deadline, 'Credential watcher failed to invalidate the model receipt')
      await delay(100)
    }
    second = await inspect('credential replaced while running', 'untested')
    assert.notEqual(second, first)
    await ping(credentials[1], true)
    await inspect('replacement tested', 'passed', second)
  })
  await launch(async inspect => {
    await inspect('replacement survived restart', 'passed', second)
  })
  await replaceCredential(credentials[2], credentials[1])
  await launch(async inspect => {
    const third = await inspect('credential replaced while stopped', 'untested')
    assert.notEqual(third, second)
    assert.notEqual(third, first)
  })
  assert.equal(model.requests.length, 3)
  await readEvidence()
  receipt.loopbackPings = sent
  receipt.implicitPings = 0
  receipt.status = 'passed'
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, JSON.stringify(receipt, null, 2) + '\n')
} finally {
  process.stdout.write = output
  await model?.close()
  assert.equal(dirname(sandbox), staging)
  await rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
console.log('Desktop model checks passed:', receipt.launches, 'launches,', sent, 'loopback pings')
