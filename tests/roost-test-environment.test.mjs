import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import test from 'node:test'
import { createRoostTestEnvironment } from '../packaging/roost-test-environment.mjs'

function fixture(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'Roost 开发测试-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const qqDirectory = join(root, 'QQ')
  const dataRoot = join(root, 'QQ Test', 'profile')
  mkdirSync(join(qqDirectory, 'src'), { recursive: true })
  writeFileSync(join(qqDirectory, 'src', 'main.js'), 'throw new Error("must not be executed")\n')
  return { root, dataRoot, qqDirectory }
}

test('provides only the three development overrides without creating or mutating a profile', (t) => {
  const { dataRoot, qqDirectory } = fixture(t)
  const expected = {
    DSH_DESKTOP_PRODUCT: 'roost',
    ROOST_DESKTOP_SEED_DIR: qqDirectory,
    ROOST_DESKTOP_DATA_ROOT: dataRoot,
  }
  assert.deepEqual(createRoostTestEnvironment({ dataRoot, qqDirectory }), expected)
  assert.equal(existsSync(dataRoot), false)
  mkdirSync(dataRoot, { recursive: true })
  assert.deepEqual(createRoostTestEnvironment({ dataRoot, qqDirectory }), expected)
})

test('rejects relative, empty, malformed, root and non-directory paths', (t) => {
  const { dataRoot, qqDirectory } = fixture(t)
  const file = join(qqDirectory, 'src', 'main.js')
  const paths = [undefined, '', 'relative', 'C:relative', dataRoot + '\0', parse(dataRoot).root, file]
  if (process.platform === 'win32') paths.push('\\drive-relative', '\\\\server\\share\\test')
  for (const path of paths) {
    assert.throws(() => createRoostTestEnvironment({ dataRoot: path, qqDirectory }), /dataRoot/u)
    assert.throws(() => createRoostTestEnvironment({ dataRoot, qqDirectory: path }), /qqDirectory/u)
  }
})

test('keeps the profile separate from the source tree in both directions', (t) => {
  const { root, qqDirectory } = fixture(t)
  for (const dataRoot of [root, qqDirectory, join(qqDirectory, '..profile'), join(qqDirectory, 'src', 'data')]) {
    assert.throws(() => createRoostTestEnvironment({ dataRoot, qqDirectory }), /must not overlap/u)
  }
})

test('rejects reuse of the default desktop profile, including a subdirectory', (t) => {
  const { root, qqDirectory } = fixture(t)
  const previous = process.env.LOCALAPPDATA
  t.after(() => {
    if (previous === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = previous
  })
  process.env.LOCALAPPDATA = join(root, 'Local')
  const profile = join(process.env.LOCALAPPDATA, 'RoostDesktop')
  for (const dataRoot of [profile, join(profile, 'data')]) {
    assert.throws(() => createRoostTestEnvironment({ dataRoot, qqDirectory }), /default Roost Desktop profile/u)
  }
})

test('requires an existing QQ checkout containing a regular src/main.js file', (t) => {
  const { root, dataRoot } = fixture(t)
  const qqDirectory = join(root, 'incomplete')
  assert.throws(() => createRoostTestEnvironment({ dataRoot, qqDirectory }), /qqDirectory/u)
  mkdirSync(join(qqDirectory, 'src'), { recursive: true })
  assert.throws(() => createRoostTestEnvironment({ dataRoot, qqDirectory }), /main\.js/u)
  mkdirSync(join(qqDirectory, 'src', 'main.js'))
  assert.throws(() => createRoostTestEnvironment({ dataRoot, qqDirectory }), /regular file/u)
})

test('rejects links or Windows junctions at the root, in parents and at the source directory', (t) => {
  const { root, dataRoot, qqDirectory } = fixture(t)
  const alias = join(root, 'alias')
  const redirected = join(root, 'redirected')
  mkdirSync(redirected)
  symlinkSync(qqDirectory, alias, 'junction')
  symlinkSync(join(qqDirectory, 'src'), join(redirected, 'src'), 'junction')
  for (const path of [alias, join(alias, 'nested')]) {
    assert.throws(() => createRoostTestEnvironment({ dataRoot: path, qqDirectory }), /symbolic link/u)
    assert.throws(() => createRoostTestEnvironment({ dataRoot, qqDirectory: path }), /symbolic link/u)
  }
  assert.throws(() => createRoostTestEnvironment({ dataRoot, qqDirectory: redirected }), /symbolic link/u)
})
