import { randomBytes } from 'node:crypto';
import { address, ID } from './memory-link-data.js';
import { createPersonaBridge, portablePersona } from './linked-persona.js';

const check = value => { if (!value) throw new Error('Unusable settings'); };
const plugins = ['dice', 'echo'];
const kinds = ['rules', 'bindings', ...plugins];
function validate(kind, data) {
  if (kind === 'rules') {
    check(typeof data.direct === 'boolean' && typeof data.group === 'boolean' && (data.direct || data.group));
    return { direct: data.direct, group: data.group };
  }
  if (plugins.includes(kind)) {
    check(typeof data.enabled === 'boolean');
    return { enabled: data.enabled };
  }
  check(kind === 'bindings' && Array.isArray(data.rows) && data.rows.length && data.rows.length <= 20);
  const seen = new Set();
  return { rows: data.rows.map(({ thread, card }) => {
    check(typeof thread === 'string' && ID.test(thread) && !seen.has(thread));
    seen.add(thread);
    return { thread, card: portablePersona(card).card };
  }) };
}
function describe(kind, data) {
  if (kind === 'rules') return '私聊' + (data.direct ? '开启' : '关闭') + '，默认群回复' + (data.group ? '开启' : '关闭');
  if (kind === 'bindings') return data.rows.length + ' 个私聊绑定';
  return (kind === 'dice' ? '掷骰子' : '回声') + (data.enabled ? '开启' : '关闭');
}

// One short-lived, locally requested transfer per pairing. No settings are sent by normal memory sync.
export function createSettingsBridge({ botOf, profileOf, config, patch, sessions, personas, setup, now = Date.now }) {
  let offer = null, note = '', generation = 0, busy = false;
  const reset = () => { offer = null; note = ''; generation++; };
  const valid = () => offer && offer.bot === botOf() && offer.profile === profileOf() &&
    now() >= offer.at && now() - offer.at < 300000;
  const wireStatus = () => {
    if (offer && !valid()) reset();
    if (!offer) return undefined;
    return { v: 1, id: offer.id, kind: offer.kind, direction: offer.direction, ready: !!offer.incoming,
      summary: offer.data ? describe(offer.kind, offer.data) : '' };
  };
  const status = () => ({ v: 1, ...wireStatus(), note, privateEnabled: config().group?.replyPrivate !== false });
  const known = () => {
    const ids = new Map();
    for (const chat of sessions()) {
      const row = address(botOf(), chat);
      if (row?.scene === 'DIRECT' && !config().persona?.bySender?.[chat.chatId] && chat.chatId !== 'prototype')
        ids.set(row.thread, chat.chatId);
    }
    return ids;
  };
  async function pluginState(id) {
    const rows = await setup.api('/api/plugins', { signal: AbortSignal.timeout(4000) });
    const item = Array.isArray(rows) && rows.find(x => x.id === id);
    check(item && typeof item.enabled === 'boolean');
    return { enabled: item.enabled };
  }
  const readCard = id => createPersonaBridge({ personas, current: () => ({ id }) }).read();
  async function read(kind) {
    if (plugins.includes(kind)) return pluginState(kind);
    if (kind === 'rules') return { direct: config().group?.replyPrivate !== false,
      group: (config().group?.responseDefault || 'chat') === 'chat' };
    const rows = [];
    for (const [thread, chat] of known()) {
      const id = config().persona?.byChat?.[chat];
      if (!id) continue;
      // The binding ID stays in the desktop snapshot. validate() drops it from the transfer.
      rows.push({ thread, id, card: readCard(id).card });
    }
    return { rows };
  }
  async function apply(current) {
    const { kind, data } = current;
    if (plugins.includes(kind)) {
      const local = await pluginState(kind);
      check(offer === current && valid());
      if (local.enabled !== data.enabled) {
        const target = '/api/plugins/' + kind + (data.enabled ? '/enable' : '/disable');
        check((await setup.api(target, { method: 'POST', body: '{}' }))?.ok);
      }
    } else if (kind === 'rules') {
      const mode = config().group?.responseDefault;
      patch({ group: { replyPrivate: data.direct, responseDefault: data.group ? 'chat' : mode === 'observe' ? 'observe' : 'off' } });
    } else {
      const ids = known();
      check(data.rows.every(r => ids.has(r.thread)));
      const byChat = Object.create(null);
      const pending = new Map();
      for (const row of data.rows) {
        const { raw, hash } = portablePersona(row.card);
        const id = 'phone-' + hash;
        const old = personas.read(id);
        if (old) check(old.raw === raw);
        else pending.set(id, raw);
        byChat[ids.get(row.thread)] = id;
      }
      // Preflight every existing card before writing even the first new file.
      for (const [id, raw] of pending) personas.save(id, raw);
      patch({ persona: { byChat } });
    }
  }
  async function panel(action, payload = {}) {
    if (busy) return { ok: false, message: '正在应用设置。' };
    busy = true;
    try {
      if (action === 'settings-cancel') reset();
      else if (action === 'settings-restore-private') {
        patch({ group: { replyPrivate: true } });
        reset();
      } else if (action === 'settings-apply') {
        check(valid() && offer.incoming && payload.id === offer.id);
        const current = offer;
        await apply(current);
        check(offer === current);
        reset();
        note = '已应用手机设置。';
      } else {
        check(action === 'settings-offer' && kinds.includes(payload.kind) && ['pc', 'phone'].includes(payload.direction));
        reset();
        const n = generation, bot = botOf(), profile = profileOf();
        const { kind, direction } = payload;
        const source = direction === 'pc' ? await read(kind) : null;
        const data = direction === 'pc' ? validate(kind, source) : null;
        const bindings = source?.rows && new Map(source.rows.map(r => [r.thread, r.id]));
        check(bot && profile && n === generation && bot === botOf() && profile === profileOf());
        offer = { bot, profile, kind, direction, data, bindings, at: now(), id: randomBytes(24).toString('base64url') };
        note = '请在手机设置里确认，5 分钟内有效。';
      }
      return { ok: true };
    } catch {
      return { ok: false, message: '操作未完成。请核对已安装插件、共同私聊和绑定，再重新发起。' };
    } finally { busy = false; }
  }
  function handle(message) {
    try {
      check(!busy && valid() && message.id === offer.id && !offer.incoming && message.kind === offer.kind);
      if (offer.direction === 'pc') {
        check(message.action === 'get');
        const { data, bindings } = offer;
        reset();
        if (bindings) {
          // A sender override, deleted chat or local edit may have revoked the original export.
          note = '私聊绑定已变化，请核对后重新发起。';
          const ids = known();
          for (const { thread, card } of data.rows) {
            check(ids.has(thread));
            const id = config().persona?.byChat?.[ids.get(thread)];
            check(id && id === bindings.get(thread) && readCard(id).hash === portablePersona(card).hash);
          }
        }
        note = '手机已取走设置，请在手机确认应用结果。';
        return { ok: true, data };
      }
      check(message.action === 'send');
      offer.data = validate(offer.kind, message.data);
      offer.incoming = true;
      note = '已收到手机设置，请核对后应用。';
      return { ok: true };
    } catch { return { ok: false, error: 'invalid' }; }
  }
  return { status, wireStatus, panel, handle, reset };
}
