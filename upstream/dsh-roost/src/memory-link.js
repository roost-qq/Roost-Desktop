/** One explicitly paired phone, one selected LAN adapter, no HTTP or QQ control surface. */
import { createServer } from 'node:tls';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { lstatSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { writeJsonAtomic } from './atomic.js';
import { createLinkIdentity, linkPin } from './memory-link-tls.js';
import { address, emptyLinkedData, fingerprint, ID, recent } from './memory-link-data.js';
import { resolvePersona } from './linked-persona.js';

const MAX_BYTES = 2 * 1024 * 1024;
const digest = value => createHash('sha256').update(value).digest('hex');
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const failure = error => ({ ok: false, error });

export function lanIPv4(ip) {
  return typeof ip === 'string' && isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);
}

export function lanAdapters() {
  const choices = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const item of list || []) {
      if (item.internal || !lanIPv4(item.address) || !isIPv4(item.netmask)) continue;
      choices.push({ name, ip: item.address, mask: item.netmask });
    }
  }
  return choices.sort((a, b) => Number(/virtual|vEthernet|vmware|vpn|tun/i.test(a.name)) -
    Number(/virtual|vEthernet|vmware|vpn|tun/i.test(b.name)));
}

export function sameLan(adapter, remote) {
  if (!lanIPv4(remote)) return false;
  const host = adapter.ip.split('.'), other = remote.split('.');
  return adapter.mask.split('.').every((mask, i) => (host[i] & mask) === (other[i] & mask));
}

/** Do not use a stale share URL, a user-supplied account number, or an arbitrary first bot. */
export function configuredBot(root) {
  try {
    const dir = join(root, 'config', 'bots');
    if (!lstatSync(dir).isDirectory()) return '';
    const ids = new Set();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.name.endsWith('.json')) continue;
      if (!entry.isFile()) return '';
      const path = join(dir, entry.name);
      if (lstatSync(path).size > 1024 * 1024) return '';
      const bot = JSON.parse(readFileSync(path, 'utf8'));
      if (bot.enabled === false || !bot.appId) continue;
      const id = String(bot.appId).trim();
      if (!/^\d{5,20}$/.test(id)) return '';
      ids.add(id);
    }
    return ids.size === 1 ? [...ids][0] : '';
  } catch { return ''; }
}

// One bounded, length-prefixed JSON request per mutually authenticated exchange.
// The only pre-authenticated operation is a rate-limited invitation redemption.
function receiveFrame(socket, respond) {
  const header = Buffer.alloc(4);
  let n = 0, data;
  const read = chunk => {
    if (n < 4) {
      const used = chunk.copy(header, n, 0, 4 - n);
      n += used;
      if (n !== 4) return;
      const size = header.readUInt32BE();
      if (size < 2 || size > MAX_BYTES) return socket.destroy();
      data = Buffer.alloc(size);
      chunk = chunk.subarray(used);
    }
    if (n - 4 + chunk.length > data.length) return socket.destroy();
    n += chunk.copy(data, n - 4);
    if (n !== 4 + data.length) return;
    socket.off('data', read);
    // Keep reading so peer disconnects are noticed during a long poll.
    socket.on('data', () => socket.destroy());
    let value;
    try { value = JSON.parse(data.toString('utf8')); } catch { return socket.destroy(); }
    respond(value);
  };
  socket.on('data', read);
}

function sendFrame(socket, result) {
  if (socket.destroyed || socket.writableEnded) return;
  const body = Buffer.from(JSON.stringify(result));
  if (body.length > MAX_BYTES) return sendFrame(socket, failure('limit'));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  socket.end(Buffer.concat([size, body]));
}

export function createMemoryLink({
  dataDir, botOf, profileOf, scopeOf = () => '', persona = null, memory,
  adapters = lanAdapters, local = sameLan, now = Date.now,
}) {
  const folder = join(dataDir, 'secrets');
  const file = join(folder, 'memory-link-v1.json');
  let peer = null, invite = null, timer, server, waiter, starting = false, disposed = false;
  let problem = '', requestAt = 0, liveAt = 0, health;
  const sockets = new Set();
  const available = () => adapters().filter(a => isIPv4(a.ip) && isIPv4(a.mask));
  let revision = 0;
  function version() {
    // Only an opaque revision is returned. Idle polls need no sessions, facts or conversation text.
    try {
      const stat = lstatSync(join(dataDir, 'memory.json'), { throwIfNoEntry: false });
      return fingerprint('revision', revision, stat?.mtimeMs || 0, stat?.size || 0, stat?.ino || 0,
        peer?.persona ? personaHash() : '');
    } catch { return ''; }
  }
  function store(next) {
    if (lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Link storage');
    writeJsonAtomic(file, next, { mode: 0o600, indent: 0 });
    peer = next;
    revision++;
  }
  function personaHash() {
    try { return persona?.read().hash || ''; } catch { return ''; }
  }
  function sameScope(target) {
    return Boolean(persona && target?.scope && target.scope === scopeOf());
  }
  function valid(target) {
    const app = botOf();
    const profile = profileOf();
    return Boolean(target && app && target.bot === fingerprint('bot', app) && profile &&
      (target.profile === profile || (target.persona && sameScope(target))));
  }
  // The control channel can negotiate a new default. Memory may only ever
  // cross the exact profile that both ends have acknowledged.
  function aligned() {
    return valid(peer) && peer.profile === profileOf() &&
      (!peer.persona?.head || (sameScope(peer) && peer.persona.head === personaHash()));
  }
  function wake() {
    const current = waiter;
    waiter = null;
    current?.();
  }
  function stop(except) {
    clearTimeout(timer);
    invite = null;
    liveAt = 0;
    requestAt = 0;
    waiter = null;
    const previous = server;
    server = null;
    previous?.close();
    for (const socket of sockets) if (socket !== except) socket.destroy();
  }
  function revoke(except) {
    stop(except);
    if (lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Link storage');
    rmSync(file, { force: true });
    peer = null;
    problem = '';
  }
  function status() {
    if (invite && invite.expires <= now()) stop();
    const current = peer || invite;
    const app = botOf();
    const choices = available().map(({ ip, name }) => ({ ip, name }));
    const reason = problem || (!app ? '请在电脑上配置并启用一个 QQ 机器人。多机器人同时启用时暂停联动。' :
      !profileOf() ? '请先在电脑上启用记忆，并检查人格隔离设置。' :
      current && !valid(current) ? '当前机器人或人格与配对时不同，已暂停同步。请切回原配置或解除配对。' :
      !choices.length ? '暂未发现局域网地址，请连接家庭 Wi-Fi 或有线网络。' :
      current && !choices.some(a => a.ip === current.ip) ? '原局域网地址已变化，请解除配对后重新连接。' : '');
    return { ok: true, choices, paired: Boolean(peer), inviting: Boolean(invite), expires: invite?.expires || 0,
      ip: current?.ip || '', port: current?.port || 0, masked: app ? '•••• ' + app.slice(-4) : '',
      enabled: Boolean(server?.listening), paused: Boolean(peer?.paused),
      online: Boolean(peer && !peer.paused && liveAt && now() - liveAt < 60000 && valid(peer)),
      last: peer?.data.last || 0, facts: peer?.data.count || 0,
      received: peer && !peer.paused && aligned() ? memory.preview(peer.data, app).length : 0,
      personaSupported: Boolean(persona), personaAllowed: Boolean(peer?.persona),
      personaActive: Boolean(peer?.persona?.head && aligned()), personaConflict: peer?.persona?.conflict === true,
      waitingFacts: peer?.data.waiting.length || 0,
      pending: requestAt > 0 && now() - requestAt < 60000, reason };
  }

  function respond(socket, message) {
    if (!message || message.v !== 1 || typeof message.token !== 'string' || !ID.test(message.token)) {
      return sendFrame(socket, failure('auth'));
    }
    const tokenHash = digest(message.token);
    if (message.op === 'pair' && invite) {
      if (now() >= invite.expires || !equal(invite.code, message.code)) {
        sendFrame(socket, failure('invite'));
        if (now() >= invite.expires || --invite.attempts <= 0) stop(socket);
        return;
      }
      if (message.bot !== invite.bot || !valid(invite)) return sendFrame(socket, failure('account'));
      const { ip, port, bot, profile, identity } = invite;
      const data = emptyLinkedData();
      data.local = memory.initialTurns(botOf());
      store({ version: 1, ip, port, bot, profile, identity, tokenHash, data, paused: false, scope: scopeOf() });
      invite = null;
      clearTimeout(timer);
      liveAt = now();
      return sendFrame(socket, { ok: true });
    }
    if (!peer || peer.paused || !equal(peer.tokenHash, tokenHash)) return sendFrame(socket, failure('auth'));
    if (message.op === 'unlink') {
      revoke(socket);
      return sendFrame(socket, { ok: true });
    }
    if (message.bot !== peer.bot || !valid(peer)) return sendFrame(socket, failure('account'));
    liveAt = now();
    if (message.op === 'wait') {
      const refresh = () => requestAt > 0 || !message.revision || message.revision !== version() ||
        now() - peer.data.last >= 300000 || now() < peer.data.last || !valid(peer);
      if (requestAt || (message.revision && refresh())) return sendFrame(socket, { ok: true, refresh: true });
      // Wake a connected client for a PC action or change. Timeout also catches
      // ordinary fact edits made through the native desktop management screens.
      const release = (changed = true) => {
        clearTimeout(timeout);
        if (waiter === release) waiter = null;
        if (!socket.destroyed && peer) sendFrame(socket, { ok: true, refresh: changed || refresh() });
      };
      const timeout = setTimeout(() => release(false), 25_000);
      timeout.unref?.();
      socket.setTimeout(32000);
      socket.once('close', () => { clearTimeout(timeout); if (waiter === release) waiter = null; });
      if (waiter) wake();
      waiter = release;
      return;
    }
    if (!['sync', 'persona'].includes(message.op)) return sendFrame(socket, failure('invalid'));
    if (Math.abs(Number(message.at) - now()) > 120_000 || !Number.isSafeInteger(message.at)) {
      return sendFrame(socket, failure('clock'));
    }
    if (message.op === 'persona') {
      if (!peer.persona || !sameScope(peer)) return sendFrame(socket, { ok: true, status: 'off' });
      let result;
      try {
        result = resolvePersona(persona, peer.persona,
          peer.data.waiting.length ? { ...message, pending: true } : message);
      }
      catch { return sendFrame(socket, failure('persona')); }
      if (result.status === 'conflict') {
        if (!peer.persona.conflict) store({ ...peer, persona: { ...peer.persona, conflict: true } });
      } else if (result.hash) {
        const profile = profileOf();
        if (!profile || !sameScope(peer)) return sendFrame(socket, failure('account'));
        const switched = peer.profile !== profile || (peer.persona.head && peer.persona.head !== result.hash);
        const data = switched ? emptyLinkedData() : peer.data;
        if (switched || result.hash !== peer.persona.head || peer.persona.conflict) {
          store({ ...peer, data, profile, persona: { permit: peer.persona.permit, head: result.hash } });
        }
      }
      return sendFrame(socket, { ok: true, ...result });
    }
    if (peer.persona && message.personaOff === true && (peer.persona.head || peer.persona.conflict)) {
      store({ ...peer, persona: { permit: peer.persona.permit } });
    }
    if (!aligned() || (peer.persona?.head && message.personaHead !== peer.persona.head)) {
      return sendFrame(socket, failure('profile'));
    }
    const { next, response } = memory.exchange(peer.data, botOf(), message);
    store({ ...peer, data: next });
    requestAt = 0;
    sendFrame(socket, { ...response, revision: version(), ...(persona ? { personaAllowed: !!peer.persona } : {}) });
  }

  async function listen(target) {
    const adapter = available().find(a => a.ip === target.ip);
    if (!adapter || disposed) throw new Error('Adapter unavailable');
    const active = createServer({ ...target.identity, minVersion: 'TLSv1.3',
      handshakeTimeout: 7000, requestCert: false }, socket => {
      socket.on('error', () => socket.destroy());
      if (server !== active || disposed || !local(adapter, socket.remoteAddress)) return socket.destroy();
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.setTimeout(10000, () => socket.destroy());
      receiveFrame(socket, message => {
        if (server !== active || disposed) return socket.destroy();
        try { respond(socket, message); }
        catch { sendFrame(socket, failure('storage')); }
      });
    });
    active.maxConnections = 8;
    server = active;
    await new Promise((resolve, reject) => {
      active.once('error', reject);
      active.once('listening', () => {
        active.removeListener('error', reject);
        active.on('error', () => {
          if (server === active) { stop(); problem = '联动服务已停止，请重新启用。'; }
        });
        resolve();
      });
      active.listen({ host: adapter.ip, port: target.port, exclusive: true });
    });
    if (server !== active || disposed) { active.close(); throw new Error('Stopped'); }
    active.unref();
  }

  async function panel(action = 'status', ip = '') {
    if (action === 'status') return status();
    if (action === 'history') {
      if (!peer || peer.paused || !aligned() || disposed) return { ok: false, message: '请先恢复联动。' };
      return { ...status(), history: memory.preview(peer.data, botOf()) };
    }
    if (starting || disposed) return { ok: false, message: '正在切换联动状态，请稍后重试。' };
    starting = true;
    try {
      if (action === 'unpair') revoke();
      else if (action === 'cancel' && !peer) stop();
      else if (action === 'start' && !peer) {
        const app = botOf();
        const profile = profileOf();
        if (!app || !profile || !available().some(a => a.ip === ip)) return { ok: false, message: '请检查机器人、记忆开关和局域网地址。' };
        stop();
        problem = '';
        const code = String(randomInt(1000000)).padStart(6, '0');
        const identity = createLinkIdentity(now());
        const candidate = { ip, port: 0, identity, bot: fingerprint('bot', app), profile };
        await listen(candidate);
        candidate.port = server.address().port;
        invite = { ...candidate, code, attempts: 5, expires: now() + 300_000 };
        timer = setTimeout(() => { if (invite) stop(); }, 300_000);
        timer.unref?.();
        return { ...status(), invitation: ['ROOST1', ip, candidate.port, linkPin(identity.cert), code].join(':') };
      } else if (action === 'persona-on' && peer && !peer.persona && persona && scopeOf()
          && profileOf() && (valid(peer) || (sameScope(peer) && peer.bot === fingerprint('bot', botOf())))) {
        store({ ...peer, scope: scopeOf(), persona: { permit: randomBytes(32).toString('base64url') } });
        if (!peer.paused && !server?.listening) await listen(peer);
        wake();
      } else if (action === 'persona-off' && peer?.persona) {
        store({ ...peer, persona: null });
        wake();
      } else if (action === 'pause' && peer) {
        store({ ...peer, paused: true });
        stop();
      } else if (action === 'resume' && peer && !server?.listening && valid(peer)) {
        await listen(peer);
        store({ ...peer, paused: false });
        problem = '';
      } else if (action === 'sync' && peer && server?.listening && valid(peer)) {
        requestAt = now();
        wake();
      } else return { ok: false, message: '当前状态已变化，请刷新后重试。' };
      return status();
    } catch {
      stop();
      problem = '联动未能启动或保存，请检查网卡、端口占用和本机存储。';
      return { ok: false, message: problem };
    } finally { starting = false; }
  }

  async function restore() {
    try {
      if (disposed || peer || server || starting) return;
      if (!health) {
        // Windows can start the app before Wi-Fi, and can suspend the selected adapter on sleep.
        health = setInterval(() => {
          if (disposed || starting || !peer || peer.paused) return;
          try {
            const ready = valid(peer) && available().some(a => a.ip === peer.ip);
            if (!ready && server) stop();
            else if (ready && !server) void panel('resume');
          } catch { stop(); }
        }, 20000);
        health.unref?.();
      }
      if (lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Link folder');
      const info = lstatSync(file, { throwIfNoEntry: false });
      if (!info) return;
      if (!info.isFile() || info.nlink !== 1 || info.size > 4 * 1024 * 1024) throw new Error('Link storage');
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      if (saved?.version !== 1 || !/^[a-f0-9]{64}$/.test(saved.tokenHash) || !ID.test(saved.bot) ||
          !Number.isInteger(saved.port) || saved.port <= 1024 || saved.port > 65535 ||
          !['done', 'waiting', 'phone', 'local'].every(k => Array.isArray(saved.data?.[k]))) throw new Error('Bad state');
      if (saved.persona && (!ID.test(saved.persona.permit) || !saved.scope ||
          (saved.persona.head && !ID.test(saved.persona.head)))) throw new Error('Bad persona grant');
      peer = saved;
      if (!peer.paused && valid(peer)) await panel('resume');
    } catch { problem = '无法读取已有的配对，请解除配对后重新连接。'; }
  }

  function usable(chat, payload) {
    return peer && !peer.paused && !disposed && payload?.adapter === 'roost-host' &&
      !(payload?.eventIds?.length > 1 || payload?.batch?.count > 1) &&
      !/^api-|^sim:/i.test(String(payload.id)) && aligned() && address(botOf(), chat)?.thread;
  }
  return {
    restore, panel,
    personaChanged() { if (peer?.persona) wake(); },
    context(chat, payload) {
      try {
        return usable(chat, payload) ? memory.context(peer.data, botOf(), chat, payload.qqMessageId) : '';
      } catch { return ''; }
    },
    record(chat, payload, reply, at) {
      try {
        if (!usable(chat, payload)) return;
        const t = memory.makeTurn(botOf(), chat, payload.qqMessageId || payload.id, payload.text, reply, at);
        if (!t || t.at <= (peer.data.cleared[t.room] || 0)) return;
        store({ ...peer, data: { ...peer.data, local: recent([t, ...peer.data.local], now()) } });
        wake();
      } catch { problem = '本次对话未能写入联动缓存，原有回复不受影响。'; }
    },
    clear(chatId) {
      if (!peer || !chatId) return;
      const app = botOf();
      if (!app || fingerprint('bot', app) !== peer.bot) return;
      const rooms = ['c2c', 'group'].map(kind => address(app, { chatId, kind })?.room).filter(Boolean);
      const data = { ...peer.data, cleared: { ...peer.data.cleared } };
      for (const room of rooms) data.cleared[room] = now();
      for (const key of ['local', 'phone', 'waiting']) data[key] = data[key].filter(t => !rooms.includes(t.room));
      peer = { ...peer, data };
      try { store(peer); }
      catch { stop(); problem = '联动缓存清理未能保存，已暂停联动，请解除配对。'; }
      wake();
    },
    close() { disposed = true; clearInterval(health); stop(); },
  };
}
