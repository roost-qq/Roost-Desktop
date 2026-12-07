import {
  cancelled,
  cleanMessage,
  conflict,
  ok,
  refused,
  unavailable,
} from './outcome.js';
import { requestKey } from './request-scope.js';

export const API_BASE = '/roost/api';
export const DEFAULT_READ_TIMEOUT_MS = 10_000;
export const DEFAULT_MODEL_TEST_TIMEOUT_MS = 60_000;

/** Stable P0 route metadata consumed by adapters and contract tests. */
export const API_METHODS = deepFreeze({
  status: { read: ['GET', '/status'] },
  setup: {
    read: ['GET', '/setup'],
    start: ['POST', '/setup/start'],
    stop: ['POST', '/setup/stop'],
    bindOwner: ['POST', '/setup/owner/bind'],
    createBot: ['POST', '/setup/bot'],
    qrStart: ['POST', '/setup/qr/start'],
    qrPoll: ['POST', '/setup/qr/poll'],
  },
  registrations: { list: ['GET', '/registrations'] },
  config: {
    read: ['GET', '/config'],
    patch: ['POST', '/config?mode=patch'],
    full: ['POST', '/config?mode=full'],
  },
  wizard: {
    read: ['GET', '/setup/wizard'],
    done: ['POST', '/setup/wizard/done'],
    skip: ['POST', '/setup/wizard/skip'],
    reopen: ['POST', '/setup/wizard/reopen'],
  },
  directLink: {
    inspect: ['GET', '/roost/pair'],
    enable: ['POST', '/roost/pair/enable'],
    disable: ['POST', '/roost/pair/disable'],
    test: ['POST', '/roost/pair/test'],
  },
  quick: ['POST', '/quick'],
  personas: {
    list: ['GET', '/personas'],
    read: ['GET', '/personas/read'],
    save: ['POST', '/personas/save'],
    saveVersioned: ['POST', '/personas/save'],
    use: ['POST', '/personas/use'],
    unuse: ['POST', '/personas/unuse'],
  },
  personaScope: {
    read: ['GET', '/persona/scope'],
    save: ['POST', '/persona/scope/save'],
    saveVersioned: ['POST', '/persona/scope/save'],
  },
  memory: {
    read: ['GET', '/memory'],
    browse: ['GET', '/memory/browse'],
    add: ['POST', '/memory/add'],
    fact: ['POST', '/memory/fact'],
    factRead: ['GET', '/memory/fact'],
    factVersioned: ['POST', '/memory/fact'],
  },
  chats: { list: ['GET', '/chats'] },
  account: { bots: ['GET', '/account/bots'] },
  logs: { read: ['GET', '/logs'] },
  onboarding: {
    read: ['GET', '/desktop/onboarding'],
    save: ['POST', '/desktop/onboarding'],
  },
});

/**
 * Build the Roost panel API adapter.
 * Requests are single-attempt and use the injected request scope.
 */
export function createApi({
  fetch: fetchImpl,
  now = Date.now,
  requestScope,
  basePath = API_BASE,
} = {}) {
  if (!requestScope) throw new TypeError('createApi requires requestScope');

  async function request(path, options = {}) {
    const method = String(options.method ?? 'GET').toUpperCase();
    const relativePath = normalizeApiPath(path);
    const write = options.write ?? method !== 'GET';
    const timeoutMs = options.timeoutMs
      ?? (method === 'GET' ? DEFAULT_READ_TIMEOUT_MS : DEFAULT_READ_TIMEOUT_MS);
    const key = options.key ?? requestKey(options.scope, method, relativePath);

    return requestScope.run(key, async (token) => {
      const activeFetch = fetchImpl ?? globalThis.fetch;
      if (typeof activeFetch !== 'function') {
        return unavailable('当前环境没有可用的网络请求实现', {
          retryable: true,
          code: 'fetch_unavailable',
        });
      }

      const headers = { ...(options.headers || {}) };
      let body;
      if (options.body !== undefined) {
        headers['content-type'] ??= 'application/json';
        body = typeof options.body === 'string'
          ? options.body
          : JSON.stringify(options.body);
      }

      const response = await activeFetch(`${basePath}${relativePath}`, {
        method,
        cache: 'no-store',
        headers,
        body,
        signal: token.signal,
      });
      return responseOutcome(response, now(), write);
    }, {
      timeoutMs,
      write,
      signal: options.signal,
      onTimeout: options.onTimeout,
    });
  }

  const get = (path, options = {}) => request(path, { ...options, method: 'GET' });
  const post = (path, body, options = {}) => request(path, {
    ...options,
    method: 'POST',
    body: body ?? {},
    write: options.write !== false,
  });

  const quick = (op, arg = {}, options = {}) => post('/quick', {
    viaExt: options.viaExt ?? '@panel',
    op: String(op || ''),
    arg: arg ?? {},
    chatId: String(options.chatId ?? ''),
  }, {
    timeoutMs: options.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS,
    ...options,
  });

  const configPatchBody = (patch, revision) => ({
    ...(patch && typeof patch === 'object' ? patch : {}),
    __revision: String(revision ?? ''),
  });

  const configFullBody = (config, revision) => ({
    ...(config && typeof config === 'object' ? config : {}),
    __revision: String(revision ?? ''),
  });

  const methods = {
    request,
    get,
    post,
    quick,
    status: {
      read: (options) => get('/status', options),
    },
    setup: {
      read: (options) => get('/setup', options),
      start: (options) => post('/setup/start', {}, options),
      stop: (options) => post('/setup/stop', {}, options),
      bindOwner: (body, options) => post('/setup/owner/bind', body, options),
      createBot: (body, options) => post('/setup/bot', body, options),
      qrStart: (options) => post('/setup/qr/start', {}, options),
      qrPoll: (taskId, options) => post('/setup/qr/poll', { taskId: String(taskId || '') }, options),
    },
    registrations: {
      list: (options) => get('/registrations', options),
    },
    config: {
      read: (options) => get('/config', options),
      patch: (patch, revision, options) => post(
        '/config?mode=patch',
        configPatchBody(patch, revision),
        options,
      ),
      full: (config, revision, options) => post(
        '/config?mode=full',
        configFullBody(config, revision),
        options,
      ),
    },
    wizard: {
      read: (options) => get('/setup/wizard', options),
      done: (options) => post('/setup/wizard/done', {}, options),
      skip: (options) => post('/setup/wizard/skip', {}, options),
      reopen: (options) => post('/setup/wizard/reopen', {}, options),
    },
    directLink: {
      inspect: (options) => get('/roost/pair', options),
      enable: (body, options) => post('/roost/pair/enable', body, options),
      disable: (options) => post('/roost/pair/disable', {}, options),
      test: (options) => post('/roost/pair/test', {}, options),
    },
    models: {
      get: (arg = {}, options = {}) => quick('model.get', arg, { ...options, write: false }),
      list: (arg = {}, options = {}) => quick(
        'model.list',
        arg,
        {
          ...options,
          write: false,
          timeoutMs: options.timeoutMs ?? DEFAULT_MODEL_TEST_TIMEOUT_MS,
        },
      ),
      ping: (arg = {}, options = {}) => quick(
        'model.ping',
        arg,
        {
          ...options,
          write: false,
          timeoutMs: options.timeoutMs ?? DEFAULT_MODEL_TEST_TIMEOUT_MS,
        },
      ),
      set: (arg = {}, options = {}) => quick('model.set', arg, options),
      setVersioned: (arg = {}, revision, options = {}) => quick('model.set', {
        ...(arg && typeof arg === 'object' ? arg : {}),
        __revision: String(revision ?? ''),
      }, options),
    },
    personas: {
      list: (options) => get('/personas', options),
      read: (id, options = {}) => get(`/personas/read?id=${encodeURIComponent(id)}`, options),
      save: (body, options) => post('/personas/save', body, options),
      saveVersioned: (body, revision, options) => post('/personas/save', {
        ...(body && typeof body === 'object' ? body : {}),
        __revision: String(revision ?? ''),
      }, options),
      use: (body, options) => post('/personas/use', body, options),
      unuse: (body, options) => post('/personas/unuse', body, options),
    },
    personaScope: {
      read: (options) => get('/persona/scope', options),
      save: (body, options) => post('/persona/scope/save', body, options),
      saveVersioned: (body, revision, options) => post('/persona/scope/save', {
        ...(body && typeof body === 'object' ? body : {}),
        __revision: String(revision ?? ''),
      }, options),
    },
    memory: {
      read: (scope, options = {}) => get(withChatQuery('/memory', scope), options),
      browse: (query = {}, options = {}) => get(withQuery('/memory/browse', query), options),
      add: (body, options) => post('/memory/add', body, options),
      fact: (body, options) => post('/memory/fact', body, options),
      factRead: (query = {}, options = {}) => get(withQuery('/memory/fact', query), options),
      factVersioned: (body, revision, options) => post('/memory/fact', {
        ...(body && typeof body === 'object' ? body : {}),
        __revision: String(revision ?? ''),
      }, options),
    },
    chats: {
      list: (options) => get('/chats', options),
    },
    account: {
      bots: (options) => get('/account/bots', options),
    },
    logs: {
      read: (query = {}, options = {}) => get(withQuery('/logs', query), options),
    },
    onboarding: {
      read: (options) => get('/desktop/onboarding', options),
      save: (progress, revision, options) => post('/desktop/onboarding', {
        ...(progress && typeof progress === 'object' ? progress : {}),
        __revision: String(revision ?? ''),
      }, options),
    },
  };

  return Object.freeze({ ...methods, basePath, methods: API_METHODS });
}

async function responseOutcome(response, checkedAt, write) {
  const httpStatus = Number(response?.status) || 0;
  let text = '';
  try {
    text = typeof response?.text === 'function'
      ? await response.text()
      : JSON.stringify(await response?.json?.());
  } catch (error) {
    return unavailable(`响应读取失败：${error?.message || error}`, {
      retryable: !write,
      mayHaveCommitted: write,
      httpStatus,
      code: 'response_read_failed',
    });
  }

  let value;
  if (text) {
    try {
      value = JSON.parse(text);
    } catch {
      return unavailable('服务返回了非 JSON 响应', {
      retryable: !write,
      mayHaveCommitted: write,
        httpStatus,
        code: 'invalid_json',
      });
    }
  }

  if (httpStatus === 409) {
    return conflict(responseMessage(value, '配置已在别处更新'), {
      currentRevision: value?.revision ?? value?.currentRevision,
      current: value?.config ?? value?.current ?? value?.onboarding,
      value,
      httpStatus,
    });
  }

  if (httpStatus >= 500) {
    return unavailable(responseMessage(value, `服务暂不可用（HTTP ${httpStatus}）`), {
      retryable: !write,
      mayHaveCommitted: write,
      httpStatus,
      code: value?.code,
      value,
    });
  }

  if (httpStatus >= 400 || value?.ok === false) {
    return refused(responseMessage(value, `请求被拒绝（HTTP ${httpStatus || '?'}）`), {
      httpStatus,
      field: value?.field,
      code: value?.code,
      value,
    });
  }

  if (value === undefined) {
    return unavailable('服务没有返回响应内容', {
      retryable: !write,
      mayHaveCommitted: write,
      httpStatus,
      code: 'empty_response',
    });
  }

  return ok(value, checkedAt);
}

/** Read only bounded, string-valued business diagnostics; never stringify the response. */
function responseMessage(value, fallback) {
  const message = typeof value?.message === 'string' ? value.message.trim() : '';
  if (message) return message;
  const error = value?.error;
  if (typeof error === 'string' && error.trim()) return error.trim();
  if (typeof error?.message === 'string' && error.message.trim()) return error.message.trim();
  return fallback;
}

function normalizeApiPath(path) {
  const value = String(path || '');
  if (!value.startsWith('/') || value.startsWith('//')) {
    throw new TypeError(`Roost API path must start with one slash: ${value}`);
  }
  if (value.includes('\\') || /(?:^|\/)\.\.(?:\/|$)/.test(value)) {
    throw new TypeError(`Unsafe Roost API path: ${value}`);
  }
  return value;
}

function withQuery(path, query) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query || {})) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const suffix = params.toString();
  return suffix ? `${path}?${suffix}` : path;
}

function withChatQuery(path, scope) {
  if (!scope || scope.kind === 'global' || !scope.id) return path;
  return withQuery(path, { chatId: scope.id });
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

export { cancelled, cleanMessage };
