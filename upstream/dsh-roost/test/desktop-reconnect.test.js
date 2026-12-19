import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDesktopReconnect } from '../src/desktop-reconnect.js';
import { accountState, shapeDesktopStatus } from '../src/desktop-status.js';

test('reconnect only addresses a single enabled, matching bot and coalesces double taps', async () => {
  let bot = { id: 'main', appId: '1234567', enabled: true, state: 'offline', takenOver: true };
  let bots = [bot], running = true, started = 0;
  const posts = [];
  const setup = {
    isRunning: async () => running,
    start: async () => { started++; return { ok: true }; },
    api: async (path, init) => {
      if (path === '/api/bots') return { bots };
      posts.push({ path, init });
      return { ok: true };
    },
  };
  const connect = createDesktopReconnect({ setup, botOf: () => '1234567' });
  const first = connect();
  assert.equal(connect(), first);
  assert.deepEqual(await first, { ok: true });
  assert.deepEqual(posts, [{ path: '/api/bots/main/reconnect', init: { method: 'POST', body: '{}' } }]);
  bot.state = 'starting';
  await connect();
  bot.retrying = bot.quotaWaiting = true;
  await connect();
  bot.online = true;
  await connect();
  assert.equal(posts.length, 1);
  bot.online = bot.quotaWaiting = false;
  await connect();
  assert.equal(posts.length, 2);
  bots = [bot, { ...bot, id: 'different' }];
  assert.equal((await connect()).ok, false);
  bots = [{ ...bot, appId: '222222' }];
  assert.equal((await connect()).ok, false);
  running = false;
  assert.equal((await connect()).started, true);
  assert.equal(started, 1);
  assert.equal(posts.length, 2);
  assert.equal((await createDesktopReconnect({ setup, botOf: () => '' })()).ok, false);
  assert.equal(started, 1);
});

test('workbench distinguishes stopped, retrying, connected and displaced accounts', () => {
  const setup = { hasCreds: true, installed: true, running: true };
  const bot = { id: 'main', online: false, state: 'offline', takenOver: true };
  const qqHealth = { ok: true, bots: [bot] };
  const result = shapeDesktopStatus({ setup, qqHealth, checkedAt: 1 });
  assert.equal(result.qq.takenOver, true);
  assert.equal(result.qq.state, 'offline');
  Object.assign(bot, { state: 'starting', takenOver: false, retrying: true });
  assert.equal(accountState(setup, qqHealth).state, 'checking');
  assert.equal(accountState(setup, qqHealth).retrying, true);
  Object.assign(bot, { state: 'online', online: true });
  assert.equal(accountState(setup, qqHealth).state, 'online');
  assert.equal(accountState({ ...setup, running: false }, null).state, 'offline');
  assert.equal(accountState({ ...setup, hasCreds: false }, qqHealth).state, 'unconfigured');
});
