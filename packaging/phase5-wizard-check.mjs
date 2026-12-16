/** Offline accessibility and layout checks for the bundled first-run wizard.
 * All model and QQ interactions are fixtures. No account configuration is used.
 */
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
    'window.renderWizard = async () => {',
    '  const client = window.registration.factory(() => React)',
    '  const entries = new Map()',
    '  const layout = {selectPanel() {}}',
    '  const slots = {inject: (_, install) => install(), register(options, view) {',
    '    if(options.name === "main") entries.set(options.key, view)',
    '    return () => entries.delete(options.key)',
    '  }}',
    '  const handle = client.apply({effect: f => f(), get: key => ({slots,layout})[key]})',
    '  await handle.pendingSetup',
    '  handle.integration.routes.set({section:"home", page:"wizard"})',
    '  const Home = entries.get("roost-product-home")',
    '  if (!Home) throw new Error("Home was not registered")',
    '  createRoot(document.getElementById("app")).render(React.createElement(Home))',
    '}',
  ].join('\n') },
})

function installOfflineServices() {
  window.__ModuleLoader__ = { load: mod => { window.registration = mod } }
  const account = { provider: 'deepseek-account', model: 'deepseek-flash' }
  const official = { provider: 'deepseek-official', model: 'deepseek-flash' }
  const main = { id: 'main', online: true, ownerCount: 0, appId: 'test-id' }
  let progress = { schemaVersion: 1, currentStep: 'environment', steps: {} }
  let revision = 1
  let defaultSel = {}
  const ok = data => Response.json({ ok: true, ...data })
  window.testCalls = []
  window.changes = []
  window.unexpected = []
  window.fetch = async (url, init = {}) => {
    const path = String(url).replace(/^\/roost\/api/, '')
    const body = init.body ? JSON.parse(init.body) : {}
    const method = init.method || 'GET'
    if (path === '/desktop/onboarding') {
      if (method === 'POST') {
        const { __revision, ...next } = body
        if (__revision !== 'wizard-' + revision) throw new Error('Unexpected onboarding revision')
        progress = next
        revision++
        window.changes.push(next.currentStep)
      }
      return ok({ onboarding: progress, revision: 'wizard-' + revision })
    }
    if (path === '/setup') return ok({
      installed: true, running: true, version: '1.2.7', desktopManaged: true,
      ownersApi: true, owners: [], ownerCount: 0, bots: [main],
    })
    if (path === '/quick') {
      if (body.op === 'model.get') return ok({
        revision: defaultSel.provider ? 'model-2' : 'model-1', global: account, defaultSel,
        effective: defaultSel.provider ? defaultSel : account, byKindAll: {}, byChat: {},
        routeCredentials: { 'deepseek-official': 'configured', 'deepseek-account': 'configured' },
      })
      if (body.op === 'model.list') return ok({ list: [account, official] })
      if (body.op === 'model.set') {
        defaultSel = body.arg.default
        window.changes.push('save:' + defaultSel.provider)
        return ok({ default: defaultSel, revision: 'model-2' })
      }
      if (body.op === 'model.ping') {
        window.testCalls.push({ provider: body.arg.provider, model: body.arg.model })
        // Deliberately keep the request in flight until the keyboard and busy-state assertions finish.
        await new Promise(resolveTest => { window.finishTest = resolveTest })
        return Response.json({ ok: false, message:
          'Authentication Fails, Your api key: wizard-test-only-invalid-key is invalid (request_id: 12345678-abcd-4321-a123-123456789abc)' })
      }
    }
    if (path === '/registrations') return ok({
      current: 'qr', list: [{ name: 'qr', label: '手机 QQ 扫码' }, { name: 'manual', label: '手动填写凭证' }],
    })
    if (path === '/account/bots') return ok({ bots: [main], current: 'main' })
    if (path === '/roost/pair') return ok({ step: 'ready', self: { enabled: true, tokenSet: true, subscribed: true } })
    if (path === '/roost/pair/test') {
      window.changes.push('pair-test')
      return ok({ stream: { ok: true } })
    }
    if (path === '/config') return ok({ config: { enabled: true, permissions: { tools: false } } })
    if (path === '/status') return ok({ listening: true })
    if (method !== 'GET') window.unexpected.push(method + ' ' + path)
    return Response.json({ ok: false }, { status: 404 })
  }
}

const browser = await chromium.launch({ headless: true, executablePath })
const cases = []
const errors = []
try {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  page.setDefaultTimeout(6000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url() === 'http://127.0.0.1/'
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><style>html,body,#app{margin:0;height:100%}</style><div id="app"></div>' })
    : route.abort())
  await page.goto('http://127.0.0.1/')
  await page.evaluate(installOfflineServices)
  await page.addScriptTag({ content: client })
  await page.addScriptTag({ content: fixture.outputFiles[0].text })
  await page.evaluate(() => window.renderWizard())

  const next = page.locator('.rpp-main button.rpp-button-primary:visible').last()
  const model = page.getByRole('combobox').filter({ has: page.locator('option[value="deepseek-official::deepseek-flash"]') })
  const test = page.getByRole('button', { name: /连通测试|测试连接|连接测试|测试.*模型|测试.*连通/ })
  const activate = async locator => {
    await locator.focus()
    assert.ok(await locator.evaluate(el => el === document.activeElement && !el.disabled && !el.closest('[inert]')))
    await page.keyboard.press('Enter')
  }
  const ready = async step => {
    await page.waitForFunction(step => window.changes.at(-1) === step, step)
    await page.locator('.rpp-main button.rpp-button-primary:enabled:visible').last().waitFor()
  }
  const measure = async state => {
    for (const width of [1270, 690, 380]) for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 810 })
      await page.evaluate(({theme, state}) => {
        document.documentElement.dataset.theme = theme
        document.querySelectorAll('.rpp-shell, .rpp-main').forEach(el => el.scrollTop = 0)
        // On a narrow window the inline result can sit below the fold.
        const target = state === 'auth-failed'
          ? document.querySelector('.rpp-main :is([role="alert"], .rpp-error, .rpp-notice-bad, .rpp-status-bad)')
          : state === 'testing' ? document.querySelector('.rpp-main [aria-busy="true"]') : null
        if (target && target.getBoundingClientRect().bottom > innerHeight - 60) {
          target.scrollIntoView({ block: 'center', behavior: 'instant' })
        }
      }, {theme, state})
      const values = await page.evaluate(() => {
        const containers = [...document.querySelectorAll('.rpp-shell, .rpp-main, .rpp-content, .rpp-card, .rpp-grid, .rpp-notice')]
        const visible = [...document.querySelectorAll('.rpp-root :is(button,select,input,summary)')]
          .filter(el => el.getClientRects().length)
        const outside = visible.filter(el => {
          const rect = el.getBoundingClientRect()
          return rect.left < -1 || rect.right > innerWidth + 1
        })
        return {
          horizontalOverflow: Math.max(...containers.map(el => el.scrollWidth - el.clientWidth)),
          controlsOutside: outside.length,
          controls: visible.length,
        }
      })
      assert.ok(values.controls > 2, 'No wizard controls mounted')
      assert.equal(values.horizontalOverflow, 0, state + ' has horizontal overflow at ' + width)
      assert.equal(values.controlsOutside, 0, state + ' has clipped controls at ' + width)
      cases.push({ width, theme, state, ...values })
      if (width !== 690) await page.screenshot({
        path: reportPath.replace(/\.json$/, '-' + width + '-' + theme + '-' + state + '.png'),
      })
    }
  }

  await ready('model')
  await model.waitFor()
  await activate(page.getByRole('button', { name: '上一步', exact: true }))
  await ready('environment')
  await page.getByText(/1\.2\.7/).first().waitFor()
  await measure('environment')
  await activate(next)
  await ready('model')
  await model.waitFor()
  await model.focus()
  await page.keyboard.press('End')
  assert.equal(await model.inputValue(), 'deepseek-official::deepseek-flash')
  await measure('model')
  assert.deepEqual(await page.evaluate(() => window.testCalls), [])
  await activate(test)
  await page.waitForFunction(() => typeof window.finishTest === 'function')
  const expected = [{ provider: 'deepseek-official', model: 'deepseek-flash' }]
  assert.deepEqual(await page.evaluate(() => window.testCalls), expected)
  await page.locator('.rpp-main [aria-busy="true"]').first().waitFor()
  await measure('testing')
  await page.evaluate(() => window.finishTest())
  await page.locator('.rpp-main [aria-busy="true"]').first().waitFor({ state: 'hidden' })
  const failure = await page.locator('.rpp-main').innerText()
  await measure('auth-failed')
  // Switch routes to clear the test result. Continuing must not issue a second model request.
  await model.focus()
  await page.keyboard.press('ArrowUp')
  assert.equal(await model.inputValue(), 'deepseek-account::deepseek-flash')
  await activate(next)
  await ready('qq')
  await page.waitForFunction(() => document.querySelector('.rpp-main')?.innerText.includes('在线'))
  await measure('qq')
  await activate(next)
  await ready('directLink')
  await page.getByText('本机已订阅消息').first().waitFor()
  await measure('direct-link')
  await activate(next)
  await ready('permissions')
  await page.getByText(/已开启|正在响应|允许响应/).first().waitFor()
  await measure('permissions')
  await activate(next)
  await ready('completion')
  await measure('completion')
  const result = await page.evaluate(() => ({
    calls: window.testCalls, changes: window.changes, unexpected: window.unexpected,
  }))
  assert.deepEqual(result.calls, expected)
  assert.deepEqual(result.unexpected, [])
  assert.deepEqual(result.changes, [
    'model', 'environment', 'model', 'save:deepseek-account', 'qq', 'directLink', 'pair-test', 'permissions', 'completion',
  ])
  assert.deepEqual(errors, [])
  assert.ok(!/wizard-test-only-invalid-key|Authentication Fails|Your api key/i.test(failure), 'Raw authentication failure was shown')
  assert.match(failure, /密钥|API Key/i)
  assert.match(failure, /无效|拒绝|不正确|认证失败|验证失败|未通过|不可用|不匹配|失效|无法验证|未接受/)
  await writeFile(reportPath, JSON.stringify({
    source: 'Bundled wizard, isolated Chromium with offline QQ and model responses',
    browser: browser.version(), clientSha256: createHash('sha256').update(client).digest('hex'),
    keyboardNavigation: true, authenticationFailureRedacted: true,
    modelTests: result.calls, transitions: result.changes, cases, errors,
  }, null, 2) + '\n')
  console.log('Wizard checks passed:', cases.length)
} finally {
  await browser.close()
}
