/** Windows, Node 24 --experimental-transform-types. Both MCP services are disposable local fixtures. */
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { DesktopHostProcess } from '../upstream/deepseek-harness/apps/desktop/src/host-process.ts'
import { applyRoostProfileDefaults, createPluginProfile, installationWorkspaces } from '../upstream/deepseek-harness/apps/desktop/src/project-manager.ts'

const root = resolve(import.meta.dirname, '..')
const folder = resolve(process.argv[2])
const report = resolve(process.argv[3])
const resources = join(folder, 'resources')
const runtime = join(resources, 'runtime')
const staging = join(root, 'staging')
await mkdir(staging, { recursive: true })
const sandbox = await mkdtemp(join(staging, 'desktop-mcp-'))
const home = join(sandbox, 'home')
const profile = join(home, 'profiles/desktop')
const temp = join(sandbox, 'temp')
const data = join(sandbox, 'dsh-roost')
const script = join(sandbox, '本地测试.mjs')
const secret = 'fake-' + randomUUID()
const receipt = { scope: 'Local MCP only. No QQ or external API.',
  appSha256: process.argv[4] ? null : createHash('sha256').update(await readFile(join(resources, 'app.asar'))).digest('hex'),
  checks: [], launches: 0 }
function respond(request) {
  if (request.id === undefined) return
  const result = request.method === 'initialize'
    ? { protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1.0' } }
    : request.method === 'tools/list' ? { tools: [
      { name: 'echo', description: 'Echo only', inputSchema: { type: 'object', properties: {} } },
    ] } : { content: [{ type: 'text', text: 'hello' }] }
  return { jsonrpc: '2.0', id: request.id, result }
}
let requests = 0
let redirects = 0
let forwarded = 0
const http = createServer(async (req, res) => {
  if (req.url === '/redirect') {
    redirects++
    res.writeHead(307, { location: '/other' }).end()
    return
  }
  if (req.url === '/other') { forwarded++; res.writeHead(403).end(); return }
  if (req.headers.authorization !== 'Bearer ' + secret) { res.writeHead(401).end(); return }
  if (req.method !== 'POST') { res.writeHead(405).end(); return }
  requests++
  let body = ''
  for await (const chunk of req) body += chunk
  const result = respond(JSON.parse(body))
  if (!result) { res.writeHead(202).end(); return }
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result))
})
const workspace = join(sandbox, 'installation')
const stdio = { transport: 'stdio', command: process.execPath, cwd: sandbox, args: [script] }
async function run(check) {
  const environment = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(pathext|systemroot|windir|comspec|programdata|programfiles(?:\(x86\))?|systemdrive|os|processor_architecture)$/i.test(key))),
    PATH: [join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(';'),
    HOME: sandbox, USERPROFILE: sandbox, DSH_HOME: home, DSH_ROOST_DATA: data,
    LOCALAPPDATA: join(sandbox, 'local'), APPDATA: join(sandbox, 'roaming'), TEMP: temp, TMP: temp,
    XDG_CONFIG_HOME: sandbox, XDG_STATE_HOME: sandbox, XDG_CACHE_HOME: sandbox, NARB_NATIVE_CACHE_DIR: join(sandbox, 'cache'),
    ROOST_DESKTOP_MANAGED: '1', ROOST_HOME: join(sandbox, 'services/roost'),
    ROOST_DESKTOP_QQ_DIR: join(resources, 'roost-qq'), ROOST_DESKTOP_WORKSPACE_ROOT: installationWorkspaces(workspace),
  }
  const host = new DesktopHostProcess(join(folder, 'Roost Desktop.exe'), process.argv[4] || join(resources, 'app.asar/dsh'), profile, {
    environment, primaryRuntime: join(runtime, 'primary-runtime'),
    packageManager: { pnpm: join(runtime, 'primary-runtime/dependencies/pnpm/bin/pnpm.mjs'), nodeBin: join(runtime, 'bin') },
  })
  let timer
  try {
    const ready = await Promise.race([host.start(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Host startup timeout')), 90000)
    })])
    clearTimeout(timer)
    receipt.launches++
    const url = new URL('/roost/api/desktop/mcp', ready.url)
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    const invoke = async (body, expected = 200, authenticated = true) => {
      const response = await fetch(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { cookie: ready.authenticationCookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json',
          ...(authenticated ? { 'x-roost-mcp': '1' } : {}) },
        body: JSON.stringify(body),
      })
      const raw = await response.text()
      assert.ok(!raw.includes(secret) && !raw.includes('ROOST_MCP_'), 'Credential leak in MCP response')
      const result = JSON.parse(raw)
      assert.equal(response.status, expected, body.action + ': ' + String(result.message))
      return result
    }
    const list = () => invoke({ action: 'list' })
    const change = async (name, action, extra) => invoke({ name, action, revision: (await list()).revision, ...extra })
    const wait = async (name, state) => {
      let view
      for (let i = 0; i < 80; i++) {
        view = (await list()).servers.find(row => row.name === name)
        if (view?.state === state) return view
        await delay(175)
      }
      throw Error(name + ' did not reach ' + state + ', got ' + view?.state + ' ' + view?.message)
    }
    await check({ invoke, list, change, wait })
  } finally {
    clearTimeout(timer)
    await host.stop(true)
  }
}

const output = process.stdout.write
process.stdout.write = () => true
try {
  await Promise.all([data, temp, workspace, join(sandbox, 'services/roost')].map(dir => mkdir(dir, { recursive: true })))
  await writeFile(script, 'import { createInterface } from "node:readline"\n' + respond.toString()
    + '\nif (process.env.FIXTURE_KEY !== ' + JSON.stringify(secret) + ') process.exit(9)\n'
    + 'for await (const line of createInterface({input:process.stdin})) {const reply = respond(JSON.parse(line));if (reply) console.log(JSON.stringify(reply))}\n')
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  createPluginProfile(profile, ['dsh-roost'])
  applyRoostProfileDefaults(profile, installationWorkspaces(workspace))
  const patch = join(profile, 'cordis.patch.yml')
  await appendFile(patch, '\n- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n')
  const configFile = join(data, 'config.json')
  const legacy = { enabled: false, roostHost: { enabled: false, autoStart: false },
    chat: { subagent: { enabled: true, forceDelegate: true } } }
  await writeFile(configFile, JSON.stringify(legacy))
  await run(async ({ invoke, list, change, wait }) => {
    await invoke({ action: 'list' }, 403, false)
    const initial = await list()
    assert.equal(initial.forced, false)
    assert.ok(!initial.servers.some(s => s.name === 'localtest'))
    await change('localtest', 'save', { create: true, config: stdio, enabled: false, secrets: { FIXTURE_KEY: secret } })
    await wait('localtest', 'disabled')
    await invoke({ action: 'remove', name: 'localtest', revision: initial.revision }, 409)
    assert.deepEqual((await change('localtest', 'probe')).tools, ['echo'])
    await change('localtest', 'toggle', { enabled: true })
    assert.equal((await wait('localtest', 'connected')).toolCount, 1)
    await change('localtest', 'restart')
    await wait('localtest', 'connected')
    receipt.checks.push('owner guard', 'revision guard', 'stdio probe, enable and reconnect')
    const remote = { transport: 'streamable-http', url: 'http://127.0.0.1:' + http.address().port + '/mcp' }
    await change('loopback', 'save', { create: true, enabled: true, config: remote, secrets: { Authorization: 'Bearer ' + secret } })
    const service = await wait('loopback', 'connected')
    assert.equal(service.toolCount, 1)
    assert.deepEqual(service.tools, ['echo'])
    assert.ok(requests > 0)
    await change('loopback', 'save', { create: false, enabled: false, config: remote, secrets: { Authorization: null } })
    await wait('loopback', 'disabled')
    assert.deepEqual((await change('loopback', 'probe')).tools, ['echo'])
    assert.ok(!(await readFile(patch, 'utf8')).includes(secret))
    receipt.checks.push('HTTP authorization and retained credential', 'no plaintext in profile')
    await change('noRedirect', 'save', { create: true, enabled: false,
      config: { ...remote, url: new URL('/redirect', remote.url).href }, secrets: { 'X-Api-Key': secret } })
    await invoke({ name: 'noRedirect', revision: (await list()).revision, action: 'probe' }, 502)
    assert.ok(redirects > 0 && forwarded === 0, 'Custom header request must not follow redirects')
    await change('noRedirect', 'remove')
    receipt.checks.push('blocked MCP redirect')
    await change('clock', 'save', { create: true, enabled: false,
      config: { ...stdio, args: [join(root, 'docs/examples/mcp-clock.mjs')] } })
    assert.deepEqual((await change('clock', 'probe')).tools, ['local_time'])
    await change('clock', 'remove')
    receipt.checks.push('bundled documentation example')
  })
  const optedIn = JSON.parse(await readFile(configFile, 'utf8'))
  optedIn.chat.subagent = { ...optedIn.chat.subagent, _schema: 2, enabled: true, forceDelegate: true }
  await writeFile(configFile, JSON.stringify(optedIn))
  await run(async ({ change, wait, list }) => {
    assert.equal((await list()).forced, true)
    receipt.checks.push('legacy forced delegation migration and explicit opt-in')
    assert.equal((await wait('localtest', 'connected')).toolCount, 1)
    await wait('loopback', 'disabled')
    await change('localtest', 'remove')
    await change('loopback', 'remove')
    assert.ok(!(await list()).servers.some(s => ['localtest', 'loopback'].includes(s.name)))
    assert.ok(!(await readFile(join(home, '.credentials.yaml'), 'utf8')).includes(secret))
    receipt.checks.push('restart persistence', 'removal and credential cleanup')
  })
  await writeFile(report, JSON.stringify({ ...receipt, status: 'passed' }, null, 2))
} finally {
  process.stdout.write = output
  http.close()
  http.closeAllConnections()
  assert.equal(dirname(sandbox), staging)
  await rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
console.log('MCP passed:', receipt.checks.join(', '))
