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

test('reception follows the subscribed bot, not a different online bot or the reply switch', () => {
  const selected = { id: 'main', appId: '123456789', online: false, takenOver: true };
  const other = { id: 'second', appId: '987654321', online: true };
  const setup = { hasCreds: true, installed: true, running: true, port: 5566,
    bots: [selected, other].map(({ id, appId }) => ({ id, appId })) };
  const status = { actualPort: 7788, listening: true, roost: { state: 'online', subscribed: true, bot: setup.bots[0] } };
  const qqHealth = { ok: true, current: 'second', bots: [selected, other] };
  const read = overrides => shapeDesktopStatus({ setup, status, qqHealth, config: { enabled: false }, ...overrides });
  const first = read();
  assert.deepEqual(first.reception, { ready: false, state: 'takenOver' });
  assert.equal(first.qq.online, false);
  assert.equal(first.qq.onlineBots, 1);
  assert.equal(first.qq.botId, 'main');
  assert.equal(first.qq.appIdSuffix, '6789');
  assert.equal(first.service.roostPort, 5566);
  assert.equal(first.service.port, 7788);
  assert.doesNotMatch(JSON.stringify(first), /123456789|987654321/);
  Object.assign(selected, { online: true, takenOver: false });
  const ready = read();
  assert.equal(ready.response.enabled, false);
  assert.deepEqual(ready.reception, { ready: true, state: 'ready' });
  assert.deepEqual(read({ previous: ready, qqHealth: null }).reception, { ready: false, state: 'stale' });
  assert.equal(read({ previous: ready, status: null }).reception.ready, false);
  assert.equal(read({ now: 100, checkedAt: 20, staleAfterMs: 50 }).reception.ready, false);
  assert.equal(read({ setup: { ...setup, running: false } }).reception.state, 'stopped');
  assert.equal(read({ setup: { ...setup, hasCreds: false } }).reception.state, 'unconfigured');
  assert.equal(read({ qqHealth: { ...qqHealth, stale: true } }).reception.ready, false);
  delete status.roost.subscribed;
  assert.equal(read().reception.state, 'subscriptionPending');
  status.roost.subscribed = false;
  assert.equal(read().reception.ready, false);
  status.roost.subscribed = true;
  selected.appId = '999999999';
  assert.equal(read().reception.ready, false);
  delete status.roost.bot;
  delete qqHealth.current;
  assert.equal(read().reception.ready, false);
});

test('the workbench only advertises a retry deadline for an active, eligible attempt', () => {
  const bot = { id: 'main', online: false, retrying: true, nextRetryAt: 123456 };
  const read = () => shapeDesktopStatus({
    setup: { installed: true, running: true, hasCreds: true },
    status: { roost: { state: 'online', subscribed: true } }, qqHealth: { ok: true, bots: [bot] },
  });
  assert.equal(read().reception.state, 'retrying');
  assert.equal(read().qq.nextRetryAt, bot.nextRetryAt);
  bot.quotaWaiting = true;
  assert.equal(read().reception.state, 'quotaWaiting');
  assert.equal(read().qq.nextRetryAt, bot.nextRetryAt);
  bot.takenOver = true;
  assert.equal(read().reception.state, 'takenOver');
  assert.equal(read().qq.nextRetryAt, null);
  bot.takenOver = false;
  bot.nextRetryAt = 'invalid';
  assert.equal(read().qq.nextRetryAt, null);
  bot.online = true;
  bot.nextRetryAt = 123456;
  assert.equal(read().qq.nextRetryAt, null);
});
