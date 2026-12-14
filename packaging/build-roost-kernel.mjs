/** Build a shell-independent update from the same locked sources as the installer. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { prepareRoostSeed } from './prepare-roost-seed.mjs'
import { KERNEL, unpackKernel } from '../upstream/dsh-roost/src/desktop-kernel.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const plugin = join(root, 'upstream/dsh-roost')
const staging = join(root, 'staging')
const { values } = parseArgs({ options: {
  manifest: { type: 'string' }, tag: { type: 'string' }, seed: { type: 'string' }, output: { type: 'string' },
} })
const tag = values.tag ?? 'v' + JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version
const output = resolve(values.output ?? join(staging, 'kernel'))
const sourceLock = join(root, 'product/source-lock.json')
const lock = JSON.parse(await readFile(sourceLock, 'utf8'))
assert.equal(lock.components.find(entry => entry.id === 'dsh-roost').version, KERNEL.plugin)
assert.equal(lock.components.find(entry => entry.id === 'qq-bot-roost').version, KERNEL.framework)
execFileSync(process.execPath, ['scripts/build-client.mjs', '--check'], { cwd: plugin, stdio: 'inherit' })

// Only include deployable plugin files. Reject unexpected files within
// runtime directories, links, and anything absent from the Git index.
const index = new Set(execFileSync('git', ['ls-files', '-z'], { cwd: plugin, encoding: 'utf8' }).split('\0'))
async function collect(base, name = '', files = new Map()) {
  const path = join(base, name)
  const stat = await lstat(path)
  assert.ok(!stat.isSymbolicLink(), 'Refusing symbolic link ' + path)
  if (stat.isDirectory()) {
    for (const item of (await readdir(path)).sort()) {
      await collect(base, name ? name + '/' + item : item, files)
    }
  } else {
    assert.ok(stat.isFile() && stat.nlink === 1, 'Expected regular file ' + path)
    if (base === plugin) {
      assert.ok(index.has(name), 'Stage the reviewed runtime source before packaging ' + name)
      assert.ok(!name.startsWith('src/') || /\.m?js$/.test(name), 'Unexpected source ' + name)
    }
    files.set(name, await readFile(path))
  }
  return files
}

const files = new Map()
for (const name of ['package.json', 'src', 'cordis.patch.yml', 'client/client.js', 'personas',
  'scripts/backup.mjs', 'docs/API.md', 'docs/extension.d.ts', 'docs/写一个扩展.md',
  'examples', 'LICENSE', 'THIRD-PARTY-NOTICES.md']) {
  for (const part of name.split('/').slice(0, -1)) {
    assert.ok(!(await lstat(join(plugin, part))).isSymbolicLink())
  }
  for (const [path, bytes] of await collect(plugin, name)) files.set('node_modules/dsh-roost/' + path, bytes)
}

await mkdir(staging, { recursive: true })
const scratch = await mkdtemp(join(staging, 'build-kernel-'))
try {
  const { destination } = await prepareRoostSeed({
    source: join(root, 'upstream/qq-bot-roost'), destination: join(scratch, 'seed'), sourceLock,
  })
  const seed = await collect(destination)
  if (values.seed) {
    const installed = await collect(resolve(values.seed))
    assert.equal(installed.size, seed.size, 'Installer and source seed file counts differ')
    for (const [name, bytes] of seed) {
      assert.ok(installed.get(name)?.equals(bytes), 'Installer seed differs from locked source ' + name)
    }
  }
  for (const [path, bytes] of seed) files.set('roost-seed/' + path, bytes)
} finally {
  await rm(scratch, { recursive: true, force: true })
}

const entries = [...files.keys()].sort().map(name => [name, files.get(name).toString('base64')])
const payload = gzipSync(Buffer.from(JSON.stringify({ ...KERNEL, files: entries })), { level: 9 })
const meta = { ...KERNEL, tag, size: payload.length, sha256: createHash('sha256').update(payload).digest('hex') }
const verified = unpackKernel(payload, meta)
assert.equal(verified.size, files.size + 1)
for (const [name, bytes] of files) assert.ok(verified.get(name).equals(bytes), name)
await mkdir(output, { recursive: true })
const asset = join(output, 'roost-kernel-' + meta.build + '.rku')
await writeFile(asset, payload)
await writeFile(values.manifest ? resolve(values.manifest) : join(root, 'product/kernel.json'), JSON.stringify(meta, null, 2) + '\n')
console.log(JSON.stringify({ asset, ...meta, files: entries.length }, null, 2))
