/** Atomic materialization, same-version reuse, and explicit managed-code updates for the Roost seed. */

import { createHash, randomUUID } from 'node:crypto'
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rmdir,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'

/** Seed manifest copied into every materialized Roost home. */
export const ROOST_SEED_MANIFEST_FILE = 'roost-seed-manifest.json'

/** Ownership marker committed with the first materialized Roost home. */
export const ROOST_SEED_OWNERSHIP_FILE = 'roost-seed-ownership.json'

/** Result of creating, reusing, or explicitly updating the packaged Roost seed. */
export interface RoostSeedMaterialization {
  readonly action: 'created' | 'reused' | 'updated'
  readonly version: string
}

/**
 * Controls whether an intact managed Roost seed may accept a manifest update.
 * Omitted or `false` only reuses an exact manifest match and rejects every other existing tree.
 */
export interface RoostSeedMaterializationOptions {
  /** Allow managed code updates, always requiring unchanged user-owned directory declarations. */
  readonly allowManagedCodeUpdate?: boolean
  /** Also allow a verified kernel upgrade or rollback across versions and commits. */
  readonly allowManagedVersionUpdate?: boolean
}

interface ManagedFile {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

interface UserOwnedDirectory {
  readonly path: string
  readonly base: 'ROOST_HOME' | 'ROOST_ROOT'
}

interface ParsedSeedManifest {
  readonly version: string
  readonly commit: string
  readonly directories: readonly string[]
  readonly files: readonly ManagedFile[]
  readonly userOwnedDirectories: readonly UserOwnedDirectory[]
}

interface SeedSnapshot {
  readonly manifest: ParsedSeedManifest
  readonly manifestBytes: Buffer
  readonly manifestSha256: string
  readonly files: ReadonlyMap<string, Buffer>
}

interface TreeInventory {
  readonly directories: readonly string[]
  readonly files: readonly string[]
}

interface UserDataFile {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

interface UserDataSnapshot {
  readonly directories: readonly string[]
  readonly files: readonly UserDataFile[]
}

interface OwnershipMarker {
  readonly version: string
  readonly commit: string
  readonly manifestSha256: string
  readonly managedFileCount: number
  readonly userOwnedDirectories: readonly string[]
}

interface ExistingRoostHome {
  readonly manifest: ParsedSeedManifest
  readonly manifestSha256: string
  readonly marker: OwnershipMarker
  readonly markerSha256: string
  readonly inventory: TreeInventory
  readonly userData: UserDataSnapshot
}

interface UpdateJournal {
  readonly schemaVersion: 1
  readonly kind: 'roost-seed-update'
  readonly root: string
  readonly stage: string
  readonly backup: string
}

const SHA256 = /^[a-f0-9]{64}$/u
const COMMIT = /^[a-f0-9]{40}$/u
const USER_OWNED_BASES = new Set(['ROOST_HOME', 'ROOST_ROOT'])
const UPDATE_JOURNAL_SUFFIX = '.seed-update-journal.json'
const UPDATE_STAGE_SUFFIX = '.seed-update-stage-'
const UPDATE_BACKUP_SUFFIX = '.seed-backup-'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function field(object: Record<string, unknown>, key: string, label: string): unknown {
  if (!(key in object)) throw new Error(`Roost seed manifest: missing ${label}.${key}`)
  return object[key]
}

function stringField(object: Record<string, unknown>, key: string, label: string): string {
  const value = field(object, key, label)
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Roost seed manifest: ${label}.${key} must be a non-empty string`)
  }
  return value
}

function safeRelativePath(value: string, label: string): string {
  if (value.includes('\0') || value.includes('\\') || value.startsWith('/')
    || /^[A-Za-z]:/u.test(value) || isAbsolute(value)
    || value.split('/').some(part => part === '' || part === '.' || part === '..')) {
    throw new Error(`Roost seed: invalid relative path ${JSON.stringify(value)} in ${label}`)
  }
  return value
}

function safeJoin(root: string, value: string, label: string): string {
  const relativePath = safeRelativePath(value, label)
  const target = join(root, ...relativePath.split('/'))
  const fromRoot = relative(root, target)
  if (fromRoot === '' || fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    throw new Error(`Roost seed: path escape ${JSON.stringify(value)} in ${label}`)
  }
  return target
}

function parseManagedFile(value: unknown, index: number): ManagedFile {
  if (!record(value)) throw new Error(`Roost seed manifest: managed.files[${index}] must be an object`)
  const path = safeRelativePath(stringField(value, 'path', `managed.files[${index}]`), 'managed.files')
  const size = field(value, 'size', `managed.files[${index}]`)
  const sha256 = stringField(value, 'sha256', `managed.files[${index}]`)
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
    throw new Error(`Roost seed manifest: managed.files[${index}].size must be a non-negative integer`)
  }
  if (!SHA256.test(sha256)) throw new Error(`Roost seed manifest: invalid SHA-256 for ${path}`)
  return { path, size, sha256 }
}

function parseUserOwnedDirectory(value: unknown, index: number): UserOwnedDirectory {
  if (!record(value)) {
    throw new Error(`Roost seed manifest: userOwned.directories[${index}] must be an object`)
  }
  const path = safeRelativePath(
    stringField(value, 'path', `ownership.userOwned.directories[${index}]`),
    'ownership.userOwned.directories',
  )
  const base = stringField(value, 'base', `ownership.userOwned.directories[${index}]`)
  if (!USER_OWNED_BASES.has(base)) {
    throw new Error(`Roost seed manifest: unsupported user-owned base ${JSON.stringify(base)}`)
  }
  return { path, base: base as UserOwnedDirectory['base'] }
}

function directoriesForFiles(files: readonly ManagedFile[]): string[] {
  const directories = new Set<string>()
  for (const file of files) {
    const parts = file.path.split('/').slice(0, -1)
    for (let index = 1; index <= parts.length; index += 1) {
      directories.add(parts.slice(0, index).join('/'))
    }
  }
  return [...directories].sort()
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

function parseStringArray(value: unknown, label: string, safePaths = false): string[] {
  if (!Array.isArray(value)) throw new Error(`Roost seed manifest: ${label} must be an array`)
  const parsed = value.map((entry, index) => {
    if (typeof entry !== 'string' || entry.length === 0) {
      throw new Error(`Roost seed manifest: ${label}[${index}] must be a non-empty string`)
    }
    if (safePaths) safeRelativePath(entry, label)
    if (entry.includes('\\') || isAbsolute(entry)) {
      throw new Error(`Roost seed manifest: ${label}[${index}] must use a relative slash-separated path`)
    }
    return entry
  })
  if (new Set(parsed).size !== parsed.length) throw new Error(`Roost seed manifest: duplicate entry in ${label}`)
  return parsed.sort()
}

function parseSeedManifest(value: unknown): ParsedSeedManifest {
  if (!record(value) || value.schemaVersion !== 1 || value.kind !== 'roost-seed') {
    throw new Error('Roost seed manifest: expected schemaVersion 1 and kind roost-seed')
  }
  const component = field(value, 'component', 'manifest')
  if (!record(component) || component.id !== 'qq-bot-roost' || component.packageName !== 'qq-bot-roost') {
    throw new Error('Roost seed manifest: invalid qq-bot-roost component')
  }
  const version = stringField(component, 'version', 'component')
  const commit = stringField(component, 'commit', 'component')
  if (!COMMIT.test(commit)) throw new Error('Roost seed manifest: component.commit must be 40 lowercase hex characters')
  if (stringField(component, 'repository', 'component') !== 'https://github.com/roost-qq/qq-bot-roost') {
    throw new Error('Roost seed manifest: component repository does not match qq-bot-roost')
  }

  const source = field(value, 'source', 'manifest')
  if (!record(source)) throw new Error('Roost seed manifest: source must be an object')
  for (const key of ['sourceLockSha256', 'archiveSha256']) {
    if (!SHA256.test(stringField(source, key, 'source'))) {
      throw new Error(`Roost seed manifest: source.${key} must be a lowercase SHA-256`)
    }
  }

  const seedMetadata = field(value, 'seedMetadata', 'manifest')
  if (!record(seedMetadata) || seedMetadata.path !== ROOST_SEED_MANIFEST_FILE
    || seedMetadata.includedInFileDigests !== false) {
    throw new Error('Roost seed manifest: invalid seed metadata record')
  }

  const ownership = field(value, 'ownership', 'manifest')
  if (!record(ownership)) throw new Error('Roost seed manifest: ownership must be an object')
  const managed = field(ownership, 'managed', 'ownership')
  if (!record(managed) || !Array.isArray(managed.files)) {
    throw new Error('Roost seed manifest: ownership.managed.files must be an array')
  }
  const files = managed.files.map(parseManagedFile)
    .sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
  if (new Set(files.map(file => file.path)).size !== files.length) {
    throw new Error('Roost seed manifest: duplicate managed file path')
  }
  const directories = parseStringArray(field(managed, 'directories', 'ownership.managed'), 'managed.directories', true)
  if (!sameStrings(directories, directoriesForFiles(files))) {
    throw new Error('Roost seed manifest: managed directories do not match managed files')
  }

  const userOwned = field(ownership, 'userOwned', 'ownership')
  if (!record(userOwned) || !Array.isArray(userOwned.directories) || userOwned.createdBySeed !== false) {
    throw new Error('Roost seed manifest: invalid user-owned directory declaration')
  }
  const userOwnedDirectories = userOwned.directories.map(parseUserOwnedDirectory)
    .sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
  if (new Set(userOwnedDirectories.map(entry => entry.path)).size !== userOwnedDirectories.length) {
    throw new Error('Roost seed manifest: duplicate user-owned directory path')
  }

  const frameworkPlugins = field(ownership, 'frameworkPlugins', 'ownership')
  if (!Array.isArray(frameworkPlugins)) {
    throw new Error('Roost seed manifest: ownership.frameworkPlugins must be an array')
  }
  for (const [index, plugin] of frameworkPlugins.entries()) {
    if (!record(plugin)) throw new Error(`Roost seed manifest: frameworkPlugins[${index}] must be an object`)
    const id = stringField(plugin, 'id', `frameworkPlugins[${index}]`)
    const path = safeRelativePath(stringField(plugin, 'path', `frameworkPlugins[${index}]`), 'frameworkPlugins')
    if (path !== `plugins/${id}`) throw new Error('Roost seed manifest: framework plugin path does not match id')
  }

  return { version, commit, directories, files, userOwnedDirectories }
}

async function lstatIfPresent(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function assertNoLinksInPath(path: string, label: string): Promise<void> {
  const absolute = resolve(path)
  const root = parse(absolute).root
  let current = root
  const rootInfo = await lstatIfPresent(root)
  if (rootInfo?.isSymbolicLink()) throw new Error(`${label}: symbolic links are not allowed`)
  for (const part of absolute.slice(root.length).split(sep).filter(Boolean)) {
    current = join(current, part)
    const info = await lstatIfPresent(current)
    if (info === undefined) break
    if (info.isSymbolicLink()) throw new Error(`${label}: symbolic links are not allowed at ${current}`)
  }
}

async function readRegularFile(path: string, label: string): Promise<Buffer> {
  const info = await lstat(path)
  if (info.isSymbolicLink() || !info.isFile()) throw new Error(`${label}: expected a regular file`)
  return readFile(path)
}

async function inventoryTree(root: string): Promise<TreeInventory> {
  const directories: string[] = []
  const files: string[] = []
  const visit = async (directory: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      const relativePath = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      const info = await lstat(path)
      if (info.isSymbolicLink()) {
        throw new Error(`Roost seed: symbolic links are not allowed at ${relativePath}`)
      }
      if (info.isDirectory()) {
        directories.push(relativePath)
        await visit(path, relativePath)
      } else if (info.isFile()) {
        files.push(relativePath)
      } else {
        throw new Error(`Roost seed: unsupported filesystem entry ${relativePath}`)
      }
    }
  }
  await visit(root, '')
  return { directories: directories.sort(), files: files.sort() }
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function expectedOwnershipMarker(
  snapshot: SeedSnapshot,
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    kind: 'roost-seed-ownership',
    component: {
      id: 'qq-bot-roost',
      version: snapshot.manifest.version,
      commit: snapshot.manifest.commit,
    },
    seedManifest: {
      path: ROOST_SEED_MANIFEST_FILE,
      sha256: snapshot.manifestSha256,
      managedFileCount: snapshot.manifest.files.length,
    },
    userOwnedDirectories: snapshot.manifest.userOwnedDirectories.map(entry => entry.path),
  }
}

function parseOwnershipMarker(value: unknown): OwnershipMarker {
  if (!record(value) || value.schemaVersion !== 1 || value.kind !== 'roost-seed-ownership') {
    throw new Error('Roost seed ownership marker: invalid schema or kind')
  }
  const component = field(value, 'component', 'marker')
  if (!record(component) || component.id !== 'qq-bot-roost') {
    throw new Error('Roost seed ownership marker: invalid component')
  }
  const seedManifest = field(value, 'seedManifest', 'marker')
  if (!record(seedManifest) || seedManifest.path !== ROOST_SEED_MANIFEST_FILE) {
    throw new Error('Roost seed ownership marker: invalid seed manifest record')
  }
  const manifestSha256 = stringField(seedManifest, 'sha256', 'seedManifest')
  const managedFileCount = field(seedManifest, 'managedFileCount', 'seedManifest')
  if (!SHA256.test(manifestSha256) || typeof managedFileCount !== 'number'
    || !Number.isSafeInteger(managedFileCount) || managedFileCount < 0) {
    throw new Error('Roost seed ownership marker: invalid managed inventory')
  }
  return {
    version: stringField(component, 'version', 'component'),
    commit: stringField(component, 'commit', 'component'),
    manifestSha256,
    managedFileCount,
    userOwnedDirectories: parseStringArray(
      field(value, 'userOwnedDirectories', 'marker'),
      'ownership marker userOwnedDirectories',
      true,
    ),
  }
}

async function loadSeed(seedDir: string): Promise<SeedSnapshot> {
  if (!isAbsolute(seedDir)) throw new Error('Roost seed: seedDir must be absolute')
  await assertNoLinksInPath(seedDir, 'Roost seed')
  const rootInfo = await lstatIfPresent(seedDir)
  if (rootInfo === undefined || rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    throw new Error('Roost seed: seedDir must be a real directory')
  }

  const inventory = await inventoryTree(seedDir)
  if (!inventory.files.includes(ROOST_SEED_MANIFEST_FILE)) {
    throw new Error(`Roost seed: missing ${ROOST_SEED_MANIFEST_FILE}`)
  }
  const manifestBytes = await readRegularFile(
    join(seedDir, ROOST_SEED_MANIFEST_FILE),
    'Roost seed manifest',
  )
  let value: unknown
  try {
    value = JSON.parse(manifestBytes.toString('utf8'))
  } catch (error) {
    throw new Error(`Roost seed manifest: invalid JSON: ${(error as Error).message}`)
  }
  const manifest = parseSeedManifest(value)
  if (!sameStrings(inventory.directories, [...manifest.directories])) {
    throw new Error('Roost seed: unexpected directory not declared by the manifest')
  }

  const expectedFiles = manifest.files.map(file => file.path).sort()
  const actualFiles = inventory.files.filter(path => path !== ROOST_SEED_MANIFEST_FILE).sort()
  if (!sameStrings(actualFiles, expectedFiles)) {
    throw new Error('Roost seed: unexpected file not declared by the manifest')
  }

  const files = new Map<string, Buffer>()
  for (const entry of manifest.files) {
    const bytes = await readRegularFile(safeJoin(seedDir, entry.path, 'managed.files'), `Roost seed file ${entry.path}`)
    if (bytes.byteLength !== entry.size || sha256(bytes) !== entry.sha256) {
      throw new Error(`Roost seed: managed file integrity mismatch for ${entry.path}`)
    }
    files.set(entry.path, bytes)
  }

  return {
    manifest,
    manifestBytes,
    manifestSha256: sha256(manifestBytes),
    files,
  }
}

function pathIsUserOwned(path: string, directories: readonly UserOwnedDirectory[]): boolean {
  return directories.some(entry => path === entry.path || path.startsWith(`${entry.path}/`))
}

function sameUserOwnedDirectories(
  left: readonly UserOwnedDirectory[],
  right: readonly UserOwnedDirectory[],
): boolean {
  return left.length === right.length && left.every((entry, index) => {
    const other = right[index]
    return other !== undefined && entry.path === other.path && entry.base === other.base
  })
}

function sameUserData(left: UserDataSnapshot, right: UserDataSnapshot): boolean {
  return sameStrings(left.directories, right.directories)
    && left.files.length === right.files.length
    && left.files.every((entry, index) => {
      const other = right.files[index]
      return other !== undefined && entry.path === other.path
        && entry.size === other.size && entry.sha256 === other.sha256
    })
}

function sameExistingRoostHome(left: ExistingRoostHome, right: ExistingRoostHome): boolean {
  return left.manifestSha256 === right.manifestSha256
    && left.markerSha256 === right.markerSha256
    && sameStrings(left.inventory.directories, right.inventory.directories)
    && sameStrings(left.inventory.files, right.inventory.files)
    && sameUserData(left.userData, right.userData)
}

async function snapshotUserData(
  root: string,
  directories: readonly UserOwnedDirectory[],
): Promise<UserDataSnapshot> {
  const foundDirectories = new Set<string>()
  const files = new Map<string, UserDataFile>()
  for (const entry of directories) {
    const userRoot = safeJoin(root, entry.path, 'user-owned directory')
    const info = await lstatIfPresent(userRoot)
    if (info === undefined) continue
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error(`Roost seed user-owned path ${entry.path} must remain a real directory`)
    }
    foundDirectories.add(entry.path)
    const inventory = await inventoryTree(userRoot)
    for (const path of inventory.directories) foundDirectories.add(`${entry.path}/${path}`)
    for (const path of inventory.files) {
      const absolute = safeJoin(userRoot, path, `user-owned file ${entry.path}`)
      const bytes = await readRegularFile(absolute, `User-owned file ${entry.path}/${path}`)
      const relativePath = `${entry.path}/${path}`
      files.set(relativePath, {
        path: relativePath,
        size: bytes.byteLength,
        sha256: sha256(bytes),
      })
    }
  }
  return {
    directories: [...foundDirectories].sort(),
    files: [...files.values()].sort((left, right) => (
      left.path < right.path ? -1 : left.path > right.path ? 1 : 0
    )),
  }
}

async function loadExistingRoostHome(root: string): Promise<ExistingRoostHome> {
  await assertNoLinksInPath(root, 'ROOST_HOME')
  const inventory = await inventoryTree(root)
  for (const required of [ROOST_SEED_OWNERSHIP_FILE, ROOST_SEED_MANIFEST_FILE]) {
    if (!inventory.files.includes(required)) {
      throw new Error(`ROOST_HOME: missing ${required}`)
    }
  }

  const markerBytes = await readRegularFile(
    join(root, ROOST_SEED_OWNERSHIP_FILE),
    'Roost seed ownership marker',
  )
  let markerValue: unknown
  try {
    markerValue = JSON.parse(markerBytes.toString('utf8'))
  } catch (error) {
    throw new Error(`Roost seed ownership marker: invalid JSON: ${(error as Error).message}`)
  }
  const marker = parseOwnershipMarker(markerValue)

  const manifestBytes = await readRegularFile(
    join(root, ROOST_SEED_MANIFEST_FILE),
    'Materialized Roost seed manifest',
  )
  let manifestValue: unknown
  try {
    manifestValue = JSON.parse(manifestBytes.toString('utf8'))
  } catch (error) {
    throw new Error(`Roost seed manifest: invalid JSON: ${(error as Error).message}`)
  }
  const manifest = parseSeedManifest(manifestValue)
  const manifestSha256 = sha256(manifestBytes)
  const userOwnedPaths = manifest.userOwnedDirectories.map(entry => entry.path).sort()
  if (marker.version !== manifest.version || marker.commit !== manifest.commit
    || marker.manifestSha256 !== manifestSha256
    || marker.managedFileCount !== manifest.files.length
    || !sameStrings(marker.userOwnedDirectories, userOwnedPaths)) {
    throw new Error('Roost seed ownership marker does not match the materialized manifest')
  }

  const managedPaths = new Set(manifest.files.map(entry => entry.path))
  for (const entry of manifest.files) {
    let bytes: Buffer
    try {
      bytes = await readRegularFile(
        safeJoin(root, entry.path, 'materialized managed files'),
        `Materialized managed file ${entry.path}`,
      )
    } catch (error) {
      throw new Error(`Roost seed managed file conflict: ${entry.path} is missing`, { cause: error })
    }
    if (bytes.byteLength !== entry.size || sha256(bytes) !== entry.sha256) {
      throw new Error(`Roost seed managed file conflict: ${entry.path} differs from its manifest`)
    }
  }

  for (const path of inventory.files) {
    if (path === ROOST_SEED_MANIFEST_FILE || path === ROOST_SEED_OWNERSHIP_FILE
      || managedPaths.has(path) || pathIsUserOwned(path, manifest.userOwnedDirectories)) {
      continue
    }
    throw new Error(`Roost seed managed file conflict: unexpected file ${path}`)
  }

  return {
    manifest,
    manifestSha256,
    marker,
    markerSha256: sha256(markerBytes),
    inventory,
    userData: await snapshotUserData(root, manifest.userOwnedDirectories),
  }
}

function preflightManagedCodeUpdate(
  oldState: ExistingRoostHome, snapshot: SeedSnapshot, allowManagedVersionUpdate: boolean,
): void {
  const current = oldState.manifest
  const next = snapshot.manifest
  if (!allowManagedVersionUpdate && current.version !== next.version) {
    throw new Error(`Roost seed upgrade from ${current.version} to ${next.version} is not supported`)
  }
  if (!allowManagedVersionUpdate && current.commit !== next.commit) {
    throw new Error('Roost seed managed code update requires the same component commit')
  }
  if (!sameUserOwnedDirectories(current.userOwnedDirectories, next.userOwnedDirectories)) {
    throw new Error('Roost seed managed code update cannot change user-owned directories')
  }

  const oldManagedFiles = new Set(current.files.map(entry => entry.path))
  const oldManagedDirectories = new Set(current.directories)
  const proposedPaths = new Set([...next.files.map(entry => entry.path), ...next.directories])
  for (const path of proposedPaths) {
    if (path === ROOST_SEED_MANIFEST_FILE || path === ROOST_SEED_OWNERSHIP_FILE) {
      throw new Error(`Roost seed managed code update conflict: reserved path ${path}`)
    }
    const isExistingFile = oldState.inventory.files.includes(path)
    if (isExistingFile && !oldManagedFiles.has(path)) {
      throw new Error(`Roost seed managed code update conflict: ${path} is an existing file`)
    }
    const isExistingDirectory = oldState.inventory.directories.includes(path)
    if (isExistingDirectory && !oldManagedDirectories.has(path)
      && !pathIsUserOwned(path, current.userOwnedDirectories)) {
      throw new Error(`Roost seed managed code update conflict: ${path} is an existing directory`)
    }
  }
}

async function verifyExistingRoostHome(root: string, snapshot: SeedSnapshot): Promise<'reused'> {
  await assertNoLinksInPath(root, 'ROOST_HOME')
  const inventory = await inventoryTree(root)
  if (!inventory.files.includes(ROOST_SEED_OWNERSHIP_FILE)) {
    throw new Error('ROOST_HOME: non-empty directory has no Roost seed ownership marker')
  }

  const markerBytes = await readRegularFile(
    join(root, ROOST_SEED_OWNERSHIP_FILE),
    'Roost seed ownership marker',
  )
  let markerValue: unknown
  try {
    markerValue = JSON.parse(markerBytes.toString('utf8'))
  } catch (error) {
    throw new Error(`Roost seed ownership marker: invalid JSON: ${(error as Error).message}`)
  }
  const marker = parseOwnershipMarker(markerValue)
  if (marker.version !== snapshot.manifest.version) {
    throw new Error(
      `Roost seed upgrade from ${marker.version} to ${snapshot.manifest.version} is not supported`,
    )
  }
  if (marker.commit !== snapshot.manifest.commit
    || marker.manifestSha256 !== snapshot.manifestSha256
    || marker.managedFileCount !== snapshot.manifest.files.length
    || !sameStrings(marker.userOwnedDirectories, snapshot.manifest.userOwnedDirectories.map(entry => entry.path).sort())) {
    throw new Error('Roost seed ownership marker does not match the packaged seed')
  }

  const homeManifestBytes = await readRegularFile(
    join(root, ROOST_SEED_MANIFEST_FILE),
    'Materialized Roost seed manifest',
  )
  if (sha256(homeManifestBytes) !== snapshot.manifestSha256) {
    throw new Error('Materialized Roost seed manifest does not match the packaged seed')
  }
  for (const entry of snapshot.manifest.files) {
    let bytes: Buffer
    try {
      bytes = await readRegularFile(
        safeJoin(root, entry.path, 'materialized managed files'),
        `Materialized managed file ${entry.path}`,
      )
    } catch (error) {
      throw new Error(`Roost seed managed file conflict: ${entry.path} is missing`, { cause: error })
    }
    if (bytes.byteLength !== entry.size || sha256(bytes) !== entry.sha256) {
      throw new Error(`Roost seed managed file conflict: ${entry.path} differs from the packaged seed`)
    }
  }

  const managedPaths = new Set(snapshot.manifest.files.map(entry => entry.path))
  for (const path of inventory.files) {
    if (path === ROOST_SEED_MANIFEST_FILE || path === ROOST_SEED_OWNERSHIP_FILE
      || managedPaths.has(path) || pathIsUserOwned(path, snapshot.manifest.userOwnedDirectories)) {
      continue
    }
    throw new Error(`Roost seed managed file conflict: unexpected file ${path}`)
  }
  for (const entry of snapshot.manifest.userOwnedDirectories) {
    const info = await lstatIfPresent(join(root, ...entry.path.split('/')))
    if (info !== undefined && (info.isSymbolicLink() || !info.isDirectory())) {
      throw new Error(`Roost seed user-owned path ${entry.path} must remain a real directory`)
    }
  }
  return 'reused'
}

async function inspectUninitializedRoot(root: string): Promise<'absent' | 'empty'> {
  await assertNoLinksInPath(root, 'ROOST_HOME')
  const info = await lstatIfPresent(root)
  if (info === undefined) return 'absent'
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error('ROOST_HOME: target must be an absent or empty real directory')
  }
  if ((await readdir(root)).length > 0) {
    throw new Error('ROOST_HOME changed while Roost seed materialization was in progress')
  }
  return 'empty'
}

async function verifyMaterializedTree(
  root: string,
  snapshot: SeedSnapshot,
): Promise<void> {
  const inventory = await inventoryTree(root)
  const expectedFiles = [
    ...snapshot.manifest.files.map(entry => entry.path),
    ROOST_SEED_MANIFEST_FILE,
    ROOST_SEED_OWNERSHIP_FILE,
  ].sort()
  if (!sameStrings(inventory.files, expectedFiles)
    || !sameStrings(inventory.directories, [...snapshot.manifest.directories])) {
    throw new Error('Roost seed materialization: staged tree does not match the manifest')
  }
  for (const entry of snapshot.manifest.files) {
    const bytes = await readRegularFile(
      safeJoin(root, entry.path, 'staged managed files'),
      `Staged managed file ${entry.path}`,
    )
    if (bytes.byteLength !== entry.size || sha256(bytes) !== entry.sha256) {
      throw new Error(`Roost seed materialization: staged digest mismatch for ${entry.path}`)
    }
  }
}

async function createRoostHome(root: string, snapshot: SeedSnapshot): Promise<'created'> {
  const parent = dirname(root)
  await assertNoLinksInPath(parent, 'ROOST_HOME parent')
  await mkdir(parent, { recursive: true })
  await assertNoLinksInPath(parent, 'ROOST_HOME parent')
  const parentInfo = await lstat(parent)
  if (parentInfo.isSymbolicLink() || !parentInfo.isDirectory()) {
    throw new Error('ROOST_HOME parent must be a real directory')
  }
  await inspectUninitializedRoot(root)

  let staging: string | undefined
  try {
    staging = await mkdtemp(join(parent, '.roost-seed-materialize-'))
    for (const [path, bytes] of snapshot.files) {
      const target = safeJoin(staging, path, 'materialized managed files')
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, bytes, { flag: 'wx' })
    }
    await writeFile(
      safeJoin(staging, ROOST_SEED_MANIFEST_FILE, 'materialized manifest'),
      snapshot.manifestBytes,
      { flag: 'wx' },
    )
    await writeFile(
      safeJoin(staging, ROOST_SEED_OWNERSHIP_FILE, 'materialized ownership marker'),
      `${JSON.stringify(expectedOwnershipMarker(snapshot), undefined, 2)}\n`,
      { flag: 'wx' },
    )
    await verifyMaterializedTree(staging, snapshot)

    const state = await inspectUninitializedRoot(root)
    if (state === 'empty') await rmdir(root)
    await rename(staging, root)
    staging = undefined
    return 'created'
  } finally {
    if (staging !== undefined) await rm(staging, { recursive: true, force: true })
  }
}

function updateJournalPath(root: string): string {
  return join(dirname(root), `.${basename(root)}${UPDATE_JOURNAL_SUFFIX}`)
}

function updateStagePrefix(root: string): string {
  return `.${basename(root)}${UPDATE_STAGE_SUFFIX}`
}

function updateBackupPrefix(root: string): string {
  return `.${basename(root)}${UPDATE_BACKUP_SUFFIX}`
}

function transactionPath(root: string, name: string, prefix: string, label: string): string {
  if (name.includes('\0') || name.includes('/') || name.includes('\\') || isAbsolute(name)
    || basename(name) !== name || !name.startsWith(prefix) || name.length === prefix.length) {
    throw new Error(`Roost seed update journal: invalid ${label} ${JSON.stringify(name)}`)
  }
  const parent = dirname(root)
  const path = resolve(parent, name)
  if (dirname(path) !== resolve(parent)) {
    throw new Error(`Roost seed update journal: ${label} must remain in the ROOST_HOME parent`)
  }
  return path
}

function parseUpdateJournal(value: unknown, root: string): UpdateJournal {
  if (!record(value) || value.schemaVersion !== 1 || value.kind !== 'roost-seed-update') {
    throw new Error('Roost seed update journal: invalid schema or kind')
  }
  const journal = {
    schemaVersion: 1 as const,
    kind: 'roost-seed-update' as const,
    root: stringField(value, 'root', 'journal'),
    stage: stringField(value, 'stage', 'journal'),
    backup: stringField(value, 'backup', 'journal'),
  }
  if (journal.root !== basename(root)) {
    throw new Error('Roost seed update journal: transaction root does not match ROOST_HOME')
  }
  transactionPath(root, journal.stage, updateStagePrefix(root), 'stage')
  transactionPath(root, journal.backup, updateBackupPrefix(root), 'backup')
  return journal
}

async function readUpdateJournal(root: string): Promise<UpdateJournal> {
  const journalPath = updateJournalPath(root)
  const bytes = await readRegularFile(journalPath, 'Roost seed update journal')
  let value: unknown
  try {
    value = JSON.parse(bytes.toString('utf8'))
  } catch (error) {
    throw new Error(`Roost seed update journal: invalid JSON: ${(error as Error).message}`)
  }
  return parseUpdateJournal(value, root)
}

async function assertTransactionDirectory(
  path: string,
  label: string,
): Promise<boolean> {
  const info = await lstatIfPresent(path)
  if (info === undefined) return false
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error(`Roost seed update: ${label} must be a real directory`)
  }
  return true
}

async function removeUpdateStage(root: string, stagePath: string): Promise<void> {
  const parent = resolve(dirname(root))
  const absolute = resolve(stagePath)
  const prefix = updateStagePrefix(root)
  if (dirname(absolute) !== parent || !basename(absolute).startsWith(prefix)
    || basename(absolute).length === prefix.length) {
    throw new Error('Roost seed update: refusing to remove a stage outside its transaction parent')
  }
  if (!(await assertTransactionDirectory(absolute, 'stage'))) return
  const removeDirectory = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory)) {
      const path = join(directory, entry)
      const info = await lstat(path)
      if (info.isSymbolicLink()) {
        await unlink(path)
      } else if (info.isDirectory()) {
        await removeDirectory(path)
      } else if (info.isFile()) {
        await unlink(path)
      } else {
        throw new Error(`Roost seed update: unsupported stage entry ${basename(path)}`)
      }
    }
    await rmdir(directory)
  }
  await removeDirectory(absolute)
}

async function removeUpdateJournal(root: string): Promise<void> {
  const journalPath = updateJournalPath(root)
  const info = await lstatIfPresent(journalPath)
  if (info === undefined) return
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new Error('Roost seed update journal: expected a regular file')
  }
  await unlink(journalPath)
}

function recoverableSeedStatesMatch(left: ExistingRoostHome, right: ExistingRoostHome): boolean {
  return left.manifest.version === right.manifest.version
    && left.manifest.commit === right.manifest.commit
    && sameUserOwnedDirectories(
      left.manifest.userOwnedDirectories,
      right.manifest.userOwnedDirectories,
    )
    && sameUserData(left.userData, right.userData)
}

async function restoreRecoveredBackup(
  root: string,
  stagePath: string,
  backupPath: string,
): Promise<void> {
  await rename(backupPath, root)
  await removeUpdateStage(root, stagePath)
  await removeUpdateJournal(root)
}

async function recoverRoostSeedUpdate(root: string): Promise<void> {
  const parent = dirname(root)
  const parentInfo = await lstatIfPresent(parent)
  if (parentInfo === undefined) return
  await assertNoLinksInPath(parent, 'ROOST_HOME parent')
  const checkedParent = await lstat(parent)
  if (checkedParent.isSymbolicLink() || !checkedParent.isDirectory()) {
    throw new Error('ROOST_HOME parent must be a real directory')
  }
  if (!(await lstatIfPresent(updateJournalPath(root)))) return

  const journal = await readUpdateJournal(root)
  const stagePath = transactionPath(root, journal.stage, updateStagePrefix(root), 'stage')
  const backupPath = transactionPath(root, journal.backup, updateBackupPrefix(root), 'backup')
  const rootInfo = await lstatIfPresent(root)
  if (rootInfo !== undefined && (rootInfo.isSymbolicLink() || !rootInfo.isDirectory())) {
    throw new Error('ROOST_HOME: target must be a real directory')
  }
  const hasStage = await assertTransactionDirectory(stagePath, 'stage')
  const hasBackup = await assertTransactionDirectory(backupPath, 'backup')

  if (rootInfo !== undefined) {
    await loadExistingRoostHome(root)
    if (hasStage) await removeUpdateStage(root, stagePath)
    await removeUpdateJournal(root)
    return
  }
  if (hasStage && hasBackup) {
    const backup = await loadExistingRoostHome(backupPath)
    let stage: ExistingRoostHome | undefined
    try {
      stage = await loadExistingRoostHome(stagePath)
    } catch {
      await restoreRecoveredBackup(root, stagePath, backupPath)
      return
    }
    if (!recoverableSeedStatesMatch(stage, backup)) {
      await restoreRecoveredBackup(root, stagePath, backupPath)
      return
    }
    await rename(stagePath, root)
    await removeUpdateJournal(root)
    return
  }
  if (!hasStage && hasBackup) {
    await loadExistingRoostHome(backupPath)
    await rename(backupPath, root)
    await removeUpdateJournal(root)
    return
  }
  throw new Error('Roost seed update recovery: no ROOST_HOME or restorable backup is available')
}

async function copyRoostHome(root: string, stage: string): Promise<void> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const source = join(root, entry.name)
    const target = join(stage, entry.name)
    await cp(source, target, {
      recursive: true,
      errorOnExist: true,
      force: false,
      verbatimSymlinks: true,
      preserveTimestamps: true,
    })
  }
}

async function removeOldManagedCode(root: string, manifest: ParsedSeedManifest): Promise<void> {
  for (const entry of manifest.files) {
    const path = safeJoin(root, entry.path, 'old managed files')
    const info = await lstat(path)
    if (info.isSymbolicLink() || !info.isFile()) {
      throw new Error(`Roost seed managed file conflict: ${entry.path} is not a regular file`)
    }
    await unlink(path)
  }
  for (const directory of [...manifest.directories].sort((left, right) => (
    right.split('/').length - left.split('/').length
  ))) {
    if (manifest.userOwnedDirectories.some(entry => entry.path === directory)) continue
    try {
      await rmdir(safeJoin(root, directory, 'old managed directories'))
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTEMPTY' && code !== 'EEXIST') throw error
    }
  }
}

async function writeUpdatedManagedCode(root: string, snapshot: SeedSnapshot): Promise<void> {
  for (const [path, bytes] of snapshot.files) {
    const target = safeJoin(root, path, 'updated managed files')
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, bytes, { flag: 'wx' })
  }
  await writeFile(
    safeJoin(root, ROOST_SEED_MANIFEST_FILE, 'updated manifest'),
    snapshot.manifestBytes,
  )
  await writeFile(
    safeJoin(root, ROOST_SEED_OWNERSHIP_FILE, 'updated ownership marker'),
    `${JSON.stringify(expectedOwnershipMarker(snapshot), undefined, 2)}\n`,
  )
}

async function verifyUpdatedRoostHome(
  root: string,
  snapshot: SeedSnapshot,
  previousUserData: UserDataSnapshot,
): Promise<void> {
  await verifyExistingRoostHome(root, snapshot)
  const currentUserData = await snapshotUserData(root, snapshot.manifest.userOwnedDirectories)
  if (!sameUserData(previousUserData, currentUserData)) {
    throw new Error('Roost seed managed code update: user-owned data changed in the staged tree')
  }
}

async function updateRoostHome(
  root: string,
  snapshot: SeedSnapshot,
  previous: ExistingRoostHome,
): Promise<'updated'> {
  const parent = dirname(root)
  let stagePath: string | undefined
  let backupPath: string | undefined
  let journalCreated = false
  let backupMoved = false
  let committed = false
  try {
    stagePath = await mkdtemp(join(parent, updateStagePrefix(root)))
    backupPath = join(parent, `${updateBackupPrefix(root)}${randomUUID()}`)
    await writeFile(updateJournalPath(root), `${JSON.stringify({
      schemaVersion: 1,
      kind: 'roost-seed-update',
      root: basename(root),
      stage: basename(stagePath),
      backup: basename(backupPath),
    }, undefined, 2)}\n`, { flag: 'wx', mode: 0o600 })
    journalCreated = true

    await copyRoostHome(root, stagePath)
    await removeOldManagedCode(stagePath, previous.manifest)
    await writeUpdatedManagedCode(stagePath, snapshot)
    await verifyUpdatedRoostHome(stagePath, snapshot, previous.userData)

    const current = await loadExistingRoostHome(root)
    if (!sameExistingRoostHome(previous, current)) {
      throw new Error('ROOST_HOME changed while Roost seed update was in progress')
    }
    if (await lstatIfPresent(backupPath)) {
      throw new Error('Roost seed update: backup path already exists')
    }

    await rename(root, backupPath)
    backupMoved = true
    await rename(stagePath, root)
    stagePath = undefined
    committed = true
    await removeUpdateJournal(root)
    return 'updated'
  } catch (error) {
    if (!committed) {
      try {
        if (backupMoved && backupPath !== undefined) {
          if (await lstatIfPresent(root)) {
            throw new Error('Roost seed update rollback: ROOST_HOME was recreated concurrently')
          }
          await rename(backupPath, root)
          backupMoved = false
        }
        if (stagePath !== undefined) await removeUpdateStage(root, stagePath)
        if (journalCreated) await removeUpdateJournal(root)
      } catch (rollbackError) {
        throw new Error(
          'Roost seed update failed and the original ROOST_HOME could not be restored automatically',
          { cause: rollbackError },
        )
      }
    }
    throw error
  }
}

/**
 * Materialize the packaged seed or reuse an intact compatible Roost home.
 * @param seedDir - Read-only packaged Roost seed containing its digest manifest.
 * @param roostHome - Explicit ROOST_HOME; it must be absent, empty, or an intact managed copy.
 * @param options - Omitted options reuse only an exact manifest match; `allowManagedCodeUpdate` enables
 * same-version, same-commit updates. Verified kernel changes also require `allowManagedVersionUpdate`.
 * @returns The committed action and seed version.
 */
export async function materializeRoostSeed(
  seedDir: string,
  roostHome: string,
  options: RoostSeedMaterializationOptions = {},
): Promise<RoostSeedMaterialization> {
  if (!isAbsolute(seedDir) || !isAbsolute(roostHome)) {
    throw new Error('Roost seed: seedDir and roostHome must be absolute paths')
  }
  const source = resolve(seedDir)
  const target = resolve(roostHome)
  if (basename(target) === '') throw new Error('Roost seed: roostHome must not be a filesystem root')

  const sourceRelative = relative(source, target)
  const targetRelative = relative(target, source)
  if (sourceRelative === '' || targetRelative === ''
    || (!sourceRelative.startsWith('..') && !isAbsolute(sourceRelative))
    || (!targetRelative.startsWith('..') && !isAbsolute(targetRelative))) {
    throw new Error('Roost seed: seedDir and roostHome must not overlap')
  }

  const snapshot = await loadSeed(source)
  await assertNoLinksInPath(target, 'ROOST_HOME')
  await recoverRoostSeedUpdate(target)
  const targetInfo = await lstatIfPresent(target)
  if (targetInfo !== undefined && (targetInfo.isSymbolicLink() || !targetInfo.isDirectory())) {
    throw new Error('ROOST_HOME: target must be an absent or empty real directory')
  }
  if (targetInfo !== undefined && (await readdir(target)).length > 0) {
    if (options.allowManagedCodeUpdate !== true) {
      await verifyExistingRoostHome(target, snapshot)
      return { action: 'reused', version: snapshot.manifest.version }
    }
    const previous = await loadExistingRoostHome(target)
    if (previous.manifestSha256 === snapshot.manifestSha256) {
      return { action: 'reused', version: snapshot.manifest.version }
    }
    preflightManagedCodeUpdate(previous, snapshot, options.allowManagedVersionUpdate === true)
    await updateRoostHome(target, snapshot, previous)
    return { action: 'updated', version: snapshot.manifest.version }
  }

  await createRoostHome(target, snapshot)
  return { action: 'created', version: snapshot.manifest.version }
}
