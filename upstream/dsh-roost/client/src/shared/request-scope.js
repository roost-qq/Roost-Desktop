import { unavailable } from './outcome.js';

const DEFAULT_TIMEOUT_MS = 10_000;
const ABORTED_BEFORE_START = Symbol('aborted-before-start');

/**
 * Create generation-based request ownership with abort and bounded lifetimes.
 * A newer capture for the same key supersedes the older capture.
 */
export function createRequestScope(options = {}) {
  const now = options.now ?? Date.now;
  const scheduleTimeout = options.setTimeout ?? globalThis.setTimeout;
  const cancelTimeout = options.clearTimeout ?? globalThis.clearTimeout;
  const createAbortController = options.createAbortController
    ?? (() => new globalThis.AbortController());
  const active = new Map();
  let generation = 0;
  let disposed = false;

  function capture(key, captureOptions = {}) {
    if (disposed) {
      const controller = createAbortController();
      controller.abort();
      return finishedToken(String(key), ++generation, controller.signal, false, true);
    }

    const normalizedKey = normalizeKey(key);
    const previous = active.get(normalizedKey);
    const write = captureOptions.write === true;
    if (previous?.write) {
      const controller = createAbortController();
      controller.abort('write_in_flight');
      return finishedToken(
        normalizedKey,
        ++generation,
        controller.signal,
        write,
        false,
        write ? 'write_in_flight' : 'read_blocked_by_write',
      );
    }
    if (previous) previous.cancel('superseded');

    const controller = createAbortController();
    const timeoutMs = normalizeTimeout(captureOptions.timeoutMs);
    const token = createToken(
      normalizedKey,
      ++generation,
      controller,
      write,
      now(),
    );
    active.set(normalizedKey, token);

    const parentSignal = captureOptions.signal;
    const forwardAbort = () => token.cancel('cancelled');
    if (parentSignal) {
      if (parentSignal.aborted) {
        token.cancel('cancelled');
      } else {
        parentSignal.addEventListener?.('abort', forwardAbort, { once: true });
        token.parentSignal = parentSignal;
        token.removeParentAbort = () => parentSignal.removeEventListener?.('abort', forwardAbort);
      }
    }

    if (timeoutMs > 0) {
      token.timer = scheduleTimeout(() => {
        if (!token.isCurrent()) return;
        token.timedOut = true;
        token.timeoutMs = timeoutMs;
        detach(token);
        token.abort('timeout');
        token.settle({ kind: 'timeout', timeoutMs, write });
        try {
          captureOptions.onTimeout?.({ token, timeoutMs, write });
        } catch (error) {
          void error;
        }
      }, timeoutMs);
      token.timer?.unref?.();
    }

    return token;
  }

  function createToken(key, tokenGeneration, controller, write, startedAt) {
    let settleLifecycle;
    const lifecycle = new Promise((resolve) => {
      settleLifecycle = resolve;
    });
    const token = {
      key,
      generation: tokenGeneration,
      signal: controller.signal,
      write,
      startedAt,
      started: false,
      timedOut: false,
      timeoutMs: 0,
      timer: null,
      parentSignal: null,
      removeParentAbort: null,
      lifecycle,
      lifecycleSettled: false,
      isCurrent() {
        return !disposed && !token.finished && active.get(key) === token;
      },
      complete(reason = 'complete') {
        if (token.finished) return;
        token.finished = true;
        token.completionReason = reason;
        detach(token);
      },
      cancel(reason = 'cancelled') {
        if (token.finished) return;
        token.cancelReason = reason;
        detach(token);
        token.abort(reason);
        token.settle({ kind: 'cancelled', reason });
      },
      abort(reason = 'cancelled') {
        try {
          controller.abort(reason);
        } catch {
          controller.abort();
        }
      },
      dispose() {
        token.cancel('cancelled');
      },
      settle(value) {
        if (token.lifecycleSettled) return;
        token.lifecycleSettled = true;
        settleLifecycle(value);
      },
    };
    return token;
  }

  function detach(token) {
    if (token.timer !== null) {
      cancelTimeout(token.timer);
      token.timer = null;
    }
    token.removeParentAbort?.();
    token.removeParentAbort = null;
    if (active.get(token.key) === token) active.delete(token.key);
  }

  function isCurrent(tokenOrKey, expectedGeneration) {
    if (tokenOrKey && typeof tokenOrKey === 'object') return tokenOrKey.isCurrent();
    const token = active.get(normalizeKey(tokenOrKey));
    return Boolean(token && token.generation === expectedGeneration);
  }

  async function run(key, operation, runOptions = {}) {
    const token = capture(key, runOptions);
    if (token.blocked) {
      return unavailable(
        token.blocked === 'write_in_flight'
          ? '相同写入请求仍在进行，未重复发送'
          : '相同 key 的写入仍在进行，暂不读取',
        {
        retryable: token.blocked !== 'write_in_flight',
        mayHaveCommitted: false,
        code: token.blocked,
        },
      );
    }
    if (!token.isCurrent()) return { kind: 'cancelled', reason: 'superseded' };

    const operationPromise = Promise.resolve().then(() => {
      if (!token.isCurrent()) return ABORTED_BEFORE_START;
      token.started = true;
      return operation(token);
    });
    /** A late rejection remains observed even when the lifecycle won the race. */
    operationPromise.catch(() => {});
    try {
      const value = await Promise.race([operationPromise, token.lifecycle]);
      if (value?.kind === 'timeout') return timeoutOutcome(token);
      if (value?.kind === 'cancelled') {
        return cancelledOutcome(token, value.reason || token.cancelReason || 'cancelled');
      }
      if (value === ABORTED_BEFORE_START) {
        return cancelledOutcome(token, token.cancelReason || 'cancelled');
      }
      if (!token.isCurrent()) {
        return cancelledOutcome(token, token.cancelReason || 'superseded');
      }
      return value;
    } catch (error) {
      if (token.timedOut) return timeoutOutcome(token);
      if (!token.isCurrent() || error?.name === 'AbortError') {
        return cancelledOutcome(token, token.cancelReason || 'cancelled');
      }
      return unavailable(error?.message || '请求失败', {
        retryable: !token.write,
        mayHaveCommitted: token.write,
        code: 'request_failed',
      });
    } finally {
      token.complete();
    }
  }

  function cancel(key) {
    if (key === undefined) {
      for (const token of [...active.values()]) token.cancel('cancelled');
      return;
    }
    active.get(normalizeKey(key))?.cancel('cancelled');
  }

  function dispose() {
    if (disposed) return;
    cancel();
    disposed = true;
    active.clear();
  }

  return Object.freeze({
    capture,
    run,
    isCurrent,
    cancel,
    dispose,
    get size() {
      return active.size;
    },
    get disposed() {
      return disposed;
    },
  });
}

/** Build a stable request key from a page/scope and request identity. */
export function requestKey(...parts) {
  return parts
    .filter((part) => part !== undefined && part !== null && part !== '')
    .map(stablePart)
    .join('|');
}

function stablePart(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return `[${value.map(stablePart).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${key}:${stablePart(value[key])}`).join(',')}}`;
}

function normalizeKey(key) {
  return key === undefined || key === null ? 'default' : String(key);
}

function normalizeTimeout(timeoutMs) {
  if (timeoutMs === false || timeoutMs === null) return 0;
  const value = Number(timeoutMs);
  if (!Number.isFinite(value)) return DEFAULT_TIMEOUT_MS;
  return Math.max(0, value);
}

function finishedToken(key, tokenGeneration, signal, write, disposed, blocked = '') {
  return Object.freeze({
    key,
    generation: tokenGeneration,
    signal,
    write,
    timedOut: false,
    finished: true,
    disposed,
    blocked,
    isCurrent: () => false,
    complete() {},
    cancel() {},
    dispose() {},
  });
}

function cancelledOutcome(token, reason) {
  if (token.write && token.started) {
    return unavailable('写入请求已取消，提交结果待确认；请先读回状态', {
      retryable: false,
      mayHaveCommitted: true,
      code: 'write_result_unknown',
    });
  }
  return { kind: 'cancelled', reason };
}

function timeoutOutcome(token) {
  return unavailable('请求超时', {
    retryable: !token.write,
    mayHaveCommitted: token.write && token.started,
    code: 'timeout',
  });
}
