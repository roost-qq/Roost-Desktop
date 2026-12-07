import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const stagingRoot = join(projectRoot, 'staging')
const reportsRoot = join(projectRoot, 'reports')
const isolatedScript = join(projectRoot, 'packaging', 'phase2-gui-isolated.ps1')

function findPowerShell() {
  for (const command of [
    process.env.PWSH_EXE,
    'pwsh.exe',
    'powershell.exe',
  ]) {
    if (!command) {
      continue
    }
    const result = spawnSync(
      command,
      ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion'],
      { encoding: 'utf8', windowsHide: true },
    )
    if (result.status === 0) {
      return command
    }
  }
  throw new Error('PowerShell 7 or Windows PowerShell is required')
}

const powerShell = findPowerShell()

function runIsolated({ executable, dataRoot, reuseLaunchReport }) {
  const args = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    isolatedScript,
    '-Executable',
    executable,
    '-DataRoot',
    dataRoot,
  ]
  if (reuseLaunchReport !== undefined) {
    args.push('-ReuseLaunchReport', reuseLaunchReport)
  }
  return spawnSync(powerShell, args, {
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  })
}

function assertScriptSucceeded(result) {
  assert.equal(
    result.status,
    0,
    `PowerShell failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  )
  assert.equal(result.signal, null)
}

function assertScriptFailed(result, expected) {
  assert.notEqual(
    result.status,
    0,
    `PowerShell unexpectedly succeeded\nstdout:\n${result.stdout}`,
  )
  assert.match(`${result.stdout}\n${result.stderr}`, expected)
}

function readReport(reportPath) {
  return JSON.parse(readFileSync(reportPath, 'utf8'))
}

test('isolated GUI reuse requires an exact ordinary project report', async (t) => {
  const fixtureId = `phase2-gui-reuse-${randomUUID()}`
  const fixtureRoot = join(stagingRoot, fixtureId)
  const executable = join(fixtureRoot, 'Roost Desktop.exe')
  const dataRoot = join(fixtureRoot, 'data')
  const reportsToDelete = new Set()
  let reparseDirectory = null

  t.after(() => {
    if (reparseDirectory && existsSync(reparseDirectory)) {
      rmSync(reparseDirectory, { force: true })
    }
    for (const reportPath of reportsToDelete) {
      const normalized = resolve(reportPath)
      if (
        normalized.startsWith(`${resolve(reportsRoot)}\\`) &&
        existsSync(normalized)
      ) {
        rmSync(normalized, { force: true })
      }
    }
    rmSync(fixtureRoot, { force: true, recursive: true })
  })

  mkdirSync(join(fixtureRoot, 'resources'), { recursive: true })
  writeFileSync(executable, 'fixture executable')
  writeFileSync(join(fixtureRoot, 'resources', 'app.asar'), 'fixture asar')

  const firstResult = runIsolated({ executable, dataRoot })
  assertScriptSucceeded(firstResult)
  const firstReportPath = firstResult.stdout.match(/^Report: (.+)$/mu)?.[1].trim()
  assert.ok(firstReportPath)
  assert.ok(existsSync(firstReportPath))
  reportsToDelete.add(firstReportPath)

  const firstReport = readReport(firstReportPath)
  assert.equal(firstReport.kind, 'roost-phase2-gui-entry')
  assert.equal(firstReport.mode, 'isolated')
  assert.equal(firstReport.environmentIsolated, true)
  assert.equal(firstReport.reuseLaunchReport, null)
  assert.equal(firstReport.reusedNonEmptyDataRoot, false)

  writeFileSync(join(dataRoot, 'synthetic-draft.json'), '{"fixture":true}')
  assertScriptFailed(
    runIsolated({ executable, dataRoot }),
    /must be new or empty unless ReuseLaunchReport authorizes it/u,
  )

  const reuseResult = runIsolated({
    executable,
    dataRoot,
    reuseLaunchReport: firstReportPath,
  })
  assertScriptSucceeded(reuseResult)
  const reuseReportPath = reuseResult.stdout.match(/^Report: (.+)$/mu)?.[1].trim()
  assert.ok(reuseReportPath)
  reportsToDelete.add(reuseReportPath)

  const reuseReport = readReport(reuseReportPath)
  assert.equal(reuseReport.environmentIsolated, true)
  assert.equal(reuseReport.reuseLaunchReport, firstReportPath)
  assert.equal(reuseReport.reusedNonEmptyDataRoot, true)

  assertScriptFailed(
    runIsolated({ executable, dataRoot, reuseLaunchReport: '' }),
    /ReuseLaunchReport must not be empty when supplied/u,
  )

  const invalidReports = [
    ['kind', { kind: 'different-kind' }, /kind must be exactly/u],
    ['mode', { mode: 'existing-data' }, /mode must be exactly/u],
    [
      'environment',
      { environmentIsolated: false },
      /environmentIsolated must be exactly true/u,
    ],
    [
      'executable',
      { executable: join(fixtureRoot, 'Different.exe') },
      /executable does not match/u,
    ],
    [
      'dataRoot',
      { dataRoot: join(fixtureRoot, 'different-data') },
      /dataRoot does not match/u,
    ],
  ]
  for (const [name, change, expected] of invalidReports) {
    const reportPath = join(reportsRoot, `${fixtureId}-${name}.json`)
    writeFileSync(
      reportPath,
      `${JSON.stringify({ ...firstReport, ...change }, null, 2)}\n`,
    )
    reportsToDelete.add(reportPath)
    assertScriptFailed(
      runIsolated({ executable, dataRoot, reuseLaunchReport: reportPath }),
      expected,
    )
  }

  const outsideReport = join(fixtureRoot, 'outside-report.json')
  writeFileSync(
    outsideReport,
    `${JSON.stringify({ ...firstReport, reportPath: outsideReport }, null, 2)}\n`,
  )
  assertScriptFailed(
    runIsolated({ executable, dataRoot, reuseLaunchReport: outsideReport }),
    /ReuseLaunchReport must be inside .*reports/u,
  )

  reparseDirectory = join(reportsRoot, `${fixtureId}-junction`)
  symlinkSync(dataRoot, reparseDirectory, 'junction')
  const reparseReport = join(reparseDirectory, 'report.json')
  writeFileSync(
    reparseReport,
    `${JSON.stringify({ ...firstReport, reportPath: reparseReport }, null, 2)}\n`,
  )
  assert.ok(lstatSync(reparseDirectory).isSymbolicLink())
  assertScriptFailed(
    runIsolated({
      executable,
      dataRoot,
      reuseLaunchReport: reparseReport,
    }),
    /ReuseLaunchReport path contains a reparse point/u,
  )
})
