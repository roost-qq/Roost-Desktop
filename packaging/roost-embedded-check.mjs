/**
 * node packaging/roost-embedded-check.mjs <new output directory> [win-unpacked]
 * Exercise the real Electron protocol, QQ server and iframe with a disposable
 * offline bot. The plugin index is served only on loopback. Never install a plugin.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '..')
const require = createRequire(new URL('../upstream/deepseek-harness/package.json', import.meta.url))
const { _electron } = require('./node_modules/.pnpm/playwright@1.61.1/node_modules/playwright')
const unpacked = resolve(process.argv[3] || join(root,
  'upstream/deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked'))
assert.ok(process.argv[2], 'Supply a new directory for screenshots and report.json')
const output = resolve(process.argv[2])
await mkdir(output)
const staging = join(root, 'staging')
await mkdir(staging, { recursive: true })
const profile = await mkdtemp(join(staging, 'embed-'))
const data = join(profile, 'data')
const program = join(profile, 'app')
const catalog = createServer((_req, res) => {
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify({ repo: 'local/fixture', updated: 'offline', plugins: [] }))
})
const report = {
  scope: 'Hidden packaged Electron, isolated profile, no AppSecret, local plugin index. No QQ messages.',
  layouts: [],
}
const listen = async server => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex')
let desktop
try {
  // Desktop creates a workspace next to the executable. Keep that out of the build tree.
  await cp(unpacked, program, { recursive: true, filter: src => src !== join(unpacked, 'workspaces') })
  report.appSha256 = await sha(join(program, 'resources/app.asar'))
  report.webSha256 = await sha(join(program, 'resources/roost-qq/web/index.html'))
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(?:PROCESSOR_.+|NUMBER_OF_PROCESSORS|ProgramData|(?:Common)?Program(?:Files(?:\(x86\))?|W6432)|SystemRoot|windir|SystemDrive|ComSpec|PATHEXT|OS)$/i.test(name)))
  Object.assign(env, {
    PATH: [join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(';'),
    TEMP: join(profile, 'temp'), TMP: join(profile, 'temp'), HOME: profile, USERPROFILE: profile,
    APPDATA: join(profile, 'roaming'), LOCALAPPDATA: join(profile, 'local'),
    ROOST_DESKTOP_DATA_ROOT: data, ROOST_ALLOW_LOCAL_INDEX: '1', DSH_DESKTOP_DIAGNOSTIC_FILE: join(profile, 'diagnostic.txt'),
  })
  const config = join(data, 'services/roost/config')
  for (const path of [env.TEMP, env.APPDATA, env.LOCALAPPDATA, join(config, 'bots'), join(data, 'dsh-roost')]) {
    await mkdir(path, { recursive: true })
  }
  const reserved = createServer()
  const port = await listen(reserved)
  await new Promise(resolve => reserved.close(resolve))
  const marketUrl = 'http://127.0.0.1:' + await listen(catalog) + '/index.json'
  await writeFile(join(config, 'bot.json'), JSON.stringify({
    webui: { host: '127.0.0.1', port, portTries: 1 },
    plugins: { marketUrl, autoInstallDeps: false }, network: { proxy: 'off' },
    services: { health: false, cleanup: false, configWatch: false },
  }))
  // No AppSecret means the packaged QQ runtime remains offline, even if started.
  await writeFile(join(config, 'bots/main.json'), JSON.stringify({
    id: 'main', name: '本机测试', appId: '123456789', appSecret: '', enabled: true,
    onebot: { enabled: false }, host: { enabled: false },
  }))
  await writeFile(join(data, 'dsh-roost/config.json'), JSON.stringify({
    roostHost: { autoStart: false, enabled: false },
  }))
  desktop = await _electron.launch({ executablePath: join(program, 'Roost Desktop.exe'), cwd: program,
    env, args: ['--roost-login', '--disable-background-networking'], chromiumSandbox: true, timeout: 45000 })
  const page = await desktop.firstWindow({ timeout: 60000 })
  page.setDefaultTimeout(25000)
  await page.waitForURL('dsh-app://app/**', { timeout: 60000 })
  await page.waitForFunction(() => typeof window.__ROOST_PRODUCT_NAVIGATION_BRIDGE__?.requestRoute === 'function')
  assert.equal(await desktop.evaluate(({ app }) => app.getPath('userData')), join(data, 'shell'))
  assert.ok(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every(w => !w.isVisible())))
  const product = await page.evaluate(() => window.dshDesktop.productMetadata())
  report.version = product.productRelease
  assert.equal(product.kind, 'roost')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Page.setWebLifecycleState', { state: 'active' })
  const resize = async ([width, height]) => {
    await desktop.evaluate(({ BrowserWindow }, [w, h]) => {
      const win = BrowserWindow.getAllWindows().find(b => b.webContents.getURL().startsWith('dsh-app://app/'))
      win.setBackgroundThrottling(false)
      win.setSize(w, h)
    }, [width, height])
    await delay(500)
  }
  const capture = async name => {
    const png = await desktop.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(b => b.webContents.getURL().startsWith('dsh-app://app/'))
      const snapshot = () => win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
      // Advance hidden-window animation frames before taking the saved screenshot.
      for (let i = 0; i < 3; i++) {
        await snapshot()
        await new Promise(resolve => setTimeout(resolve, 400))
      }
      return (await snapshot()).toPNG().toString('base64')
    })
    await writeFile(join(output, name + '.png'), Buffer.from(png, 'base64'), { flag: 'wx' })
  }
  const tap = async locator => {
    await locator.waitFor()
    assert.ok(await locator.isEnabled())
    await locator.evaluate(el => el.click())
  }
  await resize([1360, 880])
  await page.evaluate(() => window.__ROOST_PRODUCT_NAVIGATION_BRIDGE__.requestRoute({
    section: 'plugins', page: 'management', tab: 'plugins',
  }))
  const panel = page.locator('[data-roost-native-frame="plugins"]:visible')
  const iframe = panel.locator('iframe')
  const start = panel.getByRole('button', { name: '启动机器人', exact: true })
  await iframe.or(start).first().waitFor()
  if (await start.isVisible()) await tap(start)
  const inner = iframe.contentFrame()
  const ready = async () => {
    await iframe.waitFor()
    assert.equal(await iframe.getAttribute('src'), 'dsh-app://roost/#plugins')
    await inner.locator('#tab-plugins.active #installedBox').waitFor()
    await panel.getByText('正在加载插件管理…', { exact: true }).waitFor({ state: 'hidden' })
    await inner.locator('#pluginList > *').first().waitFor()
    assert.doesNotMatch(await inner.locator('#pluginList').innerText(), /加载失败/)
  }
  await ready()
  const noPlugins = inner.getByRole('heading', { name: '还没有安装插件', exact: true })
  const browse = inner.getByRole('button', { name: '浏览插件市场', exact: true })
  await noPlugins.waitFor()
  await inner.locator('#pluginSafeMode:enabled').waitFor()
  assert.match(await inner.locator('#pluginSafeModeHint').innerText(), /开启后.*重启.*仅加载内置插件/)
  assert.equal(await inner.locator('#installedBox .plugin-filter').isVisible(), false)
  assert.equal(await inner.locator('#pluginCount').textContent(), '')
  await capture('plugins')
  await tap(browse)
  await inner.locator('#marketMeta').filter({ hasText: 'local/fixture' }).waitFor()
  await inner.locator('#marketBox').waitFor()
  assert.equal(await inner.locator('[data-plugin-subtab="market"]').getAttribute('aria-selected'), 'true')
  assert.equal(await inner.locator('#installedBox').isVisible(), false)
  report.loopbackMarket = true
  await tap(inner.locator('[data-plugin-subtab="installed"]'))
  await noPlugins.waitFor()
  report.browseFromEmptyState = true
  const header = page.locator('.rpp-header:visible').filter({ hasText: '插件管理' })
  assert.equal(await header.getByRole('heading', { name: '插件管理', exact: true }).count(), 1)
  assert.equal(await panel.getByText('插件管理', { exact: true }).count(), 0, 'Duplicate plugin header in the embedded panel')
  for (const name of ['插件过滤', '指令管理', '扩展市场', '在浏览器打开', '刷新']) {
    assert.ok(await header.getByRole('button', { name, exact: true }).isVisible(), name)
  }
  report.singleHeader = true
  const toggle = inner.locator('#navToggle')
  for (const size of [[1360, 880], [1024, 720]]) {
    await resize(size)
    const layout = await inner.locator('html').evaluate(html => ({
      embedded: html.dataset.embedded,
      width: html.clientWidth, height: html.clientHeight, overflow: html.scrollWidth - html.clientWidth,
      mainLeft: Math.round(document.querySelector('main').getBoundingClientRect().left),
    }))
    assert.equal(layout.embedded, 'true')
    assert.ok(layout.mainLeft < 40 && layout.overflow <= 1 && layout.height > 300, JSON.stringify(layout))
    layout.emptyOffset = await browse.evaluate(button => {
      const list = document.querySelector('#pluginList').getBoundingClientRect()
      const center = (list.left + list.right) / 2
      return Math.max(...[button, ...document.querySelectorAll('#pluginList :is(h3,p,svg)')].map(el => {
        const rect = el.getBoundingClientRect()
        return Math.abs((rect.left + rect.right) / 2 - center)
      }))
    })
    assert.ok(layout.emptyOffset < 2, JSON.stringify(layout))
    assert.ok(await toggle.isVisible())
    await tap(toggle)
    await inner.locator('#mainNav:is(.drawer-open, .expanded) [data-tab="logs"]').waitFor()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    await capture('menu-' + size[0])
    await tap(toggle)
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    report.layouts.push({ size, ...layout })
  }
  await tap(toggle)
  await tap(inner.locator('#mainNav [data-tab="logs"]'))
  await inner.locator('#tab-logs.active').waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  const oldFrame = await iframe.elementHandle()
  await tap(header.getByRole('button', { name: '刷新', exact: true }))
  await page.waitForFunction(frame => !frame.isConnected, oldFrame)
  await ready()
  report.refreshReturnsToPlugins = true
  await capture('refreshed')
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  console.log(JSON.stringify(report))
} finally {
  if (desktop) {
    await desktop.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) window.emit('session-end', {})
    }).catch(() => {})
    await desktop.close()
  }
  catalog.closeAllConnections()
  catalog.close()
  assert.equal(dirname(profile), staging)
  await rm(profile, { recursive: true, force: true, maxRetries: 12, retryDelay: 120 })
}
