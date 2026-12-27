import { lstatSync, readFileSync, realpathSync, unlinkSync } from 'node:fs';
import { lstat, opendir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { writeJsonAtomic } from './atomic.js';

const pattern = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-(alpha|beta|rc)\.(\d{1,6}))?$/;
const channel = { alpha: 0, beta: 1, rc: 2 };
function parts(tag) {
  const m = typeof tag === 'string' && tag.match(pattern);
  return m ? [+m[1], +m[2], +m[3], channel[m[4]] ?? 3, Number(m[5] || 0)] : null;
}
export function newer(a, b) {
  const x = parts(a), y = parts(b);
  if (!x || !y) return false;
  const i = x.findIndex((v, i) => v !== y[i]);
  return i >= 0 && x[i] > y[i];
}
export function newest(releases) {
  if (!Array.isArray(releases)) throw new Error('release list');
  let tag = '';
  for (const r of releases) {
    if (!r || r.draft !== false || !parts(r.tag_name)) continue;
    const version = r.tag_name.replace(/^v/, '');
    if (!r.assets?.some?.(a => a.name === 'roost-desktop-' + version + '-win-x64-unsigned.exe' && a.state === 'uploaded')) continue;
    if (!tag || newer(r.tag_name, tag)) tag = r.tag_name;
  }
  if (!tag) throw new Error('no installable release');
  return tag;
}

async function checkRelease() {
  const response = await fetch('https://api.github.com/repos/roost-qq/Roost-Desktop/releases?per_page=30', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Roost-Desktop' },
    signal: AbortSignal.timeout(8000), redirect: 'error', credentials: 'omit',
  });
  if (!response.ok) throw new Error('release check');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    if ((bytes += chunk.byteLength) > 3_000_000) throw new Error('response size');
    chunks.push(chunk);
  }
  return newest(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

export function releaseService(dir, lookup = checkRelease, now = Date.now) {
  const file = join(dir, 'desktop', 'release-check.json');
  let automatic = true, checked = 0, tag = '', failed = false, pending;
  try {
    const r = JSON.parse(readFileSync(file, 'utf8'));
    automatic = r.automatic !== false;
    if (parts(r.tag)) tag = r.tag;
    failed = r.failed === true;
    // Never report "up to date" from a timestamp with no valid release.
    // An unsuccessful first check still gets its normal retry delay.
    if ((tag || failed) && Number.isSafeInteger(r.checked) && r.checked > 0 && r.checked <= now()) checked = r.checked;
  } catch { /* First launch or no usable cached result. */ }
  const status = () => ({ ok: true, automatic, checked, tag, failed });
  function persist() { writeJsonAtomic(file, status(), { mode: 0o600 }); }
  async function run(action, value) {
    if (action === 'automatic') {
      if (typeof value !== 'boolean') throw new Error('choice');
      const old = automatic;
      automatic = value;
      try { persist(); } catch (error) { automatic = old; throw error; }
    }
    if (action === 'check' || (action === 'recent' && automatic &&
        (!checked || now() < checked || now() - checked >= (failed ? 3600000 : 86400000)))) {
      pending ??= Promise.resolve().then(lookup).then(value => {
        if (!parts(value)) throw new Error('tag');
        tag = value;
        failed = false;
      }).catch(() => { failed = true; }).finally(() => {
        pending = undefined;
        checked = now();
        persist();
      });
      await pending;
    }
    return status();
  }
  return { run };
}

// Only inspect application-owned locations. Do not follow junctions or symlinks.
function directDirectory(path) {
  try {
    const stat = lstatSync(path);
    return stat.isDirectory() && !stat.isSymbolicLink() && realpathSync.native(path) === resolve(path);
  } catch { return false; }
}
async function size(root, visit, limit = 25000) {
  let bytes = 0, partial = false, count = 0;
  if (!root) return { bytes, partial: true };
  try {
    if (await realpath(root) !== resolve(root)) return { bytes, partial: true };
    const queue = [root];
    while (queue.length) {
      const parent = queue.pop();
      for await (const entry of await opendir(parent)) {
        if (++count > limit) return { bytes, partial: true };
        const file = join(parent, entry.name);
        if (entry.isSymbolicLink() || !visit(file, entry)) continue;
        try {
          if (entry.isDirectory()) queue.push(file);
          else if (entry.isFile()) {
            const s = await lstat(file);
            if (s.isFile()) bytes += s.size;
          }
        } catch { partial = true; }
      }
    }
  } catch (e) { partial ||= e.code !== 'ENOENT'; }
  return { bytes, partial };
}
const chat = /^(?:sessions\.json|journal\.sqlite(?:-wal|-shm)?)$/;
const avatar = /^[a-f0-9]{20}\.(?:jpg|jpeg|png|webp|gif)$/;
export function desktopStorage({ dir, workspace, avatars, media }) {
  const photos = join(dir, 'avatars'), cache = join(dir, 'media-cache'), blobs = join(cache, 'blobs');
  async function inspect() {
    const [work, chats, temporary, pictures] = await Promise.all([
      size(workspace, () => true),
      size(dir, (_, entry) => entry.isFile() && chat.test(entry.name)),
      // The live index stays on disk even when the cache is empty.
      size(blobs, (_, e) => e.isFile() && /^[a-f0-9]{64}\.bin$/.test(e.name)),
      size(photos, (_, e) => e.isFile() && avatar.test(e.name)),
    ]);
    return { ok: true, work: work.bytes, chats: chats.bytes, cache: temporary.bytes + pictures.bytes,
      partial: [work, chats, temporary, pictures].some(s => s.partial) };
  }
  async function clear() {
    if (!directDirectory(dir)) throw new Error('data location');
    let skipped = false;
    // Go through the media index so the live in-memory index remains consistent.
    try {
      await lstat(cache);
      if (!directDirectory(cache)) throw new Error('cache location');
      for (const path of [blobs, join(cache, 'index.json')]) {
        try {
          const st = lstatSync(path);
          if (st.isSymbolicLink() || (path === blobs ? !directDirectory(path) : !st.isFile() || st.nlink !== 1))
            throw new Error('cache location');
        } catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
      media.clear();
    } catch (e) { if (e.code !== 'ENOENT') skipped = true; }
    try {
      if (!directDirectory(photos)) await lstat(photos).then(() => { throw new Error('avatar location'); });
      for await (const entry of await opendir(photos)) {
        if (!avatar.test(entry.name)) continue;
        if (!entry.isFile()) { skipped = true; continue; }
        const file = join(photos, entry.name);
        if (!directDirectory(photos)) throw new Error('avatar location');
        const s = lstatSync(file);
        if (s.isFile() && s.nlink === 1) unlinkSync(file);
        else skipped = true;
      }
      avatars.reset();
    } catch (e) { if (e.code !== 'ENOENT') skipped = true; }
    const remaining = await inspect();
    return { ...remaining, skipped: skipped || remaining.cache > 0 };
  }
  return { inspect, clear };
}
