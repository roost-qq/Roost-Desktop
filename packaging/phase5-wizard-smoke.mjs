/** Exercise the packaged Windows application with a disposable profile and no QQ credentials or registration requests. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const require = createRequire(new URL('../upstream/deepseek-harness/package.json', import.meta.url))
const { _electron } = require('./node_modules/.pnpm/playwright@1.61.1/node_modules/playwright')
const root = resolve(import.meta.dirname, '..')
const unpacked = join(root, 'upstream/deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked')
const executablePath = join(unpacked, 'Roost Desktop.exe')
const checkSettings = process.argv.includes('--settings')
const report = join(root, checkSettings ? 'reports/phase5-delivery-smoke' : 'reports/phase5-wizard-smoke')
const staging = join(root, 'staging/phase5')
await mkdir(staging, { recursive: true })
const profile = await mkdtemp(join(staging, 'smoke-'))
const data = join(profile, 'data')
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  /^(?:PROCESSOR_.+|NUMBER_OF_PROCESSORS|ProgramData|(?:Common)?Program(?:Files(?:\(x86\))?|W6432)|SystemRoot|windir|SystemDrive|ComSpec|PATHEXT|OS)$/i.test(name)))
Object.assign(env, {
  PATH: [join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(';'),
  TEMP: join(profile, 'temp'), TMP: join(profile, 'temp'), HOME: profile, USERPROFILE: profile,
  APPDATA: join(profile, 'roaming'), LOCALAPPDATA: join(profile, 'local'),
  ROOST_DESKTOP_DATA_ROOT: data, DSH_DESKTOP_DIAGNOSTIC_FILE: join(profile, 'diagnostic.txt'),
})
for (const path of [env.TEMP, env.APPDATA, env.LOCALAPPDATA, data]) await mkdir(path)
const evidence = {
  appSha256: createHash('sha256').update(await readFile(join(unpacked, 'resources/app.asar'))).digest('hex'),
  scope: 'Packaged Electron with an isolated empty profile. Live environment and model configuration reads. No model requests, credentials or QR submission.',
}
const desktop = await _electron.launch({ executablePath, cwd: unpacked, env,
  args: [], chromiumSandbox: true, timeout: 45000 })
try {
  // A manual launch creates a transient data: startup window first.
  const deadline = Date.now() + 60000
  let page
  while (Date.now() < deadline) {
    page = desktop.windows().find(item => item.url().startsWith('dsh-app://app/'))
    if (page) break
    await delay(100)
  }
  assert.ok(page, 'The main Roost window did not open')
  page.setDefaultTimeout(35000)
  await page.waitForURL('dsh-app://app/**')
  await page.waitForFunction(() => typeof window.__ROOST_PRODUCT_NAVIGATION_BRIDGE__?.requestRoute === 'function')
  assert.equal(await desktop.evaluate(({ app }) => app.getPath('userData')), join(data, 'shell'))
  evidence.product = await page.evaluate(() => window.dshDesktop.productMetadata())
  assert.equal(evidence.product.productRelease, JSON.parse(await readFile(join(root, 'package.json'))).version)
  const operations = []
  const writes = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname.replace(/^.*\/roost\/api\//, '/')
    if (request.method() !== 'POST') return
    if (path === '/quick') {
      const op = request.postDataJSON()?.op
      if (typeof op === 'string' && op.startsWith('model.')) {
        operations.push(op)
        if (!['model.get', 'model.list'].includes(op)) writes.push(op)
      }
    } else if (['/setup/start', '/setup/bot', '/setup/qr/start', '/setup/qr/poll'].includes(path)) {
      writes.push(path)
    }
  })
  await page.evaluate(() => window.__ROOST_PRODUCT_NAVIGATION_BRIDGE__.requestRoute({
    section: 'home', page: 'wizard',
  }))
  await page.bringToFront()
  const panel = page.locator('[data-wizard-step="model"]')
  const field = panel.getByLabel(/^默认模型/)
  const test = panel.getByRole('button', { name: '测试连接', exact: true })
  const settings = panel.getByRole('button', { name: '打开供应商与凭据设置' })
  await panel.waitFor()
  await field.waitFor()
  await panel.getByText('请先配置模型凭据', { exact: true }).waitFor()
  await settings.waitFor()
  assert.equal(await panel.locator('.rpp-step').count(), 6)
  assert.ok(await settings.isEnabled())
  assert.ok(await test.isDisabled())
  assert.match(await panel.innerText(), /API Key/)
  assert.match(await panel.innerText(), /可能计费/)
  evidence.horizontalOverflow = await panel.evaluate(el => el.scrollWidth - el.clientWidth)
  assert.equal(evidence.horizontalOverflow, 0)
  await page.screenshot({ path: report + '.png' })
  const listReads = () => operations.filter(op => op === 'model.list').length
  const beforeSettings = listReads()
  await settings.click()
  const dialog = page.locator('[data-shortcut-modal="settings"]')
  const edit = dialog.getByRole('button', { name: /(?:编辑|Edit) DeepSeek API/ })
  const emptyKey = dialog.getByLabel(/^(?:API 密钥|API key)$/i).and(dialog.locator('input'))
  // A new profile expands the editor on first use. Existing entries have an Edit button.
  await dialog.waitFor()
  await page.screenshot({ path: report + '-settings.png' })
  await emptyKey.or(edit).first().waitFor()
  if (!await emptyKey.isVisible()) await edit.click()
  await emptyKey.waitFor()
  assert.equal(await emptyKey.getAttribute('type'), 'password')
  assert.ok(await emptyKey.isEditable())
  assert.ok(await emptyKey.evaluate(input => input.value.length === 0))
  await page.screenshot({ path: report + '-provider.png' })
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  const deadlineForRefresh = Date.now() + 8000
  while (listReads() === beforeSettings && Date.now() < deadlineForRefresh) await delay(100)
  assert.equal(listReads(), beforeSettings + 1)
  evidence.providerEditorAndRefresh = true
  await panel.getByRole('button', { name: '上一步' }).click()
  const environment = page.locator('[data-wizard-step="environment"]')
  await environment.getByText('检查 Roost 安装').waitFor()
  await environment.getByRole('button', { name: '下一步' }).click()
  await panel.getByText('请先配置模型凭据', { exact: true }).waitFor()
  assert.ok(await test.isDisabled())
  assert.deepEqual(writes, [])
  assert.ok(operations.includes('model.get') && operations.includes('model.list'))
  evidence.modelReads = operations
  evidence.writes = writes
  evidence.missingCredentialBlocked = true
  evidence.environmentRoundtrip = true
  if (checkSettings) {
    evidence.settingsScroll = []
    await desktop.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().startsWith('dsh-app://app/'))
      if (w.isMaximized()) w.unmaximize()
      w.setContentSize(1120, 705)
    })
    for (const [name, tab] of [['appearance', 'personalize'], ['automation', 'review']]) {
      await page.evaluate(route => window.__ROOST_PRODUCT_NAVIGATION_BRIDGE__.requestRoute(route),
        { section: 'settings', page: name, tab })
      const inner = page.locator('.rpp-settings-legacy .roost-scroll-body:visible').first()
      await inner.waitFor()
      await page.waitForFunction(() => {
        const body = document.querySelector('.rpp-settings-legacy .roost-scroll-body')
        const main = body?.closest('.rpp-main')
        return main && body.clientHeight > 70 && main.scrollHeight - main.clientHeight > 60
      })
      await inner.evaluate(el => {
        const main = el.closest('.rpp-main')
        main.scrollTop = Math.min(main.scrollHeight - main.clientHeight - 55,
          Math.max(0, el.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop - 70))
      })
      await delay(350)
      const metrics = () => inner.evaluate(el => {
        const main = el.closest('.rpp-main')
        const a = main.getBoundingClientRect()
        const b = el.getBoundingClientRect()
        const x = Math.floor((b.left + b.right) / 2)
        const y = Math.floor(Math.max(a.top, b.top) + Math.min(90, (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) / 2))
        return { x, y, targetInside: el.contains(document.elementFromPoint(x, y)),
          main: main.scrollTop, max: main.scrollHeight - main.clientHeight, inner: el.scrollTop }
      })
      const before = await metrics()
      assert.ok(before.targetInside, JSON.stringify({ name, before }))
      await page.mouse.move(before.x, before.y)
      await page.mouse.wheel(0, 144)
      await delay(450)
      const down = await metrics()
      assert.ok(down.main > before.main && down.inner === 0, JSON.stringify({ name, before, down }))
      await page.screenshot({ path: report + '-' + name + '.png' })
      assert.ok(down.targetInside, JSON.stringify({ name, down }))
      await page.mouse.move(down.x, down.y)
      await page.mouse.wheel(0, -120)
      await delay(450)
      const up = await metrics()
      assert.ok(up.main < down.main && up.inner === 0, JSON.stringify({ name, down, up }))
      evidence.settingsScroll.push({ name, before, down, up })
    }
    await page.evaluate(() => window.__ROOST_PRODUCT_NAVIGATION_BRIDGE__.requestRoute(
      { section: 'settings', page: 'about', tab: 'about' }))
    const panel = page.locator('.rpp-main:visible').first()
    await panel.getByText(/Roost Desktop/).first().waitFor()
    await page.waitForFunction(release => document.body.innerText.includes(release), evidence.product.productRelease)
    assert.doesNotMatch(await panel.innerText(), /下载内核|兼容内核|更新框架|内核更新|下载组件/)
    evidence.singleRelease = true
    await page.screenshot({ path: report + '-about.png' })
    assert.deepEqual(writes, [])
  }
  await writeFile(report + '.json', JSON.stringify(evidence, null, 2) + '\n')
  console.log(JSON.stringify(evidence))
} finally {
  await desktop.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) window.emit('session-end', {})
  }).catch(() => {})
  await desktop.close()
}
