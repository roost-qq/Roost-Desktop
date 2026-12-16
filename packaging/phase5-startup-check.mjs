/** Render the bundled settings panel with a simulated Windows login item, without changing this computer. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const require = createRequire(new URL('../upstream/deepseek-harness/package.json', import.meta.url))
const { chromium } = require('./node_modules/.pnpm/playwright@1.61.1/node_modules/playwright')
const esbuild = require('./node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild')
const [executablePath, reportPath] = process.argv.slice(2)
assert.ok(executablePath && reportPath?.endsWith('.json'))
const client = await readFile(new URL('../upstream/dsh-roost/client/client.js', import.meta.url), 'utf8')
const fixture = await esbuild.build({
  bundle: true, write: false, platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' },
  stdin: { resolveDir: resolve('upstream/deepseek-harness/node_modules/.pnpm'), contents: [
    "import React from './react@19.3.1/node_modules/react/index.js'",
    "import { createRoot } from './react-dom@19.3.1_react@19.3.1/node_modules/react-dom/client.js'",
    'window.renderSettings = async () => {',
    '  const client = window.registration.factory(() => React)',
    '  const entries = new Map()',
    '  const layout = {selectPanel() {}}',
    '  const slots = {inject: (_, install) => install(), register(options, view) {',
    '    if(options.name === "main") entries.set(options.key, view)',
    '    return () => entries.delete(options.key)',
    '  }}',
    '  const handle = client.apply({effect: f => f(), get: key => ({slots,layout})[key]})',
    '  await handle.pendingSetup',
    '  handle.integration.routes.set({section:"settings", page:"overview"})',
    '  const Settings = entries.get("roost-product-settings")',
    '  if (!Settings) throw new Error("Settings was not registered")',
    '  createRoot(document.getElementById("app")).render(React.createElement(Settings))',
    '}',
  ].join('\n') },
})

const browser = await chromium.launch({ headless: true, executablePath })
const cases = []
const errors = []
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url() === 'http://127.0.0.1/'
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><style>html,body,#app{margin:0;height:100%}</style><div id="app"></div>' })
    : route.abort())
  await page.goto('http://127.0.0.1/')
  await page.evaluate(() => {
    window.__ModuleLoader__ = { load: mod => { window.registration = mod } }
    window.fetch = async url => Response.json(String(url) === '/roost/api/setup'
      ? { ok: true, desktopManaged: true, installed: true, running: true } : { ok: false })
    window.setting = 'off'
    window.writes = []
    window.dshDesktop = { loginItem: {
      get: async () => window.setting,
      set: async enabled => {
        if (!navigator.userActivation.isActive || typeof enabled !== 'boolean') throw new Error('Missing user action')
        window.writes.push(enabled)
        window.setting = enabled ? 'on' : 'off'
        return window.setting
      },
    } }
  })
  await page.addScriptTag({ content: client })
  await page.addScriptTag({ content: fixture.outputFiles[0].text })
  await page.evaluate(() => window.renderSettings())
  const toggle = page.getByRole('switch', { name: '开机自启动' })
  const item = page.locator('.rpp-login-item')
  const read = async state => page.evaluate(next => {
    window.setting = next
    window.dispatchEvent(new Event('focus'))
  }, state)
  const check = async (width, theme, state) => {
    const metrics = await page.evaluate(() => {
      const main = document.querySelector('.rpp-main')
      const card = document.querySelector('.rpp-login-item')
      const bounds = card.getBoundingClientRect()
      return {
        mainOverflow: main.scrollWidth - main.clientWidth,
        cardOverflow: card.scrollWidth - card.clientWidth,
        visible: bounds.top >= 0 && bounds.bottom <= innerHeight && bounds.right <= innerWidth,
      }
    })
    cases.push({ width, theme, state, ...metrics })
    assert.deepEqual(metrics, { mainOverflow: 0, cardOverflow: 0, visible: true })
  }
  for (const width of [1270, 690, 380]) for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width, height: 790 })
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    await read('off')
    await toggle.filter({ hasText: '已关闭' }).waitFor()
    await check(width, theme, 'off')
    await toggle.focus()
    await page.keyboard.press('Space')
    await toggle.filter({ hasText: '已开启' }).waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    assert.equal(await toggle.evaluate(el => el === document.activeElement), true)
    await check(width, theme, 'on')
    await page.screenshot({ path: reportPath.replace(/\.json$/, '-' + width + '-' + theme + '.png') })
    await toggle.click()
    await toggle.filter({ hasText: '已关闭' }).waitFor()
    await read('blocked')
    await item.getByText('移除启动项').waitFor()
    assert.equal(await toggle.count(), 0)
    await check(width, theme, 'blocked')
    await read('unexpected')
    await item.getByText('重新读取').waitFor()
    await check(width, theme, 'unknown')
  }
  assert.deepEqual(await page.evaluate(() => window.writes), Array(6).fill([true, false]).flat())
  assert.deepEqual(errors, [])
  await writeFile(reportPath, JSON.stringify({
    source: 'Bundled Roost settings panel, offline Chromium, simulated Windows login state',
    browser: browser.version(), clientSha256: createHash('sha256').update(client).digest('hex'), cases, errors,
  }, null, 2) + '\n')
  console.log('Settings page checks passed:', cases.length)
} finally {
  await browser.close()
}
