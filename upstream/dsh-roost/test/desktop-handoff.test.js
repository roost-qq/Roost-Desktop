import assert from 'node:assert/strict';
import test from 'node:test';
import { createDesktopHandoff } from '../src/desktop-handoff.js';

function fixture() {
  const bot = { appId: '1234', enabled: true, online: true };
  const state = { id: bot.appId, now: 100000, running: true, child: 7, active: false,
    subscribed: true, bots: [bot], reads: 0, stops: 0, starts: 0, delays: 0, ok: true };
  const setup = {
    desktopChildGeneration: () => state.child,
    isRunning: async () => state.running,
    async api(path, options) {
      assert.equal(path, '/api/bots');
      assert.ok(options.signal instanceof AbortSignal);
      state.reads++;
      await state.wait;
      if (state.failed) throw new Error('offline');
      return { bots: state.bots };
    },
    async stop() {
      state.stops++;
      state.onStop?.();
      return { ok: state.ok };
    },
  };
  const handoff = createDesktopHandoff({
    setup, botOf: () => state.id, active: () => state.active, subscribed: () => state.subscribed,
    now: () => state.now,
    async reconnect() {
      state.starts++;
      state.onStart?.();
      return { ok: state.ok };
    },
    async delay(ms) {
      assert.equal(ms, 300);
      state.delays++;
      state.onDelay?.();
    },
  });
  return { state, bot, handoff };
}

test('handoff display status is short-lived, account-specific and never initiates login', async () => {
  const { handoff, state } = fixture();
  assert.equal(handoff.status(), 'unknown');
  assert.deepEqual(await Promise.all([handoff.refresh(), handoff.refresh()]), ['online', 'online']);
  assert.equal(state.reads, 1);
  state.active = true;
  assert.equal(handoff.status(), 'busy');
  state.active = false;
  state.now += 15000;
  assert.equal(handoff.status(), 'unknown');
  assert.equal(await handoff.refresh(), 'online');
  state.id = 'another';
  assert.equal(handoff.status(), 'unknown');
  assert.equal(await handoff.refresh(), 'unknown');
  assert.equal(state.starts + state.stops, 0);
});

test('handoff cannot interrupt a turn, unconfirmed login, other bot or an external service', async () => {
  for (const [stateOverride, botOverride, expected] of [
    [{ active: true }, {}, 'busy'],
    [{ subscribed: false }, {}, 'busy'],
    [{ failed: true }, {}, 'unknown'],
    [{ id: '' }, {}, 'unknown'],
    [{ running: false }, {}, 'busy'],
    [{ running: undefined }, {}, 'unknown'],
    [{ bots: [] }, {}, 'unknown'],
    [{ bots: [{ appId: '1234', online: true }, { appId: '456', online: false }] }, {}, 'unknown'],
    [{}, { enabled: false }, 'unknown'],
    [{}, { appId: 'wrong' }, 'unknown'],
    [{}, { online: undefined }, 'unknown'],
    [{}, { online: null }, 'unknown'],
    [{}, { online: 'false' }, 'unknown'],
    [{}, { online: false, state: 'online' }, 'unknown'],
    [{}, { online: true, state: 'offline' }, 'unknown'],
    [{}, { takenOver: true }, 'busy'],
    [{}, { online: false, retrying: true }, 'busy'],
    [{}, { online: false, quotaWaiting: true }, 'busy'],
    [{}, { online: false, state: 'starting' }, 'busy'],
    [{ child: null }, {}, 'online'],
  ]) {
    const { state, bot, handoff } = fixture();
    Object.assign(state, stateOverride);
    Object.assign(bot, botOverride);
    assert.equal(await handoff.refresh(), expected);
    assert.equal(await handoff.stop(), false);
    assert.equal(await handoff.start(), false);
    assert.equal(state.starts + state.stops, 0);
  }
});

test('handoff rechecks before acting and confirms both the stopped process and the new QQ subscription', async () => {
  const { state, bot, handoff } = fixture();
  assert.equal(await handoff.refresh(), 'online');
  bot.online = false;
  assert.equal(await handoff.stop(), false);
  assert.equal(state.stops, 0);
  bot.online = true;
  state.onStop = () => { state.running = false; };
  state.onDelay = () => { state.child = null; };
  assert.equal(await handoff.stop(), true);
  assert.equal(state.delays, 1);
  assert.equal(state.stops, 1);
  assert.equal(handoff.status(), 'offline');
  state.onStart = () => {
    state.running = true;
    state.child = 8;
    state.subscribed = false;
  };
  state.onDelay = () => { state.subscribed = true; };
  assert.equal(await handoff.start(), true);
  assert.equal(state.delays, 2);
  assert.equal(state.starts, 1);
  assert.equal(handoff.status(), 'online');
});

test('handoff never reports success from an action receipt alone or retries a rejected operation', async () => {
  for (const ok of [true, false]) {
    for (const starting of [true, false]) {
      const { state, bot, handoff } = fixture();
      state.ok = ok;
      bot.online = !starting;
      assert.equal(await (starting ? handoff.start() : handoff.stop()), false);
      assert.equal(state.starts + state.stops, 1);
      assert.equal(state.delays, ok ? 24 : 0);
    }
  }
});

test('simultaneous handoffs share one action through confirmation and reject an opposing action', async () => {
  for (const starting of [true, false]) {
    const { state, bot, handoff } = fixture();
    const action = starting ? handoff.start : handoff.stop;
    const other = starting ? handoff.stop : handoff.start;
    bot.online = !starting;
    const checking = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const onAction = () => {
      bot.online = starting;
      state.wait = finish.promise;
      checking.resolve();
    };
    state.onStart = state.onStop = onAction;
    const first = action();
    assert.equal(action(), first);
    await checking.promise;
    assert.equal(await other(), false);
    assert.equal(action(), first);
    state.id = 'changed';
    assert.equal(await action(), false);
    state.id = bot.appId;
    finish.resolve();
    assert.equal(await first, true);
    assert.equal(state.starts + state.stops, 1);
    state.onStart = state.onStop = () => { bot.online = !starting; };
    assert.equal(await other(), true);
    assert.equal(state.starts + state.stops, 2);
  }
});

test('changing account during a pending check invalidates its result and blocks handoff', async () => {
  const { state, handoff } = fixture();
  const wait = Promise.withResolvers();
  state.wait = wait.promise;
  const stopping = handoff.stop();
  state.id = 'other';
  wait.resolve();
  assert.equal(await stopping, false);
  assert.equal(handoff.status(), 'unknown');
  assert.equal(state.stops, 0);
});
