import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const testDirectory = dirname(fileURLToPath(import.meta.url))
const projectRoot = resolve(testDirectory, '..')
const environmentModulePath = join(
  projectRoot,
  'upstream/deepseek-harness/apps/desktop/scripts/roost-product-environment.mjs',
)
const environmentTypesPath = join(
  projectRoot,
  'upstream/deepseek-harness/apps/desktop/scripts/roost-product-environment.d.mts',
)

test('Windows maintenance product identity is 0.4.0-beta.10 and manual-update only', async () => {
  const environment = await import(pathToFileURL(environmentModulePath).href)

  assert.deepEqual(environment.ROOST_DESKTOP_PRODUCT, {
    product: 'roost',
    appId: 'com.roost.desktop',
    productName: 'Roost Desktop',
    productRelease: '0.4.0-beta.10',
    updateMode: 'manual',
  })
  assert.deepEqual(environment.ROOST_DESKTOP_METADATA, {
    productRelease: '0.4.0-beta.10',
    updateMode: 'manual',
  })
  assert.equal(
    environment.ROOST_DESKTOP_METADATA,
    environment.ROOST_DESKTOP_METADATA,
  )
})

test('product selection keeps the fixed Windows x64 unsigned contract', async () => {
  const environment = await import(pathToFileURL(environmentModulePath).href)

  assert.equal(
    environment.resolveRoostDesktopProduct({}),
    undefined,
  )
  assert.equal(
    environment.validateRoostDesktopProduct(
      { DSH_DESKTOP_PRODUCT: 'roost' },
      { platform: 'win32', arch: 'x64' },
      { unsigned: true },
    ).productRelease,
    '0.4.0-beta.10',
  )
  assert.throws(
    () => environment.validateRoostDesktopProduct(
      { DSH_DESKTOP_PRODUCT: 'roost' },
      { platform: 'darwin', arch: 'x64' },
      { unsigned: true },
    ),
    /win32 x64 unsigned/u,
  )

  const isolated = environment.roostDesktopBuildEnvironment({
    PATH: 'kept',
    DSH_DESKTOP_NPM_REGISTRY: 'discarded',
    DSH_DESKTOP_PRODUCT: 'wrong',
  })
  assert.equal(isolated.PATH, 'kept')
  assert.equal(isolated.DSH_DESKTOP_PRODUCT, 'roost')
  assert.equal(isolated.DSH_DESKTOP_APP_ID, 'com.roost.desktop')
  assert.equal(isolated.DSH_DESKTOP_UNSIGNED, '1')
  assert.equal('DSH_DESKTOP_NPM_REGISTRY' in isolated, false)
})

test('declared product versions and source-lock candidate evidence agree', () => {
  const packageJson = JSON.parse(
    readFileSync(join(projectRoot, 'package.json'), 'utf8'),
  )
  const sourceLock = JSON.parse(
    readFileSync(join(projectRoot, 'product/source-lock.json'), 'utf8'),
  )
  const typeDeclarations = readFileSync(environmentTypesPath, 'utf8')

  assert.equal(packageJson.version, '0.4.0-beta.10')
  assert.equal(sourceLock.integration.candidateProductRelease, '0.4.0-beta.10')
  assert.equal(sourceLock.integration.baselineProductRelease, '0.4.0-beta.8')
  assert.equal(typeof sourceLock.integration.candidateStatus, 'string')
  assert.notEqual(sourceLock.integration.candidateStatus.trim(), '')
  assert.ok(['partial', 'in-progress', 'passed'].includes(
    sourceLock.phase2Integration.automationEvidence.status,
  ))
  assert.equal(sourceLock.phase2Integration.automationEvidence.packageBuildGate.status, 'passed')
  assert.equal(sourceLock.phase2Integration.automationEvidence.packageBuildGate.passed, 10)
  assert.equal(
    sourceLock.phase2Integration.automationEvidence.packageRuntimeAssembly.status,
    'passed',
  )
  assert.equal(
    sourceLock.phase2Integration.automationEvidence.packageRuntimeAssembly.candidateArtifactProduced,
    true,
  )
  const finalRebuildStatus =
    sourceLock.phase2Integration.automationEvidence.finalRebuild.status
  assert.ok(['pending', 'in-progress', 'passed', 'blocked'].includes(finalRebuildStatus))
  if (finalRebuildStatus !== 'passed') {
    assert.equal(
      sourceLock.phase2Integration.automationEvidence.candidateArtifactVerification.finalCandidate,
      false,
    )
    assert.doesNotMatch(
      sourceLock.phase2Integration.candidateStatus,
      /final-user-accepted|final-artifact-verified/u,
    )
  } else {
    assert.equal(
      sourceLock.phase2Integration.automationEvidence.candidateArtifactVerification.finalCandidate,
      true,
    )
    assert.match(
      sourceLock.phase2Integration.candidateStatus,
      /candidate-selfcheck-passed-limited-user-acceptance-pending|final.*(?:built|verified)/u,
    )
  }
  assert.ok(['incomplete', 'in-progress', 'passed'].includes(
    sourceLock.phase2Integration.automationEvidence.docsAggregate.status,
  ))
  assert.match(sourceLock.qualification, /phase1-user-accepted/u)
  assert.match(sourceLock.qualification, /phase2-0\.2\.0-beta\.1/u)
  assert.ok(typeDeclarations.includes("'" + packageJson.version + "'"))
})
