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
const report = join(root, 'reports/phase5-registration-smoke')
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
  scope: 'Packaged Electron with an isolated empty profile. Live local setup and registration methods. No credential or QR submission.',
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
  const writes = []
  const reads = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname.replace(/^.*\/roost\/api\//, '/')
    if (['/registrations', '/setup', '/setup/start', '/setup/bot', '/setup/qr/start', '/setup/qr/poll'].includes(path)) {
      if (request.method() === 'GET') reads.push(path)
      else writes.push(path)
    }
  })
  await page.evaluate(() => window.__ROOST_PRODUCT_NAVIGATION_BRIDGE__.requestRoute({
    section: 'connections', page: 'registration',
  }))
  await page.bringToFront()
  const panel = page.locator('.rpp-registration')
  const scan = panel.getByRole('radio', { name: /手机 QQ 扫码/ })
  const manual = panel.getByRole('radio', { name: /手动填写凭证/ })
  await scan.waitFor()
  assert.ok(await scan.isChecked())
  assert.ok(await panel.getByRole('button', { name: /生成二维码/ }).isEnabled())
  const size = async () => panel.evaluate(el => ({
    horizontalOverflow: el.scrollWidth - el.clientWidth,
    top: Math.round(el.getBoundingClientRect().top),
    bottom: Math.round(el.getBoundingClientRect().bottom), height: innerHeight,
  }))
  evidence.qr = await size()
  assert.equal(evidence.qr.horizontalOverflow, 0)
  await page.screenshot({ path: report + '.png' })
  await manual.click()
  const save = panel.getByRole('button', { name: /保存并/ })
  await save.waitFor()
  assert.ok(await save.isDisabled())
  evidence.manual = await size()
  assert.equal(evidence.manual.horizontalOverflow, 0)
  await page.screenshot({ path: report + '-manual.png' })
  const id = panel.getByLabel('AppID', { exact: true })
  const secret = panel.getByLabel('AppSecret', { exact: true })
  for (const input of [id, secret]) {
    assert.equal(await input.getAttribute('type'), 'password')
    await input.fill('offline-fixture')
  }
  assert.ok(await save.isEnabled())
  assert.ok(await scan.isDisabled())
  await panel.getByRole('button', { name: '清空输入' }).click()
  assert.equal(await secret.inputValue(), '')
  assert.equal(await id.inputValue(), '')
  assert.ok(await save.isDisabled())
  await scan.click()
  assert.ok(await scan.isChecked())
  assert.deepEqual(writes, [])
  evidence.reads = reads
  evidence.writes = writes
  evidence.switchAndClear = true
  await writeFile(report + '.json', JSON.stringify(evidence, null, 2) + '\n')
  console.log(JSON.stringify(evidence))
} finally {
  await desktop.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) window.emit('session-end', {})
  }).catch(() => {})
  await desktop.close()
}
