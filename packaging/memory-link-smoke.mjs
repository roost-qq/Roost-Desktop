/**
 * Launch the packaged settings screen in a hidden, disposable login window.
 * The bot has a synthetic AppID and no secret. It is created after startup.
 * Standalone mode verifies a real, short-lived invitation, then cancels it.
 * Optional device verification can provide a trusted in-process companion.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { lanAdapters } from '../upstream/dsh-roost/src/memory-link.js'
import { waitForRoostReady } from './roost-readiness.mjs'

const root = resolve(import.meta.dirname, '..')
const require = createRequire(new URL('../upstream/deepseek-harness/package.json', import.meta.url))
const { _electron } = require('./node_modules/.pnpm/playwright@1.61.1/node_modules/playwright')
const staging = join(root, 'staging/phase5')
const unpacked = join(root, 'upstream/deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked')
const executablePath = join(unpacked, 'Roost Desktop.exe')

export async function checkLinkUI(companion) {
  await mkdir(staging, { recursive: true })
  const profile = await mkdtemp(join(staging, 'link-view-'))
  const data = join(profile, 'data')
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(?:PROCESSOR_.+|NUMBER_OF_PROCESSORS|ProgramData|(?:Common)?Program(?:Files(?:\(x86\))?|W6432)|SystemRoot|windir|SystemDrive|ComSpec|PATHEXT|OS)$/i.test(name)))
  Object.assign(env, {
    PATH: [join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(';'),
    TEMP: join(profile, 'temp'), TMP: join(profile, 'temp'), HOME: profile, USERPROFILE: profile,
    APPDATA: join(profile, 'roaming'), LOCALAPPDATA: join(profile, 'local'),
    ROOST_DESKTOP_DATA_ROOT: data, DSH_DESKTOP_DIAGNOSTIC_FILE: join(profile, 'diagnostic.txt'),
  })
  const result = {
    appSha256: createHash('sha256').update(await readFile(join(unpacked, 'resources/app.asar'))).digest('hex'),
    scope: 'Hidden packaged settings. Temporary local invitation. No QQ or model credentials.',
  }
  let desktop
  try {
    for (const path of [env.TEMP, env.APPDATA, env.LOCALAPPDATA, data]) await mkdir(path)
    const memory = join(data, 'dsh-roost/memory.json')
    await mkdir(dirname(memory), { recursive: true })
    const text = '桌面测试事实'
    const meta = { global: { [text]: { at: Date.now(), w: 1 } }, chats: {} }
    await writeFile(memory, JSON.stringify({ global: [text], chats: {}, meta }), { flag: 'wx' })
    desktop = await _electron.launch({ executablePath, cwd: unpacked, env,
      args: ['--roost-login'], chromiumSandbox: true, timeout: 45000 })
    const page = await desktop.firstWindow({ timeout: 60000 })
    page.setDefaultTimeout(15000)
    await page.waitForURL('dsh-app://app/**', { timeout: 60000 })
    result.readiness = await waitForRoostReady(page)
    assert.equal(result.readiness.receiveReady, false)
    assert.equal(await desktop.evaluate(({ app }) => app.getPath('userData')), join(data, 'shell'))
    assert.ok(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every(w => !w.isVisible())))
    const product = await page.evaluate(() => window.dshDesktop.productMetadata())
    result.version = product.productRelease
    assert.equal(result.version, JSON.parse(await readFile(join(root, 'package.json'))).version)
    const route = (section, pageId) => page.evaluate(([section, page]) =>
      window.__ROOST_PRODUCT_NAVIGATION_BRIDGE__.requestRoute({ section, page }), [section, pageId])
    const settings = () => route('settings', 'overview')
    await settings()
    const panel = page.locator('section[aria-label="手机联动"]')
    const button = name => panel.getByRole('button', { name, exact: true })
    const tap = async name => {
      await button(name).waitFor()
      assert.ok(await button(name).isEnabled(), 'Disabled button ' + name)
      await button(name).evaluate(el => el.click())
    }
    await button('配对手机').waitFor()
    assert.ok(await button('配对手机').isDisabled())
    result.needsBot = true
    const bots = join(data, 'services/roost/config/bots')
    await mkdir(bots, { recursive: true })
    await writeFile(join(bots, 'synthetic.json'), JSON.stringify({ id: 'synthetic', enabled: true, appId: '123456789' }), { flag: 'wx' })
    assert.ok(lanAdapters().length > 0, 'This opt-in smoke test needs a local private IPv4 adapter')
    await tap('刷新')
    await panel.locator('button:enabled', { hasText: '配对手机' }).waitFor()
    await tap('配对手机')
    const svg = panel.getByRole('img', { name: '一次性手机配对二维码' })
    await svg.waitFor()
    const geometry = await svg.locator('path').getAttribute('d')
    assert.ok((geometry.match(/h1v1h-1z/g) || []).length > 200)
    result.qrRendered = true
    const [address, validation] = await panel.locator('.rpp-link-code > div').allTextContents()
    assert.ok(lanAdapters().some(adapter => adapter.ip === address.split(':')[0]))
    assert.ok(/^(?:[0-9A-Z]{4} ){5}· [0-9]{6}$/.test(validation), 'Missing manual pairing text')
    result.manualCode = true
    result.overflow = await panel.evaluate(el => Math.max(0, el.scrollWidth - el.clientWidth))
    assert.equal(result.overflow, 0)
    if (companion) {
      const invitation = 'ROOST1:' + address + ':' + validation.replaceAll(' ', '').replace('·', ':')
      result.device = await companion({ invitation, memory, panel, button, tap, settings, route, page, data, desktop })
    } else {
      await tap('取消配对')
      await button('配对手机').waitFor()
      assert.equal(await svg.count(), 0)
      result.cancelled = true
    }
    return result
  } finally {
    if (desktop) {
      const children = await desktop.evaluate(({ app }) => app.getAppMetrics()
        .filter(m => m.type !== 'Browser').map(m => m.pid)).catch(() => [])
      await desktop.evaluate(({ BrowserWindow }) => {
        for (const window of BrowserWindow.getAllWindows()) window.emit('session-end', {})
      }).catch(() => {})
      await desktop.close()
      const alive = pid => {
        try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' }
      }
      for (let i = 0; i < 50 && children.some(alive); i++) await delay(100)
      assert.equal(children.filter(alive).length, 0, 'Electron child processes still running')
      result.electronChildrenExited = children.length
    }
    assert.equal(dirname(profile), staging)
    await rm(profile, { recursive: true, force: true, maxRetries: 12, retryDelay: 120 })
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(await checkLinkUI()))
}
