import { createHash } from 'node:crypto'
import { rmSync } from 'node:fs'
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  materializeRoostSeed,
  ROOST_SEED_MANIFEST_FILE,
  ROOST_SEED_OWNERSHIP_FILE,
} from '../src/roost-seed.ts'

const roots: string[] = []
const MANAGED = new Map([
  ['LICENSE', 'fixture license\n'],
  ['package.json', '{\"name\":\"qq-bot-roost\",\"version\":\"1.2.5\",\"type\":\"module\"}\n'],
  ['src/main.js', 'export const fixture = true;\n'],
])
const UPDATED_MANAGED = new Map([
  ['LICENSE', 'fixture license\n'],
  ['package.json', '{\"name\":\"qq-bot-roost\",\"version\":\"1.2.5\",\"type\":\"module\"}\n'],
  ['src/server.js', 'export const embeddedCsp = true;\n'],
])

function digest(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex')
}

async function writeText(path: string, value: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, value)
}

function manifestFor(
  files: ReadonlyMap<string, string>,
  options: {
    readonly version?: string
    readonly commit?: string
    readonly pathPatch?: string
    readonly userOwnedDirectories?: readonly { readonly path: string; readonly base: 'ROOST_HOME' | 'ROOST_ROOT' }[]
  } = {},
): Record<string, unknown> {
  const directories = [...new Set([...files.keys()].flatMap((path) => {
    const parts = path.split('/').slice(0, -1)
    return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
  }))].sort()
  const managedFiles = [...files.entries()]
    .map(([path, value]) => ({ path, size: Buffer.byteLength(value), sha256: digest(value) }))
    .sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
  if (options.pathPatch) managedFiles.push({ path: options.pathPatch, size: 1, sha256: 'a'.repeat(64) })
  return {
    schemaVersion: 1,
    kind: 'roost-seed',
    component: {
      id: 'qq-bot-roost',
      repository: 'https://github.com/roost-qq/qq-bot-roost',
      version: options.version ?? '1.2.5',
      commit: options.commit ?? 'ac6b0cde65843b0da3e2d1ea03117cf0a6322e6d',
      packageName: 'qq-bot-roost',
    },
    source: {
      sourceLockSha256: 'b'.repeat(64),
      archiveSha256: 'c'.repeat(64),
    },
    seedMetadata: {
      path: ROOST_SEED_MANIFEST_FILE,
      includedInFileDigests: false,
    },
    ownership: {
      managed: { directories, files: managedFiles },
      userOwned: {
        directories: options.userOwnedDirectories ?? [
          { path: 'config', base: 'ROOST_HOME' },
          { path: 'data', base: 'ROOST_HOME' },
          { path: 'logs', base: 'ROOST_HOME' },
          { path: 'plugins', base: 'ROOST_ROOT' },
        ],
        createdBySeed: false,
      },
      frameworkPlugins: [],
    },
  }
}

async function makeSeed(
  files: ReadonlyMap<string, string> = MANAGED,
  options: {
    readonly version?: string
    readonly commit?: string
    readonly pathPatch?: string
    readonly userOwnedDirectories?: readonly { readonly path: string; readonly base: 'ROOST_HOME' | 'ROOST_ROOT' }[]
  } = {},
): Promise<{ root: string; seed: string; roostHome: string }> {
  const root = await mkdtemp(join(tmpdir(), 'roost-seed-materializer-'))
  roots.push(root)
  const seed = join(root, 'resources', 'roost-seed-1.2.5')
  const roostHome = join(root, 'data', 'services', 'roost')
  await mkdir(dirname(roostHome), { recursive: true })
  for (const [path, value] of files) await writeText(join(seed, ...path.split('/')), value)
  await writeText(
    join(seed, ROOST_SEED_MANIFEST_FILE),
    `${JSON.stringify(manifestFor(files, options), undefined, 2)}\n`,
  )
  return { root, seed, roostHome }
}

async function createUserOwnedFiles(roostHome: string): Promise<void> {
  await writeText(join(roostHome, 'config', 'bot.json'), '{"owner":"fixture"}\n')
  await writeText(join(roostHome, 'data', 'events.db'), 'sqlite-placeholder\n')
  await writeText(join(roostHome, 'logs', 'bot.log'), 'user log\n')
  await writeText(join(roostHome, 'plugins', 'local', 'index.js'), 'export const local = true;\n')
}

async function makeUpgradedSeed(): ReturnType<typeof makeSeed> {
  const files = new Map(UPDATED_MANAGED)
  files.set('package.json', '{"name":"qq-bot-roost","version":"1.2.7","type":"module"}\n')
  return makeSeed(files, { version: '1.2.7', commit: 'd'.repeat(40) })
}

function temporarySiblings(parent: string): Promise<string[]> {
  return readdir(parent).then(entries => entries.filter(entry => entry.startsWith('.roost-seed-materialize-')))
}

function updateSiblings(parent: string): Promise<string[]> {
  return readdir(parent).then(entries => entries.filter(entry => (
    entry.includes('.seed-update-stage-') || entry.endsWith('.seed-update-journal.json')
  )))
}

function backupSiblings(parent: string, roostHome: string): Promise<string[]> {
  const prefix = `.${basename(roostHome)}.seed-backup-`
  return readdir(parent).then(entries => entries.filter(entry => entry.startsWith(prefix)))
}

async function writeUpdateJournal(
  roostHome: string,
  stage: string,
  backup: string,
): Promise<void> {
  const parent = dirname(roostHome)
  await writeFile(join(parent, `.${basename(roostHome)}.seed-update-journal.json`), `${JSON.stringify({
    schemaVersion: 1,
    kind: 'roost-seed-update',
    root: basename(roostHome),
    stage: basename(stage),
    backup: basename(backup),
  }, undefined, 2)}\n`)
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('Roost seed materialization', () => {
  it.each(['absent', 'empty'] as const)('atomically creates a verified working copy over an %s target', async (initialState) => {
    const fixture = await makeSeed()
    if (initialState === 'empty') await mkdir(fixture.roostHome)
    const sourceManifest = await readFile(join(fixture.seed, ROOST_SEED_MANIFEST_FILE))

    await expect(materializeRoostSeed(fixture.seed, fixture.roostHome))
      .resolves.toEqual({ action: 'created', version: '1.2.5' })

    for (const [path, value] of MANAGED) {
      expect(await readFile(join(fixture.roostHome, ...path.split('/')), 'utf8')).toBe(value)
    }
    expect(await readFile(join(fixture.roostHome, ROOST_SEED_MANIFEST_FILE))).toEqual(sourceManifest)
    const marker = JSON.parse(await readFile(join(fixture.roostHome, ROOST_SEED_OWNERSHIP_FILE), 'utf8')) as {
      kind: string
      component: { version: string }
      seedManifest: { sha256: string; managedFileCount: number }
    }
    expect(marker).toMatchObject({
      kind: 'roost-seed-ownership',
      component: { version: '1.2.5' },
      seedManifest: { sha256: digest(sourceManifest), managedFileCount: MANAGED.size },
    })
    expect(await readFile(join(fixture.seed, ROOST_SEED_MANIFEST_FILE))).toEqual(sourceManifest)
    expect(await temporarySiblings(dirname(fixture.roostHome))).toEqual([])
  })

  it('reuses the same version without copying over user-owned directories', async () => {
    const fixture = await makeSeed()
    await materializeRoostSeed(fixture.seed, fixture.roostHome)
    await createUserOwnedFiles(fixture.roostHome)
    const before = await Promise.all([
      readFile(join(fixture.roostHome, 'config', 'bot.json'), 'utf8'),
      readFile(join(fixture.roostHome, 'data', 'events.db'), 'utf8'),
      readFile(join(fixture.roostHome, 'logs', 'bot.log'), 'utf8'),
      readFile(join(fixture.roostHome, 'plugins', 'local', 'index.js'), 'utf8'),
    ])

    await expect(materializeRoostSeed(fixture.seed, fixture.roostHome))
      .resolves.toEqual({ action: 'reused', version: '1.2.5' })

    const after = await Promise.all([
      readFile(join(fixture.roostHome, 'config', 'bot.json'), 'utf8'),
      readFile(join(fixture.roostHome, 'data', 'events.db'), 'utf8'),
      readFile(join(fixture.roostHome, 'logs', 'bot.log'), 'utf8'),
      readFile(join(fixture.roostHome, 'plugins', 'local', 'index.js'), 'utf8'),
    ])
    expect(after).toEqual(before)
    expect(await temporarySiblings(dirname(fixture.roostHome))).toEqual([])
  })

  it('rejects a same-version managed file conflict and preserves the original', async () => {
    const fixture = await makeSeed()
    await materializeRoostSeed(fixture.seed, fixture.roostHome)
    const managedPath = join(fixture.roostHome, 'src', 'main.js')
    await writeFile(managedPath, 'user modification\n')

    await expect(materializeRoostSeed(fixture.seed, fixture.roostHome))
      .rejects.toThrow(/managed file conflict: src\/main\.js/u)
    expect(await readFile(managedPath, 'utf8')).toBe('user modification\n')
    expect(await temporarySiblings(dirname(fixture.roostHome))).toEqual([])
  })

  it('rejects a malformed ownership marker without modifying managed files', async () => {
    const fixture = await makeSeed()
    await materializeRoostSeed(fixture.seed, fixture.roostHome)
    const markerPath = join(fixture.roostHome, ROOST_SEED_OWNERSHIP_FILE)
    const managedPath = join(fixture.roostHome, 'src', 'main.js')
    await writeFile(markerPath, '{}\n')

    await expect(materializeRoostSeed(fixture.seed, fixture.roostHome))
      .rejects.toThrow(/ownership marker: invalid schema or kind/u)
    expect(await readFile(markerPath, 'utf8')).toBe('{}\n')
    expect(await readFile(managedPath, 'utf8')).toBe(MANAGED.get('src/main.js'))
  })

  it('rejects a changed same-version manifest unless managed code updates are enabled', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    await createUserOwnedFiles(original.roostHome)
    const next = await makeSeed(UPDATED_MANAGED)
    const originalMarker = await readFile(join(original.roostHome, ROOST_SEED_OWNERSHIP_FILE))

    await expect(materializeRoostSeed(next.seed, original.roostHome))
      .rejects.toThrow(/ownership marker does not match/u)

    expect(await readFile(join(original.roostHome, 'src', 'main.js'), 'utf8'))
      .toBe(MANAGED.get('src/main.js'))
    expect(await readFile(join(original.roostHome, ROOST_SEED_OWNERSHIP_FILE))).toEqual(originalMarker)
    expect(await updateSiblings(dirname(original.roostHome))).toEqual([])
    expect(await backupSiblings(dirname(original.roostHome), original.roostHome)).toEqual([])
  })

  it('updates managed code under opt-in while preserving user data and the previous tree', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    await createUserOwnedFiles(original.roostHome)
    const next = await makeSeed(UPDATED_MANAGED)

    await expect(materializeRoostSeed(next.seed, original.roostHome, {
      allowManagedCodeUpdate: true,
    })).resolves.toEqual({ action: 'updated', version: '1.2.5' })

    expect(await readFile(join(original.roostHome, 'src', 'server.js'), 'utf8'))
      .toBe(UPDATED_MANAGED.get('src/server.js'))
    await expect(access(join(original.roostHome, 'src', 'main.js'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
    expect(await readFile(join(original.roostHome, 'config', 'bot.json'), 'utf8'))
      .toBe('{"owner":"fixture"}\n')
    expect(await readFile(join(original.roostHome, 'data', 'events.db'), 'utf8'))
      .toBe('sqlite-placeholder\n')
    expect(await readFile(join(original.roostHome, 'logs', 'bot.log'), 'utf8'))
      .toBe('user log\n')
    expect(await readFile(join(original.roostHome, 'plugins', 'local', 'index.js'), 'utf8'))
      .toBe('export const local = true;\n')

    const backups = await backupSiblings(dirname(original.roostHome), original.roostHome)
    expect(backups).toHaveLength(1)
    const backupEntry = backups[0]
    if (backupEntry === undefined) throw new Error('expected a managed-code backup')
    const backup = join(dirname(original.roostHome), backupEntry)
    expect(await readFile(join(backup, 'src', 'main.js'), 'utf8')).toBe(MANAGED.get('src/main.js'))
    expect(await readFile(join(backup, 'data', 'events.db'), 'utf8')).toBe('sqlite-placeholder\n')
    expect(await updateSiblings(dirname(original.roostHome))).toEqual([])

    await expect(materializeRoostSeed(next.seed, original.roostHome))
      .resolves.toEqual({ action: 'reused', version: '1.2.5' })
  })

  it('requires both opt-ins and preserves current user data on a kernel upgrade and rollback', async () => {
    const { seed, roostHome } = await makeSeed()
    await materializeRoostSeed(seed, roostHome)
    await createUserOwnedFiles(roostHome)
    const next = await makeUpgradedSeed()
    await expect(materializeRoostSeed(next.seed, roostHome, { allowManagedVersionUpdate: true }))
      .rejects.toThrow(/upgrade from 1\.2\.5 to 1\.2\.7 is not supported/u)
    const options = { allowManagedCodeUpdate: true, allowManagedVersionUpdate: true }
    await expect(materializeRoostSeed(next.seed, roostHome, options))
      .resolves.toEqual({ action: 'updated', version: '1.2.7' })
    expect(await readFile(join(roostHome, 'src', 'server.js'), 'utf8')).toBe(UPDATED_MANAGED.get('src/server.js'))
    expect(await readFile(join(roostHome, 'data', 'events.db'), 'utf8')).toBe('sqlite-placeholder\n')
    await writeFile(join(roostHome, 'data', 'events.db'), 'changes after upgrade\n')
    await expect(materializeRoostSeed(next.seed, roostHome, options))
      .resolves.toEqual({ action: 'reused', version: '1.2.7' })
    await expect(materializeRoostSeed(seed, roostHome, options))
      .resolves.toEqual({ action: 'updated', version: '1.2.5' })
    expect(await readFile(join(roostHome, 'src', 'main.js'), 'utf8')).toBe(MANAGED.get('src/main.js'))
    expect(await readFile(join(roostHome, 'config', 'bot.json'), 'utf8')).toBe('{"owner":"fixture"}\n')
    expect(await readFile(join(roostHome, 'data', 'events.db'), 'utf8')).toBe('changes after upgrade\n')
    expect(await readFile(join(roostHome, 'logs', 'bot.log'), 'utf8')).toBe('user log\n')
    expect(await readFile(join(roostHome, 'plugins', 'local', 'index.js'), 'utf8'))
      .toBe('export const local = true;\n')
    expect(await backupSiblings(dirname(roostHome), roostHome)).toHaveLength(2)
  })

  it('rejects user-modified managed code before an opt-in update and keeps the original tree', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    await createUserOwnedFiles(original.roostHome)
    const managedPath = join(original.roostHome, 'src', 'main.js')
    await writeFile(managedPath, 'local patch\n')
    const next = await makeSeed(UPDATED_MANAGED)

    await expect(materializeRoostSeed(next.seed, original.roostHome, {
      allowManagedCodeUpdate: true,
      allowManagedVersionUpdate: true,
    })).rejects.toThrow(/managed file conflict: src\/main\.js differs/u)

    expect(await readFile(managedPath, 'utf8')).toBe('local patch\n')
    expect(await readFile(join(original.roostHome, 'data', 'events.db'), 'utf8'))
      .toBe('sqlite-placeholder\n')
    expect(await updateSiblings(dirname(original.roostHome))).toEqual([])
    expect(await backupSiblings(dirname(original.roostHome), original.roostHome)).toEqual([])
  })

  it('rejects a new managed path that would overwrite existing user data', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    await createUserOwnedFiles(original.roostHome)
    const conflicting = new Map(UPDATED_MANAGED)
    conflicting.set('data/events.db', 'new managed bytes\n')
    const next = await makeSeed(conflicting)
    const originalMarker = await readFile(join(original.roostHome, ROOST_SEED_OWNERSHIP_FILE))

    await expect(materializeRoostSeed(next.seed, original.roostHome, {
      allowManagedCodeUpdate: true,
    })).rejects.toThrow(/data\/events\.db is an existing file/u)

    expect(await readFile(join(original.roostHome, 'data', 'events.db'), 'utf8'))
      .toBe('sqlite-placeholder\n')
    expect(await readFile(join(original.roostHome, ROOST_SEED_OWNERSHIP_FILE))).toEqual(originalMarker)
    expect(await updateSiblings(dirname(original.roostHome))).toEqual([])
    expect(await backupSiblings(dirname(original.roostHome), original.roostHome)).toEqual([])
  })

  it('rejects a different seed version instead of attempting an upgrade', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    const next = await makeSeed(MANAGED, { version: '1.3.0' })

    await expect(materializeRoostSeed(next.seed, original.roostHome))
      .rejects.toThrow(/upgrade from 1\.2\.5 to 1\.3\.0 is not supported/u)
    const marker = JSON.parse(await readFile(join(original.roostHome, ROOST_SEED_OWNERSHIP_FILE), 'utf8')) as {
      component: { version: string }
    }
    expect(marker.component.version).toBe('1.2.5')
    expect(await temporarySiblings(dirname(original.roostHome))).toEqual([])
  })

  it('rejects a different seed version even when managed code updates are enabled', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    const next = await makeSeed(UPDATED_MANAGED, { version: '1.3.0' })

    await expect(materializeRoostSeed(next.seed, original.roostHome, {
      allowManagedCodeUpdate: true,
    })).rejects.toThrow(/upgrade from 1\.2\.5 to 1\.3\.0 is not supported/u)
    expect(await readFile(join(original.roostHome, 'src', 'main.js'), 'utf8'))
      .toBe(MANAGED.get('src/main.js'))
  })

  it('rejects managed code updates across commits', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    const next = await makeSeed(UPDATED_MANAGED, { commit: 'd'.repeat(40) })

    await expect(materializeRoostSeed(next.seed, original.roostHome, {
      allowManagedCodeUpdate: true,
    })).rejects.toThrow(/requires the same component commit/u)
    expect(await readFile(join(original.roostHome, 'src', 'main.js'), 'utf8'))
      .toBe(MANAGED.get('src/main.js'))
  })

  it('rejects managed code updates that change user-owned directories', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    const next = await makeSeed(UPDATED_MANAGED, {
      userOwnedDirectories: [
        { path: 'config', base: 'ROOST_HOME' },
        { path: 'data', base: 'ROOST_HOME' },
        { path: 'logs', base: 'ROOST_HOME' },
      ],
    })

    await expect(materializeRoostSeed(next.seed, original.roostHome, {
      allowManagedCodeUpdate: true,
      allowManagedVersionUpdate: true,
    })).rejects.toThrow(/cannot change user-owned directories/u)
    expect(await readFile(join(original.roostHome, 'src', 'main.js'), 'utf8'))
      .toBe(MANAGED.get('src/main.js'))
  })

  it('recovers an update interrupted between the backup and stage renames', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    await createUserOwnedFiles(original.roostHome)
    const next = await makeSeed(UPDATED_MANAGED)
    await materializeRoostSeed(next.seed, next.roostHome)
    await createUserOwnedFiles(next.roostHome)

    const parent = dirname(original.roostHome)
    const prefix = `.${basename(original.roostHome)}.seed-update-stage-`
    const stage = join(parent, `${prefix}interrupted`)
    const backup = join(parent, `.${basename(original.roostHome)}.seed-backup-interrupted`)
    await rename(original.roostHome, backup)
    await rename(next.roostHome, stage)
    await writeUpdateJournal(original.roostHome, stage, backup)

    await expect(materializeRoostSeed(next.seed, original.roostHome))
      .resolves.toEqual({ action: 'reused', version: '1.2.5' })

    expect(await readFile(join(original.roostHome, 'src', 'server.js'), 'utf8'))
      .toBe(UPDATED_MANAGED.get('src/server.js'))
    expect(await readFile(join(original.roostHome, 'config', 'bot.json'), 'utf8'))
      .toBe('{"owner":"fixture"}\n')
    expect(await readFile(join(backup, 'src', 'main.js'), 'utf8')).toBe(MANAGED.get('src/main.js'))
    expect(await updateSiblings(parent)).toEqual([])
  })

  it('restores a complete backup when the interrupted stage has damaged managed code', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    await createUserOwnedFiles(original.roostHome)
    const next = await makeSeed(UPDATED_MANAGED)
    await materializeRoostSeed(next.seed, next.roostHome)
    await createUserOwnedFiles(next.roostHome)

    const parent = dirname(original.roostHome)
    const stage = join(parent, `.${basename(original.roostHome)}.seed-update-stage-damaged`)
    const backup = join(parent, `.${basename(original.roostHome)}.seed-backup-interrupted`)
    await writeFile(join(next.roostHome, 'src', 'server.js'), 'damaged stage\n')
    await rename(original.roostHome, backup)
    await rename(next.roostHome, stage)
    await writeUpdateJournal(original.roostHome, stage, backup)

    await expect(materializeRoostSeed(original.seed, original.roostHome))
      .resolves.toEqual({ action: 'reused', version: '1.2.5' })

    expect(await readFile(join(original.roostHome, 'src', 'main.js'), 'utf8'))
      .toBe(MANAGED.get('src/main.js'))
    expect(await readFile(join(original.roostHome, 'data', 'events.db'), 'utf8'))
      .toBe('sqlite-placeholder\n')
    await expect(access(stage)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await updateSiblings(parent)).toEqual([])
  })

  it('restores an interrupted cross-version update and retries from the verified seed', async () => {
    const { seed, roostHome } = await makeSeed()
    await materializeRoostSeed(seed, roostHome)
    await createUserOwnedFiles(roostHome)
    const next = await makeUpgradedSeed()
    const parent = dirname(roostHome)
    const stage = join(parent, `.${basename(roostHome)}.seed-update-stage-interrupted`)
    const backup = join(parent, `.${basename(roostHome)}.seed-backup-interrupted`)
    await materializeRoostSeed(next.seed, stage)
    await createUserOwnedFiles(stage)
    await rename(roostHome, backup)
    await writeUpdateJournal(roostHome, stage, backup)

    await expect(materializeRoostSeed(next.seed, roostHome, {
      allowManagedCodeUpdate: true, allowManagedVersionUpdate: true,
    })).resolves.toEqual({ action: 'updated', version: '1.2.7' })
    expect(await readFile(join(roostHome, 'data', 'events.db'), 'utf8')).toBe('sqlite-placeholder\n')
    expect(await readFile(join(roostHome, 'src', 'server.js'), 'utf8')).toBe(UPDATED_MANAGED.get('src/server.js'))
    expect(await updateSiblings(parent)).toEqual([])
    expect(await backupSiblings(parent, roostHome)).toHaveLength(1)
  })

  it('restores a complete backup when the interrupted stage changed user data', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    await createUserOwnedFiles(original.roostHome)
    const next = await makeSeed(UPDATED_MANAGED)
    await materializeRoostSeed(next.seed, next.roostHome)
    await createUserOwnedFiles(next.roostHome)

    const parent = dirname(original.roostHome)
    const stage = join(parent, `.${basename(original.roostHome)}.seed-update-stage-user-data`)
    const backup = join(parent, `.${basename(original.roostHome)}.seed-backup-interrupted`)
    await writeFile(join(next.roostHome, 'data', 'events.db'), 'changed in stage\n')
    await rename(original.roostHome, backup)
    await rename(next.roostHome, stage)
    await writeUpdateJournal(original.roostHome, stage, backup)

    await expect(materializeRoostSeed(original.seed, original.roostHome))
      .resolves.toEqual({ action: 'reused', version: '1.2.5' })

    expect(await readFile(join(original.roostHome, 'src', 'main.js'), 'utf8'))
      .toBe(MANAGED.get('src/main.js'))
    expect(await readFile(join(original.roostHome, 'data', 'events.db'), 'utf8'))
      .toBe('sqlite-placeholder\n')
    await expect(access(stage)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await updateSiblings(parent)).toEqual([])
  })

  it('preserves every recovery artifact when the interrupted ROOST_HOME is invalid', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    const next = await makeSeed(UPDATED_MANAGED)
    await materializeRoostSeed(next.seed, next.roostHome)

    const parent = dirname(original.roostHome)
    const stage = join(parent, `.${basename(original.roostHome)}.seed-update-stage-invalid-root`)
    const backup = join(parent, `.${basename(original.roostHome)}.seed-backup-interrupted`)
    await rename(original.roostHome, backup)
    await mkdir(original.roostHome)
    await writeFile(join(original.roostHome, ROOST_SEED_MANIFEST_FILE), '{}\n')
    await writeFile(join(original.roostHome, ROOST_SEED_OWNERSHIP_FILE), '{}\n')
    await rename(next.roostHome, stage)
    await writeUpdateJournal(original.roostHome, stage, backup)

    await expect(materializeRoostSeed(original.seed, original.roostHome))
      .rejects.toThrow(/ownership marker: invalid schema or kind/u)

    await expect(access(stage)).resolves.toBeUndefined()
    await expect(access(backup)).resolves.toBeUndefined()
    await expect(access(join(
      parent,
      `.${basename(original.roostHome)}.seed-update-journal.json`,
    ))).resolves.toBeUndefined()
  })

  it('restores the backup when an interrupted update has no usable stage', async () => {
    const original = await makeSeed()
    await materializeRoostSeed(original.seed, original.roostHome)
    await createUserOwnedFiles(original.roostHome)

    const parent = dirname(original.roostHome)
    const stage = join(parent, `.${basename(original.roostHome)}.seed-update-stage-missing`)
    const backup = join(parent, `.${basename(original.roostHome)}.seed-backup-interrupted`)
    await rename(original.roostHome, backup)
    await writeUpdateJournal(original.roostHome, stage, backup)

    await expect(materializeRoostSeed(original.seed, original.roostHome))
      .resolves.toEqual({ action: 'reused', version: '1.2.5' })

    expect(await readFile(join(original.roostHome, 'src', 'main.js'), 'utf8'))
      .toBe(MANAGED.get('src/main.js'))
    expect(await readFile(join(original.roostHome, 'data', 'events.db'), 'utf8'))
      .toBe('sqlite-placeholder\n')
    expect(await updateSiblings(parent)).toEqual([])
  })

  it('rejects manifest path escapes and undeclared seed files', async () => {
    const escaped = await makeSeed(MANAGED, { pathPatch: '../outside.js' })
    await expect(materializeRoostSeed(escaped.seed, escaped.roostHome))
      .rejects.toThrow(/invalid relative path/u)

    const extra = await makeSeed()
    await writeText(join(extra.seed, 'src', 'extra.js'), 'not declared\n')
    await expect(materializeRoostSeed(extra.seed, extra.roostHome))
      .rejects.toThrow(/unexpected file/u)
  })

  it('rejects links in the seed and in a ROOST_HOME ancestor', async () => {
    const linkedSeed = await makeSeed()
    await symlink(
      join(linkedSeed.root, 'outside'),
      join(linkedSeed.seed, 'src', 'linked'),
      process.platform === 'win32' ? 'junction' : 'dir',
    )
    await expect(materializeRoostSeed(linkedSeed.seed, linkedSeed.roostHome))
      .rejects.toThrow(/symbolic links are not allowed/u)

    const linkedParent = await makeSeed()
    const actualParent = dirname(linkedParent.roostHome)
    const linkedParentPath = join(linkedParent.root, 'linked-data')
    await symlink(actualParent, linkedParentPath, process.platform === 'win32' ? 'junction' : 'dir')
    const escapedTarget = join(linkedParentPath, 'services', 'roost')
    await expect(materializeRoostSeed(linkedParent.seed, escapedTarget))
      .rejects.toThrow(/symbolic links are not allowed/u)
  })
})
