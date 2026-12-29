import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  asarExtractionPath,
  assertCandidateMetadata,
  BASELINE_CLIENT_SHA256,
  evaluateFrozenPhase1,
  normalizeAsarPath,
  PACKAGED_SOURCE_FILES,
  packagedSourceFiles,
  phase2SourceCoverage,
  PHASE2_PRODUCT_RELEASE,
} from '../packaging/phase2-delivery-lib.mjs'

const testDirectory = dirname(fileURLToPath(import.meta.url))
const projectRoot = resolve(testDirectory, '..')
const phase2EvidenceRoot = resolve(process.env.ROOST_PHASE2_EVIDENCE_ROOT || projectRoot)
const finalStatuses = new Set(['pending', 'in-progress', 'passed', 'blocked'])
const finalGuiStatuses = new Set([
  'awaiting-rebuild-and-gui-recheck',
  'in-progress',
  'passed',
  'passed-limited',
  'superseded-by-config-envelope-fix',
  'blocked',
])
const p0Statuses = new Set(['pending', 'passed', 'blocked'])

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function assertExistingEvidence(value, label) {
  assert.equal(typeof value, 'string', `${label} must be a path`)
  assert.notEqual(value.trim(), '', `${label} must not be empty`)
  assert.equal(existsSync(join(phase2EvidenceRoot, value)), true, `${label} is missing: ${value}`)
}

function assertFinalArtifactReport(sourceLock) {
  const verification =
    sourceLock.integration.automationEvidence.candidateArtifactVerification
  assert.equal(verification.status, 'passed')
  assert.equal(verification.finalCandidate, true)
  assertExistingEvidence(verification.evidence, 'final artifact report')
  const artifact = JSON.parse(
    readFileSync(join(phase2EvidenceRoot, verification.evidence), 'utf8'),
  )
  assert.equal(artifact.status, 'passed')
  assert.equal(artifact.candidateProductRelease, PHASE2_PRODUCT_RELEASE)
  assert.equal(
    artifact.checks.sourceCoverage.version,
    verification.requiredSourceCoverageVersion,
  )
  assert.equal(artifact.checks.sourceCoverage.version, 2)
  assert.equal(
    artifact.checks.sourceCoverage.packagedSourceCount,
    artifact.checks.packagedSources.length,
  )
  const completedAt = Date.parse(artifact.completedAt)
  assert.equal(Number.isFinite(completedAt), true)

  for (const source of artifact.checks.packagedSources) {
    assert.equal(source.matches, true, `packaged source did not match: ${source.source}`)
    const sourcePath = join(phase2EvidenceRoot, source.source)
    assert.equal(existsSync(sourcePath), true, `reported source is missing: ${source.source}`)
    assert.equal(sha256File(sourcePath), source.sourceSha256)
    assert.ok(statSync(sourcePath).mtimeMs <= completedAt + 1000)
  }

  const installerPath = join(phase2EvidenceRoot, artifact.inputs.installer)
  const executablePath = join(
    phase2EvidenceRoot,
    artifact.inputs.winUnpacked,
    'Roost Desktop.exe',
  )
  const asarPath = join(
    phase2EvidenceRoot,
    artifact.inputs.winUnpacked,
    'resources/app.asar',
  )
  assert.equal(
    sha256File(installerPath),
    artifact.checks.payloadHashes.installerSha256,
  )
  assert.equal(
    sha256File(executablePath),
    artifact.checks.payloadHashes.executable.winUnpackedSha256,
  )
  assert.equal(
    sha256File(asarPath),
    artifact.checks.payloadHashes.appAsar.winUnpackedSha256,
  )
  assert.match(
    readFileSync(
      join(
        phase2EvidenceRoot,
        sourceLock.integration.automationEvidence.finalRebuild.evidence.packageLog,
      ),
      'utf8',
    ),
    /run-gates:\s*10 passed, 0 failed, 0 skipped/u,
  )
}

function assertFinalRebuildContract(sourceLock) {
  const state = sourceLock.integration.automationEvidence.finalRebuild
  assert.ok(finalStatuses.has(state.status), `unexpected final rebuild status: ${state.status}`)
  assert.equal(typeof state.evidence, 'object')
  assertExistingEvidence(state.evidence.packageLog, 'final package log')
  assertExistingEvidence(state.evidence.artifactReport, 'final artifact report')
  if (state.artifactVerification?.status === 'passed') {
    assertFinalArtifactReport(sourceLock)
  }
  if (state.status !== 'passed') return

  assertFinalArtifactReport(sourceLock)
  assert.equal(
    sourceLock.integration.automationEvidence.candidateArtifactVerification.finalCandidate,
    true,
  )
}

test('integrated turn, provider handling and agent-loop match the desktop runtime pins', () => {
  const checks = evaluateFrozenPhase1(projectRoot)

  assert.equal(checks.length, 5)
  assert.deepEqual(
    checks.filter(check => !check.matches),
    [],
  )
})

test('candidate verifier maps the rebuilt client and key business sources', () => {
  assert.equal(PHASE2_PRODUCT_RELEASE, '0.2.0-beta.1')
  assert.equal(BASELINE_CLIENT_SHA256.length, 64)
  assert.equal(
    PACKAGED_SOURCE_FILES.find(file => file.role === 'phase2-client').source,
    'upstream/dsh-roost/client/client.js',
  )
  for (const required of [
    'host',
    'config',
    'turn',
    'model-compat',
    'model-compat-core',
    'sidebar-nav-source',
    'sidebar-nav-bundle',
    'desktop-shell-bundle',
    'agent-loop-source',
    'agent-loop-bundle',
  ]) {
    assert.ok(PACKAGED_SOURCE_FILES.some(file => file.role === required))
  }
  for (const file of PACKAGED_SOURCE_FILES) {
    assert.match(file.source, /^upstream\//u)
    if (file.role === 'desktop-shell-bundle') {
      assert.equal(file.asar, 'lib/main.js')
    } else {
      assert.match(file.asar, /^dsh\/node_modules\//u)
    }
  }
  assert.deepEqual(
    PACKAGED_SOURCE_FILES.find(file => file.role === 'config'),
    {
      role: 'config',
      source: 'upstream/dsh-roost/src/config.js',
      asar: 'dsh/node_modules/dsh-roost/src/config.js',
    },
  )

  const discovered = packagedSourceFiles(projectRoot)
  assert.equal(discovered.some(file => /desktop-kernel|component-updates/.test(file.source)), false)
  for (const role of [
    'desktop-module:desktop-managed.js',
    'desktop-module:desktop-mcp.js',
    'client-source:product/mcp-panel.js',
    'client-source:product/artwork.js',
    'client-source:product/wizard-checks.js',
  ]) assert.ok(discovered.some(file => file.role === role), role)
  assert.ok(discovered.some(
    file => file.source === 'upstream/dsh-roost/src/desktop-onboarding.js',
  ))
  assert.ok(discovered.some(
    file => file.source === 'upstream/dsh-roost/src/desktop-status.js',
  ))
  for (const file of discovered.filter(
    candidate => candidate.role.startsWith('desktop-module:'),
  )) {
    assert.match(file.source, /\/src\/desktop-.+\.js$/u)
    assert.match(file.asar, /\/src\/desktop-.+\.js$/u)
  }
  assert.ok(discovered.some(
    file => file.role === 'client-source:product/content-panels.js'
      && file.asar.endsWith('/client/src/product/content-panels.js'),
  ))
  assert.deepEqual(
    discovered.find(file => file.role === 'sidebar-nav-source'),
    {
      role: 'sidebar-nav-source',
      source: 'upstream/deepseek-harness/packages/client/ui-sidebar/src/client/roost-product-nav.tsx',
      asar: 'dsh/node_modules/@deepseek-ai/dsh-client-ui-sidebar/src/client/roost-product-nav.tsx',
    },
  )
  assert.deepEqual(
    discovered.find(file => file.role === 'sidebar-nav-bundle'),
    {
      role: 'sidebar-nav-bundle',
      source: 'upstream/deepseek-harness/packages/client/ui-sidebar/lib/client.js',
      asar: 'dsh/node_modules/@deepseek-ai/dsh-client-ui-sidebar/lib/client.js',
    },
  )
  assert.deepEqual(
    discovered.find(file => file.role === 'desktop-shell-bundle'),
    {
      role: 'desktop-shell-bundle',
      source: 'upstream/deepseek-harness/apps/desktop/lib/main.js',
      asar: 'lib/main.js',
    },
  )
  const coverage = phase2SourceCoverage(projectRoot)
  assert.deepEqual(
    {
      version: coverage.version,
      packagedSourceCount: coverage.packagedSourceCount,
      clientSourceFileCount: coverage.clientSourceFileCount,
    },
    {
      version: 2,
      packagedSourceCount: 64,
      clientSourceFileCount: 39,
    },
  )
  assert.deepEqual(
    {
      version: coverage.version,
      includesContentPanels: coverage.includesContentPanels,
    },
    { version: 2, includesContentPanels: true },
  )
  for (const name of ['desktop-theme.js', 'background-panel.js', 'background-style.js', 'theme-presets.js']) {
    assert.ok(discovered.some(file => file.asar === 'dsh/node_modules/dsh-roost/client/src/product/' + name))
  }
  assert.ok(packagedSourceFiles(projectRoot).some(file =>
    file.asar === 'dsh/node_modules/dsh-roost/client/src/product/memory-sync-panel.js'))
  assert.ok(packagedSourceFiles(projectRoot).some(file =>
    file.asar === 'dsh/node_modules/dsh-roost/client/src/product/qq-reconnect.js'))
  assert.ok(packagedSourceFiles(projectRoot).some(file =>
    file.asar === 'dsh/node_modules/dsh-roost/client/src/app/desktop-readiness.js'))
  assert.ok(packagedSourceFiles(projectRoot).some(file =>
    file.asar === 'dsh/node_modules/dsh-roost/src/desktop-reconnect.js'))
  assert.ok(packagedSourceFiles(projectRoot).some(file =>
    file.asar === 'dsh/node_modules/dsh-roost/src/desktop-model-test.js'))
  for (const name of ['desktop-resume.js', 'desktop-first-reply.js']) {
    assert.ok(packagedSourceFiles(projectRoot).some(file =>
      file.asar === 'dsh/node_modules/dsh-roost/src/' + name))
  }

  assert.equal(
    normalizeAsarPath('\\dsh\\node_modules\\dsh-roost\\package.json'),
    'dsh/node_modules/dsh-roost/package.json',
  )
  assert.equal(
    asarExtractionPath('dsh/node_modules/dsh-roost/package.json'),
    ['dsh', 'node_modules', 'dsh-roost', 'package.json'].join(sep),
  )

  const verifier = readFileSync(
    join(projectRoot, 'packaging/phase2-verify-candidate.mjs'),
    'utf8',
  )
  assert.match(verifier, /asar\.listPackage\(archivePath/u)
  assert.match(verifier, /resources\\\\app\.asar\.unpacked\\\\\*/u)
  assert.match(verifier, /resources\\\\roost-qq\\\\\*/u)
  assert.match(verifier, /source: 'installer payload'/u)
})

test('candidate metadata accepts only beta1 manual metadata', () => {
  assert.deepEqual(
    assertCandidateMetadata({
      productRelease: '0.2.0-beta.1',
      updateMode: 'manual',
    }),
    {
      productRelease: '0.2.0-beta.1',
      updateMode: 'manual',
      candidateVersionMatches: true,
    },
  )
  assert.throws(
    () => assertCandidateMetadata({
      productRelease: '0.1.0-beta.1',
      updateMode: 'manual',
    }),
    /0\.2\.0-beta\.1/u,
  )
  assert.throws(
    () => assertCandidateMetadata({
      productRelease: '0.2.0-beta.1',
      updateMode: 'auto',
    }),
    /manual/u,
  )
})

test('P0 registry requires evidence and GUI entries do not copy or delete data', () => {
  const checklist = JSON.parse(
    readFileSync(join(phase2EvidenceRoot, 'packaging/phase2-p0-checklist.json'), 'utf8'),
  )
  const evidence = JSON.parse(
    readFileSync(
      join(phase2EvidenceRoot, 'reports/phase2-automation-evidence-20261207.json'),
      'utf8',
    ),
  )
  const sourceLock = JSON.parse(
    readFileSync(join(phase2EvidenceRoot, 'product/source-lock.json'), 'utf8'),
  )
  const packageLog = readFileSync(
    join(phase2EvidenceRoot, 'reports/phase2-package-singlewriter-20261207.log'),
    'utf8',
  )
  const keylessWebLog = readFileSync(
    join(phase2EvidenceRoot, 'reports/phase2-keyless-web-20261207.log'),
    'utf8',
  )
  const finalBuiltClientLog = readFileSync(
    join(phase2EvidenceRoot, 'reports/phase2-final-built-client-20261207.log'),
    'utf8',
  )
  const guiSelfCheck = JSON.parse(
    readFileSync(
      join(phase2EvidenceRoot, 'reports/phase2-candidate-gui-selfcheck-20261207.json'),
      'utf8',
    ),
  )
  const finalArtifact = JSON.parse(
    readFileSync(
      join(phase2EvidenceRoot, 'reports/phase2-candidate-artifact.json'),
      'utf8',
    ),
  )
  assert.equal(checklist.candidateProductRelease, '0.2.0-beta.1')
  assert.ok(checklist.items.length >= 20)
  assert.equal(checklist.items.length, 26)
  assert.ok(['partial', 'in-progress', 'passed'].includes(
    checklist.automationSummary.status,
  ))
  assert.equal(evidence.packageBuildGate.status, 'passed')
  assert.deepEqual(
    [evidence.packageBuildGate.passed, evidence.packageBuildGate.failed],
    [10, 0],
  )
  assert.equal(evidence.packageRuntimeAssembly.status, 'passed')
  assert.equal(evidence.packageRuntimeAssembly.candidateArtifactProduced, true)
  assert.ok([
    'passed',
    'superseded-by-config-envelope-fix',
    'superseded-by-acceptance-fixes',
  ].includes(evidence.candidateArtifactVerification.status))
  if (evidence.finalRebuild.status !== 'passed') {
    assert.equal(evidence.candidateArtifactVerification.finalCandidate, false)
  }
  if (evidence.candidateArtifactVerification.status.startsWith('superseded-by-')) {
    assert.equal(evidence.candidateArtifactVerification.artifactVerifierStatus, 'passed')
    assert.equal(evidence.candidateArtifactVerification.supersededBySourceChanges, true)
  }
  assert.ok(finalStatuses.has(evidence.finalRebuild.status))
  assert.deepEqual(
    [
      evidence.finalSourceFocused.product.passed,
      evidence.finalSourceFocused.product.total,
      evidence.finalSourceFocused.shared.passed,
      evidence.finalSourceFocused.shared.total,
    ],
    [51, 51, 21, 21],
  )
  assert.deepEqual(
    [
      evidence.checks.find(check => check.id === 'keyless-web-replay').passed,
      evidence.checks.find(check => check.id === 'keyless-web-replay').skipped,
    ],
    [1, 17],
  )
  assert.match(packageLog, /run-gates: 10 passed, 0 failed, 0 skipped/u)
  assert.match(finalBuiltClientLog, /tests 32/u)
  assert.match(finalBuiltClientLog, /pass 32/u)
  assert.match(keylessWebLog, /Tests\s+1 passed \| 17 skipped \(18\)/u)
  assert.equal(guiSelfCheck.earlierCandidate.status, 'superseded-by-final-gui-fixes')
  assert.ok(
    finalGuiStatuses.has(guiSelfCheck.finalCandidate.status),
    `unexpected final GUI status: ${guiSelfCheck.finalCandidate.status}`,
  )
  assert.ok(Array.isArray(guiSelfCheck.finalCandidate.observations))
  if (guiSelfCheck.finalCandidate.status.startsWith('passed')) {
    assert.ok(guiSelfCheck.finalCandidate.observations.length > 0)
  }
  assert.equal(guiSelfCheck.finalUserAcceptance, 'pending')
  assert.equal(guiSelfCheck.finalCandidate.status, 'passed-limited')
  if (sourceLock.integration.automationEvidence.finalRebuild.status === 'passed') {
    assert.equal(
      guiSelfCheck.finalCandidate.installerSha256,
      finalArtifact.checks.payloadHashes.installerSha256,
    )
    assert.equal(
      guiSelfCheck.finalCandidate.appAsarSha256,
      finalArtifact.checks.payloadHashes.appAsar.winUnpackedSha256,
    )
  } else {
    assert.match(
      sourceLock.integration.candidateStatus,
      /(?:pending|in-progress|acceptance-fixes)/u,
      'a non-final source state must not consume GUI evidence for a different artifact',
    )
  }
  assertFinalRebuildContract(sourceLock)
  for (const item of checklist.items) {
    assert.ok(p0Statuses.has(item.status), `unexpected P0 status: ${item.id}`)
    assert.equal(typeof item.notes, 'string')
    assert.ok(item.notes.length > 0)
    assert.ok(Array.isArray(item.automationEvidence))
    for (const evidencePath of item.automationEvidence) {
      assertExistingEvidence(evidencePath, `automation evidence for ${item.id}`)
    }
    if (item.status === 'passed') {
      assert.ok(Array.isArray(item.evidence) && item.evidence.length > 0)
      for (const evidencePath of item.evidence) {
        assertExistingEvidence(evidencePath, `acceptance evidence for ${item.id}`)
      }
      assert.match(item.verifiedAt, /^\d{4}-\d{2}-\d{2}T/u)
    }
  }

  for (const name of [
    'phase2-gui-common.ps1',
    'phase2-gui-isolated.ps1',
    'phase2-gui-existing-data.ps1',
  ]) {
    const contents = readFileSync(join(phase2EvidenceRoot, 'packaging', name), 'utf8')
    assert.doesNotMatch(contents, /\bCopy-Item\b/u)
    assert.doesNotMatch(contents, /\bRemove-Item\b/u)
  }

  const assembly = readFileSync(
    join(phase2EvidenceRoot, 'packaging/phase2-assemble-delivery.ps1'),
    'utf8',
  )
  assert.match(assembly, /reportedSourceHashesMatchedCurrentWorkspace/u)
  assert.match(assembly, /sourceCoverageVersion -ne 2/u)
  assert.match(assembly, /reported source hashes|current packaged source/iu)
  assert.match(assembly, /Final GUI report status must be passed-limited/u)
  assert.match(assembly, /Final GUI installer hash does not match the verified artifact/u)
  assert.match(assembly, /Final GUI app\.asar hash does not match the verified artifact/u)
  assert.match(assembly, /candidate-gui-selfcheck\.json/u)
  assert.match(assembly, /phase2-p0-status\.json/u)
  assert.doesNotMatch(assembly, /all P0.*passed|every P0.*passed/iu)
  assert.match(assembly, /精确 1024x720/u)
})

test('packaging tasks build the dsh-roost client before preparing or packaging', () => {
  const runner = readFileSync(
    join(projectRoot, 'packaging/run-with-toolchain.ps1'),
    'utf8',
  )
  const buildCall = runner.indexOf('Arguments @($roostClientBuildScript)')
  const seedCall = runner.indexOf('packaging/prepare-roost-seed.mjs')
  const packageCall = runner.indexOf('$packageArguments = @(', seedCall)

  assert.ok(buildCall > 0)
  assert.ok(seedCall > buildCall)
  assert.ok(packageCall > seedCall)
  assert.match(runner, /Refusing to package a potentially stale dsh-roost client/u)
})
