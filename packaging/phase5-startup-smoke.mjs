/** Exercise the packaged Windows application with a disposable profile and in-memory login changes. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const require = createRequire(new URL('../upstream/deepseek-harness/package.json', import.meta.url))
const { _electron } = require('./node_modules/.pnpm/playwright@1.61.1/node_modules/playwright')
const root = resolve(import.meta.dirname, '..')
const unpacked = join(root, 'upstream/deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked')
const executablePath = join(unpacked, 'Roost Desktop.exe')
const report = join(root, 'reports/phase5-startup-smoke')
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
  login: 'Command-line simulation, isolated packaged build. No Windows login entry is written.',
}
const desktop = await _electron.launch({ executablePath, cwd: unpacked, env,
  args: ['--roost-login'], chromiumSandbox: true, timeout: 45000 })
try {
  const page = await desktop.firstWindow({ timeout: 60000 })
  page.setDefaultTimeout(35000)
  await page.waitForURL('dsh-app://app/**')
  await page.waitForFunction(() => typeof window.__ROOST_PRODUCT_NAVIGATION_BRIDGE__?.requestRoute === 'function')
  const windowState = () => desktop.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map(window => ({ id: window.id, visible: window.isVisible() })))
  const initial = await windowState()
  assert.equal(initial.length, 1)
  assert.equal(initial[0].visible, false)
  assert.equal(await desktop.evaluate(({ app }) => app.getPath('userData')), join(data, 'shell'))
  evidence.hiddenAtLaunch = true
  evidence.product = await page.evaluate(() => window.dshDesktop.productMetadata())
  assert.equal(evidence.product.productRelease, JSON.parse(await readFile(join(root, 'package.json'))).version)
  const relaunch = args => promisify(execFile)(executablePath, args, { cwd: unpacked, env, windowsHide: true, timeout: 15000 })
  await relaunch(['--roost-login'])
  assert.deepEqual(await windowState(), initial)
  evidence.duplicateLoginStayedHidden = true
  await relaunch([])
  await page.waitForFunction(() => document.visibilityState === 'visible')
  assert.deepEqual(await windowState(), [{ ...initial[0], visible: true }])
  evidence.manualLaunchResumedSameWindow = true
  // The first read exercises Electron's real getter. The test UI never calls Windows' setter.
  const realState = await page.evaluate(() => window.dshDesktop.loginItem.get())
  assert.ok(['on', 'off', 'blocked', 'conflict'].includes(realState))
  evidence.nativeRead = true
  await desktop.evaluate(({ app }) => {
    let value
    const calls = []
    const simulate = next => {
      calls.push(next)
      value = next.openAtLogin ? { ...next, scope: 'user', enabled: true } : undefined
    }
    app.setLoginItemSettings = simulate
    if (app.setLoginItemSettings !== simulate) throw new Error('Cannot isolate Windows startup changes')
    app.getLoginItemSettings = options => ({
      openAtLogin: value?.path === options.path && value.args.join(' ') === options.args.join(' '),
      launchItems: value ? [{ ...value, args: [] }] : [], executableWillLaunchAtLogin: !!value,
    })
    globalThis.testLoginCalls = calls
  })
  await page.evaluate(() => window.__ROOST_PRODUCT_NAVIGATION_BRIDGE__.requestRoute({ section: 'settings', page: 'overview' }))
  const toggle = page.getByRole('switch', { name: '开机自启动' })
  await toggle.filter({ hasText: '已关闭' }).waitFor()
  await page.bringToFront()
  await toggle.click()
  await toggle.filter({ hasText: '已开启' }).waitFor()
  await page.screenshot({ path: report + '.png' })
  await toggle.press('Space')
  await toggle.filter({ hasText: '已关闭' }).waitFor()
  const calls = await desktop.evaluate(() => globalThis.testLoginCalls)
  assert.deepEqual(calls, [true, false].map(openAtLogin => ({
    openAtLogin, path: executablePath, name: 'com.roost.desktop', args: ['--roost-login'],
  })))
  evidence.simulatedChanges = calls.map(item => item.openAtLogin)
  await writeFile(report + '.json', JSON.stringify(evidence, null, 2) + '\n')
  console.log(JSON.stringify(evidence))
} finally {
  await desktop.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) window.emit('session-end', {})
  }).catch(() => {})
  await desktop.close()
}
