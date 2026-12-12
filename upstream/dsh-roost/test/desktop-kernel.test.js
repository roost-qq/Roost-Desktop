import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { KERNEL, createKernelUpdater, prepareDesktopKernel, resolveKernelProxies, unpackKernel } from '../src/desktop-kernel.js'

const feed = 'https://raw.githubusercontent.com/roost-qq/Roost-Desktop/main/product/kernel.json'
const app = 'http://127.0.0.1:30123/'
const prefix = 'node_modules/dsh-roost/'
const build = KERNEL.build + 1
function release(number = build, extra = []) {
  const info = { ...KERNEL, build: number }
  const file = (path, value) => [path, Buffer.from(JSON.stringify(value)).toString('base64')]
  const files = [
    file(prefix + 'package.json', { name: 'dsh-roost', version: info.plugin }),
    file(prefix + 'src/host.js', 'host'), file(prefix + 'client/client.js', 'client'),
    file(prefix + 'cordis.patch.yml', 'patch'), file('roost-seed/src/main.js', 'service'),
    file('roost-seed/package.json', { name: 'qq-bot-roost', version: info.framework }),
    file('roost-seed/roost-seed-manifest.json', { component: { id: 'qq-bot-roost', version: info.framework } }),
    ...extra,
  ]
  const bytes = gzipSync(JSON.stringify({ ...info, files }))
  const meta = { ...info, tag: 'v1.2.3-beta.1', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  const url = 'https://github.com/roost-qq/Roost-Desktop/releases/download/' + meta.tag + '/roost-kernel-' + number + '.rku'
  return { bytes, meta, url }
}

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'desktop-kernel-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const home = join(dir, 'roost')
  const storage = join(dir, 'roost-kernel')
  await mkdir(home)
  await writeFile(join(home, 'sentinel'), 'original')
  const rig = {
    home, storage, calls: [], seeds: [], latest: release(),
    async materialize(seed, path, options) {
      assert.equal(path, home)
      assert.deepEqual(options, { allowManagedCodeUpdate: true, allowManagedVersionUpdate: true })
      assert.equal(await readFile(join(home, 'sentinel'), 'utf8'), 'original')
      rig.seeds.push(seed)
      if (seed !== 'bundled' && rig.failSeed) throw new Error('update failed')
    },
    async request(url, init) {
      rig.calls.push(url)
      if (url === app + 'roost/api/desktop/kernel') {
        assert.equal(init.redirect, 'error')
        assert.equal(init.headers.cookie, 'local-fixture')
        return Response.json(rig.report || rig.latest.meta)
      }
      assert.equal(init.redirect, 'manual')
      assert.equal(init.credentials, 'omit')
      if (rig.offline) throw new Error('offline')
      if (url === feed) return Response.json(rig.latest.meta)
      assert.equal(url, rig.latest.url)
      return rig.download ? rig.download() : new Response(rig.latest.bytes)
    },
    boot: protection => prepareDesktopKernel(home, 'bundled', rig.materialize, rig.request, protection),
  }
  rig.updater = createKernelUpdater(home, rig.request)
  return rig
}

test('Windows proxy rules stay scoped to GitHub, with bypasses and credentials excluded', async () => {
  const proxies = await resolveKernelProxies(async url => {
    const host = new URL(url).hostname
    if (host === 'raw.githubusercontent.com') return 'PROXY 127.0.0.1:9080; DIRECT'
    if (host === 'github.com') return 'DIRECT; PROXY 127.0.0.1:9020'
    if (host === 'release-assets.githubusercontent.com') return 'HTTPS example.test:8080'
    if (host === 'objects.githubusercontent.com') return 'PROXY user:secret@example.test:3333'
    throw new Error('unsupported route')
  })
  assert.deepEqual(JSON.parse(proxies), {
    'raw.githubusercontent.com': 'http://127.0.0.1:9080',
    'release-assets.githubusercontent.com': 'https://example.test:8080',
  })
})

test('periodic checks only fetch metadata, cache the answer and coalesce explicit downloads', async t => {
  const r = await fixture(t)
  const { install, status } = r.updater
  assert.equal((await status()).state, 'update')
  await status()
  assert.deepEqual(r.calls, [feed])
  await assert.rejects(install(KERNEL.build))
  const first = install(build)
  assert.equal(install(build), first)
  await assert.rejects(install(build + 1))
  await first
  assert.equal((await status()).state, 'pending')
  assert.equal(r.calls.filter(url => url !== feed).length, 1)
  assert.deepEqual(r.seeds, [])
})

test('the host rejects untrusted redirects, stale builds, incompatible formats and changed bytes', async t => {
  const r = await fixture(t)
  for (const location of ['https://example.org/asset', 'http://github.com/asset', 'https://x@github.com/file']) {
    r.download = () => new Response(null, { status: 302, headers: { location } })
    await assert.rejects(r.updater.install(build))
  }
  const bad = Buffer.from(r.latest.bytes)
  bad[0] ^= 1
  for (const value of [bad, Buffer.concat([bad, bad]), bad.subarray(1)]) {
    r.download = () => new Response(value)
    await assert.rejects(r.updater.install(build))
  }
  r.latest.meta.protocol++
  assert.equal((await r.updater.status(true)).state, 'unavailable')
  assert.deepEqual(await readdir(r.storage), [])
})

test('archive paths, case aliases, size, tag, build and component identities are validated', () => {
  const { bytes, meta } = release()
  assert.ok(unpackKernel(bytes, meta).has(prefix + 'src/host.js'))
  for (const name of ['../bad.js', 'roost-seed/../bad', 'roost-seed//bad', prefix + 'src/HOST.js',
    prefix + 'a\\b', prefix + 'LPT1.txt', prefix + 'z:bad', 'roost-seed/f.', 'roost-seed/./file']) {
    const value = release(build, [[name, 'YQ==']])
    assert.throws(() => unpackKernel(value.bytes, value.meta), name)
  }
  for (const part of [{ size: bytes.length - 1 }, { size: 100000000 }, { tag: '../v1' }, { build: build + 1 },
    { framework: '999.0.0' }, { plugin: '999.0.0' }, { sha256: '0'.repeat(64) }]) {
    assert.throws(() => unpackKernel(bytes, { ...meta, ...part }))
  }
})

test('offline first activation is deferred, a new feed invalidates a pending package', async t => {
  const r = await fixture(t)
  await r.updater.install(build)
  r.offline = true
  assert.deepEqual(await r.boot(), {})
  assert.equal((await r.updater.status()).state, 'pending')
  r.offline = false
  r.latest = release(build + 1)
  assert.deepEqual(await r.boot(), {})
  assert.equal((await r.updater.status(true)).rolledBack, true)
  assert.deepEqual(r.seeds, ['bundled', 'bundled'])
})

test('only a local host reporting the new build promotes a trial, a failed trial rolls back', async t => {
  const r = await fixture(t)
  await r.updater.install(build)
  const trial = await r.boot()
  await assert.rejects(trial.confirm('https://example.org/', 'local-fixture'))
  r.report = KERNEL
  await assert.rejects(trial.confirm(app, 'local-fixture'))
  await assert.rejects(access(join(r.storage, 'active.json')))
  assert.deepEqual(await r.boot(), {})
  assert.equal((await r.updater.status()).rolledBack, true)
  await r.updater.install(build)
  r.report = null
  await (await r.boot()).confirm(app, 'local-fixture')
  assert.equal((await r.updater.status()).rolledBack, false)
})

test('a crash during the next update preserves a confirmed kernel, including on offline restart', async t => {
  const r = await fixture(t)
  await r.updater.install(build)
  const first = await r.boot()
  await first.confirm(app, 'local-fixture')
  r.latest = release(build + 1)
  await r.updater.install(build + 1)
  const second = await r.boot()
  assert.notEqual(second.root, first.root)
  r.offline = true
  const calls = r.calls.length
  assert.deepEqual(await r.boot(), { root: first.root })
  assert.deepEqual(await r.boot(), { root: first.root })
  assert.equal(r.calls.length, calls)
  assert.equal(r.seeds.at(-1), join(first.root, 'roost-seed'))
})

test('modified cached runtime is isolated and a deliberate retry can reinstall the same release', async t => {
  const r = await fixture(t)
  await r.updater.install(build)
  const trial = await r.boot()
  await trial.confirm(app, 'local-fixture')
  await writeFile(join(trial.root, prefix, 'src/host.js'), 'changed')
  assert.deepEqual(await r.boot(), {})
  assert.ok((await readdir(r.storage)).some(name => name.startsWith('quarantine-')))
  await r.updater.install(build)
  const again = await r.boot()
  assert.equal(again.root, trial.root)
  await again.confirm(app, 'local-fixture')
  assert.equal((await r.updater.status()).rolledBack, false)
})

test('damaged pending file or failed seed activation keeps the bundled runtime', async t => {
  const r = await fixture(t)
  await r.updater.install(build)
  await writeFile(join(r.storage, r.latest.meta.sha256 + '.rku'), 'corrupt')
  assert.deepEqual(await r.boot(), {})
  await r.updater.install(build)
  r.failSeed = true
  assert.deepEqual(await r.boot(), {})
  assert.equal(r.seeds.at(-1), 'bundled')
})

test('protected offline receipt cannot be replaced by a plain locally edited descriptor', async t => {
  const r = await fixture(t)
  const protection = {
    encryptString: text => Buffer.from('test/' + text),
    decryptString: bytes => { assert.match(bytes.toString(), /^test\//); return bytes.toString().slice(5) },
  }
  await r.updater.install(build)
  const trial = await r.boot(protection)
  await trial.confirm(app, 'local-fixture')
  r.offline = true
  await writeFile(join(r.storage, 'pending.json'), JSON.stringify(r.latest.meta))
  assert.deepEqual(await r.boot(protection), { root: trial.root })
  await assert.rejects(access(join(r.storage, 'pending.json')))
  await writeFile(join(r.storage, 'active.json'), JSON.stringify(r.latest.meta))
  assert.deepEqual(await r.boot(protection), {})
})
