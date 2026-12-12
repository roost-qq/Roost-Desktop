// The Electron bundle and the managed Host both use this module. No renderer
// input can supply a server, a filesystem path, a checksum or executable code.
import { createHash, randomUUID } from 'node:crypto';
import { Agent, get } from 'node:https';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

export const KERNEL = Object.freeze({
  protocol: 1, build: 2026121202, plugin: '1.4.13', framework: '1.2.7',
});
const REPO = 'roost-qq/Roost-Desktop';
const FEED = 'https://raw.githubusercontent.com/' + REPO + '/main/product/kernel.json';
const LIMIT = 32 * 1024 * 1024;
const OFFICIAL = new Set(['raw.githubusercontent.com', 'github.com', 'release-assets.githubusercontent.com',
  'objects.githubusercontent.com', 'github-releases.githubusercontent.com']);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const stamp = data => [data.protocol, data.build, data.plugin, data.framework].join('/');
const check = value => { if (!value) throw new Error('Invalid desktop kernel'); };
function descriptor(data) {
  check(data?.protocol === KERNEL.protocol && Number.isSafeInteger(data.build) && data.build > 0
    && [data.plugin, data.framework].every(v => typeof v === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v))
    && typeof data.tag === 'string' && /^v\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/.test(data.tag) && data.tag.length < 80
    && Number.isSafeInteger(data.size) && data.size > 0 && data.size <= LIMIT
    && typeof data.sha256 === 'string' && /^[0-9a-f]{64}$/.test(data.sha256));
  const { protocol, build, plugin, framework, tag, size, sha256 } = data;
  return { protocol, build, plugin, framework, tag, size, sha256 };
}
// Electron resolves system proxy settings including per-host bypass rules.
// The Node-mode Host only inherits credential-free HTTP(S) proxy endpoints
// for these GitHub hosts. No global proxy is installed for QQ, models or IPC.
export async function resolveKernelProxies(resolveProxy) {
  const pairs = [...OFFICIAL].map(async host => {
    try {
      const result = await resolveProxy('https://' + host + '/');
      const first = result.split(';')[0].trim();
      const match = /^(PROXY|HTTPS) ([a-z0-9.-]+|\[[0-9a-f:]+\]):(\d{1,5})$/i.exec(first);
      if (!match || Number(match[3]) === 0) return null;
      const url = new URL((match[1].toUpperCase() === 'PROXY' ? 'http://' : 'https://') + match[2] + ':' + match[3]);
      return [host, url.origin];
    } catch { return null; }
  });
  let timer;
  try {
    const routes = await Promise.race([
      Promise.all(pairs), new Promise(resolve => { timer = setTimeout(() => resolve([]), 1500); }),
    ]);
    return JSON.stringify(Object.fromEntries(routes.filter(Boolean)));
  } finally { clearTimeout(timer); }
}

async function githubRequest(request, target, signal) {
  const routes = process.env.ROOST_DESKTOP_KERNEL_PROXIES;
  const proxy = request === globalThis.fetch && routes && JSON.parse(routes)[target.hostname];
  if (!proxy) return request(target.href, { signal, redirect: 'manual', credentials: 'omit', cache: 'no-store' });
  const endpoint = new URL(proxy);
  check(['http:', 'https:'].includes(endpoint.protocol) && endpoint.origin === proxy);
  // Node 24's per-request Agent uses CONNECT for HTTPS with standard TLS
  // validation. Redirects still pass through the same host allowlist below.
  const agent = new Agent({ proxyEnv: { HTTPS_PROXY: proxy }, keepAlive: false });
  return new Promise((resolve, reject) => {
    const req = get(target, { agent, signal, headers: { 'Cache-Control': 'no-cache', 'Accept-Encoding': 'identity' } }, res => {
      const headers = new Headers();
      for (const name of ['location', 'content-length']) {
        if (res.headers[name]) headers.set(name, res.headers[name]);
      }
      if (res.statusCode !== 200) res.destroy();
      resolve({ status: res.statusCode, headers, body: res.statusCode === 200 ? res : null });
    });
    req.once('error', reject);
  });
}

async function download(request, url, maxBytes, timeout) {
  const signal = AbortSignal.timeout(timeout);
  for (let attempt = 0; attempt < 4; attempt++) {
    const target = new URL(url);
    check(target.protocol === 'https:' && !target.port && !target.username && !target.password && OFFICIAL.has(target.hostname));
    const res = await githubRequest(request, target, signal);
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel?.();
      const next = res.headers.get('location');
      check(next && target.hostname !== 'raw.githubusercontent.com');
      url = new URL(next, target).href;
      continue;
    }
    if (res.status !== 200 || Number(res.headers.get('content-length')) > maxBytes) {
      if (res.body?.destroy) res.body.destroy();
      else await res.body?.cancel();
      throw new Error('Kernel download unavailable');
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.byteLength;
      check(size <= maxBytes);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  throw new Error('Kernel redirect limit');
}
async function channel(request) {
  const json = await download(request, FEED, 4096, 8000);
  return descriptor(JSON.parse(json.toString('utf8')));
}
async function info(path) {
  try { return await lstat(path); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
async function regular(path, max) {
  const stat = await info(path);
  check(stat?.isFile() && !stat.isSymbolicLink() && stat.size <= max);
  return readFile(path);
}
async function storage(home) {
  check(typeof home === 'string' && isAbsolute(home));
  const root = join(dirname(resolve(home)), 'roost-kernel');
  for (let parent = root; ; parent = dirname(parent)) {
    const stat = await info(parent);
    check(!stat || (stat.isDirectory() && !stat.isSymbolicLink()));
    if (parent === dirname(parent)) break;
  }
  await mkdir(root, { recursive: true });
  return root;
}
async function readSlot(dir, slot) {
  const file = join(dir, slot + '.json');
  if (!await info(file)) return null;
  return descriptor(JSON.parse((await regular(file, 4096)).toString('utf8')));
}
async function atomic(dir, name, bytes) {
  const temp = join(dir, randomUUID() + '.tmp');
  await writeFile(temp, bytes, { flag: 'wx' });
  try { await rename(temp, join(dir, name)); } finally { await rm(temp, { force: true }); }
}
const pkg = 'node_modules/dsh-roost/';
export function unpackKernel(bytes, expected) {
  const meta = descriptor(expected);
  check(bytes.length === meta.size && digest(bytes) === meta.sha256);
  const doc = JSON.parse(gunzipSync(bytes, { maxOutputLength: 96 * 1024 * 1024 }).toString('utf8'));
  check(stamp(doc) === stamp(meta) && Array.isArray(doc.files) && doc.files.length <= 5000);
  const found = new Set();
  const files = new Map();
  for (const [name, base64] of doc.files) {
    check(typeof name === 'string' && name.length < 260 && typeof base64 === 'string'
      && (name.startsWith(pkg) || name.startsWith('roost-seed/'))
      && name.split('/').every(part => part && !/[\\:*?"<>|\x00-\x1f]|[. ]$/.test(part)
        && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)));
    const normalized = name.toLowerCase();
    check(!found.has(normalized));
    found.add(normalized);
    const data = Buffer.from(base64, 'base64');
    check(data.toString('base64') === base64);
    files.set(name, data);
  }
  const json = key => JSON.parse(files.get(key).toString('utf8'));
  const plugin = json(pkg + 'package.json');
  const framework = json('roost-seed/package.json');
  const seed = json('roost-seed/roost-seed-manifest.json');
  check(plugin.name === 'dsh-roost' && plugin.version === meta.plugin
    && framework.name === 'qq-bot-roost' && framework.version === meta.framework
    && seed.component?.version === meta.framework && seed.component.id === framework.name);
  for (const file of [pkg + 'src/host.js', pkg + 'client/client.js', pkg + 'cordis.patch.yml', 'roost-seed/src/main.js']) {
    check(files.get(file)?.length);
  }
  files.set('package.json', Buffer.from('{"private":true}\n'));
  return files;
}

export function createKernelUpdater(home, request = globalThis.fetch) {
  let cache;
  let checkTask;
  let installing;
  const latest = async force => {
    if (!force && cache?.until > Date.now()) return cache.value;
    checkTask ??= channel(request).catch(() => null).then(value => {
      cache = { until: Date.now() + (value ? 3600000 : 90000), value };
      return value;
    }).finally(() => { checkTask = null; });
    return checkTask;
  };
  async function status(force = false) {
    const value = await latest(force);
    const dir = await storage(home);
    const pending = await readSlot(dir, 'pending').catch(() => null);
    const failed = await readSlot(dir, 'failed').catch(() => null);
    return {
      current: KERNEL, latest: value,
      state: pending?.build > KERNEL.build ? 'pending'
        : !value ? 'unavailable' : value.build > KERNEL.build ? 'update' : 'current',
      pending, rolledBack: Boolean(failed?.build > KERNEL.build),
    };
  }
  async function stage(build) {
    const meta = await latest(true);
    check(meta && meta.build === build && build > KERNEL.build);
    const dir = await storage(home);
    const pending = await readSlot(dir, 'pending').catch(() => null);
    if (pending?.sha256 === meta.sha256) return;
    const url = 'https://github.com/' + REPO + '/releases/download/' + meta.tag + '/roost-kernel-' + meta.build + '.rku';
    const bytes = await download(request, url, meta.size, 90000);
    unpackKernel(bytes, meta);
    await atomic(dir, meta.sha256 + '.rku', bytes);
    await atomic(dir, 'pending.json', JSON.stringify(meta));
  }
  return {
    status,
    install(build) {
      if (installing) return installing.build === build ? installing.task : Promise.reject(new Error('Busy'));
      const task = stage(build).finally(() => { installing = null; });
      installing = { build, task };
      return task;
    },
  };
}

async function extractRuntime(dir, meta) {
  const files = unpackKernel(await regular(join(dir, meta.sha256 + '.rku'), LIMIT), meta);
  const runtime = join(dir, 'runtime-' + meta.sha256);
  if (!await info(runtime)) {
    const temp = await mkdtemp(join(dir, 'extract-'));
    try {
      for (const [name, bytes] of files) {
        const file = join(temp, name);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, bytes, { flag: 'wx' });
      }
      await rename(temp, runtime);
    } finally { await rm(temp, { recursive: true, force: true }); }
  }
  async function verify(path, prefix) {
    const stat = await info(path);
    check(stat?.isDirectory() && !stat.isSymbolicLink());
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = prefix + entry.name;
      const item = join(path, entry.name);
      check(!entry.isSymbolicLink());
      if (entry.isDirectory()) {
        check([...files.keys()].some(file => file.startsWith(name + '/')));
        await verify(item, name + '/');
      } else {
        const expected = files.get(name);
        check(expected && expected.equals(await regular(item, expected.length)));
        files.delete(name);
      }
    }
  }
  try {
    await verify(runtime, '');
    check(files.size === 0);
  } catch (error) {
    // Keep the suspect tree for diagnosis. A later retry gets a fresh tree.
    await rename(runtime, join(dir, 'quarantine-' + randomUUID())).catch(() => {});
    throw error;
  }
  return runtime;
}

async function readActive(dir, protection) {
  if (!protection) return readSlot(dir, 'active');
  const bytes = await regular(join(dir, 'active.json'), 8192);
  const { protectedReceipt } = JSON.parse(bytes.toString('utf8'));
  const receipt = protection.decryptString(Buffer.from(protectedReceipt, 'base64'));
  return descriptor(JSON.parse(receipt));
}

// Promote a trial only after the new Host proves that its plugin loaded.
// A crash or interrupted trial leaves the previous active slot intact.
export async function prepareDesktopKernel(home, seed, materialize, request = globalThis.fetch, protection) {
  const dir = await storage(home);
  const file = slot => join(dir, slot + '.json');
  const previous = await readActive(dir, protection).catch(() => null);
  const floor = Math.max(KERNEL.build, previous?.build || 0);
  const activate = async source => materialize(source, home, { allowManagedCodeUpdate: true, allowManagedVersionUpdate: true });
  const fallBack = async () => {
    if (previous?.build > KERNEL.build) {
      try {
        const root = await extractRuntime(dir, previous);
        await activate(join(root, 'roost-seed'));
        return { root };
      } catch {
        await atomic(dir, 'failed.json', JSON.stringify(previous));
        await rm(file('active'), { force: true });
      }
    }
    await activate(seed);
    return {};
  };
  if (await info(file('trial'))) {
    const trial = await readSlot(dir, 'trial').catch(() => null);
    if (trial && trial.sha256 === previous?.sha256) await rm(file('trial'), { force: true });
    else await rename(file('trial'), file('failed'));
  }
  const pending = await readSlot(dir, 'pending').catch(() => null);
  if (pending && pending.build <= floor) await rm(file('pending'), { force: true });
  if (!pending || pending.build <= floor) return fallBack();
  // Independently check the trusted HTTPS channel in the shell before the
  // first activation. Lack of connectivity defers installation, never boot.
  const trusted = await channel(request).catch(() => null);
  if (!trusted) return fallBack();
  await rename(file('pending'), file('trial'));
  try {
    check(JSON.stringify(trusted) === JSON.stringify(pending));
    // Windows Electron uses the current user's OS-protected storage. A
    // locally supplied plaintext active.json must never authorize new code.
    const receipt = JSON.stringify(trusted);
    const active = protection
      ? JSON.stringify({ protectedReceipt: protection.encryptString(receipt).toString('base64') })
      : receipt;
    const root = await extractRuntime(dir, trusted);
    await activate(join(root, 'roost-seed'));
    return {
      root,
      async confirm(url, cookie) {
        const endpoint = new URL('/roost/api/desktop/kernel', url);
        check(['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname));
        const res = await request(endpoint.href, {
          headers: { cookie, 'sec-fetch-site': 'same-origin' }, redirect: 'error', signal: AbortSignal.timeout(8000),
        });
        check(res.ok && stamp(await res.json()) === stamp(trusted));
        await atomic(dir, 'active.json', active);
        await rm(file('trial'), { force: true });
        await rm(file('failed'), { force: true });
      },
    };
  } catch {
    await rename(file('trial'), file('failed'));
    return fallBack();
  }
}
