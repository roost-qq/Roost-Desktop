/** No product registry, real installation, user profile, QQ account or task is used. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'

assert.equal(process.platform, 'win32')
const root = resolve(import.meta.dirname, '..')
const desktop = join(root, 'upstream/deepseek-harness/apps/desktop')
const require = createRequire(join(root, 'upstream/deepseek-harness/package.json'))
const { _electron } = require('./node_modules/.pnpm/playwright@1.61.1/node_modules/playwright')
const target = join(desktop, '.desktop-build/targets/win-x64')
const dll = join(target, 'installer-ui/window-frame.dll')
const source = join(target, 'unsigned-artifacts/win-unpacked')
const compiler = join(root, '.tools/bin/nsis-3.0.4.1/makensis.exe')
const header = join(desktop, 'installer/roost-uninstall-quit.nsh')
const staging = join(root, '.test-tmp')
const dir = await mkdtemp(join(staging, 'p1902-tray-'))
const installed = join(dir, '测试 Roost')
const sample = join(installed, 'workspaces/Roost-QQ/保留.txt')
const appName = 'Roost Desktop.exe'
const run = promisify(execFile)
const sha = async path => createHash('sha256').update(await readFile(path)).digest('hex')
const report = { scope: 'Isolated NSIS + packaged DLL + two packaged Electron instances, no registry changes',
  dll: await sha(dll), header: await sha(header), asar: await sha(join(source, 'resources/app.asar')) }
const apps = []
const options = { cwd: dir, windowsHide: true, timeout: 55000 }
const probe = operation => join(dir, 'fixture-' + operation + '.exe')
async function choose(operation, decision) {
  const launched = run(probe(operation), [], options)
  const result = launched.then(() => 0, error => error.code)
  const helper = join(root, 'packaging/roost-test-dialog.ps1')
  const { stdout } = await run('pwsh.exe', ['-NoProfile', '-File', helper, '-ChildId',
    String(launched.child.pid), '-Operation', operation, '-Decision', decision], options)
  const buttons = [...stdout.matchAll(/clicked (\d+)/g)].map(match => Number(match[1]))
  assert.deepEqual(buttons, { accept: [1], cancel: [2], veto: [1, 2], retry: [1, 4] }[decision])
  const code = await result
  if (code === 42 || code === 43) {
    const details = await readFile(join(dir, 'report.txt'), 'utf8').catch(() => 'No cleanup report')
    assert.fail('Isolated uninstall failed (' + code + '): ' + details.slice(0, 1800))
  }
  assert.equal(code, ['cancel', 'veto'].includes(decision) ? 2 : 0)
  report[operation + '-' + decision] = buttons
}
async function start(folder, id) {
  const profile = join(dir, id)
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(?:PROCESSOR_.+|NUMBER_OF_PROCESSORS|ProgramData|(?:Common)?Program(?:Files(?:\(x86\))?|W6432)|SystemRoot|windir|SystemDrive|ComSpec|PATHEXT|OS)$/i.test(key)))
  Object.assign(env, {
    PATH: [join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(';'),
    TEMP: join(profile, 'temp'), TMP: join(profile, 'temp'), HOME: profile, USERPROFILE: profile,
    APPDATA: join(profile, 'roaming'), LOCALAPPDATA: join(profile, 'local'),
    ROOST_DESKTOP_DATA_ROOT: join(profile, 'data'), DSH_DESKTOP_DIAGNOSTIC_FILE: join(profile, 'diagnostic.txt'),
  })
  for (const path of [env.TEMP, env.APPDATA, env.LOCALAPPDATA, env.ROOST_DESKTOP_DATA_ROOT]) await mkdir(path, { recursive: true })
  const app = await _electron.launch({ executablePath: join(folder, appName), cwd: folder, env,
    args: ['--roost-login'], chromiumSandbox: true, timeout: 60000 })
  apps.push({ app, child: app.process() })
  const page = await app.firstWindow({ timeout: 60000 })
  await page.waitForURL('dsh-app://app/**', { timeout: 60000 })
  await page.waitForFunction(() => !!window.__ROOST_PRODUCT_NAVIGATION_BRIDGE__?.requestRoute)
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), join(env.ROOST_DESKTOP_DATA_ROOT, 'shell'))
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every(w => !w.isVisible())), true)
  return { app, page }
}
try {
  const copy = JSON.parse(await readFile(join(desktop, 'installer/locales/zh_CN.json'))).strings
  for (const operation of ['install', 'uninstall']) {
    const remove = operation === 'uninstall'
    const script = [
    'Unicode true', 'RequestExecutionLevel user', 'AutoCloseWindow true', 'Page instfiles',
    'OutFile "fixture-' + operation + '.exe"',
    ...(remove ? ['!define BUILD_UNINSTALLER'] : ['Function dshCleanupDirectories', 'FunctionEnd']),
    ...['INSTALLER_CLOSE_INSTALL', 'INSTALLER_CLOSE_UNINSTALL', 'INSTALLER_CLOSE_RETRY']
      .map(key => 'LangString ' + key + ' 1033 "' + copy[key] + '"'),
    '!include LogicLib.nsh', '!define APP_EXECUTABLE_FILENAME "Roost Desktop.exe"',
    '!include "' + header + '"', 'LangString INSTALLER_RUNNING 1033 "Still running"',
    'LangString INSTALLER_UI_ERROR 1033 "Unavailable"', 'Section', 'InitPluginsDir', 'SetOutPath $PLUGINSDIR',
    'StrCpy $INSTDIR "$EXEDIR\\测试 Roost"', 'File "/oname=$PLUGINSDIR\\window-frame.dll" "' + dll + '"',
    ...(remove ? [
    "System::Call '$PLUGINSDIR\\window-frame.dll::UninstallBegin(w \"$EXEDIR\\report.txt\") p.r1 ?c'",
    "System::Call '$PLUGINSDIR\\window-frame.dll::UninstallPrepare(p r1, w \"$INSTDIR\", w \"\") i.r0 ?c'",
    'IntCmp $0 0 +3', 'SetErrorLevel 41', 'Quit',
    ] : []),
    '!insertmacro RoostConfirmAndWait "$INSTDIR"',
    ...(remove ? [
    "System::Call '$PLUGINSDIR\\window-frame.dll::UninstallPayload(p r1, w \"$INSTDIR\", w \"Roost Desktop.exe\", w \"remove.exe\") i.r0 ?c'",
    'IntCmp $0 0 +4',
    "System::Call '$PLUGINSDIR\\window-frame.dll::UninstallPersist(p r1) ?c'",
    'SetErrorLevel 42', 'Quit',
    "System::Call '$PLUGINSDIR\\window-frame.dll::UninstallFinish(p r1, w \"$INSTDIR\", w \"remove.exe\") i.r0 ?c'",
    'IntCmp $0 0 +3', 'SetErrorLevel 43', 'Quit',
    ] : ['FileOpen $0 "$EXEDIR\\ready.txt" w', 'FileWrite $0 "ready"', 'FileClose $0']),
    'SectionEnd',
    ].join('\r\n')
    const nsi = join(dir, 'fixture-' + operation + '.nsi')
    await writeFile(nsi, '\ufeff' + script)
    await run(compiler, ['/V2', nsi], options)
  }
  const previous = process.argv[2] ? resolve(process.argv[2]) : source
  // The upgrade source must be an isolated copy rather than the user's installation.
  assert.ok(previous === source || previous.startsWith(staging + '\\'))
  const previousAsar = await sha(join(previous, 'resources/app.asar'))
  await cp(previous, installed, { recursive: true, errorOnExist: true, force: false })
  await mkdir(dirname(sample), { recursive: true })
  await writeFile(sample, 'keep my workspace', { flag: 'wx' })
  const secondary = await start(source, 'secondary')
  const prior = await start(installed, 'upgrade')
  report.from = (await prior.page.evaluate(() => window.dshDesktop.productMetadata())).productRelease
  await choose('install', 'cancel')
  assert.ok(!prior.page.isClosed() && !existsSync(join(dir, 'ready.txt')))
  assert.equal(await sha(join(installed, 'resources/app.asar')), previousAsar)
  await choose('install', 'accept')
  assert.equal(await readFile(join(dir, 'ready.txt'), 'utf8'), 'ready')
  assert.ok(prior.page.isClosed() && !secondary.page.isClosed())
  // No target running. The same macro must continue without displaying a prompt.
  await run(probe('install'), [], options)
  report.noPromptWhenStopped = true
  if (previous !== source) await cp(source, installed, { recursive: true, force: true })
  const retry = await start(installed, 'retry')
  await retry.page.evaluate(() => {
    const release = window.dshDesktop.rendererLeave.onRequest(() => {
      release()
      return false
    })
  })
  await choose('install', 'retry')
  assert.ok(retry.page.isClosed() && !secondary.page.isClosed())
  const { app, page } = await start(installed, 'primary')
  report.version = (await page.evaluate(() => window.dshDesktop.productMetadata())).productRelease
  assert.equal(report.version, JSON.parse(await readFile(join(root, 'package.json'))).version)
  await page.evaluate(() => {
    window.quitRequests = 0
    window.releaseCancel = window.dshDesktop.rendererLeave.onRequest(() => { window.quitRequests++; return false })
  })
  await choose('uninstall', 'cancel')
  await assert.rejects(run(probe('uninstall'), ['/S'], options), e => e.code === 2)
  assert.equal(await page.evaluate(() => window.quitRequests), 0)
  await choose('uninstall', 'veto')
  assert.equal(await page.evaluate(() => window.quitRequests), 1)
  assert.equal(await sha(join(installed, 'resources/app.asar')), report.asar)
  assert.ok(existsSync(join(installed, appName)))
  report.rendererVetoPreservedInstallation = true
  await page.evaluate(() => window.releaseCancel())
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(w => w.hide()))
  const startAt = Date.now()
  await choose('uninstall', 'accept')
  report.quitAndCleanupMs = Date.now() - startAt
  assert.ok(!existsSync(join(installed, appName)))
  assert.equal(await readFile(sample, 'utf8'), 'keep my workspace')
  assert.ok(!secondary.page.isClosed())
  assert.equal(await secondary.page.evaluate(() => !!window.dshDesktop), true)
  assert.equal(await secondary.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every(w => !w.isVisible())), true)
  Object.assign(report, { quitFromTray: true, preservedWorkspace: true, otherInstallationUnaffected: true })
  await writeFile(join(staging, 'roost-tray-' + report.version + '.json'), JSON.stringify(report, null, 2))
  console.log(report)
} finally {
  for (const { app, child } of apps.reverse()) {
    if (child.exitCode !== null || child.signalCode !== null) continue
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(w => w.emit('session-end', {}))).catch(() => {})
    await app.close().catch(() => {})
  }
  assert.equal(dirname(dir), staging)
  await rm(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 })
}
