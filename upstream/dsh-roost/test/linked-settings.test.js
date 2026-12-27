import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSettingsBridge } from '../src/linked-settings.js';
import { address, fingerprint } from '../src/memory-link-data.js';
import { parsePersona } from '../src/personas.js';
import { portablePersona } from '../src/linked-persona.js';

const app = '123456789';
const alice = { kind: 'c2c', chatId: 'alice_raw_openid' };
const bob = { kind: 'c2c', chatId: 'bob_raw_openid' };
const group = { kind: 'group', chatId: 'group_raw_openid', senderId: alice.chatId };
const card = { label: '小雨', selfName: '雨', text: '请用短句回答。' };
const binding = (chat, bot = app) => ({ thread: address(bot, chat).thread, card });
const secret = 'fixture-must-never-travel';

function fixture() {
  const state = {
    now: 1700000000000, bot: app, profile: 'original', chats: [alice, bob, group],
    config: {
      group: { responseDefault: 'observe', replyPrivate: true, responseModes: { [group.chatId]: 'chat' } },
      persona: { byChat: {}, bySender: {}, current: 'original' },
      model: { apiKey: secret }, qq: { appSecret: secret },
    },
    plugins: [{ id: 'echo', enabled: true, config: { token: secret } }, { id: 'dice', enabled: false }],
    patches: [], writes: [], files: new Map(), saves: [],
  };
  const bridge = createSettingsBridge({
    now: () => state.now, botOf: () => state.bot, profileOf: () => state.profile,
    config: () => state.config, sessions: () => state.chats,
    patch: value => state.patches.push(value),
    personas: {
      read(id) {
        const raw = state.files.get(id);
        return raw && { ...parsePersona(id, raw), raw };
      },
      save(id, raw) { state.files.set(id, raw); state.saves.push(id); },
    },
    setup: {
      async api(path, options) {
        if (path === '/api/plugins') return state.plugins;
        state.writes.push({ path, ...options });
        return { ok: true };
      },
    },
  });
  async function offer(kind, direction) {
    assert.equal((await bridge.panel('settings-offer', { kind, direction })).ok, true);
    const status = bridge.status();
    assert.equal(status.kind, kind);
    assert.equal(status.direction, direction);
    assert.equal(status.ready, false);
    assert.ok(status.id);
    assert.equal('data' in status, false);
    return { kind, id: status.id, action: direction === 'pc' ? 'get' : 'send' };
  }
  const apply = ({ id }) => bridge.panel('settings-apply', { id });
  return { state, bridge, offer, apply };
}

test('only a pending offer has a phone preview and desktop-only status never crosses the link', async () => {
  const { bridge, state, offer, apply } = fixture();
  state.config.group.replyPrivate = false;
  assert.equal(bridge.status().privateEnabled, false);
  assert.equal(bridge.wireStatus(), undefined);
  const request = await offer('rules', 'phone');
  const preview = { v: 1, id: request.id, kind: 'rules', direction: 'phone', ready: false, summary: '' };
  assert.deepEqual(bridge.wireStatus(), preview);
  assert.equal(bridge.handle({ ...request, data: { direct: true, group: true, token: secret } }).ok, true);
  assert.deepEqual(bridge.wireStatus(), { ...preview, ready: true, summary: bridge.status().summary });
  assert.equal((await apply(request)).ok, true);
  assert.equal(bridge.wireStatus(), undefined);
  assert.ok(bridge.status().note);
  await offer('echo', 'pc');
  state.now += 300000;
  assert.equal(bridge.wireStatus(), undefined);
  assert.equal(bridge.status().note, '');
});

test('desktop export requires the exact phone request and consumes the snapshot once', async () => {
  const { bridge, state, offer, apply } = fixture();
  assert.equal(bridge.handle({ action: 'get', kind: 'rules' }).ok, false);
  const request = await offer('rules', 'pc');
  assert.equal((await apply(request)).ok, false);
  for (const wrong of [{ kind: 'bindings' }, { id: 'stale' }, { action: 'send' }])
    assert.equal(bridge.handle({ ...request, ...wrong }).ok, false);
  assert.deepEqual(bridge.handle(request), { ok: true, data: { direct: true, group: false } });
  assert.equal(bridge.handle(request).ok, false);
  assert.equal(bridge.status().id, undefined);
  assert.deepEqual(state.patches, []);
});

test('phone rules require desktop confirmation, retain observe mode, and never set unrelated controls', async () => {
  const { bridge, state, offer, apply } = fixture();
  const request = await offer('rules', 'phone');
  assert.equal(bridge.handle({ ...request, action: 'get' }).ok, false);
  for (const data of [{ direct: false, group: false }, { direct: 1, group: true }, { direct: true }])
    assert.equal(bridge.handle({ ...request, data }).ok, false);
  const data = { direct: true, group: false, appSecret: secret, responseModes: { [group.chatId]: 'off' } };
  assert.deepEqual(bridge.handle({ ...request, data }), { ok: true });
  assert.equal(bridge.status().ready, true);
  assert.ok(!JSON.stringify(bridge.status()).includes(secret));
  assert.equal(bridge.handle({ ...request, data: { direct: false, group: true } }).ok, false);
  assert.equal((await apply({ id: 'old' })).ok, false);
  assert.deepEqual(state.patches, []);
  assert.equal((await apply(request)).ok, true);
  assert.deepEqual(state.patches, [{ group: { replyPrivate: true, responseDefault: 'observe' } }]);
  assert.equal((await apply(request)).ok, false);
  assert.equal(state.patches.length, 1);
});

test('cancel, unlink, account/profile changes, expiry and clock rollback invalidate pending transfers', async () => {
  for (const invalidate of [
    ({ bridge }) => bridge.panel('settings-cancel'),
    ({ bridge }) => bridge.reset(),
    ({ state }) => { state.bot = '876543210'; },
    ({ state }) => { state.profile = 'another'; },
    ({ state }) => { state.now += 300000; },
    ({ state }) => { state.now -= 1; },
  ]) {
    for (const direction of ['pc', 'phone']) {
      const context = fixture();
      const { bridge, apply, offer, state } = context;
      const request = await offer('rules', direction);
      if (direction === 'phone')
        assert.equal(bridge.handle({ ...request, data: { direct: false, group: true } }).ok, true);
      await invalidate(context);
      assert.equal(bridge.handle(request).ok, false);
      assert.equal((await apply(request)).ok, false);
      assert.equal(bridge.status().id, undefined);
      assert.deepEqual(state.patches, []);
    }
  }
});

test('replacement offer rejects old identifiers and remains valid until the last millisecond', async () => {
  const { bridge, offer, state } = fixture();
  const old = await offer('echo', 'pc');
  const next = await offer('echo', 'pc');
  assert.notEqual(next.id, old.id);
  state.now += 299999;
  assert.equal(bridge.handle(old).ok, false);
  assert.deepEqual(bridge.handle(next), { ok: true, data: { enabled: true } });
});

test('only shared plugin switches can change, with no plugin options or arbitrary endpoint', async () => {
  const { bridge, offer, state, apply } = fixture();
  for (const kind of ['other', 'echo/disable', 'settings', 'constructor'])
    assert.equal((await bridge.panel('settings-offer', { kind, direction: 'pc' })).ok, false);
  for (const [kind, enabled] of [['dice', true], ['echo', false], ['dice', false]]) {
    const request = await offer(kind, 'phone');
    assert.equal(bridge.handle({ ...request, data: { enabled: 1 } }).ok, false);
    assert.equal(bridge.handle({ ...request, data: { enabled, id: 'other', token: secret } }).ok, true);
    const count = state.writes.length;
    assert.equal((await apply(request)).ok, true);
    assert.equal(state.writes.length, count + (kind === 'dice' && !enabled ? 0 : 1));
  }
  assert.deepEqual(state.writes, [
    { path: '/api/plugins/dice/enable', method: 'POST', body: '{}' },
    { path: '/api/plugins/echo/disable', method: 'POST', body: '{}' },
  ]);
  state.plugins = [];
  assert.equal((await bridge.panel('settings-offer', { kind: 'echo', direction: 'pc' })).ok, false);
});

test('unpairing while plugin discovery is pending prevents delayed exports and writes', async () => {
  for (const direction of ['pc', 'phone']) {
    const { bridge, state, offer, apply } = fixture();
    const discovery = Promise.withResolvers();
    const plugins = state.plugins;
    state.plugins = discovery.promise;
    let operation;
    if (direction === 'pc') operation = bridge.panel('settings-offer', { kind: 'dice', direction });
    else {
      const request = await offer('dice', direction);
      assert.equal(bridge.handle({ ...request, data: { enabled: true } }).ok, true);
      operation = apply(request);
    }
    bridge.reset();
    discovery.resolve(plugins);
    assert.equal((await operation).ok, false);
    assert.equal(bridge.status().id, undefined);
    assert.deepEqual(state.writes, []);
  }
});

test('binding export includes only known direct chat hashes and portable persona fields', async () => {
  const { state, bridge, offer } = fixture();
  const raw = '---\nlabel: 小雨\nselfName: 雨\ntools: [read]\nprivate: ' + secret + '\n---\n' + card.text;
  state.files.set('desktop', raw);
  state.config.persona.byChat = { [alice.chatId]: 'desktop', [bob.chatId]: 'desktop',
    [group.chatId]: 'desktop', not_in_sessions: 'desktop' };
  state.config.persona.bySender[bob.chatId] = 'protected';
  const request = await offer('bindings', 'pc');
  const preview = JSON.stringify(bridge.status());
  assert.ok(!preview.includes(card.text) && !preview.includes(alice.chatId) && !preview.includes(secret));
  const result = bridge.handle(request);
  assert.deepEqual(result, { ok: true, data: { rows: [binding(alice)] } });
  assert.doesNotMatch(JSON.stringify(result), /raw_openid|private|tools|fixture-must-never-travel/);
});

test('export rechecks each contact, sender override, binding ID and card contents at pickup', async () => {
  for (const change of [
    state => { state.config.persona.bySender[bob.chatId] = 'private'; },
    state => { state.chats = [alice]; },
    state => { delete state.config.persona.byChat[bob.chatId]; },
    state => { state.config.persona.byChat[bob.chatId] = 'other'; },
    state => { state.files.set('original', portablePersona({ ...card, text: '本地新内容' }).raw); },
  ]) {
    const { state, bridge, offer } = fixture();
    state.config.persona.byChat = { [alice.chatId]: 'original', [bob.chatId]: 'original' };
    for (const id of ['original', 'other']) state.files.set(id, portablePersona(card).raw);
    const request = await offer('bindings', 'pc');
    change(state);
    assert.deepEqual(bridge.handle(request), { ok: false, error: 'invalid' });
    assert.equal(bridge.wireStatus(), undefined);
    assert.equal(bridge.handle(request).ok, false);
  }
});

test('a later card conflict leaves no earlier files behind and shared cards are saved once', async () => {
  const { state, bridge, offer, apply } = fixture();
  const second = { ...card, label: '冲突人设' };
  const conflict = 'phone-' + portablePersona(second).hash;
  state.files.set(conflict, 'locally modified');
  const request = await offer('bindings', 'phone');
  const rows = [binding(alice), { ...binding(bob), card: second }];
  assert.equal(bridge.handle({ ...request, data: { rows } }).ok, true);
  assert.equal((await apply(request)).ok, false);
  assert.deepEqual([...state.files], [[conflict, 'locally modified']]);
  assert.deepEqual(state.saves, []);
  assert.deepEqual(state.patches, []);
  const next = await offer('bindings', 'phone');
  assert.equal(bridge.handle({ ...next, data: { rows: [binding(alice), binding(bob)] } }).ok, true);
  assert.equal((await apply(next)).ok, true);
  const id = 'phone-' + portablePersona(card).hash;
  assert.deepEqual(state.saves, [id]);
  assert.deepEqual({ ...state.patches[0].persona.byChat }, { [alice.chatId]: id, [bob.chatId]: id });
});

test('binding import strips local permissions, ignores sender-supplied IDs and only patches the matched contact', async () => {
  const { state, bridge, offer, apply } = fixture();
  const request = await offer('bindings', 'phone');
  const row = { ...binding(alice), chatId: bob.chatId, card: { ...card, tools: ['run'], path: secret } };
  assert.equal(bridge.handle({ ...request, data: { rows: [row] } }).ok, true);
  assert.equal(state.files.size, 0);
  assert.equal((await apply(request)).ok, true);
  const { hash, raw } = portablePersona(card);
  const id = 'phone-' + hash;
  assert.deepEqual(state.saves, [id]);
  assert.equal(state.files.get(id), raw);
  assert.deepEqual({ ...state.patches[0].persona.byChat }, { [alice.chatId]: id });
  assert.doesNotMatch(JSON.stringify(state.patches), /bob_raw_openid|fixture-must-never-travel/);
  assert.deepEqual(parsePersona(id, raw).tools, []);
});

test('unknown, cross-account, group and protected threads reject the entire binding change before saving', async () => {
  for (const invalid of [
    binding({ kind: 'c2c', chatId: 'unknown' }), binding(bob, '987654321'), binding(group), binding(bob),
    { thread: fingerprint('thread', app, 'DIRECT', 'prototype', 'prototype'), card },
  ]) {
    const { bridge, state, offer, apply } = fixture();
    state.chats.push({ kind: 'c2c', chatId: 'prototype' });
    const request = await offer('bindings', 'phone');
    const received = bridge.handle({ ...request, data: { rows: [binding(alice), invalid] } });
    // A sender-specific override may be added locally between receipt and confirmation.
    state.config.persona.bySender[bob.chatId] = 'protected';
    if (received.ok) assert.equal((await apply(request)).ok, false);
    assert.deepEqual(state.patches, []);
    assert.deepEqual(state.saves, []);
  }
});

test('bindings reject duplicates, malformed headers and oversize sets without consuming the request', async () => {
  const { bridge, offer, apply, state } = fixture();
  const request = await offer('bindings', 'phone');
  for (const rows of [
    [], [binding(alice), binding(alice)], [{ thread: 'raw-id', card }],
    [{ ...binding(alice), card: { ...card, label: 'bad\ntools: [run]' } }],
    Array.from({ length: 21 }, (_, i) => binding({ kind: 'c2c', chatId: String(i) })),
  ]) assert.equal(bridge.handle({ ...request, data: { rows } }).ok, false);
  assert.equal(bridge.handle({ ...request, data: { rows: [binding(alice)] } }).ok, true);
  state.files.set('phone-' + portablePersona(card).hash, 'locally modified');
  assert.equal((await apply(request)).ok, false);
  assert.equal(state.files.get('phone-' + portablePersona(card).hash), 'locally modified');
  assert.deepEqual(state.saves, []);
  assert.deepEqual(state.patches, []);
});
