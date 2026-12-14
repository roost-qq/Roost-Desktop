// Exercise the production NSIS directory functions and packaged cleanup DLL.
// The fixture uses its own fixed subdirectories, no registry or product paths.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '../upstream/deepseek-harness/apps/desktop')
const header = join(desktop, 'scripts/installer-directories.nsh')
const dll = join(desktop, '.desktop-build/targets/win-x64/installer-ui/window-frame.dll')
const [compiler, report] = process.argv.slice(2)
const dir = mkdtempSync(join(tmpdir(), 'roost-preserve-'))
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const text = file => readFileSync(file, 'utf8')
const cases = []
const modes = ['upgrade', 'rollback', 'collision', 'uninstall', 'reinstall', 'no-workspace']
for (const mode of modes) {
  const here = join(dir, mode)
  const installed = join(here, 'Roost Desktop')
  const staged = join(here, 'new')
  const sample = join(installed, 'workspaces', 'Roost-QQ', '示例 文件.md')
  const other = join(installed, 'workspaces', 'deepseek-harness', 'default-workspace', 'keep.txt')
  const app = join(installed, 'Roost Desktop.exe')
  mkdirSync(installed, { recursive: true })
  mkdirSync(staged)
  if (mode !== 'no-workspace') {
    for (const file of [sample, other]) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, '保留工作区\n' + mode)
    }
  }
  if (mode !== 'reinstall') writeFileSync(app, 'old')
  if (mode === 'collision') mkdirSync(join(staged, 'workspaces'))
  writeFileSync(join(staged, 'Roost Desktop.exe'), 'new')
  const nsi = join(here, 'fixture.nsi')
  const exe = join(here, 'fixture.exe')
  const uninstall = mode === 'uninstall'
  const expected = mode === 'collision' || mode === 'rollback' ? 'old' : 'new'
  const script = [
    'Unicode true', 'RequestExecutionLevel user', 'SilentInstall silent', 'OutFile "fixture.exe"',
    '!define ROOST_DESKTOP_MANUAL_PRODUCT 1', '!include "' + header + '"',
    'Section', 'InitPluginsDir', 'SetOutPath $PLUGINSDIR',
    'StrCpy $INSTDIR "$EXEDIR\\Roost Desktop"',
    ...(uninstall ? [
      'File "/oname=$PLUGINSDIR\\window-frame.dll" "' + dll + '"',
      "System::Call '$PLUGINSDIR\\window-frame.dll::UninstallBegin(w \"$EXEDIR\\report.txt\") p.r1 ?c'",
      "System::Call '$PLUGINSDIR\\window-frame.dll::UninstallPrepare(p r1, w \"$INSTDIR\", w \"\") i.r0 ?c'",
      'IntCmp $0 0 +3', 'SetErrorLevel 41', 'Quit',
      "System::Call '$PLUGINSDIR\\window-frame.dll::UninstallPayload(p r1, w \"$INSTDIR\", w \"Roost Desktop.exe\", w \"remove.exe\") i.r0 ?c'",
      'IntCmp $0 0 +3', 'SetErrorLevel 42', 'Quit',
      "System::Call '$PLUGINSDIR\\window-frame.dll::UninstallFinish(p r1, w \"$INSTDIR\", w \"remove.exe\") i.r0 ?c'",
      'IntCmp $0 0 +3', 'SetErrorLevel 43', 'Quit',
    ] : [
      'StrCpy $dshFinalDirectory $INSTDIR', 'StrCpy $dshOldDirectory "$EXEDIR\\old"',
      'StrCpy $dshNewDirectory "$EXEDIR\\new"', 'StrCpy $dshRestoreError 0',
      'Call dshPromoteDirectories',
      mode === 'collision' ? 'IfErrors +3 0' : 'IfErrors 0 +3',
      'SetErrorLevel 44', 'Quit',
      mode === 'rollback' ? 'Call dshRollbackDirectories' : '!insertmacro dshFinishDirectories',
    ]),
    'SetErrorLevel 0', 'SectionEnd',
  ].join('\r\n')
  writeFileSync(nsi, '\ufeff' + script)
  execFileSync(resolve(compiler), ['/V2', nsi], { cwd: here, windowsHide: true, timeout: 30000 })
  execFileSync(exe, [], { cwd: here, windowsHide: true, timeout: 40000 })
  if (uninstall) assert.equal(existsSync(app), false)
  else assert.equal(text(app), expected)
  assert.equal(existsSync(join(here, 'old')), false)
  if (mode !== 'no-workspace') {
    for (const file of [sample, other]) assert.equal(text(file), '保留工作区\n' + mode)
  }
  cases.push({ mode, application: uninstall ? 'removed' : expected, filesVerified: mode === 'no-workspace' ? 0 : 2 })
}
writeFileSync(report, JSON.stringify({ cases, nsisSourceSha256: digest(header), dllSha256: digest(dll),
  scope: 'Isolated Windows directory fixture using production NSIS functions and native cleanup helper' }, null, 2) + '\n')
console.log('Native workspace cases passed:', cases.length)
