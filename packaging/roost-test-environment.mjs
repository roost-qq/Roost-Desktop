import { lstatSync, realpathSync } from 'node:fs'
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path'

function contains(parent, child) {
  const path = relative(parent, child)
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

function overlap(first, second) {
  return contains(first, second) || contains(second, first)
}

function checkedDirectory(value, name, allowMissing = false) {
  if (typeof value !== 'string' || value.trim() !== value || value.includes('\0') ||
      !isAbsolute(value) || (process.platform === 'win32' && !/^[a-z]:[\\/]/iu.test(value))) {
    throw new TypeError(name + ' must be an absolute local path')
  }
  const path = resolve(value)
  const { root } = parse(path)
  if (path === root) throw new Error(name + ' must not be a filesystem root')

  // Check each component before following it, including Windows directory junctions.
  const parts = path.slice(root.length).split(sep)
  let current = root
  for (const [index, part] of parts.entries()) {
    const next = join(current, part)
    const entry = lstatSync(next, { throwIfNoEntry: false })
    if (!entry && allowMissing) {
      // Electron creates the profile on launch. Validation itself never creates a directory.
      return join(realpathSync.native(current), ...parts.slice(index))
    }
    if (entry?.isSymbolicLink()) throw new Error(name + ' must not traverse a symbolic link or junction')
    if (!entry?.isDirectory()) throw new Error(name + ' must be a directory')
    current = next
  }
  return realpathSync.native(current)
}

/**
 * Build overrides for the unpackaged Electron development process only.
 * Callers supply a dedicated profile and a trusted QQ checkout. No code is loaded here.
 */
export function createRoostTestEnvironment({ dataRoot, qqDirectory }) {
  const data = checkedDirectory(dataRoot, 'dataRoot', true)
  const qq = checkedDirectory(qqDirectory, 'qqDirectory')
  if (overlap(data, qq)) throw new Error('dataRoot and qqDirectory must not overlap')
  const local = process.env.LOCALAPPDATA
  if (local && overlap(data, join(local, 'RoostDesktop'))) {
    throw new Error('dataRoot must be separate from the default Roost Desktop profile')
  }
  const source = checkedDirectory(join(qq, 'src'), 'qqDirectory/src')
  const entry = lstatSync(join(source, 'main.js'), { throwIfNoEntry: false })
  if (!entry?.isFile()) throw new Error('qqDirectory/src/main.js must be a regular file, excluding symbolic links')

  return {
    DSH_DESKTOP_PRODUCT: 'roost',
    ROOST_DESKTOP_SEED_DIR: qq,
    ROOST_DESKTOP_DATA_ROOT: data,
  }
}
