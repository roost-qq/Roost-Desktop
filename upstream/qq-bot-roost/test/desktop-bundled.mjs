import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('desktop keeps plugins, lease and identity in the profile, and has no standalone updater', async t => {
  const home = await mkdtemp(join(tmpdir(), 'roost-桌面 测试-'));
  const oldHome = process.env.ROOST_HOME;
  const oldManaged = process.env.ROOST_DESKTOP_MANAGED;
  t.after(async () => {
    if (oldHome === undefined) delete process.env.ROOST_HOME;
    else process.env.ROOST_HOME = oldHome;
    if (oldManaged === undefined) delete process.env.ROOST_DESKTOP_MANAGED;
    else process.env.ROOST_DESKTOP_MANAGED = oldManaged;
    await rm(home, { recursive: true, force: true });
  });
  process.env.ROOST_HOME = home;
  process.env.ROOST_DESKTOP_MANAGED = '1';
  const { DIRS, PATHS, ROOT, INSTANCE_ROOT, ensureDirs, pluginDir } = await import('../src/paths.js');
  const { Services } = await import('../src/services/index.js');
  const { startWebServer, healthDirHash } = await import('../src/web/server.js');
  assert.notEqual(ROOT, home);
  assert.equal(INSTANCE_ROOT, home);
  assert.equal(DIRS.plugins, join(home, 'plugins'));
  assert.equal(pluginDir('sample'), join(home, 'plugins', 'sample'));
  assert.equal(PATHS.legacyConfig, join(home, 'config.json'));
  await ensureDirs();
  assert.ok(existsSync(DIRS.plugins));
  for (const name of ['updater.js', 'services/auto-update.js', 'web/component-updates.js']) {
    assert.equal(existsSync(join(ROOT, 'src', name)), false, name);
  }

  const key = randomBytes(32).toString('hex');
  const globalCfg = {
    webui: { enabled: true, host: '127.0.0.1', port: 43000 + Math.floor(Math.random() * 4000), accessKey: key },
    update: { autoCheck: true, autoApply: true },
  };
  const services = new Services({ globalCfg, getRuntimes: () => [] });
  assert.equal(services.list.some(s => s.name === 'autoUpdate'), false);
  const panel = await startWebServer({
    globalCfg, services,
    runtimes: [{ id: 'fixture', cfg: {}, plugins: { list: () => [] } }],
  });
  t.after(async () => { await panel.close(); });
  const origin = 'http://127.0.0.1:' + panel.port;
  const request = (url, method = 'GET') => fetch(origin + url, {
    method, headers: { 'x-access-key': key, 'content-type': 'application/json', origin },
    body: method === 'POST' ? '{}' : undefined, signal: AbortSignal.timeout(5000),
  });
  const health = await (await request('/healthz')).json();
  assert.equal(health.dirHash, healthDirHash(home));
  assert.notEqual(health.dirHash, healthDirHash(ROOT));
  const lease = JSON.parse(await readFile(join(home, 'data', 'ports.json'), 'utf8'));
  assert.equal(lease.roost.actual, panel.port);
  assert.equal(lease.roost.pid, process.pid);
  const login = await fetch(origin + '/api/login', {
    method: 'POST', headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ key }), signal: AbortSignal.timeout(5000),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const page = await (await fetch(origin + '/', { headers: { cookie }, signal: AbortSignal.timeout(5000) })).text();
  assert.match(page, /随桌面版一起更新/);
  assert.doesNotMatch(page, /btnApplyUpdate|btnCheckUpdate|updChannelBeta|trustEnforce/);
  for (const [method, route] of [
    ['GET', '/api/update/check'],
    ['POST', '/api/update/apply'],
    ['GET', '/api/desktop/component-updates'],
  ]) {
    assert.equal((await request(route, method)).status, 404, route);
  }
});
