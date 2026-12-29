/** Fixed identity and build constraints for the explicitly selected Roost Desktop product. */

import { createHash } from 'node:crypto'
import { lstat, opendir, readFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

const PRODUCT_ENV = /^(?:DSH_DESKTOP_(?:APP_ID|AUTO_UPDATE_ENV|MANDATORY_UPDATE_.*|NPM_REGISTRY|PRODUCT|TARGET_(?:ARCH|PLATFORM)|UNSIGNED|UPDATE_CHANNEL|WINDOWS_.*|MACOS_.*)|DSH_PACKAGING_(?:CONFIG_DIR|PRESET)|APPLE_.*|(?:WIN_)?CSC_.*|DOWNLOAD_(?:TEST|PROD)_.*|PACKAGE_TEST_RELEASE_ID)$/iu
const SEED_MANIFEST = 'roost-seed-manifest.json'
const SEED_VERSION = '1.2.8'
const REQUIRED_SEED_FILES = ['package.json', 'LICENSE', 'src/main.js', 'web/index.html']

/**
 * Identity packaged in Roost Desktop and consumed by the desktop host.
 * The product release is independent of the upstream DSH source version.
 */
export const ROOST_DESKTOP_PRODUCT = Object.freeze({
  product: 'roost',
  appId: 'com.roost.desktop',
  productName: 'Roost Desktop',
  productRelease: '0.4.0-beta.10',
  updateMode: 'manual',
})

/** Runtime metadata contract consumed by the Roost Desktop main process. */
export const ROOST_DESKTOP_METADATA = Object.freeze({
  productRelease: ROOST_DESKTOP_PRODUCT.productRelease,
  updateMode: ROOST_DESKTOP_PRODUCT.updateMode,
})

/**
 * Select Roost Desktop only when its product marker is explicit.
 * @param {NodeJS.ProcessEnv} environment Packaging or packaged-application environment.
 * @returns {typeof ROOST_DESKTOP_PRODUCT | undefined} The fixed Roost identity, or undefined for non-Roost builds.
 */
export function resolveRoostDesktopProduct(environment) {
  const selected = environment.DSH_DESKTOP_PRODUCT
  if (selected === undefined) return undefined
  if (selected !== ROOST_DESKTOP_PRODUCT.product) {
    throw new Error('desktop package: DSH_DESKTOP_PRODUCT must be roost when set')
  }
  return ROOST_DESKTOP_PRODUCT
}

/**
 * Reject Roost packaging outside its fixed Windows x64 unsigned mode.
 * @param {NodeJS.ProcessEnv} environment Packaging environment.
 * @param {{ platform: NodeJS.Platform, arch: string }} target Requested build target.
 * @param {{ unsigned: boolean }} options Requested signing mode.
 * @returns {typeof ROOST_DESKTOP_PRODUCT | undefined} The fixed Roost identity when explicitly selected.
 */
export function validateRoostDesktopProduct(environment, target, options) {
  const product = resolveRoostDesktopProduct(environment)
  if (product === undefined) return undefined
  if (target.platform !== 'win32' || target.arch !== 'x64' || !options.unsigned) {
    throw new Error('desktop package: Roost Desktop requires win32 x64 unsigned packaging')
  }
  return product
}

/**
 * Create an isolated Roost packaging environment without reading release dotenv files.
 * Release, signing, policy, and update fields from the parent environment are discarded.
 * @param {NodeJS.ProcessEnv} environment Parent environment retained for build tools and networking.
 * @returns {NodeJS.ProcessEnv} Environment containing the fixed Roost identity and unsigned mode.
 */
export function roostDesktopBuildEnvironment(environment) {
  return {
    ...Object.fromEntries(Object.entries(environment).filter(([name]) => !PRODUCT_ENV.test(name))),
    DSH_DESKTOP_PRODUCT: ROOST_DESKTOP_PRODUCT.product,
    DSH_DESKTOP_APP_ID: ROOST_DESKTOP_PRODUCT.appId,
    DSH_DESKTOP_UNSIGNED: '1',
  }
}

/**
 * Resolve the explicit absolute seed source passed to a Roost build.
 * @param {NodeJS.ProcessEnv} environment Packaging environment.
 * @returns {string} Absolute seed directory waiting for the beforePack inventory check.
 */
export function resolveRoostDesktopSeedDirectory(environment) {
  const value = environment.ROOST_DESKTOP_SEED_DIR
  if (typeof value !== 'string' || !isAbsolute(value)) {
    throw new Error('desktop package: ROOST_DESKTOP_SEED_DIR must be an absolute directory')
  }
  return resolve(value)
}

function seedPath(root, value) {
  if (typeof value !== 'string' || value === '' || value.includes('\\') || isAbsolute(value)
    || value.split('/').some(part => part === '' || part === '.' || part === '..')) {
    throw new Error(`desktop package: Roost seed manifest path ${JSON.stringify(value)} is invalid`)
  }
  return join(root, ...value.split('/'))
}

async function listSeedFiles(root) {
  const files = []
  const visit = async (directory, prefix) => {
    const entries = await opendir(directory)
    for await (const entry of entries) {
      const path = join(directory, entry.name)
      const name = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.isSymbolicLink()) throw new Error(`desktop package: Roost seed contains a symbolic link: ${name}`)
      if (entry.isDirectory()) await visit(path, name)
      else if (entry.isFile()) files.push(name)
      else throw new Error(`desktop package: Roost seed contains a non-file entry: ${name}`)
    }
  }
  await visit(root, '')
  return files.sort()
}

/**
 * Validate the seed resource independently from the dsh runtime before electron-builder packs it.
 * The manifest must describe every seed file and each declared size and SHA-256 must match.
 * @param {string} directory Absolute seed source directory.
 * @returns {Promise<{ fileCount: number, version: string }>} Validated managed file count and seed version.
 */
export async function validateRoostDesktopSeedDirectory(directory) {
  const root = resolve(directory)
  const rootStat = await lstat(root).catch(() => undefined)
  if (rootStat === undefined || !rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error(`desktop package: Roost seed directory is missing or not a directory: ${root}`)
  }
  let manifest
  try {
    manifest = JSON.parse(await readFile(join(root, SEED_MANIFEST), 'utf8'))
  } catch {
    throw new Error(`desktop package: Roost seed requires readable ${SEED_MANIFEST}`)
  }
  if (manifest?.schemaVersion !== 1 || manifest.kind !== 'roost-seed'
    || manifest.component?.version !== SEED_VERSION || manifest.seedMetadata?.path !== SEED_MANIFEST) {
    throw new Error(`desktop package: Roost seed manifest must identify schema 1, kind roost-seed, version ${SEED_VERSION}`)
  }
  const managed = manifest.ownership?.managed?.files
  if (!Array.isArray(managed) || managed.length === 0) {
    throw new Error('desktop package: Roost seed manifest must declare managed files')
  }
  const declared = new Map()
  for (const entry of managed) {
    if (typeof entry?.path !== 'string' || typeof entry.size !== 'number' || !Number.isSafeInteger(entry.size)
      || entry.size < 0 || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(entry.sha256)) {
      throw new Error('desktop package: Roost seed manifest contains an invalid file entry')
    }
    const path = seedPath(root, entry.path)
    if (declared.has(entry.path)) throw new Error(`desktop package: Roost seed manifest repeats ${entry.path}`)
    declared.set(entry.path, { ...entry, path })
  }
  const missing = REQUIRED_SEED_FILES.filter(path => !declared.has(path))
  if (missing.length !== 0) {
    throw new Error(`desktop package: Roost seed manifest is missing required files: ${missing.join(', ')}`)
  }
  const actual = await listSeedFiles(root)
  const expected = [SEED_MANIFEST, ...declared.keys()].sort()
  if (actual.length !== expected.length || actual.some((path, index) => path !== expected[index])) {
    throw new Error('desktop package: Roost seed files do not match the manifest inventory')
  }
  for (const [name, entry] of declared) {
    const contents = await readFile(entry.path)
    const digest = createHash('sha256').update(contents).digest('hex')
    if (contents.byteLength !== entry.size || digest !== entry.sha256) {
      const actualPath = relative(root, entry.path).split(sep).join('/')
      throw new Error(`desktop package: Roost seed file ${actualPath === name ? name : actualPath} does not match the manifest`)
    }
  }
  return { fileCount: managed.length, version: SEED_VERSION }
}
