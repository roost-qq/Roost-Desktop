import { ok, refused, unavailable } from './outcome.js';

/** Create the one navigation barrier shared by every product form. */
export function createDirtyForms({ now = Date.now } = {}) {
  const forms = new Map();
  const listeners = new Set();
  let disposed = false;

  function register(entry) {
    if (disposed) throw new Error('dirty form registry has been disposed');
    const id = String(entry?.id || '').trim();
    if (!id) throw new TypeError('dirty form needs an id');
    if (forms.has(id)) throw new Error(`dirty form is already registered: ${id}`);

    let handler = normalizeEntry(entry, id);
    const notify = () => {
      for (const listener of [...listeners]) listener(list());
    };
    forms.set(id, handler);
    notify();

    return Object.freeze({
      update(patch) {
        if (!forms.has(id)) return;
        handler = normalizeEntry({ ...handler, ...patch, id }, id);
        forms.set(id, handler);
        notify();
      },
      dispose() {
        if (!forms.delete(id)) return;
        notify();
      },
      notify,
    });
  }

  function list() {
    return [...forms.values()]
      .filter((entry) => safeDirty(entry))
      .map((entry) => Object.freeze({
        id: entry.id,
        label: String(entry.getLabel?.() || entry.id),
      }));
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('listener must be a function');
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  async function requestLeave(request = {}) {
    const dirty = [...forms.values()].filter((entry) => safeDirty(entry));
    const action = String(request.action || 'continue');
    if (!dirty.length) {
      return ok(Object.freeze({ action: 'none', dirty: false, target: request.target }), now());
    }
    if (action === 'continue') {
      return ok(Object.freeze({
        action: 'continue',
        dirty: true,
        forms: list(),
        target: request.target,
      }), now());
    }
    if (!['save', 'discard'].includes(action)) {
      return refused(`unsupported leave action: ${action}`, { field: 'action' });
    }

    for (const form of dirty) {
      try {
        if (action === 'save') {
          const value = await withTimeout(
            () => form.save?.(),
            normalizeTimeout(request.timeoutMs ?? form.timeoutMs),
          );
          if (isFailedOutcome(value)) {
            if (value.kind === 'cancelled') {
              return refused(`「${labelOf(form)}」保存已取消，修改仍保留`, {
                field: form.id,
              });
            }
            if (value.kind === 'conflict' || value.kind === 'refused') {
              return {
                ...value,
                message: value.message || `「${labelOf(form)}」保存未完成`,
                field: value.field || form.id,
              };
            }
            return {
              ...value,
              message: value.message || `「${labelOf(form)}」保存失败，修改仍保留`,
            };
          }
          if (safeDirty(form)) {
            return refused(`「${labelOf(form)}」保存后仍有未保存修改`, { field: form.id });
          }
        } else {
          await form.discard?.();
          if (safeDirty(form)) {
            return refused(`「${labelOf(form)}」没有放弃修改`, { field: form.id });
          }
        }
      } catch (error) {
        if (error?.code === 'LEAVE_TIMEOUT') {
          return unavailable(`「${labelOf(form)}」保存超时，修改仍保留`, {
            retryable: true,
            mayHaveCommitted: action === 'save',
            code: 'leave_timeout',
          });
        }
        return unavailable(`${action === 'save' ? '保存' : '放弃'}失败：${error?.message || error}`, {
          retryable: true,
          mayHaveCommitted: action === 'save',
          code: 'leave_failed',
        });
      }
    }

    return ok(Object.freeze({
      action,
      dirty: list().length > 0,
      forms: list(),
      target: request.target,
    }), now());
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    forms.clear();
    listeners.clear();
  }

  return Object.freeze({
    register,
    hasDirty: () => list().length > 0,
    list,
    listBarrier: list,
    requestLeave,
    subscribe,
    dispose,
  });
}

function normalizeEntry(entry, id) {
  return {
    id,
    getLabel: typeof entry.getLabel === 'function'
      ? entry.getLabel
      : () => String(entry.label || id),
    isDirty: typeof entry.isDirty === 'function'
      ? entry.isDirty
      : () => entry.dirty === true,
    getValue: typeof entry.getValue === 'function'
      ? entry.getValue
      : () => entry.value,
    save: typeof entry.save === 'function' ? entry.save : null,
    discard: typeof entry.discard === 'function' ? entry.discard : null,
    timeoutMs: normalizeTimeout(entry.timeoutMs),
  };
}

function safeDirty(entry) {
  try {
    return Boolean(entry.isDirty?.());
  } catch {
    return true;
  }
}

function labelOf(entry) {
  try {
    return String(entry.getLabel?.() || entry.id);
  } catch {
    return entry.id;
  }
}

function isFailedOutcome(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && ['conflict', 'unavailable', 'cancelled', 'refused'].includes(value.kind),
  );
}

function normalizeTimeout(value) {
  if (value === false || value === null) return 0;
  const timeoutMs = Number(value);
  if (!Number.isFinite(timeoutMs)) return 5_000;
  return Math.max(0, timeoutMs);
}

function withTimeout(operation, timeoutMs) {
  const promise = Promise.resolve().then(operation);
  if (!timeoutMs) return promise;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = globalThis.setTimeout(() => {
      const error = new Error('save timed out');
      error.code = 'LEAVE_TIMEOUT';
      reject(error);
    }, timeoutMs);
    timer?.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => globalThis.clearTimeout(timer));
}
