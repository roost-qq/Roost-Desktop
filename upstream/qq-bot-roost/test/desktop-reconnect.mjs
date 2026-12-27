import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

test('one QQ socket per bot: network retries, takeover releases the lock, explicit resume and cancelled login', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'roost-bot-resume-'));
  const old = process.env.ROOST_HOME;
  process.env.ROOST_HOME = dir;
  mkdirSync(join(dir, 'data'));
  const { BotRuntime } = await import('../src/bot.js');
  const { _rawRead } = await import('../src/instance.js');
  const sockets = [];
  const original = globalThis.WebSocket;
  globalThis.WebSocket = class extends EventTarget {
    constructor() { super(); this.readyState = 1; sockets.push(this); }
    close() { this.readyState = 3; }
    emit(name, fields = {}) { this.dispatchEvent(Object.assign(new Event(name), fields)); }
    ready() {
      this.emit('open');
      this.emit('message', { data: JSON.stringify({ op: 0, t: 'READY', s: 1, d: { session_id: 'fixture' } }) });
    }
  };
  const cfg = { id: 'main', appId: '1234567', appSecret: 'fake' };
  const runtime = new BotRuntime({ cfg, globalCfg: {} });
  runtime.api = { getGateway: async () => ({ url: 'wss://example.test' }) };
  t.after(async () => {
    globalThis.WebSocket = original;
    await runtime.goOffline();
    await runtime.releasing;
    if (old) process.env.ROOST_HOME = old;
    else delete process.env.ROOST_HOME;
    rmSync(dir, { recursive: true, force: true });
  });
  async function socket(n) {
    for (let i = 0; i < 200 && sockets.length < n; i++) await delay(10);
    assert.equal(sockets.length, n);
    return sockets[n - 1];
  }
  const first = runtime.goOnline();
  (await socket(1)).ready();
  assert.equal(await first, 'online');
  sockets[0].emit('close', { code: 4000 });
  assert.equal(runtime.online, false);
  assert.equal(runtime.state, 'starting');
  assert.equal(runtime.gateway.retryNow(), true);
  assert.equal(runtime.gateway.retryNow(), false);
  (await socket(2)).ready();
  assert.equal(runtime.online, true);
  sockets[1].emit('error', { message: 'closed' });
  sockets[1].emit('close', { code: 4902 });
  assert.equal(runtime.state, 'offline');
  assert.equal(runtime.takenOver, true);
  assert.equal(runtime.gateway, null);
  await runtime.releasing;
  assert.ok(!(await _rawRead())[cfg.appId]);
  await delay(1150);
  assert.equal(sockets.length, 2);
  const next = runtime.goOnline();
  assert.equal(await runtime.goOnline(), 'starting');
  (await socket(3)).ready();
  assert.equal(await next, 'online');
  assert.equal(runtime.takenOver, false);
  sockets[1].emit('close', { code: 4902 });
  assert.equal(runtime.online, true);
  await runtime.goOffline();
  const cancelled = runtime.goOnline();
  await socket(4);
  const pendingGateway = runtime.gateway;
  assert.ok(pendingGateway.connectTimer);
  await runtime.goOffline();
  assert.equal(pendingGateway.connectTimer, null);
  await cancelled;
  assert.equal(runtime.online, false);
  const rejected = runtime.goOnline();
  const latest = await socket(5);
  latest.emit('open');
  latest.emit('close', { code: 4902 });
  assert.equal(await rejected, 'offline');
  assert.equal(runtime.takenOver, true);
});

test('stalled login retries after open, old events cannot cancel the new timeout, READY and RESUMED disarm it', async t => {
  const { Gateway } = await import('../src/gateway.js');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const sockets = [];
  const original = globalThis.WebSocket;
  globalThis.WebSocket = class extends EventTarget {
    constructor() { super(); this.readyState = 1; sockets.push(this); }
    close() { this.readyState = 3; }
    emit(name, fields = {}) { this.dispatchEvent(Object.assign(new Event(name), fields)); }
  };
  const gateway = new Gateway({
    api: { getGateway: async () => ({ url: 'wss://example.test' }) },
    tokens: { get: async () => 'fixture' }, intents: 0, onDispatch: () => {},
  });
  t.after(() => { gateway.stop(); globalThis.WebSocket = original; });
  const next = () => new Promise(resolve => setImmediate(resolve));
  const starting = gateway.start();
  await next();
  sockets[0].emit('open');
  t.mock.timers.tick(20_000);
  assert.equal(sockets[0].readyState, 3);
  assert.equal(gateway.connectTimer, null);
  assert.ok(gateway.nextRetryAt >= Date.now() + 500 && gateway.nextRetryAt <= Date.now() + 1000);
  assert.equal(gateway.retryNow(), true);
  assert.equal(gateway.nextRetryAt, null);
  await next();
  assert.equal(sockets.length, 2);
  sockets[1].emit('open');
  sockets[0].emit('close', { code: 4902 });
  assert.ok(gateway.connectTimer);
  for (const [i, type] of [[1, 'READY'], [2, 'RESUMED']]) {
    sockets[i].emit('message', { data: JSON.stringify({ op: 0, t: type, s: i, d: { session_id: 'fixture' } }) });
    assert.equal(gateway.connectTimer, null);
    t.mock.timers.tick(30_000);
    assert.equal(gateway.ready, true);
    assert.equal(gateway.reconnectTimer, null);
    if (i === 1) {
      await starting;
      sockets[i].emit('close', { code: 4000 });
      t.mock.timers.tick(gateway.nextRetryAt - Date.now());
      assert.equal(gateway.nextRetryAt, null);
      await next();
      sockets[2].emit('open');
      assert.ok(gateway.connectTimer);
    }
  }
});
