/** Run the shipped NSIS decision loop with isolated process observations and deterministic dialog choices. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { readInstallerLocales, renderInstallerStrings } from '../upstream/deepseek-harness/apps/desktop/scripts/installer-locales.mjs'

const root = resolve(import.meta.dirname, '..')
const desktop = join(root, 'upstream/deepseek-harness/apps/desktop')
const read = async path => (await readFile(join(desktop, path), 'utf8')).replaceAll('\r\n', '\n')
const installer = await read('scripts/installer.nsh')
const header = await read('installer/roost-uninstall-quit.nsh')
const check = installer.match(/Function InstallerCheckAppRunning\n[\s\S]+?FunctionEnd/u)[0]
const nsis = join(root, '.tools/bin/nsis-3.0.4.1/makensis.exe')
const run = promisify(execFile)

test('Roost overrides the generic builder check, validates ownership before prompting and retains the shipped quit protocol', async () => {
  const lifecycle = await read('installer/lifecycle.nsh')
  const uninstall = await read('installer/uninstall.nsh')
  const frame = await read('installer/window-frame.cpp')
  const main = await read('src/main.ts')
  assert.match(installer, /!macro customCheckAppRunning\s+!ifdef ROOST_DESKTOP_MANUAL_PRODUCT[\s\S]*?!ifndef BUILD_UNINSTALLER\s+Call InstallerCheckAppRunning\s+!endif\s+!else\s+!insertmacro HarnessCheckAppRunning/u)
  assert.match(lifecycle, /Function InstallerBeforeInstall[\s\S]*?Call InstallerPreflight[\s\S]*?Call InstallerCheckAppRunning/u)
  assert.match(uninstall, /UninstallPrepare[\s\S]*?ReadRegStr \$UnRegistered[\s\S]*?RoostConfirmAndWait "\$INSTDIR"[\s\S]*?UninstallPayload/u)
  assert.match(frame, /_wcsicmp\(path, request\.path\) == 0[\s\S]*?owner == pid[\s\S]*?PostMessageW\(window, WM_APP \+ 0x52D, 0x524F5354/u)
  assert.match(main, /hookWindowMessage\(0x852d,[\s\S]*?0x524f5354[\s\S]*?process\.pid[\s\S]*?app\.quit\(\)/u)
  assert.match(main, /const finishQuit = [\s\S]*?tray\?\.dispose\(\)[\s\S]*?backend\.close\(\)[\s\S]*?app\.quit\(\)/u)
  assert.doesNotMatch(header, /taskkill|TerminateProcess|ExecWait|RMDir|DeleteReg/u)
  assert.equal(header.match(/MB_OKCANCEL\|MB_DEFBUTTON2\|MB_ICONQUESTION .+ \/SD IDCANCEL IDOK/gmu)?.length, 2)
  for (const { strings } of readInstallerLocales()) {
    assert.notEqual(strings.INSTALLER_CLOSE_INSTALL, strings.INSTALLER_CLOSE_UNINSTALL)
    for (const key of ['INSTALLER_CLOSE_INSTALL', 'INSTALLER_CLOSE_UNINSTALL', 'INSTALLER_CLOSE_RETRY'])
      assert.match(strings[key], /Roost Desktop/u)
  }
})

// No real installation, registry or application is opened. Keep the actual NSIS
// control flow, stack, paths and default Cancel. Only the observations, delay
// and explicit test clicks are substituted. C denotes a lingering child.
async function exercise(t, { uninstall = false, relocated = false, agree = false, retry = false, running = true }) {
  const temp = await mkdtemp(join(tmpdir(), 'roost-quit-test-'))
  const fold = join(temp, 'fixture.nsi')
  const program = join(temp, 'fixture.exe')
  const trace = join(temp, 'trace.txt')
  t.after(async () => {
    assert.equal(dirname(temp), resolve(tmpdir()))
    assert.match(basename(temp), /^roost-quit-test-/u)
    for (const file of [trace, program, fold]) if (existsSync(file)) await unlink(file)
    await rmdir(temp)
  })
  const target = relocated ? 'old' : 'new'
  const quit = header.replaceAll(/^ +System::Call .*::InstallerFindProcess\(w "([^"]+)".*$/gmu, (_, path) => {
    const child = path.endsWith('node.exe')
    return [
      'StrCmp "' + path + '" "$EXEDIR\\' + target + '\\' + (child
        ? 'resources\\runtime\\primary-runtime\\dependencies\\node\\bin\\node.exe' : 'Roost Desktop.exe') + '" +3',
      'SetErrorLevel 9', 'Quit',
      child ? 'FileWrite $6 "C"' : 'FileWrite $6 "D"',
      'StrCpy $R0 1',
      ...(running ? (child
        ? ['IntOp $4 $4 + 1', 'IntCmp $4 1 0 +2 +2', 'StrCpy $R0 0']
        : ['IntCmp $5 ' + (retry ? 2 : 1) + ' +2 0 +2', 'StrCpy $R0 0']) : []),
    ].join('\n')
  }).replace(/^ +System::Call .*::InstallerRequestRoostQuit\(w "([^"]+)".*$/mu, (_, path) => [
    'StrCmp "' + path + '" "$EXEDIR\\' + target + '\\Roost Desktop.exe" +3',
    'SetErrorLevel 10', 'Quit',
    'FileWrite $6 "Q"', 'IntOp $5 $5 + 1', 'StrCpy $R2 1',
  ].join('\n'))
    .replace(/^ +\$\{If\} \$\{FileExists\} .+node\.exe"$/mu, '      ${If} 1 == 1')
    .replaceAll('MessageBox MB_OKCANCEL', 'FileWrite $6 "A"\n    MessageBox MB_OKCANCEL')
    .replaceAll('/SD IDCANCEL IDOK', agree ? '/SD IDOK IDOK' : '/SD IDCANCEL IDOK')
    .replace('/SD IDCANCEL IDRETRY', retry ? '/SD IDRETRY IDRETRY' : '/SD IDCANCEL IDRETRY')
    .replace('Sleep 250', 'Sleep 1')
  assert.doesNotMatch(quit, /^ +System::Call /mu)
  const script = [
    'Unicode true', 'RequestExecutionLevel user', 'SilentInstall silent', 'OutFile "fixture.exe"',
    '!include LogicLib.nsh', '!define APP_EXECUTABLE_FILENAME "Roost Desktop.exe"',
    '!define ROOST_DESKTOP_MANUAL_PRODUCT', '!define LANG_ENGLISH 1033',
    ...(uninstall ? ['!define BUILD_UNINSTALLER'] : []),
    renderInstallerStrings(readInstallerLocales().filter(l => l.id === 'en_US')),
    'Var RoostPreviousDirectory', 'Var InstallerPath', 'Var InstallerError', quit,
    'Function InstallerValidatePath', 'FileWrite $6 "V"', 'FunctionEnd',
    'Function dshCleanupDirectories', 'FileWrite $6 "X"', 'FunctionEnd',
    ...(uninstall ? [] : [check]),
    'Section', 'FileOpen $6 "$EXEDIR\\trace.txt" w', 'StrCpy $5 0', 'StrCpy $4 0',
    'StrCpy $INSTDIR "$EXEDIR\\new"', 'StrCpy $RoostPreviousDirectory "$EXEDIR\\' + target + '"',
    uninstall ? '!insertmacro RoostConfirmAndWait "$INSTDIR"' : 'Call InstallerCheckAppRunning',
    'FileWrite $6 "I"', 'FileClose $6', 'SectionEnd',
  ].join('\r\n')
  await writeFile(fold, '\ufeff' + script)
  const options = { cwd: temp, windowsHide: true, timeout: 15000 }
  await run(nsis, ['/V2', fold], options)
  const code = await run(program, [], options).then(() => 0, error => {
    if (error.code !== 2) throw error
    return error.code
  })
  return { code, calls: await readFile(trace, 'utf8') }
}

const native = { skip: process.platform !== 'win32' || !existsSync(nsis) ? 'requires the local Windows NSIS toolchain' : false }
test('silent update and uninstall default to cancel without requesting quit or continuing', native, async t => {
  assert.deepEqual(await exercise(t, {}), { code: 2, calls: 'DAX' })
  assert.deepEqual(await exercise(t, { uninstall: true }), { code: 2, calls: 'DA' })
})
test('in-place upgrade, directory change and uninstall wait for the exact old shell and child after approval', native, async t => {
  assert.deepEqual(await exercise(t, { agree: true }), { code: 0, calls: 'DAQDCDCI' })
  assert.deepEqual(await exercise(t, { agree: true, relocated: true }), { code: 0, calls: 'VDAQDCDCI' })
  assert.deepEqual(await exercise(t, { agree: true, uninstall: true }), { code: 0, calls: 'DAQDCDCI' })
  assert.deepEqual(await exercise(t, { running: false }), { code: 0, calls: 'DCI' })
})
test('retry after a delayed or declined app quit resumes the same installer without repeated requests', native, async t => {
  const { code, calls } = await exercise(t, { agree: true, retry: true })
  assert.equal(code, 0)
  assert.match(calls, /^DAQD{81}QDCDCI$/u)
})
