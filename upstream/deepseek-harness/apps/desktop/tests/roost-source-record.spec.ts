import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import { readRoostSourceRecord } from '../scripts/roost-source-record.mjs'

const COMMIT = '841f76d3c51966375ebed9b25512ebce4ac02079'
const VERSION = '0.2.3-alpha.3'
const REPOSITORY = 'https://github.com/deepseek-ai/deepseek-harness'
const ARCHIVE = 'upstream/deepseek-harness-841f76d.zip'
const ARCHIVE_ROOT = `deepseek-harness-${COMMIT}`

interface SourceLock {
  schemaVersion: number
  components: Array<{
    id: string
    repository: string
    commit: string
    version: string
    source: {
      kind: string
      archive: string
      sha256: string
      directory: string
      archiveRoot: string
    }
  }>
}

interface Fixture {
  readonly root: string
  readonly integrationRoot: string
  readonly repositoryRoot: string
  readonly lock: SourceLock
}

const fixtures: string[] = []

afterEach(() => {
  for (const root of fixtures.splice(0)) rmSync(root, { recursive: true, force: true })
})

function createFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'roost-source-record-'))
  fixtures.push(root)
  const integrationRoot = join(root, 'integration')
  const repositoryRoot = join(integrationRoot, 'upstream', 'deepseek-harness')
  const archivePath = join(integrationRoot, ARCHIVE)
  mkdirSync(repositoryRoot, { recursive: true })
  mkdirSync(join(integrationRoot, 'upstream'), { recursive: true })
  writeFileSync(join(repositoryRoot, 'package.json'), `${JSON.stringify({ version: VERSION })}\n`)
  const archive = zipSync({
    [`${ARCHIVE_ROOT}/package.json`]: strToU8(JSON.stringify({ version: VERSION })),
    [`${ARCHIVE_ROOT}/README.md`]: strToU8('fixture\n'),
  })
  writeFileSync(archivePath, archive)
  const lock: SourceLock = {
    schemaVersion: 1,
    components: [{
      id: 'deepseek-harness',
      repository: REPOSITORY,
      commit: COMMIT,
      version: VERSION,
      source: {
        kind: 'github-commit-archive',
        archive: ARCHIVE,
        sha256: createHash('sha256').update(archive).digest('hex'),
        directory: 'upstream/deepseek-harness',
        archiveRoot: ARCHIVE_ROOT,
      },
    }],
  }
  writeLock(integrationRoot, lock)
  return { root, integrationRoot, repositoryRoot, lock }
}

function writeLock(integrationRoot: string, lock: SourceLock): void {
  mkdirSync(join(integrationRoot, 'product'), { recursive: true })
  writeFileSync(join(integrationRoot, 'product', 'source-lock.json'), `${JSON.stringify(lock, null, 2)}\n`)
}

describe('Roost archive source record', () => {
  it('records the locked baseline without claiming Git or extracted-tree integrity', () => {
    const fixture = createFixture()
    const record = readRoostSourceRecord({
      integrationRoot: fixture.integrationRoot,
      repositoryRoot: fixture.repositoryRoot,
    })

    expect(record).toEqual({
      version: VERSION,
      commit: COMMIT,
      dirty: true,
      source: {
        kind: 'archive',
        archive: ARCHIVE,
        archiveRoot: ARCHIVE_ROOT,
        sha256: fixture.lock.components[0]!.source.sha256,
        extractedSourceIntegrity: 'not-verified',
        git: null,
      },
    })
  })

  it('rejects a lock version that differs from the extracted repository', () => {
    const fixture = createFixture()
    fixture.lock.components[0]!.version = '0.2.3-alpha.2'
    writeLock(fixture.integrationRoot, fixture.lock)

    expect(() => readRoostSourceRecord({
      integrationRoot: fixture.integrationRoot,
      repositoryRoot: fixture.repositoryRoot,
    })).toThrow(/locked version .* does not match repository version/u)
  })

  it('rejects an archive whose bytes do not match the locked SHA-256', () => {
    const fixture = createFixture()
    fixture.lock.components[0]!.source.sha256 = '0'.repeat(64)
    writeLock(fixture.integrationRoot, fixture.lock)

    expect(() => readRoostSourceRecord({
      integrationRoot: fixture.integrationRoot,
      repositoryRoot: fixture.repositoryRoot,
    })).toThrow(/archive SHA-256 .* does not match locked/u)
  })

  it('rejects a source directory other than the repository being packaged', () => {
    const fixture = createFixture()
    mkdirSync(join(fixture.integrationRoot, 'upstream', 'other-source'))
    fixture.lock.components[0]!.source.directory = 'upstream/other-source'
    writeLock(fixture.integrationRoot, fixture.lock)

    expect(() => readRoostSourceRecord({
      integrationRoot: fixture.integrationRoot,
      repositoryRoot: fixture.repositoryRoot,
    })).toThrow(/source directory .* does not match repository root/u)
  })

  it('rejects an archive root that does not match the locked commit', () => {
    const fixture = createFixture()
    fixture.lock.components[0]!.source.archiveRoot = 'deepseek-harness-0000000'
    writeLock(fixture.integrationRoot, fixture.lock)

    expect(() => readRoostSourceRecord({
      integrationRoot: fixture.integrationRoot,
      repositoryRoot: fixture.repositoryRoot,
    })).toThrow(/archiveRoot .* does not match commit/u)
  })
})
