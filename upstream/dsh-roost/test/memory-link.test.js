import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { connect } from 'node:tls';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createMemory } from '../src/memory.js';
import { address, checkBatch, createLinkedMemory, emptyLinkedData, fingerprint, installLinkedContext, recent, WINDOW } from '../src/memory-link-data.js';
import { configuredBot, createMemoryLink, lanIPv4, sameLan } from '../src/memory-link.js';
import { linkPin } from '../src/memory-link-tls.js';
import { createPersonas } from '../src/personas.js';
import { createPersonaBridge, portablePersona } from '../src/linked-persona.js';
import { createPayloadBuilder } from '../src/roost-payload.js';
import { chatOf } from '../src/inbound.js';

const app = '123456789';
const alice = { kind: 'c2c', chatId: 'open_a', senderId: 'open_a' };
const group = { kind: 'group', chatId: 'room_a', senderId: 'open_a' };
const anyone = { room: 'all', scene: 'ALL' };
const secret = () => randomBytes(32).toString('base64url');
const add = (text, scope = anyone, key = secret()) => ({ key, action: 'add', ...scope, text });
const archive = ({ id, room, scene }) => ({ key: secret(), action: 'archive', id, room, scene });

test('mobile quotes are attached to one model input and removed before the next group member or a summarizer', async () => {
  const hooks = new Map();
  let projection, state, seq = 0;
  const surface = new Map();
  const session = {
    id: 'group1', surface: { get nodes() { return [...surface.keys()]; } },
    deriveMessages: () => [...surface.values()],
    append(type, data, flags) {
      if (flags.surfaceOp.op === 'replace') {
        assert.equal(flags.surfaceOp.startSeq, flags.surfaceOp.endSeq);
        assert.ok(surface.delete(flags.surfaceOp.startSeq));
      }
      const event = { type, data, seq: seq++, ...flags };
      state = projection.apply(state, event);
      surface.set(event.seq, data);
    },
  };
  const ctx = {
    get: () => ({ register(def) {
      projection = def;
      state = state === undefined ? def.init() : def.stateSchema.parse(JSON.parse(JSON.stringify(state)));
      return Promise.resolve({ stateOf: () => state });
    } }),
    on: (name, hook) => hooks.set(name, hook),
  };
  const agent = { session };
  const prompt = Object.freeze({ role: 'user', id: 'initial', source: { kind: 'roost', msgId: 'm1' },
    content: Object.freeze([{ type: 'text', text: 'ordinary question' }, { type: 'image', attachment: { id: 1 } }]) });
  const install = () => installLinkedContext(ctx, (id, src) => id === session.id && src.msgId === 'm1' ? 'PRIVATE' : '');
  install();
  const step = (messages, inspect = () => {}) => hooks.get('agent/pre-step')({ agent }, () => {
    inspect();
    return { kind: 'enter', messages, startsRequestSeries: true };
  });
  const clean = () => assert.ok(!JSON.stringify(session.deriveMessages()).includes('PRIVATE'));
  for (const interrupted of [false, true]) {
    const original = { ...prompt, id: secret() };
    const result = await step([original]);
    assert.equal(result.startsRequestSeries, true);
    assert.equal(result.messages[0].content.length, 3);
    assert.equal(original.content.length, 2);
    assert.ok(!JSON.stringify(original).includes('PRIVATE'));
    session.append('user/message', result.messages[0], { surfaceOp: 'append' });
    assert.ok(!JSON.stringify(state).includes('PRIVATE'));
    if (interrupted) install(); // A resumed process reads only the checkpointed event position.
    else { await hooks.get('agent/turn-stopping')({ agent }); clean(); }
    const nextMember = { ...prompt, id: 'second', source: { kind: 'roost', msgId: 'm2' } };
    const next = await step([nextMember], clean);
    assert.equal(next.messages[0], nextMember);
    assert.equal(state, null);
    assert.deepEqual(session.deriveMessages().at(-1).content, prompt.content);
    assert.deepEqual(session.deriveMessages().at(-1).source, prompt.source);
  }
  assert.deepEqual((await step([prompt, prompt])).messages, [prompt, prompt]);
  assert.throws(() => projection.stateSchema.parse({ seq: -1, id: 'invalid' }));
});

function root(t) {
  const dir = mkdtempSync(join(tmpdir(), 'link-test-'));
  const old = process.env.DSH_ROOST_DATA;
  process.env.DSH_ROOST_DATA = dir;
  t.after(() => {
    if (old == null) delete process.env.DSH_ROOST_DATA;
    else process.env.DSH_ROOST_DATA = old;
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function setup(t, options = {}) {
  const dir = root(t);
  const state = { at: Date.now(), app, profile: 'original', chats: [alice, group], enabled: true };
  const now = () => state.at;
  const memory = createMemory({ now });
  const link = createLinkedMemory({ memory, sessions: () => state.chats, now,
    hide: text => text.includes('不应同步'), allowed: () => state.enabled, ...options });
  let data = emptyLinkedData();
  const batch = (changes = [], turns = [], opts = {}) => ({ changes, turns, at: now(), since: 0, history: true, ...opts });
  const exchange = (...args) => {
    const out = link.exchange(data, app, batch(...args));
    data = out.next;
    return out.response;
  };
  const turn = (id = 'msg', chat = alice, at = now()) => link.makeTurn(app, chat, id, '问题 ' + id, '回答 ' + id, at);
  const start = (extra = {}) => {
    const desktop = createMemoryLink({
      dataDir: dir, memory: link, now, botOf: () => state.app, profileOf: () => state.profile,
      ...extra,
      adapters: () => [{ name: 'test', ip: '127.0.0.1', mask: '255.0.0.0' }],
      local: (_, ip) => ip === '127.0.0.1',
    });
    t.after(() => desktop.close());
    return desktop;
  };
  return { dir, state, now, memory, link, data: () => data, batch, exchange, turn, start };
}

test('Android and desktop identifiers use byte lengths, stable scopes, and no raw QQ IDs', () => {
  assert.equal(fingerprint('bot', app), 'cDdUtvflmaxYF2uqJUaSYt3yYQBfS0G4QL69kONr3V0');
  assert.equal(fingerprint('linked-fact', 'all', '早上喝茶 🍵', 1700000000000), 'GSFbS2fCf5YUQOhFzW3KtGhRou14-2hYlxebVk3wurs');
  const direct = address(app, alice);
  assert.equal(direct.room, 'kYgRxQykPvsjKdubSw4_9Njk6Q18M7nL2unh1QHc80g');
  assert.equal(direct.thread, direct.room);
  const a = address(app, group);
  const b = address(app, { ...group, senderId: 'other' });
  assert.equal(a.room, 'DN9pkwjTqFUSP2e3_3DT854nxI8Eo2-T6vvBcUgy2vc');
  assert.equal(a.thread, 'fo6PklTqlFWQ62QyPpqb4MTI2hB8h8B6tEClFG2oX-E');
  assert.equal(a.room, b.room);
  assert.notEqual(a.thread, b.thread);
  assert.notEqual(direct.room, address('1234567890', alice).room);
  assert.equal(address(app, { ...group, kind: 'guild' }), null);
  assert.equal(address(app, { ...alice, chatId: '__proto__' }), null);
});

test('only one enabled bot, only a private IPv4 on the selected subnet', t => {
  const dir = root(t);
  const bots = join(dir, 'config', 'bots');
  const write = (name, value) => writeFileSync(join(bots, name + '.json'), JSON.stringify(value));
  mkdirSync(bots, { recursive: true });
  assert.equal(configuredBot(dir), '');
  write('a', { appId: app, appSecret: 'never-export' });
  write('b', { appId: '9999999', enabled: false });
  assert.equal(configuredBot(dir), app);
  write('b', { appId: '9999999' });
  assert.equal(configuredBot(dir), '');
  for (const ip of ['172.15.1.2', '172.32.1.2', '127.0.0.1', 'example.test', '169.254.1.2', '0.0.0.0', '8.8.8.8', '::1'])
    assert.equal(lanIPv4(ip), false);
  for (const ip of ['10.3.2.1', '172.16.0.1', '172.31.99.2', '192.168.1.9']) assert.equal(lanIPv4(ip), true);
  const adapter = { ip: '192.168.1.3', mask: '255.255.255.0' };
  assert.equal(sameLan(adapter, '192.168.1.22'), true);
  assert.equal(sameLan(adapter, '192.168.2.3'), false);
  assert.equal(sameLan(adapter, '127.0.0.1'), false);
});

test('native memory is authoritative, retries are idempotent and archive never revives a fact', t => {
  const { memory, exchange, state, dir } = setup(t);
  memory.add('', '通用偏好', 'global', { tier: 'long' });
  memory.add(alice.chatId, '私聊偏好', 'chat');
  memory.add(group.chatId, '本群偏好', 'chat');
  const ops = [add('手机记录'), add('私人记录', address(app, alice)), add('群记录', address(app, group))];
  const first = exchange(ops);
  assert.equal(first.ack.length, 3);
  assert.deepEqual(first.facts.map(f => f.text).sort(), ['通用偏好', '私聊偏好', '本群偏好', '手机记录', '私人记录', '群记录'].sort());
  const old = first.facts.find(f => f.text === '私人记录');
  const raw = () => readFileSync(join(dir, 'memory.json'), 'utf8');
  const before = raw();
  assert.deepEqual(exchange(ops).facts, first.facts);
  assert.equal(raw(), before);
  state.at++;
  const remove = archive(old);
  assert.equal(exchange([remove]).ack.length, 1);
  assert.equal(exchange([remove, ...ops]).facts.some(f => f.id === old.id), false);
  assert.equal(memory.listFull(alice.chatId).chat.find(f => f.text === old.text).archivedAt, state.at);
  assert.equal(exchange([add(old.text, address(app, alice))]).declined.length, 1);
  assert.equal(createMemory().listFull('').global.some(f => f.text === '手机记录'), true);
});

test('archiving a stale phone version cannot remove a more recent desktop fact', t => {
  const { memory, exchange, state } = setup(t);
  const old = exchange([add('精确匹配')]).facts[0];
  state.at += 1000;
  memory.add('', old.text, 'global', { at: state.at });
  const current = exchange().facts[0];
  assert.notEqual(old.id, current.id);
  assert.deepEqual(exchange([archive(old)]).facts, [current]);
  assert.equal(memory.linkedFact('', current.text, old.at), false);
});

test('an invalid batch cannot partially write memory or collapse a group onto a private thread', t => {
  const { batch, memory, turn, now, exchange } = setup(t);
  const groupRow = turn('msg', group);
  for (const item of [
    batch([add('bad', { room: [secret()], scene: 'DIRECT' })]),
    batch([add('a'.repeat(201))]),
    batch([add('x', anyone, [secret()])]), batch([], [groupRow, groupRow]),
    batch([], [{ ...groupRow, thread: groupRow.room }]), batch([], [turn()], { history: false }),
    batch([], [turn('m', alice, now() + 121000)]), batch([], [], { since: -1 }),
    batch([], Array(61).fill(groupRow)), batch(Array(65).fill(add('x'))),
  ]) assert.throws(() => checkBatch(item, now()));
  assert.throws(() => exchange([add('never'), add('')]));
  assert.equal(memory.listFull('').global.length, 0);
  const refused = add('__proto__'), ok = add('其他记忆正常保留');
  const reply = exchange([refused, ok]);
  assert.deepEqual(reply.declined, [refused.key]);
  assert.deepEqual(reply.ack, [ok.key]);
  assert.deepEqual(reply.facts.map(f => f.text), [ok.text]);
});

test('temporary facts, directives, guesses, blocked scopes and forget-filtered text stay private', t => {
  const { memory, exchange, state, now, turn } = setup(t);
  for (const [text, opts] of [['不应同步', {}], ['临时', { validUntil: now() + 5000 }], ['短期', { tier: 'short' }],
    ['猜测', { status: 'guess' }], ['指令', { directive: true }], ['过期', { validUntil: now() - 20 }]]) {
    memory.add('', text, 'global', opts);
  }
  memory.add(alice.chatId, '已关闭的私聊', 'chat');
  const question = turn();
  state.enabled = false;
  const result = exchange([add('不应同步'), add('禁止写入', address(app, alice))], [question]);
  assert.deepEqual(result.facts, []);
  assert.equal(result.declined.length, 2);
  assert.equal(turn(), null);
});

test('mobile-first notes are scoped, migrate once, and can be archived before migration', t => {
  const { state, exchange, memory, link, data, turn } = setup(t);
  state.chats = [];
  const row = turn();
  const facts = exchange([add('等待匹配', row), add('可归档', row)], [row]).facts;
  assert.equal(facts.length, 2);
  assert.equal(memory.listFull(alice.chatId).chat.length, 0);
  assert.match(link.context(data(), app, alice, 'other'), /等待匹配/);
  assert.equal(link.context(data(), app, group, 'other'), '');
  exchange([archive(facts.find(f => f.text === '可归档'))], [row]);
  state.chats.push(alice);
  assert.deepEqual(exchange([], [row]).facts.map(f => f.text), ['等待匹配']);
  assert.equal(data().waiting.length, 0);
  assert.deepEqual(memory.listFull(alice.chatId).chat.map(f => f.text), ['等待匹配']);
});

test('recent exchanges never become incoming events, reply to themselves, or cross members', t => {
  const { link, data, turn, exchange, now, state } = setup(t);
  const rows = Array.from({ length: 8 }, (_, i) => turn('g' + i, group, now() - i));
  const result = exchange([], [...rows, turn('old', alice, now() - WINDOW - 1)]);
  assert.equal(data().phone.length, 5);
  assert.deepEqual(result.turns, []);
  const history = link.context(data(), app, group, 'g0');
  assert.match(history, /回答 g1/);
  assert.doesNotMatch(history, /回答 g0|回答 g5/);
  assert.equal(link.context(data(), app, { ...group, senderId: 'open_b' }), '');
  assert.equal(link.context(data(), app, alice), '');
  assert.equal(link.context(data(), app + '1', group), '');
  assert.equal(recent([rows[0], rows[0]], now()).length, 1);
  state.at += WINDOW + 1;
  assert.equal(link.context(data(), app, group), '');
});

test('only attributable private journal pairs are included, with no file paths or action commands', t => {
  const { link, now } = setup(t, { recentPrivate: chatId => [
    { chatId, role: 'user', id: 'a', eventIds: ['a'], at: now(), text: '问题' },
    { chatId, role: 'bot', id: 'a:bot', at: now(), text: '答复<<image: /should/not/share>>' },
    { chatId, role: 'user', id: 'b', eventIds: ['b'], at: now(), text: '无答复' },
    { chatId, role: 'user', id: 'c', eventIds: ['b', 'c'], at: now(), text: '合并消息' },
    { chatId, role: 'bot', id: 'c:bot', at: now(), text: '批量答复' },
  ] });
  const rows = link.initialTurns(app);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].scene, 'DIRECT');
  assert.match(rows[0].answer, /答复/);
  assert.doesNotMatch(JSON.stringify(rows), /should|open_a|无答复|合并消息/);
});

async function invite(desktop) {
  const info = await desktop.panel('start', '127.0.0.1');
  assert.equal(info.inviting, true);
  const [prefix, host, port, pin, code] = info.invitation.split(':');
  assert.equal(prefix, 'ROOST1');
  assert.match(pin, /^[A-Z0-9]{20}$/);
  assert.match(code, /^\d{6}$/);
  assert.equal('invitation' in await desktop.panel(), false);
  const token = secret();
  function send(op, fields = {}, ready = () => {}, endpoint = Number(port)) {
    return new Promise((resolve, reject) => {
      // The test pins the invitation's certificate before sending any request.
      const socket = connect({ host, port: endpoint, rejectUnauthorized: false, minVersion: 'TLSv1.3' });
      let body = Buffer.alloc(0);
      socket.setTimeout(3000, () => socket.destroy(new Error('Timed out')));
      socket.once('error', reject);
      socket.on('secureConnect', () => {
        if (linkPin(socket.getPeerCertificate().raw) !== pin) return socket.destroy(new Error('Pin mismatch'));
        const data = Buffer.from(JSON.stringify({ v: 1, token, bot: fingerprint('bot', app), op, ...fields }));
        const header = Buffer.alloc(4);
        header.writeUInt32BE(data.length);
        socket.write(header.subarray(0, 2));
        socket.write(Buffer.concat([header.subarray(2), data]), () => ready(socket));
      });
      socket.on('data', b => { body = Buffer.concat([body, b]); });
      socket.on('end', () => {
        if (body.length < 4 || body.readUInt32BE() !== body.length - 4) return reject(new Error('Incomplete response'));
        resolve(JSON.parse(body.subarray(4)));
      });
    });
  }
  return { send, code, token };
}

test('pinned TLS pair, first sync, host payload, wait wake, pause/resume, restart and revocation', async t => {
  const { start, dir, state, batch, turn, now } = setup(t);
  const pc = start();
  const { send, code, token } = await invite(pc);
  assert.equal((await send('pair', { code, bot: secret() })).error, 'account');
  assert.equal((await send('pair', { code })).ok, true);
  assert.equal((await send('pair', { code })).ok, false);
  assert.equal((await send('sync', { ...batch(), token: secret() })).error, 'auth');
  assert.equal((await send('sync', batch([], [], { at: now() - 120001 }))).error, 'clock');
  const file = join(dir, 'secrets', 'memory-link-v1.json');
  assert.equal(readFileSync(file, 'utf8').includes(token), false);
  const payload = await createPayloadBuilder({})({
    eventId: 'evt', msgId: 'qq', chat: { chatId: alice.chatId, kind: 'c2c' },
    sender: { openid: alice.senderId }, content: '桌面问题',
  });
  assert.equal(payload.qqMessageId, 'qq');
  const chat = chatOf(payload);
  pc.record(chat, payload, '桌面回答', now());
  pc.record(chat, { ...payload, adapter: 'other', qqMessageId: 'fake' }, '模拟', now());
  pc.record(chat, { ...payload, batch: { count: 2 }, qqMessageId: 'batch' }, '多人', now());
  const phone = turn('phone');
  const req = batch([add('双向同步')], [phone]);
  const response = await send('sync', req);
  assert.equal(response.ok, true);
  assert.equal(response.turns.length, 1);
  assert.equal(response.turns[0].id, fingerprint('message', app, 'DIRECT', alice.chatId, 'qq'));
  assert.equal(response.turns[0].answer, '桌面回答');
  assert.deepEqual(response.facts.map(f => f.text), ['双向同步']);
  assert.match(pc.context(chat, payload), /回答 phone/);
  assert.equal('history' in await pc.panel(), false);
  const history = (await pc.panel('history')).history;
  assert.equal(history[0].answer, '回答 phone');
  assert.equal(history[0].label, 'KYGRX');
  assert.equal('thread' in history[0], false);
  state.enabled = false;
  assert.deepEqual((await pc.panel('history')).history, []);
  state.enabled = true;
  assert.equal(pc.context(chat, { ...payload, qqMessageId: 'phone' }), '');
  assert.equal((await send('sync', batch([], [turn('qq')]))).turns.length, 0);
  let dispatched;
  const connected = new Promise(resolve => { dispatched = resolve; });
  const wait = send('wait', {}, dispatched);
  await connected;
  await delay(35);
  assert.equal((await pc.panel('sync')).pending, true);
  assert.equal((await wait).ok, true);
  assert.equal((await send('sync', req)).ok, true);
  assert.equal((await pc.panel()).pending, false);
  state.profile = 'changed';
  assert.equal((await send('sync', req)).error, 'account');
  assert.equal(pc.context(chat, payload), '');
  state.profile = 'original';
  state.app = '223456789';
  assert.equal((await send('sync', req)).error, 'account');
  state.app = app;
  assert.equal((await pc.panel('pause')).enabled, false);
  assert.equal((await pc.panel('history')).ok, false);
  assert.equal(pc.context(chat, payload), '');
  assert.equal((await pc.panel('resume')).enabled, true);
  assert.equal((await send('sync', req)).ok, true);
  pc.close();
  const next = start();
  await next.restore();
  assert.equal((await next.panel()).paired, true);
  assert.equal((await send('sync', req)).ok, true);
  next.clear(alice.chatId);
  assert.equal((await send('sync', req)).turns.length, 0);
  assert.equal(next.context(chat, payload), '');
  assert.equal((await send('unlink')).ok, true);
  assert.equal((await next.panel()).paired, false);
  assert.equal(existsSync(file), false);
  assert.equal(createMemory().listFull('').global.some(f => f.text === '双向同步'), true);
});

test('manual presence has no memory traffic and switching ports preserves the paired certificate and outbox', async t => {
  const { start, batch, turn } = setup(t);
  let resets = 0;
  const pc = start({ settings: { reset: () => resets++, status: () => ({}) } });
  const { send, code } = await invite(pc);
  await send('pair', { code });
  assert.equal(resets, 1);
  const mobile = { v: 1, state: 'online', automatic: false, pending: 2 };
  const presence = await send('presence', { mobile });
  assert.equal(presence.ok, true);
  assert.equal('facts' in presence, false);
  assert.equal((await pc.panel('sync')).pending, false);
  assert.equal((await pc.panel()).phoneMode, 'manual');
  assert.equal((await pc.panel()).phonePending, 2);
  assert.equal((await pc.panel()).last, 0);
  await send('sync', { ...batch([], [turn('moving')]), mobile });
  const moved = await pc.panel('relocate', '127.0.0.1');
  assert.equal(moved.paired, true);
  assert.equal(moved.received, 1);
  assert.equal((await send('presence', { mobile }, undefined, moved.port)).ok, true);
  assert.equal(resets, 1);
  await pc.panel('unpair');
  assert.equal(resets, 2);
  pc.close();
  assert.equal(resets, 3);
});

test('both handoff directions require a fresh sync, a confirmed stop and one matching nonce', async t => {
  const { start, state, batch } = setup(t);
  let live = 'offline', starts = 0, stops = 0, confirmed = false, reads = 0;
  const pc = start({ handoff: {
    status: () => live, refresh: async () => { reads++; },
    start: async () => { starts++; live = 'online'; return true; },
    stop: async () => { stops++; if (confirmed) live = 'offline'; return confirmed; },
  } });
  const { send, code } = await invite(pc);
  await send('pair', { code });
  const mobile = { v: 1, state: 'online', automatic: true, pending: 0 };
  const offline = { ...mobile, state: 'offline' };
  await send('presence', { mobile });
  assert.equal((await pc.panel()).handoffReady, true);
  assert.equal((await pc.panel('takeover')).switching, true);
  const { desktop } = await send('sync', { ...batch(), mobile });
  assert.equal(reads, 4, 'presence, status, takeover and sync each inspect the live QQ account');
  assert.equal(desktop.target, 'desktop');
  const attempt = { mobile: offline, target: desktop.target, nonce: desktop.nonce };
  assert.equal((await send('handoff', { ...attempt, mobile })).error, 'handoff');
  assert.equal((await send('handoff', { ...attempt, target: 'phone' })).error, 'handoff');
  assert.equal(starts, 0);
  assert.equal((await send('handoff', attempt)).ok, true);
  assert.equal((await send('handoff', attempt)).error, 'handoff');
  assert.equal(starts, 1);
  const ask = async () => {
    const { desktop: grant } = await send('sync', { ...batch(), mobile: offline, takeover: 'phone' });
    assert.equal(grant.target, 'phone');
    return { mobile: offline, target: 'phone', nonce: grant.nonce };
  };
  const expired = await ask();
  state.at += 18001;
  assert.equal((await send('handoff', expired)).error, 'handoff');
  assert.equal(stops, 0);
  const changed = await ask();
  pc.settingsChanged();
  assert.equal((await send('handoff', changed)).error, 'handoff');
  assert.equal(stops, 0);
  assert.equal((await send('handoff', await ask())).error, 'handoff');
  assert.equal(stops, 1);
  confirmed = true;
  const next = await ask();
  const reply = await send('handoff', next);
  assert.equal(reply.nonce, next.nonce);
  assert.equal(reply.stopped, true);
  assert.equal(reply.desktop.state, 'offline');
  assert.equal(stops, 2);
  assert.equal((await send('handoff', next)).error, 'handoff');
  assert.equal(stops, 2);
});

test('a silent or disconnected phone cannot cause a desktop start on a later sync', async t => {
  const { start, state, batch } = setup(t);
  let starts = 0;
  const pc = start({ handoff: { status: () => 'offline', start: () => { starts++; return true; } } });
  const { send, code } = await invite(pc);
  await send('pair', { code });
  const mobile = { v: 1, state: 'online', automatic: true, pending: 0 };
  await send('presence', { mobile });
  assert.equal((await pc.panel('takeover')).pending, true);
  state.at += 45001;
  const expired = await pc.panel();
  assert.equal(expired.switching, false);
  assert.equal(expired.pending, false);
  assert.equal((await send('sync', { ...batch(), mobile })).desktop.nonce, undefined);
  await pc.panel('takeover');
  const { desktop } = await send('sync', { ...batch(), mobile });
  assert.equal(desktop.target, 'desktop');
  assert.equal((await pc.panel('pause')).paused, true);
  await pc.panel('resume');
  const reply = await send('handoff', { nonce: desktop.nonce, target: 'desktop', mobile: { ...mobile, state: 'offline' } });
  assert.equal(reply.error, 'handoff');
  assert.equal(starts, 0);
});

test('persona consent, profile isolation, revoked offers, conflicts and restoration use the paired TLS session', async t => {
  const { dir, state, now, batch, turn, start } = setup(t);
  const personas = createPersonas({ dataDir: dir });
  const initial = '---\nlabel: 小雨\nselfName: 雨\ntools: [read]\nprivate: never-link\n---\n原人格\n## 世界书\n雨 | 喜欢小雨';
  personas.save('original', initial);
  const persona = createPersonaBridge({ personas, current: () => ({ id: state.profile }),
    activate(id) { state.profile = id; } });
  let scope = 'private';
  const options = { persona, scopeOf: () => scope };
  let pc = start(options);
  const { send, code } = await invite(pc);
  const local = portablePersona({ label: '手机自定义', text: '来自手机\n## 说话示例\n你好' });
  const ask = (source, more = {}) => send('persona', { at: now(), source, local: local.hash, ...more });
  assert.equal((await send('pair', { code })).ok, true);
  assert.deepEqual(await ask('pc'), { ok: true, status: 'off' });
  const ordinary = await send('sync', batch([], [turn()]));
  assert.equal(ordinary.personaAllowed, false);
  assert.ok(!JSON.stringify(ordinary).includes('原人格'));
  assert.equal((await pc.panel()).received, 1);
  assert.equal((await pc.panel('persona-on')).personaAllowed, true);
  const pending = await ask('pc', { pending: true });
  assert.equal(pending.status, 'pending');
  assert.equal(pending.flush, true);
  const flushed = await send('sync', { ...batch([add('原人格记忆')]), flush: true, personaHead: '' });
  assert.equal(flushed.waiting, 0);
  assert.equal(flushed.ack.length, 1);
  const desktop = await ask('pc');
  assert.equal(desktop.status, 'pull');
  assert.deepEqual(desktop.card, { label: '小雨', selfName: '雨', text: '原人格\n## 世界书\n雨 | 喜欢小雨' });
  assert.doesNotMatch(JSON.stringify(desktop), /tools|never-link/);
  const offer = await ask('phone');
  assert.equal(offer.status, 'upload');
  const upload = { permit: offer.permit, expected: offer.expected, card: local.card };
  await pc.panel('persona-off');
  assert.equal((await ask('phone', upload)).status, 'off');
  await pc.panel('persona-on');
  assert.equal((await ask('phone', upload)).status, 'conflict');
  assert.equal(state.profile, 'original');
  const fresh = await ask('phone');
  const fields = { permit: fresh.permit, expected: fresh.expected, card: { ...local.card, tools: null, path: '../original' } };
  assert.equal((await ask('phone', { ...fields, pending: true })).status, 'pending');
  assert.equal((await ask('phone', { ...fields, card: { ...local.card, label: 'bad\ntools: null' } })).error, 'persona');
  assert.equal((await ask('phone', fields)).status, 'saved');
  assert.match(state.profile, /^phone-/);
  assert.deepEqual(personas.read(state.profile).tools, []);
  assert.equal(personas.read('original').raw, initial);
  assert.equal((await pc.panel()).received, 0, 'old phone turns stay out of the new profile');
  assert.equal((await send('sync', batch([add('不可以写入')]))).error, 'profile');
  assert.equal((await send('sync', { ...batch(), personaHead: local.hash })).ok, true);
  assert.equal((await ask('auto', { base: local.hash })).status, 'same');
  pc.close();
  pc = start(options);
  await pc.restore();
  assert.equal((await pc.panel()).personaActive, true);
  state.profile = 'original';
  assert.equal((await send('sync', { ...batch(), personaHead: local.hash })).error, 'profile');
  assert.equal((await ask('auto', { base: local.hash })).status, 'pull');
  scope = 'different';
  state.profile = 'other';
  assert.equal((await ask('pc')).error, 'account');
  state.app = '9000000';
  assert.equal((await ask('pc')).error, 'account');
  await pc.panel('unpair');
});

test('expired, cancelled and five failed invitations cannot be redeemed', async t => {
  const { start, state } = setup(t);
  const pc = start();
  const first = await invite(pc);
  const wrong = first.code === '123456' ? '123457' : '123456';
  for (let i = 0; i < 5; i++) assert.equal((await first.send('pair', { code: wrong })).error, 'invite');
  assert.equal((await pc.panel()).enabled, false);
  const second = await invite(pc);
  state.at += 300001;
  assert.equal((await second.send('pair', { code: second.code })).error, 'invite');
  assert.equal((await pc.panel()).enabled, false);
  await invite(pc);
  assert.equal((await pc.panel('cancel')).enabled, false);
});
