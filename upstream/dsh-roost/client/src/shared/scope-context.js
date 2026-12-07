const KIND_ALIASES = Object.freeze({
  global: 'global',
  chat: 'chat',
  group: 'group',
  c2c: 'c2c',
  private: 'c2c',
  sender: 'sender',
  person: 'sender',
  user: 'sender',
});

/** Normalize and own the current business scope without crossing navigation. */
export function createScopeContext(initial = { kind: 'global', id: '' }) {
  let current = normalizeScope(initial);
  let generation = 0;
  let disposed = false;

  function get() {
    return Object.freeze({ ...current });
  }

  function set(next) {
    if (disposed) throw new Error('scope context has been disposed');
    current = normalizeScope(next);
    generation += 1;
    return get();
  }

  function invalidate() {
    generation += 1;
  }

  function capture() {
    const capturedGeneration = generation;
    const capturedScope = get();
    const capturedKey = scopeKey(capturedScope);
    return Object.freeze({
      scope: capturedScope,
      generation: capturedGeneration,
      key: capturedKey,
      isCurrent: () => !disposed
        && generation === capturedGeneration
        && scopeKey(current) === capturedKey,
    });
  }

  function toQuery(extra = {}) {
    const query = { ...extra };
    if (current.kind !== 'global' && current.id) query.chatId = current.id;
    return query;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    invalidate();
  }

  return Object.freeze({
    normalize: normalizeScope,
    get,
    set,
    capture,
    invalidate,
    toQuery,
    isGlobal: () => current.kind === 'global',
    isReady: () => current.kind === 'global' || current.id !== '',
    scopeKey: () => scopeKey(current),
    dispose,
  });
}

/** Convert `{kind,id}` to the canonical scope accepted by services. */
export function normalizeScope(input = { kind: 'global', id: '' }) {
  const rawKind = String(input?.kind ?? 'global').trim().toLowerCase();
  const kind = KIND_ALIASES[rawKind];
  if (!kind) throw new TypeError(`unsupported scope kind: ${rawKind}`);
  const id = kind === 'global' ? '' : String(input?.id ?? '').trim().slice(0, 256);
  return Object.freeze({ kind, id });
}

export function scopeKey(scope) {
  const normalized = normalizeScope(scope);
  return normalized.kind === 'global'
    ? 'global'
    : `${normalized.kind}:${normalized.id}`;
}
