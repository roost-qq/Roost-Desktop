/** Historical 0.3.x and earlier packages only. For 0.4+ use standalone-check.mjs.
 * Exercise the installed product's seed updater and backup routines without registering NSIS in Windows.
 * node packaging/phase3-verify-upgrade.mjs --releases <release directory> --sevenZip <7za.exe>
 *   --asar <@electron/asar/lib/asar.js> --candidate <exe> --sha256 <frozen hash> --output <report.json>
 * Omit both candidate and sha256 to verify just the two published starting points.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  ...Object.fromEntries(
    ['releases', 'sevenZip', 'asar', 'candidate', 'sha256', 'output'].map(name => [name, { type: 'string' }]),
  ),
  includeBeta2: { type: 'boolean' },
  includeFinal: { type: 'boolean' },
  candidateVersion: { type: 'string' },
  includeFix1: { type: 'boolean' },
} })
for (const name of ['releases', 'sevenZip', 'asar', 'output']) assert.ok(values[name], 'Missing --' + name)
assert.equal(Boolean(values.candidate), Boolean(values.sha256), 'The candidate requires its frozen SHA-256')
const asar = createRequire(import.meta.url)(resolve(values.asar))
const oldReleases = [
  { version: '0.1.0-beta.1', folder: 'RoostDesktop-0.1.0-beta.1-20261206', commit: 'e78f8749',
    sha256: '4cd4105b4f46257224d4081731c0426c80bead11d86fe2ddd982454a01b749ac' },
  { version: '0.2.0-beta.1', folder: 'RoostDesktop-0.2.0-beta.1-20261208-fix3', commit: '00f76ca6',
    sha256: 'b65c95b4ffb2f267f2dcdab406ea4dfaaa92e110c450195b2d265ab65b38596c' },
]

if (values.includeFinal) oldReleases.push({
  version: '0.2.0-beta.2', folder: 'RoostDesktop-0.2.0-beta.2-20261212-release-final', build: '2026121202',
  sha256: '9d49d78163f831fd450ab8bc8a34c408adff12ee7b734a6219f03421c8cc49c2',
})

if (values.includeBeta2) oldReleases.push({
  version: '0.2.0-beta.2', folder: 'RoostDesktop-0.2.0-beta.2-20261212', build: 'beta2-20261212',
  sha256: '7364e917ae39f257964599db79db88f2b79270a096cf8b3d6a992e589e098539',
})

if (values.includeFix1) oldReleases.push({
  version: '0.2.0-beta.2', folder: 'RoostDesktop-0.2.0-beta.2-20261212-fix1', build: 'beta2-20261212-fix1',
  sha256: 'b677ef4c22f09f525eb8f1f8268fe16ca78c2234e5e7db6008a95a16b10f26f0',
})

async function hashFile(file) {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(file)) h.update(chunk)
  return h.digest('hex')
}

function write(file, data) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, data)
}

async function readPackage(installer, expectedHash, version, root) {
  const installerSha256 = await hashFile(installer)
  assert.equal(installerSha256, expectedHash.toLowerCase(), 'Installer differs from pinned SHA-256: ' + version)
  mkdirSync(root)
  const extraction = spawnSync(resolve(values.sevenZip), [
    'x', resolve(installer), '-o' + root, '-y', 'resources\\app.asar', 'resources\\roost-seed\\*',
  ], { encoding: 'utf8', windowsHide: true })
  const log = (extraction.stdout || '') + (extraction.stderr || '')
  if (extraction.error) throw extraction.error
  const knownTail = /There are data after the end of archive/i.test(log) && /Warnings:\s*1\b/.test(log)
  assert.ok(extraction.status === 0 || (extraction.status === 1 && knownTail), '7-Zip extraction failed: ' + log)
  assert.doesNotMatch(log, /^ERROR:|^Errors:\s*[1-9]/im)
  const archive = join(root, 'resources', 'app.asar')
  const readEntry = name => asar.extractFile(archive, name.split('/').join(sep))
  const metadata = JSON.parse(readEntry('package.json'))
  assert.equal(metadata.roostDesktop.productRelease, version)
  const hostDir = join(root, 'host')
  for (const name of ['package.json', 'src/backup.js', 'src/atomic.js']) {
    write(join(hostDir, name), readEntry('dsh/node_modules/dsh-roost/' + name))
  }
  const main = readEntry('lib/main.js').toString('utf8')
  assert.match(main, /await (?:materializeRoostSeed\(|prepareDesktopKernel\([^\n]*materializeRoostSeed, globalThis\.fetch, safeStorage\))/, 'Packaged desktop startup must use the tested entry')
  // The bundler preserves module boundaries. Use the byte-for-byte product function and its Node imports.
  const start = main.indexOf('//#region lib/types/roost-seed.js')
  const end = main.indexOf('//#endregion', start)
  assert.ok(start >= 0 && end > start, 'Cannot isolate the packaged seed module')
  const imports = main.match(/^import [^\r\n]+ from "node:(?:fs|fs\/promises|path|crypto)";$/gm)
  const seedModule = join(root, 'seed.mjs')
  write(seedModule, [...imports, main.slice(start, end), 'export { materializeRoostSeed };'].join('\n'))
  const seedDir = join(root, 'resources', 'roost-seed')
  const manifest = join(seedDir, 'roost-seed-manifest.json')
  return {
    seedDir,
    seed: (await import(pathToFileURL(seedModule))).materializeRoostSeed,
    backup: await import(pathToFileURL(join(hostDir, 'src/backup.js'))),
    evidence: {
      version, installer: basename(installer), installerSha256, seedManifestSha256: await hashFile(manifest),
      clientSha256: createHash('sha256').update(readEntry('dsh/node_modules/dsh-roost/client/client.js')).digest('hex'),
      appAsarSha256: await hashFile(archive), backupModuleSha256: await hashFile(join(hostDir, 'src/backup.js')),
    },
  }
}

const fixture = {
  'dsh-roost/config.json': { server: { port: 17321 }, backup: { remote: { kind: '' } },
    persona: { byChat: { 'isolated-chat': 'sample' }, bySender: { test: 'default' } } },
  'dsh-roost/personas/sample.md': { body: '隔离测试人设' },
  'dsh-roost/stickers/labels.json': { sample: '隔离测试图库' },
  'services/roost/data/plugins/phase4-example/config.json': { enabled: false },
  'services/roost/data/gallery/annotations.json': { sample: { label: '隔离测试' } },
  'dsh-roost/sessions.json': { chats: { 'isolated-chat': 'isolated-session' } },
  'dsh-roost/memory.json': { global: ['隔离升级验收'], chats: {} },
  'services/roost/config/bots/main.json': { id: 'main', name: '升级验收', owners: [] },
  'services/roost/data/phase3-sample.json': { revision: 1 },
}
const fixturePaths = Object.keys(fixture)
async function digests(root) {
  return Object.fromEntries(await Promise.all(fixturePaths.map(async path => [path, await hashFile(join(root, path))])))
}

async function exercise(old, candidate, dataRoot) {
  const home = join(dataRoot, 'services', 'roost')
  const data = join(dataRoot, 'dsh-roost')
  const options = { allowManagedCodeUpdate: true, allowManagedVersionUpdate: true }
  const installed = await old.seed(old.seedDir, home, options)
  assert.equal(installed.action, 'created')
  for (const [path, contents] of Object.entries(fixture)) write(join(dataRoot, path), JSON.stringify(contents))
  const before = await digests(dataRoot)
  const exp = old.backup.createBackup({ root: data, version: old.evidence.version })
  const backupSha256 = await hashFile(exp.file)
  const result = { old: old.evidence, installation: installed.action, before, backupSha256, backupSchema: exp.manifest.schema }
  if (!candidate) return result

  const upgraded = await candidate.seed(candidate.seedDir, home, options)
  const sameSeed = candidate.evidence.seedManifestSha256 === old.evidence.seedManifestSha256
  assert.equal(upgraded.action, sameSeed ? 'reused' : 'updated', 'Only identical seed manifests may be reused')
  assert.equal(await hashFile(join(home, 'roost-seed-manifest.json')), candidate.evidence.seedManifestSha256)
  const reused = await candidate.seed(candidate.seedDir, home, options)
  assert.equal(reused.action, 'reused')
  const after = await digests(dataRoot)
  assert.deepEqual(after, before, 'User bytes changed during upgrade')

  // Restore an actual old backup over changed user data. Verify both the restored files and the previous copies.
  const backupPaths = fixturePaths.filter(path => path.startsWith('dsh-roost/'))
  for (const path of backupPaths) write(join(dataRoot, path), JSON.stringify({ previous: path }))
  const changed = await digests(dataRoot)
  const staged = candidate.backup.stageRestore({ zip: exp.file, root: data })
  assert.deepEqual(await digests(dataRoot), changed, 'Staging changed live user data')
  const applied = candidate.backup.applyPendingRestore({ root: data })
  assert.equal(applied.applied, backupPaths.length)
  for (const path of backupPaths) {
    assert.equal(await hashFile(join(applied.kept, path.slice('dsh-roost/'.length))), changed[path])
  }
  const restored = await digests(dataRoot)
  assert.deepEqual(restored, before, 'Restored data differs from old installation')
  return {
    ...result, upgraded: upgraded.action, nextStart: reused.action, after, restored,
    stagedFiles: staged.files, restoredFiles: applied.applied, displacedFilesVerified: backupPaths.length,
  }
}

const scratch = mkdtempSync(join(tmpdir(), 'roost-phase3-upgrade-'))
try {
  const candidate = values.candidate
    ? await readPackage(values.candidate, values.sha256, values.candidateVersion || '0.2.0-beta.2', join(scratch, 'candidate'))
    : null
  const cases = []
  for (const release of oldReleases) {
    const installer = join(values.releases, release.folder, 'roost-desktop-' + release.version + '-win-x64-unsigned.exe')
    const key = release.commit || release.build
    const old = await readPackage(installer, release.sha256, release.version, join(scratch, key))
    const result = await exercise(old, candidate, join(scratch, key + '-data'))
    cases.push({ sourceCommit: release.commit, sourceBuild: release.build, ...result })
  }
  const report = {
    kind: values.includeFinal ? 'roost-phase4-packaged-upgrade' : 'roost-phase3-packaged-upgrade', recordedAt: new Date().toISOString(),
    status: candidate ? 'passed' : 'old-baselines-prepared', candidate: candidate?.evidence, cases,
    scope: 'Installer payload extraction, packaged desktop seed and host backup entry points, isolated Windows data roots',
    excluded: ['Windows installer registry and shell changes', 'interactive login and QQ traffic'],
  }
  write(resolve(values.output), JSON.stringify(report, null, 2) + '\n')
  console.log(report.status, cases.length, resolve(values.output))
} finally {
  if (dirname(resolve(scratch)) === resolve(tmpdir()) && basename(scratch).startsWith('roost-phase3-upgrade-')) {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}
