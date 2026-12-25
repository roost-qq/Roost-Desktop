import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDesktopResume } from '../src/desktop-resume.js';
import { configuredBot } from '../src/memory-link.js';

const online = { id: 'main', enabled: true, appId: '123456789', state: 'online', online: true };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'roost-desktop-resume-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const user = join(dir, 'services', 'roost');
  const bots = join(user, 'config', 'bots');
  const dataDir = join(dir, 'dsh-roost');
  const file = join(dataDir, 'desktop', 'qq-resume.json');
  mkdirSync(bots, { recursive: true });
  mkdirSync(dataDir);
  const originals = [
    [join(bots, 'main.json'), { id: online.id, appId: online.appId, enabled: true, appSecret: 'fixture-only' }],
    [join(bots, 'disabled.json'), { appId: '555555', enabled: false }],
    [join(dataDir, 'config.json'), { roostHost: { autoStart: false, token: 'dummy-token' } }],
  ].map(([path, value]) => [path, JSON.stringify(value)]);
  for (const [path, text] of originals) writeFileSync(path, text);
  const state = {
    generation: 1, id: configuredBot(user), paired: true, calls: [], logs: [],
    respond: () => ({ bots: [online, { ...online, id: 'extra', enabled: false }] }),
  };
  assert.equal(state.id, online.appId);
  const create = () => createDesktopResume({
    dataDir,
    botOf: () => state.id,
    paired: () => state.paired,
    setup: {
      desktopChildGeneration: () => state.generation,
      api(path, options) {
        state.calls.push([path, options.method || 'GET']);
        return state.respond(options.signal);
      },
    },
    log: msg => state.logs.push(msg),
  });
  const unchanged = () => {
    for (const [path, text] of originals) assert.equal(readFileSync(path, 'utf8'), text);
    assert.deepEqual(readdirSync(bots).sort(), ['disabled.json', 'main.json']);
    if (existsSync(file)) assert.doesNotMatch(readFileSync(file, 'utf8'), /123456789|fixture-only|dummy-token/);
    for (const call of state.calls) assert.deepEqual(call, ['/api/bots', 'GET']);
  };
  return { create, state, unchanged, file, dataDir };
}

test('a paired profile without history stays stopped, then resumes its online account exactly once', async t => {
  const { create, state, unchanged, file } = fixture(t);
  assert.equal(create().consume(false), false);
  assert.equal(existsSync(file), false);
  await create().remember();
  assert.equal(state.calls.length, 1);
  unchanged();
  assert.equal(create().consume(false), true);
  assert.equal(create().consume(true), false, 'a crash after consumption must not reclaim the bot');
  assert.equal(state.calls.length, 1);
  unchanged();
});

test('legacy autoStart applies once to a paired, configured profile with no receipt', t => {
  for (const key of ['ok', 'unpaired', 'unconfigured']) {
    const { create, state, unchanged } = fixture(t);
    if (key === 'unpaired') state.paired = false;
    if (key === 'unconfigured') state.id = '';
    assert.equal(create().consume(true), key === 'ok', key);
    assert.equal(create().consume(true), false);
    unchanged();
  }
});

test('manual stop, unpair and missing account clear previous online evidence without querying a stale child', async t => {
  for (const patch of [{ generation: null }, { id: '' }, { paired: false }]) {
    const { create, state, unchanged } = fixture(t);
    await create().remember();
    Object.assign(state, patch);
    await create().remember();
    assert.equal(state.calls.length, 1);
    Object.assign(state, { generation: 2, id: online.appId, paired: true });
    assert.equal(create().consume(true), false);
    unchanged();
  }
});

test('takeover, ambiguous bots, quota waits, retries and unconfirmed statuses never recover a login', async t => {
  const { create, state, unchanged } = fixture(t);
  for (const bots of [
    [], [online, { ...online, id: 'second' }], [{ ...online, enabled: false }],
    [{ ...online, takenOver: true }], [{ ...online, online: false }],
    [{ ...online, retrying: true }], [{ ...online, quotaWaiting: true }],
    [{ ...online, state: 'starting' }], [{ ...online, appId: '222222' }],
    [{ ...online, online: 'true' }], undefined,
  ]) {
    state.respond = () => ({ bots });
    await create().remember();
    assert.equal(create().consume(true), false, JSON.stringify(bots));
  }
  unchanged();
});

test('shutdown ignores an in-flight snapshot if the child, pairing or configured account changes', async t => {
  for (const patch of [{ generation: 2 }, { id: '333333' }, { paired: false }]) {
    const { create, state, unchanged } = fixture(t);
    state.respond = async () => {
      await Promise.resolve();
      Object.assign(state, patch);
      return { bots: [online] };
    };
    await create().remember();
    Object.assign(state, { generation: 1, id: online.appId, paired: true });
    assert.equal(create().consume(true), false);
    unchanged();
  }
});

test('a receipt cannot be kept for reuse after unpairing or switching accounts', async t => {
  for (const patch of [{ paired: false }, { id: '999999' }, { id: '' }]) {
    const { create, state, unchanged } = fixture(t);
    await create().remember();
    Object.assign(state, patch);
    assert.equal(create().consume(true), false);
    Object.assign(state, { paired: true, id: online.appId });
    assert.equal(create().consume(true), false);
    unchanged();
  }
});

test('failed reads and unresponsive IPC never resurrect stale online evidence', { timeout: 5000 }, async t => {
  const { create, state, unchanged } = fixture(t);
  for (const respond of [async () => { throw new Error('IPC closed'); }, () => new Promise(() => {})]) {
    state.respond = () => ({ bots: [online] });
    await create().remember();
    state.respond = respond;
    await create().remember();
    assert.equal(create().consume(true), false);
  }
  unchanged();
});

test('invalid JSON and unsupported receipt versions fail closed even when legacy autoStart is enabled', t => {
  const { create, file, dataDir, unchanged } = fixture(t);
  mkdirSync(join(dataDir, 'desktop'));
  for (const text of ['{', 'null', '{}', '{"version":2,"account":"unknown"}']) {
    writeFileSync(file, text);
    assert.equal(create().consume(true), false);
  }
  unchanged();
});

test('cannot log in when the one-time receipt cannot be cleared', async t => {
  const { create, state, dataDir, unchanged } = fixture(t);
  writeFileSync(join(dataDir, 'desktop'), 'not a directory');
  await create().remember();
  assert.ok(state.logs.length > 0);
  assert.equal(create().consume(true), false);
  unchanged();
});
