/**
 * Verify a generated installer against the current release source and metadata.
 */

import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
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
  asarExtractionPath,
  assertCandidateMetadata,
  evaluateFrozenPhase1,
  normalizeAsarPath,
  packagedSourceFiles,
  phase2SourceCoverage,
  sanitizeError,
  sha256Buffer,
  sha256File,
} from './phase2-delivery-lib.mjs'

const projectRoot = resolve(import.meta.dirname, '..')
const release = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')).version
const buildRoot = join(
  projectRoot,
  'upstream/deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts',
)
const defaultInstaller = join(
  buildRoot,
  `roost-desktop-${release}-win-x64-unsigned.exe`,
)
const defaultWinUnpacked = join(buildRoot, 'win-unpacked')
const defaultSevenZip = join(
  projectRoot,
  '.tools/bin/7zip-1.0.0-win-x64-v2/bin/7za.exe',
)
const defaultReportPath = join(
  projectRoot,
  'reports/phase3-candidate-artifact.json',
)
const DATA_AFTER_END = 'There are data after the end of archive'
const EXPECTED_RUNTIME_VERSIONS = Object.freeze({
  node: '24.22.3',
  pnpm: '11.28.5',
})
const CRITICAL_RUNTIME_FILES = Object.freeze([
  'resources/runtime/versions.json',
  'resources/runtime/bin/node',
  'resources/runtime/bin/node.cmd',
  'resources/runtime/cli/bin/dsh.cmd',
  'resources/runtime/cli/command-manager.js',
  'resources/runtime/cli/command-path.ps1',
])

function projectPath(path) {
  const relativePath = relative(projectRoot, resolve(path)).split(sep).join('/')
  if (relativePath === '..' || relativePath.startsWith('../')) {
    throw new Error('path escapes the Roost project')
  }
  return relativePath
}

function resolveProjectPath(value) {
  const path = resolve(projectRoot, value)
  projectPath(path)
  return path
}

function requireFile(path, label) {
  if (!existsSync(path) || !lstatSync(path).isFile()) {
    throw new Error(`${label} is missing`)
  }
}

function parseSevenZipSummary(output) {
  const warnings = [...output.matchAll(/^Warnings:\s*(\d+)\s*$/gimu)].at(-1)
  const errors = [...output.matchAll(/^Errors:\s*(\d+)\s*$/gimu)].at(-1)
  return {
    warnings: warnings === undefined ? undefined : Number(warnings[1]),
    errors: errors === undefined ? undefined : Number(errors[1]),
  }
}

function runSevenZip(
  sevenZip,
  label,
  args,
  commands,
  { allowTailWarning = false } = {},
) {
  const result = spawnSync(sevenZip, args, {
    cwd: projectRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  })
  if (result.error !== undefined) throw new Error(`${label}: 7za could not start`)
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  const summary = parseSevenZipSummary(output)
  const hasKnownTailWarning = output.includes(DATA_AFTER_END)
  const fatalText =
    /(?:^|\n)(?:ERROR:|Can not open|Unexpected end|Data Error)/imu.test(output)
  const acceptedWarning = allowTailWarning
    && hasKnownTailWarning
    && !fatalText
    && (summary.warnings === undefined || summary.warnings === 1)
    && (summary.errors === undefined || summary.errors === 0)

  if (result.status !== 0 && !(result.status === 1 && acceptedWarning)) {
    throw new Error(
      `${label}: 7za exited ${String(result.status)} without an accepted warning`,
    )
  }
  if (
    result.status === 0
    && summary.warnings !== undefined
    && summary.warnings > 0
    && !acceptedWarning
  ) {
    throw new Error(`${label}: 7za reported an unrecognized warning`)
  }
  commands.push({
    operation: label,
    exitCode: result.status,
    acceptedTailWarning: result.status === 1 ? DATA_AFTER_END : undefined,
    warningCount: summary.warnings,
    errorCount: summary.errors,
  })
  return output
}

function parseSevenZipSlt(output) {
  const blocks = []
  let block = {}
  for (const line of output.split(/\r?\n/u)) {
    if (line.trim() === '') {
      if (Object.keys(block).length > 0) blocks.push(block)
      block = {}
      continue
    }
    const match = /^([^=]+?) = (.*)$/u.exec(line)
    if (match !== null) block[match[1].trim()] = match[2]
  }
  if (Object.keys(block).length > 0) blocks.push(block)
  return blocks
}

function normalizeArchivePath(path) {
  return path.replaceAll('\\', '/').replace(/^\.?\/+/u, '')
}

function archiveEntryIsFile(entry) {
  return entry.Folder !== '+'
    && (typeof entry.Attributes !== 'string' || !entry.Attributes.includes('D'))
}

function findAsarApi() {
  const pnpmRoot = join(
    projectRoot,
    'upstream/deepseek-harness/node_modules/.pnpm',
  )
  const packageName = readdirSync(pnpmRoot)
    .filter(name => name.startsWith('@electron+asar@'))
    .sort()
    .at(-1)
  if (packageName === undefined) {
    throw new Error('local @electron/asar package is missing')
  }
  const packageRoot = join(
    pnpmRoot,
    packageName,
    'node_modules/@electron/asar',
  )
  return createRequire(join(packageRoot, 'package.json'))('./lib/asar.js')
}

function listFilesRecursive(root) {
  const files = []
  const visit = (directory, prefix) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relativePath = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.isDirectory()) {
        visit(join(directory, entry.name), relativePath)
      } else if (entry.isFile()) {
        files.push(relativePath)
      } else {
        throw new Error(`unsupported extracted payload entry: ${relativePath}`)
      }
    }
  }
  visit(root, '')
  return files.sort()
}

function isCriticalPayloadPath(path) {
  const normalized = normalizeAsarPath(path)
  return normalized === 'Roost Desktop.exe'
    || normalized === 'resources/app.asar'
    || normalized.startsWith('resources/app.asar.unpacked/')
    || normalized.startsWith('resources/roost-qq/')
    || CRITICAL_RUNTIME_FILES.includes(normalized)
}

function createAsarReader(asar, archivePath) {
  const entries = asar.listPackage(archivePath, { isPack: false })
    .map(normalizeAsarPath)
    .sort()
  const entrySet = new Set(entries)
  return {
    entries,
    extract(internalPath) {
      const normalizedPath = normalizeAsarPath(internalPath)
      if (!entrySet.has(normalizedPath)) {
        throw new Error(`ASAR entry is missing: ${normalizedPath}`)
      }
      try {
        return asar.extractFile(
          archivePath,
          asarExtractionPath(normalizedPath),
        )
      } catch (error) {
        throw new Error(
          `ASAR entry could not be extracted: ${normalizedPath}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        )
      }
    },
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      installer: { type: 'string' },
      'win-unpacked': { type: 'string' },
      'seven-zip': { type: 'string' },
      report: { type: 'string' },
    },
    allowPositionals: false,
  })
  const installer = resolveProjectPath(values.installer ?? defaultInstaller)
  const winUnpacked = resolveProjectPath(values['win-unpacked'] ?? defaultWinUnpacked)
  const sevenZip = resolveProjectPath(values['seven-zip'] ?? defaultSevenZip)
  const reportPath = resolveProjectPath(values.report ?? defaultReportPath)
  const runId = [
    new Date().toISOString().replaceAll(/[-:.]/gu, ''),
    randomUUID().slice(0, 8),
  ].join('-')
  const stagingRoot = join(
    projectRoot,
    'staging',
    `candidate-check-${runId}`,
  )
  const report = {
    schemaVersion: 1,
    kind: 'roost-candidate-artifact-integrity',
    recordedAt: new Date().toISOString(),
    timezone: 'Asia/Shanghai',
    candidateProductRelease: release,
    status: 'running',
    inputs: {
      installer: projectPath(installer),
      winUnpacked: projectPath(winUnpacked),
      sevenZip: projectPath(sevenZip),
    },
    sevenZipCommands: [],
    checks: {},
    notVerified: [],
    scope: {
      installerExecution: false,
      registryWrites: false,
      guiStarted: false,
      realServiceCalls: false,
      signingTrust: false,
      userDataRead: false,
    },
  }
  let stagingCreated = false

  try {
    report.notVerified = ['installer-upgrade', 'desktop-interaction', 'live-qq', 'eight-hour-soak']

    requireFile(installer, 'candidate installer')
    requireFile(sevenZip, '7za')
    requireFile(join(winUnpacked, 'Roost Desktop.exe'), 'win-unpacked executable')
    requireFile(join(winUnpacked, 'resources/app.asar'), 'win-unpacked app.asar')
    if (existsSync(stagingRoot)) {
      throw new Error('unique extraction staging directory already exists')
    }
    mkdirSync(stagingRoot)
    stagingCreated = true
    const payloadDirectory = join(stagingRoot, 'payload')
    mkdirSync(payloadDirectory)

    runSevenZip(
      sevenZip,
      'test outer installer',
      ['t', installer],
      report.sevenZipCommands,
      { allowTailWarning: true },
    )
    const listing = runSevenZip(
      sevenZip,
      'list outer installer',
      ['l', '-slt', installer],
      report.sevenZipCommands,
      { allowTailWarning: true },
    )
    const blocks = parseSevenZipSlt(listing)
    const archiveHeader = blocks[0] ?? {}
    if (archiveHeader.Type !== '7z') {
      throw new Error('installer outer archive is not recognized as 7z')
    }
    const entries = blocks.slice(1).map(block => ({
      ...block,
      normalizedPath: normalizeArchivePath(block.Path ?? ''),
    }))
    const criticalPayloadEntries = entries.filter(entry =>
      archiveEntryIsFile(entry) && isCriticalPayloadPath(entry.normalizedPath),
    )
    const expectedPayloadFiles = criticalPayloadEntries
      .map(entry => normalizeAsarPath(entry.normalizedPath))
      .sort()
    if (entries.some(entry => /^resources\/(?:roost-seed|kernel)(?:\/|$)|\.rku$/iu.test(entry.normalizedPath))) {
      throw new Error('installer contains a legacy standalone update payload')
    }
    for (const requiredPayloadPath of [
      'Roost Desktop.exe',
      'resources/app.asar',
      'resources/roost-qq/package.json',
      'resources/roost-qq/roost-seed-manifest.json',
      ...CRITICAL_RUNTIME_FILES,
    ]) {
      if (!expectedPayloadFiles.includes(requiredPayloadPath)) {
        throw new Error(`installer payload entry is missing: ${requiredPayloadPath}`)
      }
    }
    if (!expectedPayloadFiles.some(path =>
      path.startsWith('resources/app.asar.unpacked/'),
    )) {
      throw new Error(
        'installer does not expose the app.asar.unpacked payload',
      )
    }

    runSevenZip(
      sevenZip,
      'extract installer payload files',
      [
        'x',
        installer,
        `-o${payloadDirectory}`,
        '-y',
        'Roost Desktop.exe',
        'resources\\app.asar',
        'resources\\app.asar.unpacked\\*',
        'resources\\roost-qq\\*',
        ...CRITICAL_RUNTIME_FILES.map(path => path.replaceAll('/', '\\')),
      ],
      report.sevenZipCommands,
      { allowTailWarning: true },
    )
    const extractedPayloadFiles = listFilesRecursive(payloadDirectory)
      .filter(isCriticalPayloadPath)
      .sort()
    if (
      JSON.stringify(extractedPayloadFiles)
      !== JSON.stringify(expectedPayloadFiles)
    ) {
      throw new Error(
        'installer critical payload extraction is incomplete or contains unexpected files',
      )
    }
    const criticalPayloadChecks = expectedPayloadFiles.map(payloadPath => {
      const installerFile = join(payloadDirectory, ...payloadPath.split('/'))
      const winUnpackedFile = join(winUnpacked, ...payloadPath.split('/'))
      requireFile(installerFile, `installer payload ${payloadPath}`)
      requireFile(winUnpackedFile, `win-unpacked payload ${payloadPath}`)
      const installerSha256 = sha256File(installerFile)
      const winUnpackedSha256 = sha256File(winUnpackedFile)
      return {
        path: payloadPath,
        installerSha256,
        winUnpackedSha256,
        matches: installerSha256 === winUnpackedSha256,
      }
    })
    if (criticalPayloadChecks.some(check => !check.matches)) {
      throw new Error(
        'installer critical payload bytes differ from win-unpacked',
      )
    }

    const extractedExecutable = join(payloadDirectory, 'Roost Desktop.exe')
    const extractedAsar = join(payloadDirectory, 'resources/app.asar')
    requireFile(extractedExecutable, 'extracted installer executable')
    requireFile(extractedAsar, 'extracted installer app.asar')

    const executableSha256 = sha256File(extractedExecutable)
    const asarSha256 = sha256File(extractedAsar)
    const unpackedExecutableSha256 = sha256File(
      join(winUnpacked, 'Roost Desktop.exe'),
    )
    const unpackedAsarSha256 = sha256File(
      join(winUnpacked, 'resources/app.asar'),
    )
    if (
      executableSha256 !== unpackedExecutableSha256
      || asarSha256 !== unpackedAsarSha256
    ) {
      throw new Error('installer payload hashes differ from win-unpacked')
    }

    const asar = findAsarApi()
    const appAsar = createAsarReader(asar, extractedAsar)
    const obsolete = appAsar.entries.filter(name =>
      /^dsh\/node_modules\/dsh-roost\/(?:src\/(?:desktop-kernel|desktop-component-updates|update)|client\/src\/(?:shared\/component-updates|product\/update-notice))\.js$/u.test(name))
    if (obsolete.length !== 0) throw new Error('obsolete update modules: ' + obsolete.join(', '))
    const launcher = appAsar.extract('lib/main.js').toString('utf8')
    if (!launcher.includes('ROOST_DESKTOP_QQ_DIR') || /ROOST_DESKTOP_KERNEL_ROOT|prepareDesktopKernel/u.test(launcher)) {
      throw new Error('desktop bootstrap must use the bundled QQ service only')
    }
    const packageJson = JSON.parse(
      appAsar.extract('package.json').toString('utf8'),
    )
    const metadata = assertCandidateMetadata(packageJson.roostDesktop, release)
    const sourceLock = JSON.parse(
      readFileSync(join(projectRoot, 'product/source-lock.json'), 'utf8'),
    )
    const sourceLockVersions = new Map(
      sourceLock.components.map(component => [component.id, component.version]),
    )
    const dshRoostPackage = JSON.parse(
      appAsar.extract('dsh/node_modules/dsh-roost/package.json').toString('utf8'),
    )
    const extractedSeedRoot = join(
      payloadDirectory,
      'resources/roost-qq',
    )
    const seedPackage = JSON.parse(
      readFileSync(join(extractedSeedRoot, 'package.json'), 'utf8'),
    )
    const componentVersions = [
      {
        id: 'deepseek-harness',
        packagePath: 'package.json',
        expected: sourceLockVersions.get('deepseek-harness'),
        actual: packageJson.version,
      },
      {
        id: 'dsh-roost',
        packagePath: 'dsh/node_modules/dsh-roost/package.json',
        expected: sourceLockVersions.get('dsh-roost'),
        actual: dshRoostPackage.version,
      },
      {
        id: 'qq-bot-roost',
        packagePath: 'resources/roost-qq/package.json',
        expected: sourceLockVersions.get('qq-bot-roost'),
        actual: seedPackage.version,
      },
    ].map(version => ({
      ...version,
      matches:
        typeof version.expected === 'string'
        && version.actual === version.expected,
    }))
    if (componentVersions.some(version => !version.matches)) {
      throw new Error('packaged component versions differ from source-lock')
    }

    const requiredSourceFiles = packagedSourceFiles(projectRoot)
    const sourceCoverage = phase2SourceCoverage(projectRoot)
    const pluginSource = 'upstream/dsh-roost/src/'
    const pluginFiles = readdirSync(join(projectRoot, pluginSource), { recursive: true })
      .filter(path => /\.m?js$/u.test(path)).map(path => path.split(sep).join('/')).sort()
    for (const name of pluginFiles) {
      if (requiredSourceFiles.some(file => file.source === pluginSource + name)) continue
      requiredSourceFiles.push({
        role: 'maintenance:' + name,
        source: pluginSource + name,
        asar: 'dsh/node_modules/dsh-roost/src/' + name,
      })
    }
    for (const name of ['icon.svg', 'cordis.patch.yml']) {
      requiredSourceFiles.push({ role: 'resource:' + name, source: 'upstream/dsh-roost/' + name, asar: 'dsh/node_modules/dsh-roost/' + name })
    }
    for (const [group, name, file] of [
      ['boot', 'app-boot', 'index.js'],
      ['client', 'ui-settings-general', 'client.js'],
      ['llm', 'llm-deepseek-api-key', 'index.js'],
      ['llm', 'llm-pi-ai', 'index.js'],
      ['mcp', 'mcp-client', 'index.js'],
    ]) {
      const prefix = group === 'client' ? 'client-' : ''
      requiredSourceFiles.push({
        role: 'maintenance:' + name,
        source: 'upstream/deepseek-harness/packages/' + group + '/' + name + '/lib/' + file,
        asar: 'dsh/node_modules/@deepseek-ai/dsh-' + prefix + name + '/lib/' + file,
      })
    }
    sourceCoverage.packagedSourceCount = requiredSourceFiles.length
    const sourceChecks = requiredSourceFiles.map(file => {
      const sourcePath = join(projectRoot, file.source)
      requireFile(sourcePath, file.source)
      const sourceSha256 = sha256File(sourcePath)
      const packagedSha256 = sha256Buffer(
        appAsar.extract(file.asar),
      )
      return {
        role: file.role,
        source: file.source,
        asarEntry: asarExtractionPath(file.asar),
        sourceSha256,
        packagedSha256,
        matches: sourceSha256 === packagedSha256,
      }
    })
    if (sourceChecks.some(check => !check.matches)) {
      throw new Error(
        'candidate installer differs from workspace: ' + sourceChecks.filter(check => !check.matches).map(check => check.source).join(', '),
      )
    }

    const frozenFiles = evaluateFrozenPhase1(projectRoot)
    const packagedBySource = new Map(
      sourceChecks.map(check => [check.source, check]),
    )
    for (const frozen of frozenFiles) {
      const packaged = packagedBySource.get(frozen.source)
      if (
        !frozen.matches
        || packaged === undefined
        || packaged.packagedSha256 !== frozen.expectedSha256
      ) {
        throw new Error(
          `Pinned runtime bytes differ inside source or package: ${frozen.source}`,
        )
      }
    }

    const seedRoot = extractedSeedRoot
    const seedModulePath = join(
      projectRoot,
      'upstream/deepseek-harness/apps/desktop/scripts/roost-product-environment.mjs',
    )
    const seedModule = await import(pathToFileURL(seedModulePath).href)
    const seedResult = await seedModule.validateRoostDesktopSeedDirectory(seedRoot)
    const seedManifest = JSON.parse(
      readFileSync(join(seedRoot, 'roost-seed-manifest.json'), 'utf8'),
    )
    if (seedManifest.source.sourceLockSha256 !== sha256File(join(projectRoot, 'product/source-lock.json'))) {
      throw new Error('packaged Roost seed uses a different source lock')
    }
    for (const { path, sha256 } of seedManifest.ownership.managed.files) {
      if (sha256File(join(seedRoot, path)) !== sha256 || sha256 !== sha256File(join(projectRoot, 'upstream/qq-bot-roost', path))) {
        throw new Error(`packaged Roost seed differs from current maintenance source: ${path}`)
      }
    }
    const installerRuntimeVersions = JSON.parse(
      readFileSync(
        join(payloadDirectory, 'resources/runtime/versions.json'),
        'utf8',
      ),
    )
    const winUnpackedRuntimeVersions = JSON.parse(
      readFileSync(
        join(winUnpacked, 'resources/runtime/versions.json'),
        'utf8',
      ),
    )
    if (
      JSON.stringify(installerRuntimeVersions)
      !== JSON.stringify(winUnpackedRuntimeVersions)
      || installerRuntimeVersions.schemaVersion !== 1
      || installerRuntimeVersions.node !== EXPECTED_RUNTIME_VERSIONS.node
      || installerRuntimeVersions.pnpm !== EXPECTED_RUNTIME_VERSIONS.pnpm
    ) {
      throw new Error('installer runtime component versions are not the fixed toolchain')
    }

    report.checks = {
      installerArchive: {
        type: archiveHeader.Type,
        criticalPayloadFiles: criticalPayloadChecks.length,
        conditionalTailWarningAccepted: true,
      },
      asarLayout: {
        listedEntryCount: appAsar.entries.length,
        extractionSeparator: sep,
        dshRoostPackageEntry: asarExtractionPath(
          'dsh/node_modules/dsh-roost/package.json',
        ),
        nestedDshAsar: appAsar.entries.some(
          entry => entry.endsWith('/dsh.asar') || entry === 'dsh.asar',
        ),
      },
      payloadHashes: {
        installerSha256: sha256File(installer),
        executable: {
          installerPayloadSha256: executableSha256,
          winUnpackedSha256: unpackedExecutableSha256,
          matches: true,
        },
        appAsar: {
          installerPayloadSha256: asarSha256,
          winUnpackedSha256: unpackedAsarSha256,
          matches: true,
        },
        criticalPayload: {
          files: criticalPayloadChecks.length,
          matches: true,
          checks: criticalPayloadChecks,
        },
      },
      metadata,
      componentVersions,
      sourceCoverage: {
        ...sourceCoverage,
        pluginRuntimeFiles: pluginFiles.length,
        frameworkRuntimeFiles: seedManifest.ownership.managed.files.length,
        allListedFilesMatched: true,
      },
      runtimeVersions: {
        installer: {
          node: installerRuntimeVersions.node,
          pnpm: installerRuntimeVersions.pnpm,
        },
        winUnpackedMatches: true,
        fixedToolchainMatches: true,
      },
      packagedSources: sourceChecks,
      pinnedRuntime: {
        files: frozenFiles,
        sourceAndPackagedMatch: true,
      },
      roostSeed: {
        manifest: 'resources/roost-qq/roost-seed-manifest.json',
        source: 'installer payload',
        schemaVersion: seedManifest.schemaVersion,
        kind: seedManifest.kind,
        componentVersion: seedManifest.component?.version,
        managedFileCount: seedResult.fileCount,
        seedVersion: seedResult.version,
        independentlyVerified: true,
      },
    }
    report.status = 'passed'
  } catch (error) {
    report.status = 'failed'
    report.failure = sanitizeError(error, projectRoot)
  }

  report.staging = {
    path: projectPath(stagingRoot),
    created: stagingCreated,
  }
  report.completedAt = new Date().toISOString()
  mkdirSync(dirname(reportPath), { recursive: true })
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  process.stdout.write(`${JSON.stringify({
    status: report.status,
    report: projectPath(reportPath),
    staging: projectPath(stagingRoot),
    failure: report.failure,
  })}\n`)
  if (report.status !== 'passed') process.exitCode = 1
}

await main()
