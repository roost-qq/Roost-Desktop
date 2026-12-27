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
    '  const root = createRoot(document.getElementById("app"))',
    '  let mount = 0',
    '  window.reopenDashboard = () => {',
    '    handle.integration.routes.set({section:"home", page:"dashboard"})',
    '    root.render(React.createElement(Home, {key: ++mount}))',
    '  }',
    '  root.render(React.createElement(Home, {key: mount}))',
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
  window.effects = []
  window.reads = []
  window.permissions = { tools: false }
  window.testsByProvider = {
    'deepseek-account': { revision: 'account-v1', test: 'untested' },
    'deepseek-official': { revision: 'official-v1', test: 'untested' },
  }
  window.savedSteps = () => structuredClone(progress.steps)
  window.fetch = async (url, init = {}) => {
    const path = String(url).replace(/^\/roost\/api/, '')
    const body = init.body ? JSON.parse(init.body) : {}
    const method = init.method || 'GET'
    const operation = path === '/quick' ? body.op : path
    if (method === 'GET' || (path === '/quick' && ['model.get', 'model.list'].includes(operation))) {
      window.reads.push(operation)
    } else {
      window.effects.push(operation)
    }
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
      installed: true, running: true, version: '1.2.8', desktopManaged: true,
      hasCreds: true, ownersApi: true, owners: [], ownerCount: 0, bots: [main],
    })
    if (path === '/quick') {
      if (body.op === 'model.get') return ok({
        revision: defaultSel.provider ? 'model-2' : 'model-1', global: account, defaultSel,
        effective: defaultSel.provider ? defaultSel : account, byKindAll: {}, byChat: {},
        wizardModel: window.testsByProvider[defaultSel.provider || account.provider],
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
        const passed = await new Promise(resolveTest => { window.finishTest = resolveTest })
        delete window.finishTest
        window.testsByProvider[body.arg.provider].test = passed ? 'passed' : 'failed'
        if (passed) return ok({ ms: 30 })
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
    if (path === '/config') return ok({ config: { enabled: true, permissions: window.permissions } })
    if (path === '/chats') return ok({ chats: [] })
    if (path === '/status') return ok({ listening: true, roost: {
      state: 'online', subscribed: true, bot: { id: main.id, appId: main.appId },
    } })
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
  await page.getByText('桌面版内置服务', { exact: true }).waitFor()
  await page.getByText('已就绪', { exact: true }).first().waitFor()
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
  const modelStep = page.locator('.rpp-step').filter({ has: page.getByText('模型', { exact: true }) })
  const stepStatus = state => modelStep.getByText(state, { exact: true }).waitFor({ state: 'attached' })
  await stepStatus('待处理')
  assert.ok(await next.isDisabled(), 'Failed model test must block Next')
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
  await stepStatus('待测试')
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

  // Leaving and re-entering the workbench must inspect the saved configuration
  // without testing a provider, pairing again, or silently rewriting progress.
  await page.setViewportSize({ width: 1250, height: 840 })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  const warning = page.getByText('以下设置需要确认', { exact: false }).first()
  const button = name => page.getByRole('button', { name, exact: true })
  const effects = () => page.evaluate(() => [...window.effects])
  const waitDashboard = async from => {
    await page.getByRole('heading', { name: '工作台', exact: true }).waitFor()
    await page.waitForFunction(start => {
      const reads = window.reads.slice(start)
      return ['/desktop/onboarding', 'model.get', '/config'].every(name => reads.includes(name))
        && document.querySelector('[data-testid="qq-reception"]')?.dataset.receptionReady === 'true'
    }, from)
    // Allow the asynchronous fingerprints and React update to settle before
    // asserting absence of a warning on the unchanged route.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  }
  const readCount = () => page.evaluate(() => window.reads.length)
  const scan = async (change, expectedButton) => {
    const before = await effects()
    const from = await readCount()
    await page.evaluate(change => {
      if (change === 'model') window.testsByProvider['deepseek-account'].test = 'failed'
      if (change === 'rotation') window.testsByProvider['deepseek-account'] = { revision: 'account-v2', test: 'untested' }
      if (change === 'permissions') window.permissions.tools = true
      window.reopenDashboard()
    }, change)
    await waitDashboard(from)
    if (expectedButton) {
      await warning.waitFor()
      await button(expectedButton).waitFor()
    } else {
      assert.equal(await warning.count(), 0, 'Unchanged settings should not trigger repair')
    }
    assert.deepEqual(await effects(), before, 'A dashboard scan performed a write, model test or pairing test')
  }
  const finishFrom = await readCount()
  await activate(button('完成并返回工作台'))
  await waitDashboard(finishFrom)
  await scan('unchanged')
  const beforeRepair = await page.evaluate(() => window.savedSteps())
  await scan('model', '检查模型')
  assert.equal(await button('检查响应与权限').count(), 0)
  await measure('dashboard-failed')
  await activate(button('检查模型'))
  await page.locator('[data-wizard-step="model"]').waitFor()
  await model.waitFor()
  await page.getByText('上次连接测试失败', { exact: true }).waitFor()
  const saveRepair = button('保存并返回工作台')
  await saveRepair.waitFor()
  assert.ok(await saveRepair.isDisabled(), 'Unresolved test failure must block repair completion')
  await measure('model-repair')
  assert.deepEqual(await page.evaluate(() => window.testCalls), expected)
  await activate(test)
  await page.waitForFunction(() => typeof window.finishTest === 'function')
  await page.evaluate(() => window.finishTest(true))
  await page.getByText(/连接成功.*30 ms/).first().waitFor()
  await page.waitForFunction(() => [...document.querySelectorAll('button')]
    .some(el => el.textContent.trim() === '保存并返回工作台' && !el.disabled))
  const returnFrom = await readCount()
  await activate(saveRepair)
  await waitDashboard(returnFrom)
  await scan('unchanged')
  const afterRepair = await page.evaluate(() => window.savedSteps())
  for (const step of ['environment', 'qq', 'directLink', 'permissions']) {
    assert.deepEqual(afterRepair[step], beforeRepair[step], 'Unrelated step changed during model repair: ' + step)
  }
  await scan('permissions', '检查响应与权限')
  assert.equal(await button('检查模型').count(), 0)
  await measure('dashboard-permissions')
  await activate(button('检查响应与权限'))
  await page.locator('[data-wizard-step="permissions"]').waitFor()
  const fromRules = await readCount()
  await activate(saveRepair)
  await waitDashboard(fromRules)
  await scan('unchanged')
  assert.equal((await page.evaluate(() => window.savedSteps())).model.check.status, 'passed')
  // An old successful receipt must not stay green after a failed retest,
  // including on a direct entry to an already completed wizard.
  await scan('model', '检查模型')
  const inspectSummary = async (state) => {
    const before = await effects()
    await activate(button('配置向导'))
    await page.locator('[data-wizard-step="completion"]').waitFor()
    await stepStatus(state)
    await page.locator('.rpp-wizard-summary button').filter({ hasText: '模型' })
      .getByText(state, { exact: true }).waitFor()
    const back = await readCount()
    await activate(button('返回工作台'))
    await waitDashboard(back)
    assert.deepEqual(await effects(), before)
  }
  await inspectSummary('待处理')
  await scan('rotation', '检查模型')
  await inspectSummary('需复查')
  const repair = await page.evaluate(() => ({
    calls: window.testCalls, effects: window.effects, unexpected: window.unexpected,
  }))
  assert.deepEqual(repair.calls, [...expected, { provider: 'deepseek-account', model: 'deepseek-flash' }])
  assert.equal(repair.effects.filter(op => op === 'model.set').length, 1)
  assert.equal(repair.effects.filter(op => op === '/roost/pair/test').length, 1)
  assert.deepEqual(repair.unexpected, [])
  assert.deepEqual(errors, [])
  await writeFile(reportPath, JSON.stringify({
    source: 'Bundled wizard, isolated Chromium with offline QQ and model responses',
    browser: browser.version(), clientSha256: createHash('sha256').update(client).digest('hex'),
    keyboardNavigation: true, authenticationFailureRedacted: true,
    modelTests: repair.calls, transitions: result.changes,
    repair: { unchangedQuiet: true, readOnlyScans: true, modelOnly: true, permissionChangeDetected: true,
      permissionRepair: true, failedRetestOverridesPass: true, sameModelCredentialChange: true },
    cases, errors,
  }, null, 2) + '\n')
  console.log('Wizard checks passed:', cases.length)
} finally {
  await browser.close()
}
