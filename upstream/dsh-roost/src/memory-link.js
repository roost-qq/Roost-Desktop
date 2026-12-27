/** One paired phone and one selected adapter. Transfers require an active, freshly synced pairing. */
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
  handoff = null, settings = null,
  adapters = lanAdapters, local = sameLan, now = Date.now,
}) {
  const folder = join(dataDir, 'secrets');
  const file = join(folder, 'memory-link-v1.json');
  let peer = null, invite = null, timer, server, waiter, starting = false, disposed = false;
  let problem = '', requestAt = 0, liveAt = 0, health;
  let phone = null, requested = 0, ticket = null, transferring = false, transferNote = '';
  function desktopState() {
    try {
      const state = handoff?.status();
      return ['online', 'offline', 'busy'].includes(state) ? state : 'unknown';
    } catch { return 'unknown'; }
  }
  function present(message) {
    const info = message.mobile;
    if (info?.v !== 1 || typeof info.automatic !== 'boolean' ||
        !['online', 'offline', 'busy', 'unknown'].includes(info.state) ||
        !Number.isInteger(info.pending) || info.pending < 0 || info.pending > 64) return false;
    phone = { state: info.state, automatic: info.automatic, pending: info.pending, seen: now() };
    return true;
  }
  function fresh() {
    return Boolean(phone && now() >= phone.seen && now() - phone.seen < 60000 && !peer?.paused && valid(peer));
  }
  function expireTransfer() {
    if ((requested && (now() < requested || now() - requested >= 45000)) ||
        (ticket && (now() < ticket.at || now() - ticket.at >= 18000))) {
      if (requestAt === requested) requestAt = 0;
      requested = 0;
      ticket = null;
      transferNote = '切换已超时。请确认另一端已停止，再手动重新连接。';
    }
  }
  function summary() {
    expireTransfer();
    const pc = desktopState();
    const mobile = fresh() ? phone.state : 'unknown';
    const role = pc === 'online' ? mobile === 'online' ? 'both' : 'desktop' :
      mobile === 'online' ? 'phone' : pc === 'offline' && mobile === 'offline' ? 'offline' : 'unknown';
    return { role, desktopState: pc, phoneState: mobile,
      phoneMode: !phone ? 'unknown' : phone.automatic ? 'auto' : 'manual',
      phonePending: phone?.pending ?? null, handoff: transferNote, switching: !!(transferring || requested || ticket),
      handoffReady: Boolean(!transferring && !requested && !ticket && handoff && pc === 'offline' &&
        mobile === 'online' && phone.automatic && aligned()) };
  }
  // Never persist a grant. Bind the one-use nonce to the exact post-sync state
  // and direction. A restart, re-pair, new exchange or later saved turn invalidates it.
  function offer(message, response) {
    expireTransfer();
    if (ticket) transferNote = '上次切换未确认，请检查两端在线状态后重试。';
    ticket = null;
    const pc = desktopState();
    const mobile = message.mobile;
    const frame = { v: 1, state: pc, supported: !!handoff, waiting: peer.data.waiting.length };
    if (mobile?.v !== 1 || !handoff || transferring) return frame;
    const toDesktop = requested && mobile.automatic === true && mobile.state === 'online' && pc === 'offline';
    const toPhone = message.takeover === 'phone' && mobile.state === 'offline' && pc === 'online';
    if (requested && (!toDesktop || response.declined.length)) {
      transferNote = '未能切换，请检查两端在线状态和待同步记忆。';
    }
    requested = 0;
    if ((!toDesktop && !toPhone) || response.declined.length || !aligned()) return frame;
    const target = toDesktop ? 'desktop' : 'phone';
    const nonce = randomBytes(32).toString('base64url');
    ticket = { target, nonce, at: now(), peer, revision: version() };
    transferNote = toDesktop ? '已同步，等待手机停止回复。' : '已同步，等待手机确认。';
    return { ...frame, target, nonce };
  }
  async function finishTransfer(socket, message) {
    expireTransfer();
    const grant = ticket;
    if (transferring || !grant || grant.peer !== peer || grant.target !== message.target ||
        !equal(grant.nonce, message.nonce) || grant.revision !== version() || !aligned() ||
        message.mobile?.state !== 'offline' || message.mobile.pending !== 0 || message.mobile.v !== 1 ||
        typeof message.mobile.automatic !== 'boolean' || (grant.target === 'desktop' && !message.mobile.automatic) ||
        desktopState() !== (grant.target === 'phone' ? 'online' : 'offline')) {
      return sendFrame(socket, failure('handoff'));
    }
    present(message);
    ticket = null;
    transferring = true;
    const toPhone = grant.target === 'phone';
    transferNote = toPhone ? '正在停止电脑回复…' : '手机已停止，正在连接 QQ…';
    try {
      const ok = toPhone ? await handoff.stop() : await handoff.start();
      if (disposed || peer !== grant.peer || !aligned() || !ok || now() - grant.at >= 18000 || now() < grant.at ||
          desktopState() !== (toPhone ? 'offline' : 'online')) throw new Error('Transfer unconfirmed');
      transferNote = toPhone ? '电脑已停止，请在手机确认连接。' : '已切换到电脑。';
      sendFrame(socket, { ok: true, target: grant.target, nonce: grant.nonce,
        stopped: true, desktop: { v: 1, state: desktopState(), supported: true } });
    } catch {
      transferNote = '切换未完成，请先确认另一端已停止，再在工作台重新连接。';
      sendFrame(socket, failure('handoff'));
    } finally { transferring = false; }
  }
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
    requested = 0;
    ticket = null;
    phone = null;
    transferNote = '';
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
    settings?.reset?.();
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
      current && !choices.some(a => a.ip === current.ip) ? '局域网地址已变化。请选择新地址并在手机上更新，不用解除配对。' : '');
    return { ok: true, choices, paired: Boolean(peer), inviting: Boolean(invite), expires: invite?.expires || 0,
      ip: current?.ip || '', port: current?.port || 0, masked: app ? '•••• ' + app.slice(-4) : '',
      enabled: Boolean(server?.listening), paused: Boolean(peer?.paused),
      online: Boolean(peer && !peer.paused && liveAt && now() - liveAt < 60000 && valid(peer)),
      last: peer?.data.last || 0, facts: peer?.data.count || 0,
      received: peer && !peer.paused && aligned() ? memory.preview(peer.data, app).length : 0,
      personaSupported: Boolean(persona), personaAllowed: Boolean(peer?.persona),
      personaActive: Boolean(peer?.persona?.head && aligned()), personaConflict: peer?.persona?.conflict === true,
      waitingFacts: peer?.data.waiting.length || 0,
      ...summary(), ...(peer && settings ? { settings: settings.status() } : {}),
      pending: requestAt > 0 && now() - requestAt < 60000, reason };
  }

  async function respond(socket, message) {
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
      settings?.reset?.();
      const data = emptyLinkedData();
      data.local = memory.initialTurns(botOf());
      store({ version: 1, ip, port, bot, profile, identity, tokenHash, data, paused: false, scope: scopeOf() });
      invite = null;
      clearTimeout(timer);
      liveAt = now();
      return sendFrame(socket, { ok: true });
    }
    if (!peer || peer.paused || !equal(peer.tokenHash, tokenHash)) return sendFrame(socket, failure('auth'));
    if (transferring) return sendFrame(socket, failure('handoff'));
    if (message.op === 'unlink') {
      revoke(socket);
      return sendFrame(socket, { ok: true });
    }
    if (message.bot !== peer.bot || !valid(peer)) return sendFrame(socket, failure('account'));
    if (handoff?.refresh && (message.op === 'presence' || (message.op === 'sync' && message.mobile))) {
      const session = peer;
      await handoff.refresh();
      if (disposed || socket.destroyed) return;
      if (peer !== session || peer.paused || !valid(peer) || transferring) return sendFrame(socket, failure('profile'));
    }
    liveAt = now();
    if (message.op !== 'handoff' && message.mobile && !present(message)) return sendFrame(socket, failure('invalid'));
    if (phone?.automatic === false) requestAt = 0;
    if (!ticket && !requested && message.mobile?.state === 'online' && desktopState() === 'offline') transferNote = '';
    if (message.op === 'presence') {
      return sendFrame(socket, { ok: true, desktop: { v: 1, state: desktopState(), supported: !!handoff } });
    }
    if (message.op === 'settings' && settings && aligned()) {
      return sendFrame(socket, settings.handle(message));
    }
    if (message.op === 'handoff') {
      socket.setTimeout(18000);
      return void finishTransfer(socket, message).catch(() => sendFrame(socket, failure('handoff')));
    }
    if (message.op === 'wait') {
      const refresh = () => requestAt > 0 || !message.revision || message.revision !== version() ||
        now() - peer.data.last >= 300000 || now() < peer.data.last || !valid(peer);
      if (requestAt || (message.revision && refresh())) return sendFrame(socket, { ok: true, refresh: true });
      // Wake a connected client for a PC action or change. Timeout also catches
      // ordinary fact edits made through the native desktop management screens.
      const release = async (changed = true) => {
        clearTimeout(timeout);
        if (waiter === release) waiter = null;
        // Role changes shouldn't cause large memory batches every 25 seconds.
        // Refresh the short-lived QQ cache separately from the memory revision.
        try {
          if (!changed && message.mobile && handoff?.refresh) await handoff.refresh();
          if (!socket.destroyed && peer) sendFrame(socket, { ok: true, refresh: changed || refresh(),
            ...(message.mobile ? { desktop: { v: 1, state: desktopState(), supported: !!handoff } } : {}) });
        } catch { sendFrame(socket, failure('storage')); }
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
      return sendFrame(socket, { ok: true, ...result, ...(result.status === 'pending' ?
        { flush: aligned() && (!peer.persona.head || message.base === peer.persona.head),
          waiting: peer.data.waiting.length } : {}) });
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
    if (message.mobile?.v === 1 && phone) phone.pending = response.declined.length;
    const wireSettings = settings?.wireStatus?.();
    sendFrame(socket, { ...response, revision: version(), ...(persona ? { personaAllowed: !!peer.persona } : {}),
      ...(message.flush === true ? { waiting: peer.data.waiting.length } : {}),
      ...(message.mobile?.v === 1 ? { desktop: offer(message, response) } : {}),
      ...(wireSettings?.id ? { settings: wireSettings } : {}) });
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
        void respond(socket, message).catch(() => sendFrame(socket, failure('storage')));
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

  async function panel(action = 'status', ip = '', payload = {}) {
    if (action === 'status' || action === 'takeover') {
      if (peer && !peer.paused && handoff?.refresh && !transferring && !disposed) {
        try { await handoff.refresh(); } catch { /* cached status expires independently */ }
      }
      if (action === 'status') return status();
    }
    if (action === 'history') {
      if (!peer || peer.paused || !aligned() || disposed) return { ok: false, message: '请先恢复联动。' };
      return { ...status(), history: memory.preview(peer.data, botOf()) };
    }
    if (starting || disposed || transferring) return { ok: false, message: '正在切换联动状态，请稍后重试。' };
    expireTransfer();
    if ((ticket || requested) && !['pause', 'unpair'].includes(action))
      return { ok: false, message: '正在切换回复设备，请稍后重试。' };
    if (typeof action === 'string' && action.startsWith('settings-') && settings && aligned() && !peer.paused) {
      const result = await settings.panel(action, payload);
      revision++;
      wake();
      return { ...status(), ...result };
    }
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
      } else if (action === 'relocate' && peer && valid(peer) && available().some(a => a.ip === ip)) {
        // Keep the original device identity, token and both outboxes. A new port
        // also recovers a stale port taken by a different local process.
        stop();
        const moved = { ...peer, ip, port: 0, paused: false };
        await listen(moved);
        store({ ...moved, port: server.address().port });
        problem = '';
      } else if (action === 'takeover' && peer && server?.listening && summary().handoffReady) {
        requested = now();
        requestAt = requested;
        transferNote = '正在同步记忆，等待手机确认…';
        wake();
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
        if (phone?.automatic === false) return { ...status(), pending: false };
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
    settingsChanged() { revision++; wake(); },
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
    close() { disposed = true; clearInterval(health); stop(); settings?.reset?.(); },
  };
}
