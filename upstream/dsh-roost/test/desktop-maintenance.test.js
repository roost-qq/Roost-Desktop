import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { desktopStorage, newer, newest, releaseService } from '../src/desktop-maintenance.js';
import { createMediaCache } from '../src/media-cache.js';
import { isAhead } from '../client/src/product/maintenance-panel.js';

function fixture(t) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'desktop-maintenance-')));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3 }));
  const dir = join(base, 'data'), workspace = join(base, 'workspace');
  for (const path of [dir, workspace]) mkdirSync(path);
  return { base, dir, workspace };
}

function put(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  return path;
}

const release = tag => ({ tag_name: tag, draft: false,
  assets: [{ state: 'uploaded', name: 'roost-desktop-' + tag.replace(/^v/, '') + '-win-x64-unsigned.exe' }] });

test('desktop update UI and host agree on numeric versions, channels and invalid tags', () => {
  const tags = ['v0.9.9', '0.10.0-alpha.9', 'v0.10.0-alpha.10', '0.10.0-beta.2', '0.10.0-beta.11',
    'v0.10.0-rc.1', '0.10.0', 'v0.10.1-alpha.1', '1.0.0'];
  for (const compare of [newer, isAhead]) {
    tags.forEach((a, i) => tags.forEach((b, j) => assert.equal(compare(a, b), i > j, a + ' vs ' + b)));
    assert.equal(compare('v1.2.3', '1.2.3'), false);
    for (const bad of [null, 10, {}, '2.0', 'v2.0.0/../example', '2.0.0?x=1', '2.0.0+dev', '2000000.0.0']) {
      assert.equal(compare(bad, '1.0.0'), false);
      assert.equal(compare('1.0.0', bad), false);
    }
  }
});

test('only published releases with their exact, fully uploaded desktop installer qualify', () => {
  const bad = [
    { ...release('8.0.0'), draft: true },
    { ...release('7.0.0'), assets: [] },
    { ...release('6.0.0'), assets: release('5.0.0').assets },
    { ...release('4.0.0'), assets: [{ ...release('4.0.0').assets[0], state: 'new' }] },
    { ...release('3.0.0'), assets: [{ name: 'roost-apk-3.0.0.apk', state: 'uploaded' }] },
    release('9.0.0#other'),
  ];
  assert.throws(() => newest(bad));
  assert.throws(() => newest({}));
  assert.equal(newest([release('v2.0.0-beta.12'), ...bad, release('2.0.0-beta.2')]), 'v2.0.0-beta.12');
});

test('release checks coalesce, cache across restart, back off failures, and respect opt-out', async t => {
  const { dir } = fixture(t);
  let now = 1000000, calls = 0, fail = false;
  const lookup = async () => {
    calls++;
    if (fail) throw new Error('private-error');
    return 'v1.0.0';
  };
  const create = () => releaseService(dir, lookup, () => now);
  let service = create();
  const both = await Promise.all([service.run('recent'), service.run('recent'), service.run('check')]);
  assert.equal(calls, 1);
  assert.deepEqual(both[1], both[0]);
  assert.deepEqual(both[0], { ok: true, automatic: true, checked: now, tag: 'v1.0.0', failed: false });
  service = create();
  now += 86400000 - 1;
  await service.run('recent');
  assert.equal(calls, 1);
  fail = true;
  now++;
  assert.equal((await service.run('recent')).failed, true);
  assert.equal(calls, 2);
  now += 3600000 - 1;
  await create().run('recent');
  assert.equal(calls, 2);
  fail = false;
  now++;
  assert.equal((await service.run('recent')).failed, false);
  assert.equal(calls, 3);
  await service.run('automatic', false);
  service = create();
  now += 86400001;
  assert.equal((await service.run('recent')).automatic, false);
  assert.equal(calls, 3);
  assert.equal((await service.run('check')).automatic, false);
  assert.equal(calls, 4);
  await assert.rejects(service.run('automatic', 'true'));
  assert.equal((await create().run('recent')).automatic, false);
  assert.doesNotMatch(readFileSync(join(dir, 'desktop', 'release-check.json'), 'utf8'), /private-error/);
});

test('bad cached tags cannot claim a current version or bypass opt-out and first-failure backoff', async t => {
  const { dir } = fixture(t);
  const file = join(dir, 'desktop', 'release-check.json');
  const seed = fields => put(file, JSON.stringify({ checked: 999, tag: 'bad/tag', ...fields }));
  let calls = 0;
  const create = () => releaseService(dir, async () => { calls++; return 'v1.2.3'; }, () => 1000);
  seed({ automatic: false });
  const disabled = await create().run('recent');
  assert.equal(disabled.checked, 0);
  assert.equal(disabled.automatic, false);
  seed({ failed: true });
  assert.equal((await create().run('recent')).failed, true);
  assert.equal(calls, 0);
  seed({});
  const fresh = await create().run('recent');
  assert.equal(calls, 1);
  assert.equal(fresh.tag, 'v1.2.3');
  assert.equal(fresh.checked, 1000);
});

test('release lookup uses the desktop repository, omits credentials, rejects oversized or invalid responses', async t => {
  const { dir } = fixture(t);
  const calls = [];
  let body = JSON.stringify([release('v1.2.3')]);
  const old = globalThis.fetch;
  t.after(() => { globalThis.fetch = old; });
  globalThis.fetch = async (url, options) => { calls.push({ url, options }); return new Response(body); };
  const service = releaseService(dir);
  assert.equal((await service.run('check')).tag, 'v1.2.3');
  const [{ url, options }] = calls;
  assert.equal(url, 'https://api.github.com/repos/roost-qq/Roost-Desktop/releases?per_page=30');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(new Headers(options.headers).has('authorization'), false);
  for (body of ['not-json', ' '.repeat(3000001) + JSON.stringify([release('9.9.9')])]) {
    const status = await service.run('check');
    assert.equal(status.failed, true);
    assert.equal(status.tag, 'v1.2.3');
  }
});

const avatar = 'a'.repeat(20) + '.jpg';
test('cache clear updates the live media index and preserves unrelated data, conversations and workspace files', async t => {
  const { dir, workspace } = fixture(t);
  const cache = join(dir, 'media-cache');
  const media = createMediaCache({ dir: cache });
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  assert.equal(media.put(['fid:local'], image), true);
  const removable = put(join(dir, 'avatars', avatar), 'img');
  const saved = [
    put(join(workspace, 'project', 'notes.txt'), 'notes'),
    put(join(dir, 'sessions.json'), '[]'), put(join(dir, 'journal.sqlite-wal'), 'wal'),
    put(join(dir, 'memory.json'), 'facts'), put(join(dir, 'avatars', 'custom.jpg'), 'my avatar'),
    put(join(cache, 'blobs', 'readme.txt'), 'unrelated'),
  ];
  const previous = saved.map(file => readFileSync(file, 'utf8'));
  let resets = 0;
  const storage = desktopStorage({ dir, workspace, media, avatars: { reset: () => resets++ } });
  const before = await storage.inspect();
  assert.equal(before.work, 5);
  assert.equal(before.chats, 5);
  assert.equal(before.partial, false);
  assert.equal(before.cache, image.length + 3);
  assert.equal(resets, 0);
  assert.equal(existsSync(removable), true);
  const after = await storage.clear();
  assert.equal(after.skipped, false);
  assert.equal(after.cache, 0);
  assert.equal(existsSync(join(cache, 'index.json')), true);
  assert.equal(resets, 1);
  assert.equal(media.stats().count, 0);
  assert.equal(createMediaCache({ dir: cache }).stats().count, 0);
  assert.equal(existsSync(removable), false);
  assert.deepEqual(saved.map(file => readFileSync(file, 'utf8')), previous);
});

test('storage never follows a linked data root, avatar directory, media directory or blob directory', async t => {
  const { dir, workspace, base } = fixture(t);
  const preserved = put(join(workspace, avatar), 'original');
  const link = path => symlinkSync(workspace, path, process.platform === 'win32' ? 'junction' : 'dir');
  const root = join(base, 'linked-root');
  link(root);
  link(join(dir, 'avatars'));
  const cache = join(dir, 'media-cache');
  link(cache);
  let writes = 0;
  const options = { dir, workspace, avatars: { reset: () => writes++ }, media: { clear: () => writes++ } };
  await assert.rejects(desktopStorage({ ...options, dir: root }).clear(), /data location/);
  const storage = desktopStorage(options);
  assert.equal((await storage.inspect()).cache, 0);
  assert.equal((await storage.clear()).skipped, true);
  rmSync(cache);
  mkdirSync(cache);
  link(join(cache, 'blobs'));
  assert.equal((await storage.clear()).skipped, true);
  assert.equal(writes, 0);
  assert.equal(readFileSync(preserved, 'utf8'), 'original');
});

test('an isolated hard-linked avatar is explicitly reported as skipped', async t => {
  const { dir, workspace } = fixture(t);
  const original = put(join(workspace, 'original'), 'preserved');
  const photos = join(dir, 'avatars');
  mkdirSync(photos);
  linkSync(original, join(photos, avatar));
  const storage = desktopStorage({ dir, workspace, media: { clear() {} }, avatars: { reset() {} } });
  assert.equal((await storage.clear()).skipped, true);
  assert.equal(statSync(original).nlink, 2);
  assert.equal(readFileSync(original, 'utf8'), 'preserved');
});

test('hard-linked avatar and media index cannot remove or overwrite a workspace file', async t => {
  const { dir, workspace } = fixture(t);
  const original = put(join(workspace, 'important.txt'), 'preserved');
  const cache = join(dir, 'media-cache');
  const photos = join(dir, 'avatars');
  mkdirSync(photos);
  mkdirSync(cache);
  linkSync(original, join(photos, avatar));
  linkSync(original, join(cache, 'index.json'));
  let writes = 0;
  const storage = desktopStorage({ dir, workspace, media: { clear: () => writes++ }, avatars: { reset() {} } });
  assert.equal((await storage.clear()).skipped, true);
  assert.equal(writes, 0);
  assert.equal(statSync(original).nlink, 3);
  assert.equal(readFileSync(original, 'utf8'), 'preserved');
});
