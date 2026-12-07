const MODES = new Set(['patch', 'full']);

/**
 * Keep an editable config snapshot together with its expected revision.
 * A failed or conflicting save never clears the user's changed paths.
 */
export function createConfigDraft({
  config,
  value,
  revision,
  scope = { kind: 'global', id: '' },
} = {}) {
  let baseline = withoutRevision(config ?? value ?? {});
  let expectedRevision = normalizeRevision(revision);
  let changes = {};
  let current = deepMerge(baseline, changes);
  let conflictState = null;
  let disposed = false;

  function assertActive() {
    if (disposed) throw new Error('config draft has been disposed');
  }

  function get() {
    assertActive();
    return clone(current);
  }

  function getBaseline() {
    assertActive();
    return clone(baseline);
  }

  function getChanges() {
    assertActive();
    return clone(changes);
  }

  function isDirty() {
    return !disposed && Object.keys(changes).length > 0;
  }

  function applyChanges(patch) {
    assertActive();
    if (!isPlainObject(patch)) throw new TypeError('config changes must be an object');
    const normalized = withoutRevision(patch);
    changes = deepMerge(changes, normalized);
    current = deepMerge(baseline, changes);
    conflictState = null;
    return clone(current);
  }

  function clearChanges() {
    assertActive();
    changes = {};
    current = clone(baseline);
    conflictState = null;
  }

  function toRequest(mode = 'patch') {
    assertActive();
    assertRevision(expectedRevision);
    const selectedMode = String(mode);
    if (!MODES.has(selectedMode)) throw new TypeError(`unsupported config mode: ${selectedMode}`);
    const body = selectedMode === 'full' ? clone(current) : clone(changes);
    body.__revision = String(expectedRevision);
    return Object.freeze({
      mode: selectedMode,
      path: `/config?mode=${selectedMode}`,
      body,
      expectedRevision: String(expectedRevision),
    });
  }

  function rebase(next) {
    assertActive();
    assertRevision(next?.revision);
    baseline = withoutRevision(next?.config ?? next?.value ?? {});
    expectedRevision = normalizeRevision(next?.revision);
    current = deepMerge(baseline, changes);
    conflictState = null;
    return get();
  }

  function consume(outcome) {
    assertActive();
    if (!outcome || typeof outcome !== 'object') return outcome;
    if (outcome.kind === 'ok') {
      const savedConfig = outcome.value?.config;
      if (isPlainObject(savedConfig)) baseline = withoutRevision(savedConfig);
      if (outcome.value?.revision !== undefined) {
        expectedRevision = normalizeRevision(outcome.value.revision);
      }
      changes = {};
      current = clone(baseline);
      conflictState = null;
      return outcome;
    }
    if (outcome.kind === 'conflict') {
      const remote = withoutRevision(outcome.current ?? {});
      conflictState = Object.freeze({
        message: outcome.message,
        currentRevision: normalizeRevision(outcome.currentRevision),
        diff: diffFlat(baseline, remote),
        localChanges: Object.freeze(flatten(changes)),
      });
    }
    return outcome;
  }

  function getConflict() {
    return conflictState;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    baseline = {};
    changes = {};
    current = {};
    conflictState = null;
  }

  return Object.freeze({
    scope: Object.freeze({ ...scope }),
    get,
    getBaseline,
    getRevision: () => String(expectedRevision),
    getChanges,
    isDirty,
    hasRevision: () => String(expectedRevision) !== '',
    applyChanges,
    clearChanges,
    toRequest,
    rebase,
    consume,
    getConflict,
    dispose,
  });
}

function normalizeRevision(value) {
  return value === undefined || value === null ? '' : String(value);
}

function assertRevision(value) {
  if (String(value ?? '') === '') {
    throw new Error('config revision is required; read the authority before saving');
  }
}

function withoutRevision(value) {
  if (!isPlainObject(value)) return {};
  const next = clone(value);
  delete next.__revision;
  return next;
}

function deepMerge(base, patch) {
  const output = isPlainObject(base) ? clone(base) : {};
  if (!isPlainObject(patch)) return output;
  for (const [key, value] of Object.entries(patch)) {
    if (isPlainObject(value) && isPlainObject(output[key])) {
      output[key] = deepMerge(output[key], value);
    } else {
      output[key] = clone(value);
    }
  }
  return output;
}

function flatten(value, prefix = '', output = {}) {
  if (!isPlainObject(value)) {
    output[prefix || '$'] = clone(value);
    return output;
  }
  for (const [key, child] of Object.entries(value)) {
    flatten(child, prefix ? `${prefix}.${key}` : key, output);
  }
  return output;
}

function diffFlat(left, right) {
  const before = flatten(left);
  const after = flatten(right);
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const diff = [];
  for (const path of [...keys].sort()) {
    if (JSON.stringify(before[path]) === JSON.stringify(after[path])) continue;
    diff.push(Object.freeze({ path, before: before[path], after: after[path] }));
  }
  return Object.freeze(diff);
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function clone(value) {
  if (value === undefined) return undefined;
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}
