import { fingerprint, ID } from './memory-link-data.js';
import { parsePersona } from './personas.js';

const header = /^\s*---[ \t]*\n[\s\S]*?(?:\n)?---[ \t]*(?:\n|$)/;
const unsafe = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;
const check = condition => { if (!condition) throw new Error('Invalid linked persona'); };

// Only these three strings cross the link. Never forward raw front matter, paths,
// config, tool grants, persona bindings or the whole library.
export function portablePersona({ label, selfName = '', text }) {
  for (const name of [label, selfName]) {
    check(typeof name === 'string' && name.trim() === name && name.length <= 64 && !unsafe.test(name));
  }
  check(label && typeof text === 'string' && text.length <= 20000 && text.trim() &&
    !/[\0\r]/.test(text) && text.isWellFormed());
  const card = { label, selfName, text };
  const raw = ['---', 'label: ' + label, 'selfName: ' + selfName, 'tools: []', '---', text].join('\n');
  check(raw.length <= 20000 && Buffer.byteLength(raw) <= 65536);
  const parsed = parsePersona('linked', raw);
  check(parsed.body && parsed.tools?.length === 0 && parsed.label === label && parsed.selfName === selfName);
  return { card, raw, hash: fingerprint('persona-v1', label, selfName, text) };
}

export function createPersonaBridge({ personas, current, activate }) {
  function read() {
    const { id, fallback } = current();
    const entry = personas.read(id);
    check(entry);
    const text = entry.raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(header, '').trim()
      || String(fallback ?? '').replace(/\r\n?/g, '\n').trim();
    return portablePersona({ label: entry.label, selfName: entry.selfName, text });
  }
  function use(value, expected, local) {
    const { raw, hash, card } = portablePersona(value);
    check(hash === local && read().hash === expected);
    // A content-addressed copy keeps both previous defaults and local edits.
    const id = 'phone-' + hash;
    const existing = personas.read(id);
    if (existing) check(existing.raw === raw);
    else personas.save(id, raw);
    activate(id, card.label);
    check(read().hash === hash);
    return hash;
  }
  return { read, use };
}

// A phone must first get a fresh upload offer from this enabled pairing.
// A changed revision between the offer and the upload requires a new decision.
export function resolvePersona(bridge, grant, message) {
  const { source, base, local } = message;
  check(['pc', 'phone', 'auto'].includes(source) && typeof local === 'string' && ID.test(local));
  if (source === 'auto') check(typeof base === 'string' && ID.test(base));
  const desktop = bridge.read();
  if (message.pending && (desktop.hash !== local || (base && base !== local))) return { status: 'pending' };
  if (desktop.hash === local) return { status: 'same', hash: local };
  if (source === 'pc' || (source === 'auto' && local === base)) {
    return { status: 'pull', hash: desktop.hash, card: desktop.card };
  }
  if (source === 'auto' && base !== desktop.hash) return { status: 'conflict' };
  if (!message.card) return { status: 'upload', expected: desktop.hash, permit: grant.permit };
  if (message.permit !== grant.permit || message.expected !== desktop.hash) return { status: 'conflict' };
  return { status: 'saved', hash: bridge.use(message.card, desktop.hash, local) };
}
