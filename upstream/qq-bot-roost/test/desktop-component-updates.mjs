import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createDesktopUpdateReader, pluginUpdateSummary } from '../src/web/component-updates.js';
import { checkBeta } from '../src/updater.js';

function fixture(options = {}) {
  const calls = [];
  let now = 1_000;
  const reader = createDesktopUpdateReader({
    currentVersion: () => '1.2.5',
    readRelease: async () => { calls.push('release'); return 'v1.2.10'; },
    listPlugins: () => [{ id: 'demo', name: '消息提醒', version: '1.1.0' }],
    fetchIndex: async (source, opts) => {
      calls.push(['market', source, opts]);
      return { plugins: [{ id: 'demo', version: '1.2.0' }] };
    },
    config: { plugins: { marketUrl: 'https://market.example.invalid/index.json' } },
    now: () => now,
    ...options,
  });
  return { reader, calls, advance: ms => { now += ms; } };
}

test('compares the Roost core separately from Desktop, deduplicates checks and honours forced refresh', async () => {
  const { reader, calls, advance } = fixture();
  const [a, b] = await Promise.all([reader(), reader()]);
  assert.deepEqual(a, b);
  assert.deepEqual(a.framework, {
    current: '1.2.5', latest: '1.2.10', state: 'update', checkedAt: 1_000, disabled: false,
  });
  assert.equal(a.plugins.state, 'update');
  assert.deepEqual(a.plugins.updates, [{ id: 'demo', name: '消息提醒', current: '1.1.0', latest: '1.2.0' }]);
  await reader();
  assert.deepEqual(calls, ['release', ['market', 'https://market.example.invalid/index.json', {}]]);
  await reader({ force: true });
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[3][2], { maxAge: 0 });
  advance(60 * 60_000);
  await reader();
  assert.equal(calls.length, 6);
});

test('release comparisons use pre-release precedence, build metadata and strict validity', async () => {
  for (const [current, latest, state] of [
    ['1.2.5', '1.2.5', 'current'], ['1.2.5+build.4', '1.2.5+build.5', 'current'],
    ['1.2.5-beta.2', '1.2.5-beta.10', 'update'], ['1.2.5', '1.2.5-beta.9', 'ahead'],
    ['1.10.0', '1.9.9', 'ahead'], ['1.2.5-local', '1.2.5', 'unavailable'],
    ['1.2.5', '1.2.5oops', 'unavailable'], ['1.2.5', '01.2.6', 'unavailable'],
    ['0.0.0', '1.2.5', 'unavailable'], ['1.2.5', '', 'unavailable'],
  ]) {
    const { reader } = fixture({ currentVersion: () => current, readRelease: async () => latest });
    assert.equal((await reader()).framework.state, state, current + ' vs ' + latest);
  }
});

test('matches only installed plugins, includes disabled copies, excludes DSH extensions and reports gaps', () => {
  const plugins = [
    { id: 'older', version: '1.2.10' }, { id: 'newer', version: '1.2.1' },
    { id: 'same', version: '1.0.1' }, { id: 'addon', version: '3.0.0', kind: 'dsh-extension' },
    { id: 'missing', version: '9.0.0' },
  ];
  const installed = [
    { id: 'older', version: '1.2.2', enabled: false },
    { id: 'older', version: '' }, { id: 'newer', version: '1.2.3' },
    { id: 'same', version: '1.0.1' }, { id: 'private', version: '1.0.2' },
    { id: 'addon', version: '1.0.1', kind: 'dsh-extension' },
  ];
  const result = pluginUpdateSummary(installed, { plugins });
  assert.deepEqual(result, {
    state: 'update', installed: 4, compared: 3, unknown: 1,
    updates: [{ id: 'older', name: 'older', current: '1.2.2', latest: '1.2.10' }],
  });
  assert.equal(pluginUpdateSummary(installed.slice(2, 4), { plugins }).state, 'current');
  assert.equal(pluginUpdateSummary(installed.slice(2), { plugins }).state, 'partial');
  assert.equal(pluginUpdateSummary(installed, { plugins, stale: true }).state, 'unavailable');
  assert.equal(pluginUpdateSummary(installed, { plugins: [] }).state, 'unavailable');
  assert.equal(pluginUpdateSummary([installed[0]], { plugins: [...plugins, plugins[0]] }).state, 'unavailable');
  assert.equal(pluginUpdateSummary([installed[1]], { plugins }).state, 'unavailable');
  assert.equal(pluginUpdateSummary([], null).state, 'empty');
});

test('offline, cached-only, unavailable and disabled checks never claim current or leak errors', async () => {
  let attempts = 0;
  const { reader, advance } = fixture({
    readRelease: async () => {
      if (!attempts++) throw new Error('fixture-sensitive-url');
      return '1.2.5';
    },
    fetchIndex: async () => ({ stale: true, plugins: [{ id: 'demo', version: '1.2.3' }] }),
  });
  const first = await reader();
  assert.equal(first.framework.state, 'unavailable');
  assert.equal(first.plugins.state, 'unavailable');
  assert.doesNotMatch(JSON.stringify(first), /fixture-sensitive-url/);
  await reader();
  assert.equal(attempts, 1);
  advance(60_001);
  assert.equal((await reader()).framework.state, 'current');
  const disabled = fixture({ config: { update: { autoCheck: false } }, listPlugins: () => [] });
  assert.equal((await disabled.reader()).framework.disabled, true);
  assert.deepEqual(disabled.calls, []);
  assert.equal((await disabled.reader({ force: true })).framework.state, 'update');
  assert.deepEqual(disabled.calls, ['release']);
});

test('a slow market is bounded, does not repeat requests and cannot hide a framework update', async () => {
  let finish;
  const index = new Promise(resolve => { finish = resolve; });
  let calls = 0;
  const { reader } = fixture({ timeoutMs: 10, fetchIndex: () => { calls++; return index; } });
  const result = await reader();
  assert.equal(result.framework.state, 'update');
  assert.equal(result.plugins.state, 'unavailable');
  const retry = reader({ force: true });
  finish({ plugins: [{ id: 'demo', version: '1.0.0' }] });
  assert.equal((await retry).plugins.state, 'current');
  assert.equal(calls, 1);
});

test('the beta notification only reads official version metadata', async () => {
  const urls = [];
  const result = await checkBeta('1.2.5', {
    mirrorId: 'github', versionsOnly: true, fetchText: async url => {
      urls.push(url);
      return { ok: true, json: async () => ({ version: '1.2.6-beta.2' }) };
    },
  });
  assert.equal(result.latest, '1.2.6-beta.2');
  assert.deepEqual(urls, ['https://raw.githubusercontent.com/roost-qq/qq-bot-roost/beta/package.json']);
});

test('managed panel exposes only read-only versions on its authenticated loopback route', async () => {
  // The real panel writes a port lease next to its code. Keep the entire
  // fixture separate from the working tree, including all config and logs.
  const root = await mkdtemp(join(tmpdir(), 'roost-version-panel-'));
  const original = { home: process.env.ROOST_HOME, managed: process.env.ROOST_DESKTOP_MANAGED, fetch };
  const key = randomBytes(32).toString('hex');
  const requests = [];
  let panel;
  try {
    await cp(join(import.meta.dirname, '../src'), join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module', version: '1.2.5' }));
    process.env.ROOST_HOME = root;
    process.env.ROOST_DESKTOP_MANAGED = '1';
    const load = file => import(pathToFileURL(join(root, 'src', file)).href);
    const { startWebServer } = await load('web/server.js');
    const { configureProxy } = await load('proxy.js');
    const { configureMirror } = await load('mirror.js');
    const globalCfg = {
      webui: { enabled: true, host: '127.0.0.1', port: 45000 + Math.floor(Math.random() * 4000), accessKey: key },
      network: { proxy: 'off', mirror: 'github' },
    };
    configureProxy(globalCfg);
    configureMirror(globalCfg);
    let noRelease = false;
    globalThis.fetch = async (url, options = {}) => {
      const value = new URL(url);
      requests.push({ url: value.origin + value.pathname, options });
      if (value.pathname === '/roost-qq/qq-bot-roost/releases/latest') {
        if (noRelease) return new Response(null, { status: 404 });
        return new Response(null, { status: 302, headers: {
          location: 'https://github.com/roost-qq/qq-bot-roost/releases/tag/v1.2.6',
        } });
      }
      if (value.pathname === '/roost-qq/qq-bot-roost-plugins/main/index.json') {
        return Response.json({ plugins: [{ id: 'sample', version: '1.0.1' }] });
      }
      throw new Error('Unexpected remote operation in version-only check');
    };
    const plugins = { list: () => [{ id: 'sample', version: '1.0.0', enabled: false }] };
    panel = await startWebServer({ globalCfg, runtimes: [{ id: 'fixture', cfg: {}, plugins }] });
    assert.ok(panel);
    const endpoint = 'http://127.0.0.1:' + panel.port + '/api/desktop/component-updates';
    const headers = { 'x-access-key': key };
    const response = await original.fetch(endpoint, { headers, signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.framework.state, 'update');
    assert.equal(data.framework.latest, '1.2.6');
    assert.equal(data.plugins.updates[0].id, 'sample');
    assert.equal(JSON.stringify(data).includes(key), false);
    assert.deepEqual(requests.map(row => row.url).sort(), [
      'https://github.com/roost-qq/qq-bot-roost/releases/latest',
      'https://raw.githubusercontent.com/roost-qq/qq-bot-roost-plugins/main/index.json',
    ]);
    for (const request of requests) {
      assert.equal(request.options.method ?? 'GET', 'GET');
      assert.equal(JSON.stringify(request.options).includes(key), false);
      assert.equal(request.options.body, undefined);
    }
    noRelease = true;
    const stale = await original.fetch(endpoint + '?force=1', { headers, signal: AbortSignal.timeout(5000) });
    assert.equal((await stale.json()).framework.state, 'unavailable');
  } finally {
    panel?.close();
    globalThis.fetch = original.fetch;
    if (original.home === undefined) delete process.env.ROOST_HOME;
    else process.env.ROOST_HOME = original.home;
    if (original.managed === undefined) delete process.env.ROOST_DESKTOP_MANAGED;
    else process.env.ROOST_DESKTOP_MANAGED = original.managed;
    await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
