/** Run with Node 24 --experimental-transform-types. The packaged host runs in
 * Node mode with a disposable profile. The QQ gateway and model are fixtures.
 * The packaged Roost message parser, direct protocol, desktop plugin, session
 * store and reply dispatcher all run without a live account or credentials.
 * Arguments: win-unpacked directory, JSON report, optional --restart to
 * restart the owned panel and the direct bridge between the two messages.
 * --control keeps the configured port valid to compare older builds.
 * --memory-link exercises a local, temporary TLS pairing on a private adapter.
 * --reconnect checks the packaged host and framework routes with a displaced fixture bot.
 * --local-kernel also loads the locally built .rku after verifying it against product/kernel.json.
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { DesktopHostProcess } from '../upstream/deepseek-harness/apps/desktop/src/host-process.ts'
import { applyRoostProfileDefaults, createPluginProfile, installationWorkspaces } from '../upstream/deepseek-harness/apps/desktop/src/project-manager.ts'
import { materializeRoostSeed } from '../upstream/deepseek-harness/apps/desktop/src/roost-seed.ts'
import { mockServer, textEvents } from '../upstream/deepseek-harness/packages/llm/llm-deepseek/tests/mock-server.ts'

const repo = resolve(import.meta.dirname, '..')
const harness = join(repo, 'upstream/deepseek-harness')
const folder = resolve(process.argv[2] || join(harness, 'apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked'))
const resources = join(folder, 'resources')
const runtime = join(resources, 'runtime')
const report = process.argv[3] || join(repo, 'reports/phase5-inbound.json')
const restart = process.argv.includes('--restart')
const memoryLink = process.argv.includes('--memory-link')
const reconnect = process.argv.includes('--reconnect')
const localKernel = process.argv.includes('--local-kernel')
const drift = !process.argv.includes('--control')
const stage = join(repo, 'staging/phase5')
await mkdir(stage, { recursive: true })
const work = await mkdtemp(join(stage, 'inbound-'))
const roost = join(work, 'services/roost')
const deps = join(harness, 'node_modules/.pnpm')
const wsDir = (await readdir(deps)).filter(name => /^ws@8\.\d+\.\d+$/.test(name)).sort().at(-1)
assert.ok(wsDir, 'Local WebSocket transport dependency missing')
const ws = createRequire(import.meta.url)(join(deps, wsDir, 'node_modules/ws'))
const receipt = {
  appSha256: createHash('sha256').update(await readFile(join(resources, 'app.asar'))).digest('hex'),
  scope: 'Packaged desktop host, owned Roost panel, IPC sessions and direct protocol. Synthetic bot and QQ input, loopback model and captured outbound calls.',
  cases: [],
}
const waitFor = async (fn, label, ms = 15000) => {
  const until = Date.now() + ms
  do {
    const value = await fn()
    if (value) return value
    await delay(100)
  } while (Date.now() < until)
  throw new Error('Timeout waiting for ' + label)
}

// Swap only the disposable copy of the launcher. Use the actual Roost web
// server, including its IPC session, access checks, directory identity,
// /api/host, /healthz and shutdown. A fixture bot points it to our real bridge.
const panelLauncher = `
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { startWebServer } from './web/server.js'
process.once('disconnect', () => process.exit(0))
globalThis.fetch = async () => { throw new Error('Offline fixture panel') }
const { globalCfg, direct, marker, displace } = JSON.parse(readFileSync('panel-fixture.json', 'utf8'))
const bot = {
  id: 'main', name: 'Isolated bot', state: 'online', online: true, takenOver: false,
  cfg: { id: 'main', appId: '123456789', host: { enabled: true, port: 0, token: 'fixture-present' } },
  async goOnline() {
    appendFileSync(marker + '.logins', '1')
    this.state = 'online'
    this.online = true
    this.takenOver = false
    return this.state
  },
  host: { snapshot: () => direct, capability: () => ({}) },
}
const panel = await startWebServer({ globalCfg, runtimes: [bot], mock: true })
if (!panel) throw new Error('Fixture panel did not start')
// QQ takes over an already connected session, after the managed panel and
// direct bridge have completed startup. Only simulate this once per process.
let displaced = false
panel.server.prependListener('request', request => {
  if (displaced || !displace || !request.url.startsWith('/api/bots') || !existsSync(displace)) return
  displaced = true
  Object.assign(bot, { state: 'offline', online: false, takenOver: true })
})
panel.server.on('request', (request, response) => {
  if (!request.url.startsWith('/api/host') || request.method !== 'GET') return
  response.once('finish', () => {
    if (response.statusCode === 200 && /roost_sid=/.test(request.headers.cookie || '')) {
      appendFileSync(marker, 'ok\\n')
    }
  })
})
`
const listen = async server => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}
const closeServer = async server => {
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
}

async function exercise(transport, { buildMessage, HostBridge, createHostServer }) {
  const sandbox = join(work, transport)
  const profile = join(sandbox, 'profiles/desktop')
  const data = join(sandbox, 'roost-data')
  const temp = join(sandbox, 'temp')
  const installation = join(sandbox, 'installation')
  await Promise.all([temp, data, installation].map(dir => mkdir(dir, { recursive: true })))
  const workspace = installationWorkspaces(installation)
  createPluginProfile(profile, ['dsh-roost'])
  applyRoostProfileDefaults(profile, workspace)
  await appendFile(join(profile, 'cordis.patch.yml'), '\n- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n')
  const token = randomUUID()
  const replies = []
  const via = []
  const bot = {
    id: 'main', name: 'Local fixture', state: 'running', online: true, mock: true,
    cfg: { id: 'main', appId: memoryLink ? '123456789' : 'test-only', owners: [] },
    api: { sendC2C: async () => ({ id: 'fixture-typing' }) },
    outbound: { send: async params => {
      replies.push(params)
      return { id: 'test-reply-' + replies.length }
    } },
  }
  const createBridge = (port = 0) => new HostBridge({
    botId: bot.id, runtime: bot, cfg: { enabled: true, token, host: '127.0.0.1' },
    createServer: options => createHostServer({
      ...options, port, ws: transport === 'sse' ? null : ws,
      attach: (sink, info) => {
        via.push(info.via)
        return options.attach(sink, info)
      },
    }),
  })
  let bridge = createBridge()
  const model = await mockServer(Array.from({ length: 5 }, () => ({ kind: 'sse', events: textEvents })))
  let staleConnections = 0
  const decoy = createServer((request, response) => {
    if (request.url === '/health') response.writeHead(200).end('{}')
    else response.writeHead(401).end('{}')
  })
  // Count TCP connections, even probes, WS upgrades and requests without a token.
  decoy.on('connection', () => { staleConnections++ })
  let host, timer
  try {
    const stalePort = await listen(decoy)
    await bridge.start()
    assert.equal(bridge.state, 'running')
    assert.ok(bridge.port > 0)
    assert.notEqual(bridge.port, stalePort)
    const reserved = createServer()
    const panelPort = await listen(reserved)
    await closeServer(reserved)
    const globalCfg = { webui: { host: '127.0.0.1', port: panelPort, portTries: 1 } }
    await mkdir(join(roost, 'config'), { recursive: true })
    await writeFile(join(roost, 'config/bot.json'), JSON.stringify(globalCfg))
    const marker = join(sandbox, 'panel-host-reads.txt')
    const panelReads = async () => (await readFile(marker, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error
      return ''
    })).trim().split('\n').filter(Boolean).length
    await writeFile(join(data, 'config.json'), JSON.stringify({
      server: { token: randomUUID() },
      roostHost: { enabled: true, autoStart: false, url: 'http://127.0.0.1:' + (drift ? stalePort : bridge.port), token, transport },
    }))
    const environment = {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        /^(path|pathext|systemroot|windir|comspec|programdata|programfiles(?:\(x86\))?|systemdrive|os|processor_architecture)$/i.test(key))),
      DSH_HOME: sandbox, HOME: sandbox, USERPROFILE: sandbox, DEEPSEEK_BASE_URL: model.url,
      DEEPSEEK_API_KEY: 'local-test-' + randomUUID(),
      XDG_CACHE_HOME: sandbox, XDG_CONFIG_HOME: sandbox, XDG_STATE_HOME: sandbox,
      APPDATA: join(sandbox, 'roaming'), LOCALAPPDATA: join(sandbox, 'local'),
      NARB_NATIVE_CACHE_DIR: join(sandbox, 'cache'), TEMP: temp, TMP: temp,
      ROOST_HOME: roost, DSH_ROOST_DATA: data, ROOST_DESKTOP_WORKSPACE_ROOT: workspace, ROOST_DESKTOP_MANAGED: '1',
      ...(localKernel ? { ROOST_DESKTOP_KERNEL_ROOT: join(work, 'kernel') } : {}),
    }
    // DesktopHostProcess launches only the Node-mode plugin host, not the GUI.
    host = new DesktopHostProcess(join(folder, 'Roost Desktop.exe'), join(resources, 'app.asar/dsh'), profile, {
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
    const request = async (path, body, headers = {}, expectedStatus = 200) => {
      const endpoint = new URL('/roost/api' + path, ready.url)
      assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname))
      const response = await fetch(endpoint, {
        redirect: 'error', signal: AbortSignal.timeout(path === '/setup/start' ? 35000 : 16000),
        headers: { cookie: ready.authenticationCookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...headers },
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      }).catch(error => { throw new Error('Local fixture request ' + path + ' failed: ' + error.name) })
      assert.equal(response.status, expectedStatus, path)
      return response.json()
    }
    const { build } = await request('/desktop/kernel')
    assert.ok(build)
    let explicitLogins = 0
    const startOwned = async () => {
      const displace = reconnect ? marker + '.displace-' + explicitLogins : null
      await writeFile(join(roost, 'panel-fixture.json'), JSON.stringify({ globalCfg, marker, direct: bridge.snapshot(), displace }))
      const previousReads = await panelReads()
      const start = await request('/setup/start', {})
      assert.equal(start.ok, true, 'Owned Roost panel must start')
      assert.equal(staleConnections, 0, 'Old direct port contacted before the owned panel provided its listener')
      await waitFor(() => bridge.snapshot().connections === 1, 'one subscribed desktop host', 28000)
      if (drift) await waitFor(async () => (await panelReads()) > previousReads, 'authenticated /api/host on the owned panel', 3000)
      const pair = await waitFor(async () => {
        const value = await request('/roost/pair')
        return (!drift || value.self?.subscribed) && value
      }, 'the desktop subscription to become ready')
      assert.equal(pair.host?.actualPort, bridge.port, 'Pairing reads the real bound port over IPC')
      assert.equal(pair.host?.enabled, true)
      assert.equal(pair.host?.tokenSet, true)
      assert.equal(pair.self.url, 'http://127.0.0.1:' + bridge.port)
      assert.equal(pair.step, 'ready')
      assert.equal(staleConnections, 0)
      if (reconnect) {
        await writeFile(displace, 'takeover', { flag: 'wx' })
        const account = async () => (await request('/account/bots')).bots.find(b => b.id === 'main')
        const before = await account()
        assert.equal(before?.online, false)
        assert.equal(before?.takenOver, true)
        const path = '/desktop/qq-reconnect'
        assert.equal((await request(path, {}, {}, 403)).ok, false)
        assert.equal((await account()).takenOver, true)
        const connect = () => request(path, {}, { 'x-roost-reconnect': '1' })
        const attempts = await Promise.all([connect(), connect()])
        assert.ok(attempts.every(r => r.ok), 'explicit reconnect through the managed Roost session')
        const after = await account()
        assert.equal(after?.online, true)
        assert.equal(after?.takenOver, false)
        assert.equal((await connect()).ok, true)
        assert.equal((await readFile(marker + '.logins', 'utf8')).length, ++explicitLogins, 'one login per takeover')
      }
    }
    if (drift) {
      assert.equal((await request('/roost/pair/test', {})).ok, false, 'Cannot test the saved port before the owned panel starts')
      assert.equal(staleConnections, 0, 'Unverified direct port received a request on startup')
    }
    await startOwned()
    const test = await request('/roost/pair/test', {})
    assert.equal(test.ok, true, 'Pairing RPC')
    assert.equal(test.stream?.ok, true, 'Pairing stream')
    assert.equal(test.stream.connections, 1)
    const chats = async () => (await request('/chats')).chats
    assert.equal((await chats()).length, 0)
    assert.equal(model.requests.length, 0)
    const linked = memoryLink ? await (await import('./memory-link-check.mjs')).openTestLink(ready) : null
    const cases = []
    const events = ['C2C_MESSAGE_CREATE', 'GROUP_AT_MESSAGE_CREATE']
    // Both message types should be the first new event after a sequence reset.
    if (transport === 'sse') events.reverse()
    // The next member uses the same desktop group session. A prior member's phone
    // transcript must not have been committed into that session's message history.
    if (linked) events.push('GROUP_AT_MESSAGE_CREATE')
    for (const event of events) {
      const group = event === 'GROUP_AT_MESSAGE_CREATE'
      const otherMember = group && cases.length === 2
      const afterRestart = restart && cases.length === 1
      if (afterRestart) {
        const previous = bridge.snapshot()
        assert.ok(previous.seq >= 2)
        const stopped = await request('/setup/stop', {})
        assert.equal(stopped.ok, true)
        if (drift) {
          // The former listener still answers. Its old generation must no
          // longer be eligible for an RPC even before the socket disappears.
          assert.equal((await request('/roost/pair/test', {})).ok, false, 'Stopped child invalidates its direct address')
        }
        await bridge.stop()
        bridge = createBridge(previous.port)
        await bridge.start()
        assert.equal(bridge.port, previous.port)
        assert.equal(bridge.snapshot().seq, 0)
        await startOwned()
        const retest = await request('/roost/pair/test', {})
        assert.equal(retest.ok, true)
        assert.equal(retest.stream?.ok, true)
      }
      const chatId = group ? 'fixture-group' : 'fixture-friend'
      const marker = 'offline-' + randomUUID()
      const msg = buildMessage(event, {
        id: randomUUID(), author: { user_openid: 'fixture-friend',
          member_openid: otherMember ? 'different-member' : 'fixture-member' },
        content: marker, ...(group ? { group_openid: chatId } : {}),
      }, bot)
      msg.eventId = randomUUID()
      assert.equal(msg.chatId, chatId)
      assert.equal(msg.kind, group ? 'group' : 'c2c')
      const index = cases.length
      bridge.onMessage(msg)
      bridge.onMessage(msg) // A repeated platform event must not produce another turn.
      const inPanel = await waitFor(async () => (await chats()).find(row => row.chatId === chatId),
        event + ' visible in /chats via ' + via.at(-1) + (afterRestart ? ' after sequence reset and healthy pairing test' : ''))
      assert.ok(inPanel.sessionId)
      const reply = await waitFor(() => replies[index], event + ' captured reply', 30000)
      assert.equal(reply.kind, msg.kind)
      assert.equal(reply.target, chatId)
      assert.equal(reply.payload.msgId, msg.id)
      assert.equal(reply.payload.markdown?.content ?? reply.payload.content, 'hello')
      assert.ok(JSON.stringify(model.requests[index]?.messages).includes(marker), 'Inbound message reached local model')
      await linked?.verify({ group, otherMember, marker, modelMessages: model.requests[index]?.messages, messageId: msg.id, waitFor })
      const disk = JSON.parse(await readFile(join(data, 'sessions.json'), 'utf8'))
      assert.ok(Object.values(disk.chats).some(row => row.sessionId === inPanel.sessionId))
      cases.push({ event, afterRestart, ownerConfigured: false, inPanel: true, persisted: true, modelSawInput: true, replyMatchesSource: true })
    }
    await delay(350)
    assert.equal(model.requests.length, cases.length)
    assert.equal(replies.length, cases.length)
    assert.equal((await chats()).length, 2)
    assert.equal(bridge.snapshot().connections, 1)
    assert.equal(via.length, restart ? 2 : 1)
    // The .rku has no optional node_modules/ws. Its automatic mode must fall
    // back to SSE. The installer itself includes ws and must use it in auto mode.
    const expectedTransport = transport === 'sse' || localKernel ? 'sse' : 'ws'
    for (const channel of via) assert.equal(channel, expectedTransport)
    assert.equal(staleConnections, 0, 'No TCP connections should reach the stale listener')
    const saved = JSON.parse(await readFile(join(data, 'config.json'), 'utf8'))
    assert.equal(saved.roostHost.url, 'http://127.0.0.1:' + (drift ? stalePort : bridge.port))
    return { build, requestedTransport: transport, actualTransport: via[0], modelRequests: model.requests.length,
      ...(reconnect ? { explicitLogins, takeoverRecovered: true, duplicateLoginSuppressed: true } : {}),
      ...(linked ? { memoryLink: await linked.finish() } : {}),
      portDrift: drift, staleConnections, authenticatedPanelReads: await panelReads(), pairingPreserved: true,
      replies: replies.length, replayDeduplicated: true, bridgeRestart: restart, cases }
  } finally {
    clearTimeout(timer)
    try { await host?.stop(true) } finally {
      await bridge.stop()
      await model.close()
      await closeServer(decoy)
    }
  }
}

// The Host normally prints its one-time local URL. Do not put it into logs.
const output = process.stdout.write
process.stdout.write = () => true
try {
  process.env.ROOST_HOME = roost
  if (localKernel) {
    const { unpackKernel } = await import('../upstream/dsh-roost/src/desktop-kernel.js')
    const meta = JSON.parse(await readFile(join(repo, 'product/kernel.json')))
    const asset = await readFile(join(repo, 'staging/kernel/roost-kernel-' + meta.build + '.rku'))
    for (const [name, bytes] of unpackKernel(asset, meta)) {
      const path = join(work, 'kernel', name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, bytes, { flag: 'wx' })
    }
    receipt.externalKernel = { build: meta.build, sha256: meta.sha256 }
  }
  await materializeRoostSeed(join(localKernel ? join(work, 'kernel') : resources, 'roost-seed'), roost)
  if (memoryLink || reconnect) {
    await mkdir(join(roost, 'config/bots'), { recursive: true })
    await writeFile(join(roost, 'config/bots/main.json'), JSON.stringify({ id: 'main', enabled: true, appId: '123456789' }), { flag: 'wx' })
  }
  await writeFile(join(roost, 'src/main.js'), panelLauncher)
  const seed = name => import(pathToFileURL(join(roost, 'src', name)))
  const { buildMessage } = await seed('message.js')
  const { HostBridge } = await seed('host/index.js')
  const { createHostServer } = await seed('host/server.js')
  for (const transport of ['auto', 'sse']) {
    receipt.cases.push(await exercise(transport, { buildMessage, HostBridge, createHostServer }))
  }
  await writeFile(report, JSON.stringify(receipt, null, 2) + '\n')
} finally {
  process.stdout.write = output
  assert.equal(dirname(work), stage)
  await rm(work, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 })
}
console.log(JSON.stringify(receipt))
