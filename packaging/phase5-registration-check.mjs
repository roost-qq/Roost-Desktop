/** Check the bundled connection panel with an offline QQ fixture. */
import { toSvg } from '../upstream/qq-bot-roost/src/qq/qrsvg.js'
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
    'window.renderRegistration = async () => {',
    '  const client = window.registration.factory(() => React)',
    '  const entries = new Map()',
    '  const layout = {selectPanel() {}}',
    '  const slots = {inject: (_, install) => install(), register(options, view) {',
    '    if(options.name === "main") entries.set(options.key, view)',
    '    return () => entries.delete(options.key)',
    '  }}',
    '  const handle = client.apply({effect: f => f(), get: key => ({slots,layout})[key]})',
    '  await handle.pendingSetup',
    '  handle.integration.routes.set({section:"connections", page:"registration"})',
    '  const Connections = entries.get("roost-product-connections")',
    '  if (!Connections) throw new Error("Connections was not registered")',
    '  createRoot(document.getElementById("app")).render(React.createElement(Connections))',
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
  await page.evaluate(qrSvg => {
    window.__ModuleLoader__ = { load: mod => { window.registration = mod } }
    window.calls = []
    window.fetch = async (url, init = {}) => {
      const path = String(url).replace(/^\/roost\/api/, '')
      window.calls.push([init.method || 'GET', path])
      if (path === '/setup') return Response.json({ ok: true, desktopManaged: true, installed: true, running: true, bots: [] })
      if (path === '/registrations') return Response.json({ ok: true, current: 'qr', list: [{name:'qr'}, {name:'manual'}] })
      if (path === '/setup/qr/start') return Response.json({ ok: true, taskId: 'test-task', qrSvg })
      if (path === '/setup/qr/poll') return Response.json({ ok: true, status: window.expire ? 'expired' : 'pending' })
      if (path === '/setup/bot') return Response.json({ ok: true, restarted: true })
      if (path === '/account/bots') return Response.json({ ok: true, bots: [{ id: 'main', online: true, appId: '1234' }] })
      return Response.json({ok:false})
    }
  }, toSvg('Offline layout test only. This code does not connect a QQ account.'))
  await page.addScriptTag({ content: client })
  await page.addScriptTag({ content: fixture.outputFiles[0].text })
  await page.evaluate(() => window.renderRegistration())
  const button = name => page.getByRole('button', { name, exact: true })
  const qrChoice = page.getByRole('radio', {name: /手机 QQ 扫码/})
  const manualChoice = page.getByRole('radio', {name: /手动填写凭证/})
  const measure = async (width, theme, state) => {
    const values = await page.evaluate(() => {
      const card = document.querySelector('.rpp-registration')
      const metrics = [...document.querySelectorAll('.rpp-shell, .rpp-main, .rpp-registration, .rpp-registration-choice, .rpp-card, .rpp-qr')]
      const code = document.querySelector('.rpp-qr svg')?.getBoundingClientRect()
      return {
        horizontalOverflow: Math.max(...metrics.map(el => el.scrollWidth - el.clientWidth)),
        contained: card.getBoundingClientRect().right <= innerWidth,
        top: Math.round(card.getBoundingClientRect().top),
        bottom: Math.round(card.getBoundingClientRect().bottom),
        codeSize: code && [Math.round(code.width), Math.round(code.height)],
      }
    })
    assert.equal(values.horizontalOverflow, 0)
    assert.equal(values.contained, true)
    assert.ok(values.bottom <= 810)
    if (state === 'scanning') {
      assert.ok(values.codeSize[0] >= 180)
      assert.equal(values.codeSize[0], values.codeSize[1])
    }
    cases.push({ width, theme, state, ...values })
    if ([1270,380].includes(width)) await page.screenshot({
      path: reportPath.replace(/\.json$/, '-' + width + '-' + theme + '-' + state + '.png'),
    })
  }
  await qrChoice.waitFor()
  assert.ok((await page.evaluate(() => window.calls)).every(([method]) => method === 'GET'))
  for (const width of [1270, 690, 380]) for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width, height: 810 })
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    await measure(width, theme, 'ready')
    await qrChoice.focus()
    await page.keyboard.press('ArrowRight')
    assert.ok(await manualChoice.isChecked())
    await measure(width, theme, 'manual')
    assert.ok(await button('保存并连接').isDisabled())
    await page.keyboard.press('ArrowLeft')
    assert.ok(await qrChoice.isChecked())
    await button('生成二维码').press('Enter')
    await page.getByRole('img', {name: 'QQ 机器人接入二维码'}).waitFor()
    await measure(width, theme, 'scanning')
    await button('停止等待').click()
    await button('生成二维码').waitFor()
  }
  await page.evaluate(() => { window.expire = true })
  await button('生成二维码').click()
  await button('重新生成二维码').waitFor()
  assert.equal(await page.locator('.rpp-qr').count(), 0)
  await measure(380, 'dark', 'expired')
  await manualChoice.click()
  await page.getByLabel('AppID', { exact: true }).fill('1234')
  await page.getByLabel('AppSecret', { exact: true }).fill('test-only')
  await button('保存并连接').click()
  await button('前往直连与主人').waitFor()
  const requests = await page.evaluate(() => window.calls)
  assert.equal(requests.filter(([,path]) => path === '/setup/bot').length, 1)
  assert.equal(requests.filter(([,path]) => path === '/setup/start').length, 0)
  assert.deepEqual(errors, [])
  await writeFile(reportPath, JSON.stringify({
    source: 'Bundled QQ registration panel, offline Chromium with mock requests and an inert QR code',
    browser: browser.version(), clientSha256: createHash('sha256').update(client).digest('hex'), cases, errors,
  }, null, 2) + '\n')
  console.log('Registration layout checks passed:', cases.length)
} finally {
  await browser.close()
}
