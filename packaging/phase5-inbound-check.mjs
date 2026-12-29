/** Run with Node 24 --experimental-transform-types. The packaged host runs in
 * Node mode with a disposable profile. The QQ gateway and model are fixtures.
 * The packaged Roost message parser, direct protocol, desktop plugin, session
 * store and reply dispatcher all run without a live account or credentials.
 * Arguments: win-unpacked directory, JSON report, optional --restart to
 * restart the owned panel and the direct bridge between the two messages.
 * --control keeps the configured port valid to compare older builds.
 * --memory-link exercises a local, temporary TLS pairing on a private adapter.
 * --reconnect checks the packaged host and framework routes with a displaced fixture bot.
 * --early sends messages before the initial subscription and after a sequence
 * reset, then verifies ordinary live delivery on the same connection.
 * --skip-first returns two model silences followed by an ordinary reply in one chat.
 * --review verifies that the reviewed text is sent in place of the draft.
 * --delegate runs one text-only subtask per permission scope with a synthetic owner.
 * --mcp calls an isolated stdio echo tool in an owner DM and checks guest isolation in a group.
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { appendFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { DesktopHostProcess } from '../upstream/deepseek-harness/apps/desktop/src/host-process.ts'
import { createDesktopStatusReader } from '../upstream/dsh-roost/src/desktop-status.js'
import { createDesktopReadiness } from '../upstream/dsh-roost/client/src/app/desktop-readiness.js'
import { applyRoostProfileDefaults, createPluginProfile, installationWorkspaces } from '../upstream/deepseek-harness/apps/desktop/src/project-manager.ts'
import { mockServer, textEvents } from '../upstream/deepseek-harness/packages/llm/llm-deepseek/tests/mock-server.ts'

const repo = resolve(import.meta.dirname, '..')
const harness = join(repo, 'upstream/deepseek-harness')
const folder = resolve(process.argv[2] || join(harness, 'apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked'))
const resources = join(folder, 'resources')
const runtime = join(resources, 'runtime')
const report = process.argv[3] || join(repo, 'reports/phase5-inbound.json')
const early = process.argv.includes('--early')
const restart = early || process.argv.includes('--restart')
const memoryLink = process.argv.includes('--memory-link')
const reconnect = process.argv.includes('--reconnect')
const review = process.argv.includes('--review')
const delegate = process.argv.includes('--delegate')
const mcp = process.argv.includes('--mcp')
const skipFirst = process.argv.includes('--skip-first')
if (mcp && (skipFirst || delegate || review || memoryLink || reconnect || restart)) throw new Error('Run --mcp separately')
if (skipFirst && (review || memoryLink || reconnect || restart || delegate)) throw new Error('Run --skip-first separately')
if (delegate && (review || memoryLink || reconnect || restart)) throw new Error('Run --delegate separately')
const drift = !process.argv.includes('--control')
const stage = join(repo, 'staging/phase5')
await mkdir(stage, { recursive: true })
const work = await mkdtemp(join(stage, 'inbound-'))
const roost = join(work, 'services/roost')
const program = join(work, 'resources/roost-qq')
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

const mcpName = 'inboundtest'
const mcpTool = 'mcp__' + mcpName + '__echo'
async function installEcho(request, sandbox) {
  const script = join(sandbox, 'echo.mjs')
  const calls = join(sandbox, 'echo-calls.jsonl')
  await writeFile(script, String.raw`
import { createInterface } from 'node:readline'
import { appendFileSync } from 'node:fs'
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params } = JSON.parse(line)
  if (id === undefined) continue
  let result
  if (method === 'initialize') {
    result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'echo', version: '1' } }
  } else if (method === 'tools/list') {
    result = { tools: [{ name: 'echo', description: 'Echo the input',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] }
  } else if (method === 'tools/call' && params.name === 'echo') {
    appendFileSync(process.argv[2], JSON.stringify(params.arguments) + '\n')
    result = { content: [{ type: 'text', text: 'echo ' + params.arguments.text }] }
  } else if (method === 'ping') result = {}
  console.log(JSON.stringify({ jsonrpc: '2.0', id, ...(result ? { result } : { error: { code: -32601, message: 'Unknown method' } }) }))
}
`)
  const invoke = body => request('/desktop/mcp', body, { 'x-roost-mcp': '1' })
  const list = () => invoke({ action: 'list' })
  const initial = await list()
  assert.equal(initial.forced, delegate)
  await invoke({ action: 'save', name: mcpName, create: true, enabled: true, revision: initial.revision,
    config: { transport: 'stdio', command: process.execPath, cwd: sandbox, args: [script, calls] } })
  await waitFor(async () => {
    const server = (await list()).servers.find(row => row.name === mcpName)
    return server?.state === 'connected' && server.toolCount === 1
  }, 'managed stdio echo server')
  return calls
}

function toolEvents(name, input) {
  return [
    JSON.parse(textEvents[0]),
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_fixture', name, input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 4 } },
    { type: 'message_stop' },
  ].map(entry => JSON.stringify(entry))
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
  const subscriptions = []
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
        const result = options.attach(sink, info)
        if (early) subscriptions.push({ via: info.via, since: info.since, welcomeSeq: result.welcome.seq,
          replayed: result.frames.filter(frame => frame.type === 'event').length })
        return result
      },
    }),
  })
  let bridge = createBridge()
  const verdictEvents = textEvents.map(line => {
    const event = JSON.parse(line)
    if (event.type !== 'content_block_delta') return line
    event.delta.text = JSON.stringify({ verdict: 'fix', text: 'reviewed hello', dims: ['tone'], reason: 'fixture' })
    return JSON.stringify(event)
  })
  const scope = transport === 'auto' ? 'workspace' : 'host'
  const expectedResult = 'DESKTOP_' + scope.toUpperCase() + '_OK'
  const delegateEvents = toolEvents('roost_task', {
    action: 'start', goal: 'Only output ' + expectedResult + '. Do not use tools. test_id=standalone_check.',
  })
  const childEvents = textEvents.map(line => line.replace('hello', expectedResult))
  const skipEvents = textEvents.map(line => line.replace('hello', '<<skip>>'))
  const model = await mockServer(mcp ? [] : Array.from({ length: 10 }, (_, index) => ({
    kind: 'sse',
    events: skipFirst && index < 2 ? skipEvents
      : delegate ? (index === 0 ? delegateEvents : childEvents) : (review && index % 2 ? verdictEvents : textEvents),
  })))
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
      review: { enabled: review, mode: 'tone' },
      ...(delegate || mcp ? {
        ownerAliases: ['fixture-friend'], speakUp: { chatId: 'fixture-friend' },
        chat: mcp ? { tools: true } : { tools: scope === 'host', subagent: { _schema: 2, enabled: true, forceDelegate: true } },
      } : {}),
      roostHost: { enabled: true, autoStart: false, url: 'http://127.0.0.1:' + (drift ? stalePort : bridge.port), token, transport,
        ...(skipFirst ? { merge: { waitSec: 0.1, groupWaitSec: 0.1 } } : {}) },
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
      ROOST_DESKTOP_QQ_DIR: program,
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
    const build = JSON.parse(await readFile(join(program, 'package.json'))).version
    assert.equal(build, '1.2.8')
    for (const removed of ['kernel', 'component-updates']) {
      const response = await fetch(new URL('/roost/api/desktop/' + removed, ready.url), {
        headers: { cookie: ready.authenticationCookie, 'sec-fetch-site': 'same-origin' }, redirect: 'error',
      })
      assert.equal(response.status, 404, 'Old desktop updater must be absent: ' + removed)
    }
    if (reconnect) {
      const path = '/desktop/maintenance'
      const headers = { 'x-roost-maintenance': '1' }
      await request(path, { action: 'inspect' }, {}, 403)
      const off = await request(path, { action: 'automatic', enabled: false }, headers)
      assert.equal(off.automatic, false)
      assert.equal((await request(path, { action: 'recent' }, headers)).checked, 0)
      const space = await request(path, { action: 'inspect' }, headers)
      assert.ok(space.ok && [space.work, space.cache, space.chats].every(Number.isSafeInteger))
      await request(path, { action: 'clear' }, headers, 400)
      await request(path, { action: 'clear', confirm: 'cache-only', path: workspace }, headers, 400)
      assert.equal((await request(path, { action: 'clear', confirm: 'cache-only' }, headers)).ok, true)
    }
    // Exercise the same read-only readiness protocol against the packaged Host.
    const read = path => async () => ({ kind: 'ok', value: await request(path) })
    const reader = createDesktopStatusReader({ api: {
      status: { read: read('/status') }, setup: { read: read('/setup') },
      config: { read: read('/config') }, account: { bots: read('/account/bots') },
    } })
    const readiness = createDesktopReadiness(reader, 300_000)
    const reception = []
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
        const offline = await readiness.refreshReadiness()
        assert.equal(offline.receiveReady, false)
        assert.equal(offline.reason, 'takenOver')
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
        const online = await readiness.refreshReadiness()
        assert.equal(online.receiveReady, true, 'readiness after reconnect: ' + online.reason)
        reception.push([offline.reason, online.reason])
      }
    }
    if (drift) {
      assert.equal((await request('/roost/pair/test', {})).ok, false, 'Cannot test the saved port before the owned panel starts')
      assert.equal(staleConnections, 0, 'Unverified direct port received a request on startup')
    }
    const startAndCheck = async () => {
      await startOwned()
      const test = await request('/roost/pair/test', {})
      assert.equal(test.ok, true, 'Pairing RPC')
      assert.equal(test.stream?.ok, true, 'Pairing stream')
      assert.equal(test.stream.connections, 1)
    }
    const echoLog = mcp || delegate ? await installEcho(request, sandbox) : null
    if (!early) await startAndCheck()
    const chats = async () => (await request('/chats')).chats
    assert.equal((await chats()).length, 0)
    assert.equal(model.requests.length, 0)
    const linked = memoryLink ? await (await import('./memory-link-check.mjs')).openTestLink(ready) : null
    const cases = []
    const events = delegate ? ['C2C_MESSAGE_CREATE'] : ['C2C_MESSAGE_CREATE', 'GROUP_AT_MESSAGE_CREATE']
    // Both message types should be the first new event after a sequence reset.
    if (transport === 'sse') events.reverse()
    if (skipFirst) events.splice(1, 1, events[0], events[0])
    let lastCompleted = 0
    let firstSession
    let echoInput
    // The next member uses the same desktop group session. A prior member's phone
    // transcript must not have been committed into that session's message history.
    if (linked) events.push('GROUP_AT_MESSAGE_CREATE')
    if (early && !linked) events.push(...events)
    for (const event of events) {
      const group = event === 'GROUP_AT_MESSAGE_CREATE'
      const otherMember = !skipFirst && group && cases.length === 2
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
        if (!early) await startAndCheck()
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
      const index = replies.length
      const requestIndex = mcp ? model.requests.length : index * (review ? 2 : 1)
      const expectedReply = mcp && !group ? 'echo ' + marker : review ? 'reviewed hello' : 'hello'
      if (mcp) {
        if (!group) {
          echoInput = { text: marker }
          model.script.push({ kind: 'sse', events: toolEvents(mcpTool, echoInput) })
        }
        model.script.push({ kind: 'sse', events: textEvents.map(line => line.replace('hello', expectedReply)) })
      }
      const beforeSubscription = early && cases.length < 2
      if (beforeSubscription) {
        assert.equal(bridge.snapshot().connections, 0)
        assert.equal(bridge.snapshot().seq, 0)
        assert.equal(subscriptions.length, cases.length)
      }
      bridge.onMessage(msg)
      bridge.onMessage(msg) // A repeated platform event must not produce another turn.
      if (beforeSubscription) {
        assert.equal(bridge.snapshot().seq, 2, 'Both messages must be buffered before the panel is launched')
        assert.equal(bridge.snapshot().connections, 0)
        await startAndCheck()
        assert.equal(subscriptions.length, cases.length + 1)
        assert.ok(subscriptions.at(-1).welcomeSeq >= 2, 'The first subscription must cover the buffered messages')
        // Keep collecting the other transport and live controls on a broken build.
        // Fail the run *after* the complete diagnostic receipt has been saved.
        const deadline = Date.now() + 6000
        while (Date.now() < deadline && !(await chats()).some(row => row.chatId === chatId)) await delay(100)
        if (!(await chats()).some(row => row.chatId === chatId)) {
          assert.equal(model.requests.length, requestIndex)
          assert.equal(replies.length, index)
          cases.push({ event, afterRestart, beforeSubscription, inPanel: false, modelSawInput: false,
            replyMatchesSource: false, error: 'Missing first message after successful subscription' })
          continue
        }
      }
      const inPanel = await waitFor(async () => (await chats()).find(row => row.chatId === chatId),
        event + ' visible in /chats via ' + via.at(-1) + (afterRestart ? ' after sequence reset and healthy pairing test' : ''))
      assert.ok(inPanel.sessionId)
      if (skipFirst) {
        firstSession ??= inPanel.sessionId
        assert.equal(inPanel.sessionId, firstSession, 'All three turns must use the same session')
        const turn = cases.length
        const input = await waitFor(() => model.requests[turn], event + ' reached the local model')
        assert.ok(JSON.stringify(input.messages).includes(marker), 'The new input reached the expected model request')
        const completed = await waitFor(async () => {
          const { lastTurn } = await request('/status')
          return lastTurn?.chatId === chatId && lastTurn.at > lastCompleted && lastTurn
        }, 'completion of model turn ' + (turn + 1))
        assert.equal(completed.ok, true)
        lastCompleted = completed.at
        // A model turn can finish before the outbound dispatcher. Wait for a
        // real completion above, including the intentionally silent turn.
        const deadline = Date.now() + (turn === 1 ? 500 : 2200)
        while (Date.now() < deadline && !replies[index]) await delay(50)
        const reply = replies[index]
        const expected = ['在，消息收到了。', null, 'hello'][turn]
        const output = reply?.payload?.markdown?.content ?? reply?.payload?.content ?? null
        const matches = expected === null ? !reply : Boolean(reply && output === expected
          && reply.kind === msg.kind && reply.target === chatId && reply.payload.msgId === msg.id)
        assert.equal(model.requests.length, turn + 1, 'Exactly one model request per real input')
        cases.push({ event, turn: turn + 1, modelResponse: turn < 2 ? '<<skip>>' : 'hello',
          ...(turn === 0 ? { startupPrompt: JSON.stringify(input).includes('启动后第一次') } : {}),
          output, expected, replyMatchesSource: matches, sent: replies.length - index, inPanel: true })
        continue
      }
      if (delegate) {
        const completed = await waitFor(async () => {
          const snapshot = await request('/tasks')
          return snapshot.rows?.find(row => row.state === 'completed')
        }, 'delegated text task in ' + scope, 30000)
        const ledger = JSON.parse(await readFile(join(data, 'delegation/tasks.json'), 'utf8'))
        const task = ledger.tasks.find(row => row.id === completed.id)
        assert.equal(task.state, 'completed')
        assert.equal(task.scope, scope)
        assert.equal(task.agentPreset, scope === 'workspace' ? 'roost-subagent-workspace' : 'roost-subagent')
        assert.equal(task.result, expectedResult)
        assert.ok(task.sid && task.child && task.child !== task.sid)
        assert.ok(model.requests[0].tools.some(tool => tool.name === 'roost_task'))
        assert.ok(!model.requests[0].tools.some(tool => tool.name === mcpTool), 'Forced delegation must hide MCP')
        assert.equal(staleConnections, 0)
        return { scope, preset: task.agentPreset, childSession: true, result: task.result, state: task.state, mcpHidden: true }
      }
      const reply = await waitFor(async () => {
        if (review && !replies[index]) {
          const log = await request('/review/log')
          const failed = log.items.find(row => row.decision === 'blocked')
          if (failed) throw new Error('Review blocked (' + model.requests.length + ' model requests): ' + failed.reason)
        }
        return replies[index]
      }, event + ' captured reply', 30000)
      assert.equal(reply.kind, msg.kind)
      assert.equal(reply.target, chatId)
      assert.equal(reply.payload.msgId, msg.id)
      if (mcp) {
        const advertised = model.requests[requestIndex]?.tools?.some(tool => tool.name === mcpTool) ?? false
        assert.equal(advertised, !group, 'Only the owner DM should expose the managed MCP tool')
        assert.equal(model.requests.length - requestIndex, group ? 1 : 2)
        if (!group) {
          const blocks = model.requests[requestIndex + 1].messages.flatMap(message => message.content)
          const result = blocks.find(block => block.type === 'tool_result' && block.tool_use_id === 'toolu_fixture')
          assert.ok(result && !result.is_error && JSON.stringify(result.content).includes(expectedReply),
            'The model must receive the actual echo result under the requested tool id')
        }
      }
      assert.equal(reply.payload.markdown?.content ?? reply.payload.content, expectedReply)
      if (review) assert.ok(JSON.stringify(model.requests[requestIndex + 1]?.messages).includes('hello'), 'Reviewer saw draft')
      assert.ok(JSON.stringify(model.requests[requestIndex]?.messages).includes(marker), 'Inbound message reached local model')
      await linked?.verify({ group, otherMember, marker, modelMessages: model.requests[requestIndex]?.messages, messageId: msg.id, waitFor })
      const disk = JSON.parse(await readFile(join(data, 'sessions.json'), 'utf8'))
      assert.ok(Object.values(disk.chats).some(row => row.sessionId === inPanel.sessionId))
      cases.push({ event, afterRestart, ...(early ? { beforeSubscription } : {}), ownerConfigured: mcp,
        ...(mcp ? { mcp: group ? 'hidden for group member' : 'owner echo result verified' } : {}),
        inPanel: true, persisted: true, modelSawInput: true, replyMatchesSource: true })
    }
    await delay(350)
    const received = cases.filter(row => row.inPanel).length
    if (mcp) {
      const calls = (await readFile(echoLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
      assert.deepEqual(calls, [echoInput], 'Exactly one owner tool call despite replay and member input')
    }
    assert.equal(model.requests.length, received * (review ? 2 : 1) + (mcp ? 1 : 0))
    if (!skipFirst) assert.equal(replies.length, received)
    assert.equal((await chats()).length, skipFirst ? 1 : 2)
    assert.equal(bridge.snapshot().connections, 1)
    assert.equal(via.length, restart ? 2 : 1)
    const expectedTransport = transport === 'sse' ? 'sse' : 'ws'
    for (const channel of via) assert.equal(channel, expectedTransport)
    assert.equal(staleConnections, 0, 'No TCP connections should reach the stale listener')
    const saved = JSON.parse(await readFile(join(data, 'config.json'), 'utf8'))
    assert.equal(saved.roostHost.url, 'http://127.0.0.1:' + (drift ? stalePort : bridge.port))
    return { framework: build, review, requestedTransport: transport, actualTransport: via[0], modelRequests: model.requests.length,
      ...(mcp ? { mcpTool, mcpCalls: 1, mcpTransport: 'stdio' } : {}),
      ...(skipFirst ? { skipFirstPassed: cases[0].startupPrompt && cases.every((item, i) =>
        item.replyMatchesSource && item.sent === (i === 1 ? 0 : 1)) && replies.length === 2 } : {}),
      ...(early ? { subscriptions, earlyDelivery: cases.every(row => row.inPanel && row.replyMatchesSource) } : {}),
      ...(reconnect ? { explicitLogins, takeoverRecovered: true, duplicateLoginSuppressed: true, reception } : {}),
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
  process.env.ROOST_DESKTOP_MANAGED = '1'
  await cp(join(resources, 'roost-qq'), program, { recursive: true })
  await mkdir(join(roost, 'src'), { recursive: true })
  await writeFile(join(roost, 'src/main.js'), "throw new Error('stale user code was launched')")
  if (memoryLink || reconnect) {
    await mkdir(join(roost, 'config/bots'), { recursive: true })
    await writeFile(join(roost, 'config/bots/main.json'), JSON.stringify({ id: 'main', enabled: true, appId: '123456789' }), { flag: 'wx' })
  }
  await writeFile(join(program, 'src/main.js'), panelLauncher)
  const seed = name => import(pathToFileURL(join(program, 'src', name)))
  const { buildMessage } = await seed('message.js')
  const { HostBridge } = await seed('host/index.js')
  const { createHostServer } = await seed('host/server.js')
  for (const transport of ['auto', 'sse']) {
    receipt.cases.push(await exercise(transport, { buildMessage, HostBridge, createHostServer }))
  }
  if (early) receipt.status = receipt.cases.every(run => run.earlyDelivery) ? 'passed' : 'failed'
  if (mcp) receipt.status = 'passed'
  if (skipFirst) receipt.status = receipt.cases.every(run => run.skipFirstPassed) ? 'passed' : 'failed'
  await writeFile(report, JSON.stringify(receipt, null, 2) + '\n')
  if (early) assert.equal(receipt.status, 'passed', 'One or more pre-subscription messages were lost')
  if (skipFirst) assert.equal(receipt.status, 'passed', 'Unexpected first-turn silence, prompt, or follow-up behavior')
} finally {
  process.stdout.write = output
  assert.equal(dirname(work), stage)
  await rm(work, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 })
}
console.log(JSON.stringify(receipt))
