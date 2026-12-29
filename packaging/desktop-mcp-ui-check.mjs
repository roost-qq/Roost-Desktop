/**
 * node packaging/desktop-mcp-ui-check.mjs <new output directory> [win-unpacked]
 * Exercise the packaged renderer and host together, without a QQ account, LAN
 * invitation or model credentials. Only the MCP server is a local fixture.
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { waitForRoostReady } from './roost-readiness.mjs'

const root = resolve(import.meta.dirname, '..')
const require = createRequire(new URL('../upstream/deepseek-harness/package.json', import.meta.url))
const { _electron } = require('./node_modules/.pnpm/playwright@1.61.1/node_modules/playwright')
assert.ok(process.argv[2], 'Supply a new directory for screenshots and report.json')
const output = resolve(process.argv[2])
const unpacked = resolve(process.argv[3] || join(root,
  'upstream/deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked'))
await mkdir(output)
const staging = join(root, 'staging')
await mkdir(staging, { recursive: true })
const profile = await mkdtemp(join(staging, 'mcp-ui-'))
const program = join(profile, 'app')
const data = join(profile, 'data')
const secret = 'fixture-' + randomUUID()
const tool = 'read_sample_note'
const report = { scope: 'Hidden packaged Electron. No QQ account or model. Loopback MCP fixture.',
  checks: [], screenshots: [], requests: 0, toolLists: 0 }
const fixture = createServer(async (req, res) => {
  report.requests++
  if (req.url !== '/mcp') return res.writeHead(404).end()
  if (req.headers.authorization !== 'Bearer ' + secret) return res.writeHead(401).end()
  if (req.method !== 'POST') return res.writeHead(405).end()
  try {
    let body = ''
    for await (const chunk of req) {
      body += chunk
      if (body.length > 65536) return res.writeHead(413).end()
    }
    const { id, method, params } = JSON.parse(body)
    if (id === undefined) return res.writeHead(202).end()
    let result
    if (method === 'initialize') {
      result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: 'local-notes', version: '1.0' } }
    } else if (method === 'tools/list') {
      report.toolLists++
      result = { tools: [{ name: tool, description: 'Read a sample note', inputSchema: { type: 'object', properties: {} } }] }
    } else if (method === 'ping') result = {}
    const reply = result ? { result } : { error: { code: -32601, message: 'Unknown method' } }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, ...reply }))
  } catch { res.writeHead(400).end() }
})

let desktop
try {
  // The application creates workspaces alongside the executable, so use a
  // private copy with no previous workspaces and leave the release tree intact.
  await cp(unpacked, program, { recursive: true, filter: path => path !== join(unpacked, 'workspaces') })
  report.appSha256 = createHash('sha256').update(await readFile(join(program, 'resources/app.asar'))).digest('hex')
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(?:PROCESSOR_.+|NUMBER_OF_PROCESSORS|ProgramData|(?:Common)?Program(?:Files(?:\(x86\))?|W6432)|SystemRoot|windir|SystemDrive|ComSpec|PATHEXT|OS)$/i.test(name)))
  Object.assign(env, {
    PATH: [join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(';'),
    TEMP: join(profile, 'temp'), TMP: join(profile, 'temp'), HOME: profile, USERPROFILE: profile,
    APPDATA: join(profile, 'roaming'), LOCALAPPDATA: join(profile, 'local'),
    ROOST_DESKTOP_DATA_ROOT: data, DSH_DESKTOP_DIAGNOSTIC_FILE: join(profile, 'diagnostic.txt'),
  })
  for (const dir of [env.TEMP, env.APPDATA, env.LOCALAPPDATA, join(data, 'dsh-roost')]) await mkdir(dir, { recursive: true })
  await writeFile(join(data, 'dsh-roost/config.json'), JSON.stringify({
    enabled: false, roostHost: { enabled: false, autoStart: false },
  }), { flag: 'wx' })
  fixture.listen(0, '127.0.0.1')
  await once(fixture, 'listening')
  const url = 'http://127.0.0.1:' + fixture.address().port + '/mcp'
  desktop = await _electron.launch({ executablePath: join(program, 'Roost Desktop.exe'), cwd: program, env,
    args: ['--roost-login', '--disable-background-networking'], chromiumSandbox: true, timeout: 45000 })
  const page = await desktop.firstWindow({ timeout: 60000 })
  page.setDefaultTimeout(20000)
  await page.waitForURL('dsh-app://app/**', { timeout: 60000 })
  assert.equal((await waitForRoostReady(page, { timeoutMs: 60000 })).receiveReady, false)
  assert.equal(await desktop.evaluate(({ app }) => app.getPath('userData')), join(data, 'shell'))
  assert.ok(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every(w => !w.isVisible())))
  const product = await page.evaluate(() => window.dshDesktop.productMetadata())
  assert.equal(product.kind, 'roost')
  report.version = product.productRelease
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Page.setWebLifecycleState', { state: 'active' })
  await desktop.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('dsh-app://app/'))
    win.webContents.setBackgroundThrottling(false)
    win.setSize(1360, 880)
  })
  const id = name => page.getByTestId('mcp-' + name)
  const tap = async name => {
    const target = page.locator('[data-testid="mcp-' + name + '"]:enabled')
    await target.waitFor()
    await target.evaluate(el => el.click())
  }
  const panel = page.locator('.rpp-root:has([data-testid="mcp-back"])')
  const card = id('service-notes')
  async function capture(file) {
    // Crop away the application shell. Never take a screenshot with an entered
    // secret, visible local path, credential reference or personal profile data.
    await panel.locator('.rpp-main').evaluate(el => { el.scrollTop = 0 })
    await delay(350)
    const rect = await panel.evaluate((el, value) => {
      if (el.innerHTML.includes(value) || /ROOST_MCP_|\b[A-Z]:[\\/]/i.test(el.innerText)
        || [...el.querySelectorAll('input[type=password]')].some(field => field.value)) return null
      const { left, top, right, bottom } = el.getBoundingClientRect()
      const x = Math.max(0, Math.ceil(left))
      const y = Math.max(0, Math.ceil(top))
      return { x, y, width: Math.floor(Math.min(right, innerWidth)) - x,
        height: Math.floor(Math.min(bottom, innerHeight)) - y }
    }, secret)
    assert.ok(rect?.width > 500 && rect.height > 300, 'MCP panel cannot be safely captured')
    const png = await desktop.evaluate(async ({ BrowserWindow }, bounds) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('dsh-app://app/'))
      const snapshot = () => win.webContents.capturePage(bounds, { stayHidden: true, stayAwake: true })
      for (let i = 0; i < 3; i++) { await snapshot(); await new Promise(resolve => setTimeout(resolve, 400)) }
      return (await snapshot()).toPNG().toString('base64')
    }, rect)
    const bytes = Buffer.from(png, 'base64')
    assert.ok(bytes.length > 3000, 'Empty MCP screenshot')
    await writeFile(join(output, file), bytes, { flag: 'wx' })
    report.screenshots.push(file)
  }

  await page.evaluate(() => window.__ROOST_PRODUCT_NAVIGATION_BRIDGE__.requestRoute({ section: 'settings', page: 'overview' }))
  const pair = page.locator('section[aria-label="手机联动"]').getByRole('button', { name: '配对手机', exact: true })
  await pair.waitFor()
  assert.ok(await pair.isDisabled(), 'A new profile should have no QQ bot')
  await page.getByRole('searchbox', { name: '搜索功能入口' }).fill('mcp')
  const entry = page.getByRole('button', { name: 'MCP 服务', exact: true })
  await entry.waitFor()
  await entry.evaluate(el => el.click())
  await id('add').waitFor()
  await tap('back')
  await tap('open')
  await tap('add')
  report.checks.push('unconfigured QQ', 'settings search', 'plugins entry')

  assert.equal(await id('transport').inputValue(), 'streamable-http')
  await id('name').fill('bad__name')
  await tap('save')
  await panel.getByRole('alert').filter({ hasText: '下划线' }).waitFor()
  await id('name').fill('notes')
  await id('url').fill('http://example.invalid/mcp')
  await tap('save')
  await panel.getByRole('alert').filter({ hasText: 'HTTPS' }).waitFor()
  await id('url').fill(url)
  await tap('add-secret')
  await id('secret-key-0').fill('Authorization')
  assert.equal(await id('secret-value-0').getAttribute('type'), 'password')
  await id('secret-value-0').fill('Bearer ' + secret)
  await tap('save')
  await card.waitFor()
  assert.equal(await card.getAttribute('data-state'), 'disabled')
  await tap('edit-notes')
  assert.equal(await id('url').inputValue(), url)
  assert.equal(await id('secret-key-0').inputValue(), 'Authorization')
  assert.ok((await id('secret-value-0').inputValue()) === '', 'Credential was echoed into the editor')
  await capture('mcp-editor.png')
  await tap('save')
  await card.waitFor()
  assert.equal(await card.getAttribute('data-state'), 'disabled')
  assert.equal(report.requests, 0, 'Saving a disabled service must not connect')
  report.checks.push('name and URL validation', 'disabled save', 'credential not echoed')

  await tap('probe-notes')
  await panel.locator('.rpp-notice').filter({ hasText: tool }).waitFor()
  assert.equal(await card.getAttribute('data-state'), 'disabled')
  assert.ok(report.toolLists > 0)
  const probes = report.toolLists
  await tap('toggle-notes')
  // A hidden Electron window can suppress the normal foreground polling.
  for (let i = 0; i < 30 && await card.getAttribute('data-state') !== 'connected'; i++) {
    await delay(400)
    await tap('refresh')
  }
  assert.equal(await card.getAttribute('data-state'), 'connected')
  assert.ok(report.toolLists > probes, 'Enable did not establish a new authenticated connection')
  await card.locator('summary').evaluate(el => el.click())
  await card.getByText(tool, { exact: true }).waitFor()
  await capture('mcp-connected.png')
  report.checks.push('preserved credential on authenticated probe', 'enable and discover HTTP tools')
  await tap('toggle-notes')
  await page.locator('[data-testid="mcp-service-notes"][data-state="disabled"]').waitFor()
  await tap('remove-notes')
  await tap('cancel-remove-notes')
  assert.ok(await card.isVisible())
  await tap('remove-notes')
  await tap('confirm-remove-notes')
  await card.waitFor({ state: 'detached' })
  await tap('back')
  await tap('open')
  await page.locator('[data-testid="mcp-add"]:enabled').waitFor()
  assert.equal(await card.count(), 0)
  // Confirm that a local command and its separate argument survive a real edit.
  await tap('add')
  await id('name').fill('clock')
  await id('transport').selectOption('stdio')
  await id('command').fill(process.execPath)
  const example = join(root, 'docs/examples/mcp-clock.mjs')
  await id('args').fill(example)
  await tap('save')
  await id('service-clock').waitFor()
  await tap('edit-clock')
  assert.equal(await id('command').inputValue(), process.execPath)
  assert.equal(await id('args').inputValue(), example)
  await tap('cancel')
  await tap('probe-clock')
  await panel.locator('.rpp-notice').filter({ hasText: 'local_time' }).waitFor()
  await tap('remove-clock')
  await tap('confirm-remove-clock')
  await id('service-clock').waitFor({ state: 'detached' })
  report.checks.push('stdio clock via local command form')
  await tap('permissions')
  await page.getByRole('tab', { name: '工具权限', selected: true, exact: true }).waitFor()
  report.checks.push('disable', 'cancel deletion', 'confirm deletion and reopen', 'tool permissions')
} finally {
  try {
    if (desktop) {
      await desktop.evaluate(({ BrowserWindow }) => {
        for (const win of BrowserWindow.getAllWindows()) win.emit('session-end', {})
      }).catch(() => {})
      await desktop.close()
    }
  } finally {
    if (fixture.listening) {
      const closed = once(fixture, 'close')
      fixture.close()
      fixture.closeAllConnections()
      await closed
    }
    assert.equal(dirname(profile), staging)
    await rm(profile, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 })
  }
}
await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
console.log(JSON.stringify(report))
