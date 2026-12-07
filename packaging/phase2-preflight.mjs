/**
 * Source-only readiness gate for the Phase 2 delivery candidate.
 * Structural success is reported separately from artifact, GUI, stability, and live-service evidence.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import {
  assertComponentsUnchanged,
  BASELINE_CLIENT_SHA256,
  evaluateFrozenPhase1,
  packagedSourceFiles,
  PHASE2_PRODUCT_RELEASE,
  sanitizeError,
  sha256File,
} from './phase2-delivery-lib.mjs'

const projectRoot = resolve(import.meta.dirname, '..')
const defaultReportPath = join(projectRoot, 'reports/phase2-preflight.json')
const packagePath = join(projectRoot, 'package.json')
const sourceLockPath = join(projectRoot, 'product/source-lock.json')
const baselineSourceLockPath = join(
  projectRoot,
  'reports/phase2-baseline/source-lock.json',
)
const clientPath = join(projectRoot, 'upstream/dsh-roost/client/client.js')
const clientBuildPath = join(
  projectRoot,
  'upstream/dsh-roost/scripts/build-client.mjs',
)
const clientEntryPath = join(
  projectRoot,
  'upstream/dsh-roost/client/src/entry.js',
)
const productEnvironmentPath = join(
  projectRoot,
  'upstream/deepseek-harness/apps/desktop/scripts/roost-product-environment.mjs',
)
const productEnvironmentTypesPath = join(
  projectRoot,
  'upstream/deepseek-harness/apps/desktop/scripts/roost-product-environment.d.mts',
)
const p0ChecklistPath = join(projectRoot, 'packaging/phase2-p0-checklist.json')

function projectPath(path) {
  const relativePath = relative(projectRoot, resolve(path)).split(sep).join('/')
  if (relativePath === '..' || relativePath.startsWith('../')) {
    throw new Error('report path escapes the Roost project')
  }
  return relativePath
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function resolveClientEsbuild() {
  try {
    return createRequire(clientBuildPath).resolve('esbuild')
  } catch {}
  const pnpmStore = join(
    projectRoot,
    'upstream/deepseek-harness/node_modules/.pnpm',
  )
  if (!existsSync(pnpmStore)) return null
  const version = readdirSync(pnpmStore)
    .filter(name => /^esbuild@\d/u.test(name))
    .sort((left, right) =>
      right.localeCompare(left, undefined, { numeric: true })
    )
    .at(0)
  if (version === undefined) return null
  const candidate = join(pnpmStore, version, 'node_modules/esbuild/lib/main.js')
  return existsSync(candidate) ? candidate : null
}

async function main() {
  const { values } = parseArgs({
    options: {
      report: { type: 'string' },
    },
    allowPositionals: false,
  })
  const reportPath = resolve(projectRoot, values.report ?? defaultReportPath)
  const report = {
    schemaVersion: 1,
    kind: 'roost-phase2-source-preflight',
    recordedAt: new Date().toISOString(),
    timezone: 'Asia/Shanghai',
    candidateProductRelease: PHASE2_PRODUCT_RELEASE,
    status: 'running',
    checks: {},
    notVerified: [],
    scope: {
      networkUsed: false,
      userDataRead: false,
      packagingStarted: false,
      guiStarted: false,
      realServiceCalls: false,
    },
  }

  try {
    const packageJson = readJson(packagePath)
    report.checks.rootPackageVersion = {
      value: packageJson.version ?? null,
      matches: packageJson.version === PHASE2_PRODUCT_RELEASE,
    }

    const sourceLock = readJson(sourceLockPath)
    const baselineSourceLock = readJson(baselineSourceLockPath)
    assertComponentsUnchanged(sourceLock.components, baselineSourceLock.components)
    report.checks.sourceLock = {
      qualification: sourceLock.qualification ?? null,
      candidateProductRelease:
        sourceLock.integration?.candidateProductRelease ?? null,
      componentVersions: sourceLock.components.map(component => ({
        id: component.id,
        version: component.version,
      })),
      componentsByteFieldsUnchangedAgainstBaseline: true,
    }

    const productEnvironment = await import(
      `${pathToFileURL(productEnvironmentPath).href}?preflight=${Date.now()}`
    )
    report.checks.productEnvironment = {
      productRelease: productEnvironment.ROOST_DESKTOP_PRODUCT.productRelease,
      updateMode: productEnvironment.ROOST_DESKTOP_PRODUCT.updateMode,
      matches:
        productEnvironment.ROOST_DESKTOP_PRODUCT.productRelease
          === PHASE2_PRODUCT_RELEASE,
    }
    const typeDeclarations = readFileSync(productEnvironmentTypesPath, 'utf8')
    report.checks.productEnvironmentTypes = {
      containsCandidateRelease: typeDeclarations.includes(
        `'${PHASE2_PRODUCT_RELEASE}'`,
      ),
    }

    const phase1Files = evaluateFrozenPhase1(projectRoot)
    report.checks.phase1FrozenBytes = {
      files: phase1Files,
      matches: phase1Files.every(file => file.matches),
    }
    const packagedSources = packagedSourceFiles(projectRoot)
    report.checks.packagedSourceCoverage = {
      files: packagedSources.map(file => file.source),
      requiredDesktopOnboarding: packagedSources.some(
        file => file.source === 'upstream/dsh-roost/src/desktop-onboarding.js',
      ),
      discoveredDesktopModules: packagedSources
        .filter(file => file.role.startsWith('desktop-module:'))
        .map(file => file.source),
    }

    const clientSha256 = existsSync(clientPath) ? sha256File(clientPath) : null
    const esbuildResolution = resolveClientEsbuild()
    report.checks.clientBuild = {
      entrypoint: projectPath(clientBuildPath),
      present: existsSync(clientBuildPath),
      sourceEntry: projectPath(clientEntryPath),
      sourceEntryPresent: existsSync(clientEntryPath),
      esbuildResolution,
      esbuildResolvable: esbuildResolution !== null,
      sourceClient: projectPath(clientPath),
      sourceClientSha256: clientSha256,
      differsFromBeta1Client:
        clientSha256 !== null && clientSha256 !== BASELINE_CLIENT_SHA256,
    }

    const checklist = readJson(p0ChecklistPath)
    if (checklist.candidateProductRelease !== PHASE2_PRODUCT_RELEASE) {
      throw new Error('P0 checklist candidate release does not match')
    }
    report.notVerified = checklist.items.map(item => item.id)
    report.checks.p0Registry = {
      checklist: projectPath(p0ChecklistPath),
      total: checklist.items.length,
      pending: checklist.items.filter(item => item.status === 'pending').length,
      passed: checklist.items.filter(item => item.status === 'passed').length,
      claimedPassesWithoutEvidence: checklist.items.filter(item =>
        item.status === 'passed'
        && (!Array.isArray(item.evidence) || item.evidence.length === 0)
      ).map(item => item.id),
    }

    const blockers = []
    if (!report.checks.rootPackageVersion.matches) {
      blockers.push('root package version is not the candidate release')
    }
    if (!sourceLock.qualification?.includes(PHASE2_PRODUCT_RELEASE)) {
      blockers.push('source lock does not identify the Phase 2 candidate')
    }
    if (sourceLock.integration?.candidateProductRelease !== PHASE2_PRODUCT_RELEASE) {
      blockers.push('source lock integration release is not the candidate')
    }
    if (!report.checks.productEnvironment.matches) {
      blockers.push('product environment release is not the candidate')
    }
    if (!report.checks.productEnvironmentTypes.containsCandidateRelease) {
      blockers.push('product environment type declarations are stale')
    }
    if (!report.checks.phase1FrozenBytes.matches) {
      blockers.push('Phase 1 frozen bytes differ from accepted evidence')
    }
    if (!report.checks.packagedSourceCoverage.requiredDesktopOnboarding) {
      blockers.push('desktop-onboarding.js is absent from packaged-source coverage')
    }
    if (!report.checks.clientBuild.present) {
      blockers.push('dsh-roost build-client.mjs is missing')
    }
    if (!report.checks.clientBuild.sourceEntryPresent) {
      blockers.push('dsh-roost client/src/entry.js is missing')
    }
    if (!report.checks.clientBuild.esbuildResolvable) {
      blockers.push('esbuild is not resolvable from the dsh-roost build script')
    }
    if (!report.checks.clientBuild.differsFromBeta1Client) {
      blockers.push('workspace client is absent or still matches beta1 bytes')
    }
    if (report.checks.p0Registry.claimedPassesWithoutEvidence.length !== 0) {
      blockers.push('P0 registry contains unsupported pass claims')
    }
    report.blockers = blockers
    report.status = blockers.length === 0 ? 'ready-for-candidate-build' : 'blocked'
  } catch (error) {
    report.status = 'failed'
    report.failure = sanitizeError(error, projectRoot)
  }

  mkdirSync(dirname(reportPath), { recursive: true })
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  process.stdout.write(`${JSON.stringify({
    status: report.status,
    report: projectPath(reportPath),
    blockers: report.blockers,
    notVerifiedCount: report.notVerified.length,
    failure: report.failure,
  })}\n`)
  if (report.status !== 'ready-for-candidate-build') process.exitCode = 1
}

await main()
