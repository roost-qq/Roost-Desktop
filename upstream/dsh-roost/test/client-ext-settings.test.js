import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sameDeps = (a, b) => a && b && a.length === b.length &&
  a.every((value, index) => Object.is(value, b[index]));

function makeRuntime() {
  let current = null;

  const createContext = () => ({
    cursor: 0,
    dirty: false,
    hooks: [],
    pending: [],
  });

  const React = {
    createElement: (type, props, ...children) => ({
      type,
      props: { ...(props || {}), children },
    }),
    useState: (init) => {
      const index = current.cursor++;
      if (!(index in current.hooks)) {
        current.hooks[index] = {
          value: typeof init === 'function' ? init() : init,
        };
      }
      const slot = current.hooks[index];
      return [
        slot.value,
        (next) => {
          const value = typeof next === 'function' ? next(slot.value) : next;
          if (!Object.is(value, slot.value)) {
            slot.value = value;
            current.dirty = true;
          }
        },
      ];
    },
    useEffect: (fn, deps) => {
      const index = current.cursor++;
      const previous = current.hooks[index];
      if (!previous || !sameDeps(deps, previous.deps)) {
        current.hooks[index] = { deps, fn };
        current.pending.push(index);
      }
    },
    useCallback: (fn, deps) => {
      const index = current.cursor++;
      const previous = current.hooks[index];
      if (previous && sameDeps(deps, previous.deps)) return previous.fn;
      current.hooks[index] = { deps, fn };
      return fn;
    },
    useRef: (value) => {
      const index = current.cursor++;
      if (!(index in current.hooks)) current.hooks[index] = { current: value };
      return current.hooks[index];
    },
    Fragment: 'fragment',
  };

  const runtime = {
    React,
    createContext,
    activate(context) {
      current = context;
    },
    render(context, component, props) {
      current = context;
      context.cursor = 0;
      context.dirty = false;
      context.pending = [];
      return component(props);
    },
    runEffects(context) {
      current = context;
      for (const index of context.pending.splice(0)) {
        const slot = context.hooks[index];
        const cleanup = slot.fn();
        if (typeof cleanup === 'function') slot.cleanup = cleanup;
      }
    },
    unmount(context) {
      for (const slot of context.hooks) {
        if (slot && typeof slot.cleanup === 'function') slot.cleanup();
      }
    },
  };

  return runtime;
}

function findElement(node, name) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, name);
      if (found) return found;
    }
    return null;
  }
  if (typeof node.type === 'function' && node.type.name === name) return node;
  return findElement(node.props?.children, name);
}

function textOf(node) {
  if (node == null || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return textOf(node.props?.children);
}

function findButton(node, label) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child, label);
      if (found) return found;
    }
    return null;
  }
  if (node.type === 'button' && textOf(node).trim() === label) return node;
  return findButton(node.props?.children, label);
}

function response(body) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(body),
  };
}

function setup({ onMarket } = {}) {
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const store = { 'roost.tab': 'ext-market' };
  const requests = [];
  const timers = [];
  let timerId = 0;
  let clock = 0;

  globalThis.localStorage = {
    getItem: (key) => (key in store ? store[key] : null),
    setItem: (key, value) => {
      store[key] = String(value);
    },
  };
  globalThis.setTimeout = (fn, delay = 0, ...args) => {
    const id = ++timerId;
    timers.push({ id, due: clock + Number(delay), fn, args });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const index = timers.findIndex((timer) => timer.id === id);
    if (index >= 0) timers.splice(index, 1);
  };
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    const request = { url: String(url), body };
    requests.push(request);
    if (body?.op === 'extensions.market.list' && onMarket) return onMarket(request);
    if (body?.op === 'extensions.market.source') {
      return response({ ok: true, source: 'github', indexUrl: 'https://example.test/index.json' });
    }
    return response({ ok: true, rows: [] });
  };

  const runtime = makeRuntime();
  const source = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8');
  let mod = null;
  const win = {
    __ModuleLoader__: {
      load: (cfg) => {
        mod = cfg.factory((name) => (name === 'react' ? runtime.React : {}));
      },
    },
  };
  // eslint-disable-next-line no-new-func
  new Function('window', source)(win);

  const root = runtime.createContext();
  const tree = runtime.render(root, mod.RoostPage, {});
  const marketPage = findElement(tree, 'ExtMarketTab');
  assert.ok(marketPage, 'ext-market 页应挂载 ExtMarketTab');
  const settingsElement = findElement(
    runtime.render(root, marketPage.type, marketPage.props),
    'ExtSettingsBlock',
  );
  assert.ok(settingsElement, '市场页应使用 ExtSettingsBlock');

  return {
    requests,
    advance(ms) {
      clock += ms;
      for (;;) {
        const index = timers.findIndex((timer) => timer.due <= clock);
        if (index < 0) break;
        const [timer] = timers.splice(index, 1);
        timer.fn(...timer.args);
      }
    },
    mount(props) {
      const context = runtime.createContext();
      const mountedTree = runtime.render(context, settingsElement.type, props);
      runtime.runEffects(context);
      return {
        tree: mountedTree,
        unmount: () => runtime.unmount(context),
      };
    },
    restore() {
      globalThis.fetch = originalFetch;
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    },
  };
}

async function flush() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

const marketRequests = (requests) =>
  requests.filter((request) => request.body?.op === 'extensions.market.list');

test('installed 挂载并越过 250ms 防抖后仍不请求市场索引', async () => {
  const env = setup();
  try {
    const toasts = [];
    const mounted = env.mount({ toast: (message) => toasts.push(message), part: 'installed' });
    env.advance(250);
    await flush();

    assert.equal(marketRequests(env.requests).length, 0);
    assert.deepEqual(toasts, []);
    mounted.unmount();
  } finally {
    env.restore();
  }
});

test('market 请求发出后卸载，迟到的失败结果不 toast', async () => {
  let finishMarket;
  const env = setup({
    onMarket: () => new Promise((resolve) => {
      finishMarket = () => resolve(response({
        ok: false,
        message: '连接被重置（raw.githubusercontent.com）：代理或防火墙中断了这次请求',
      }));
    }),
  });
  try {
    const toasts = [];
    const mounted = env.mount({ toast: (message) => toasts.push(message), part: 'market' });
    env.advance(250);
    assert.equal(marketRequests(env.requests).length, 1);

    mounted.unmount();
    finishMarket();
    await flush();

    assert.deepEqual(toasts, [], '卸载后的失败响应属于旧页面，不能落到当前模型页');
  } finally {
    env.restore();
  }
});

test('market 用户主动刷新仍发 refresh 请求，失败保持可见', async () => {
  const message = '连接被重置（raw.githubusercontent.com）：代理或防火墙中断了这次请求';
  const env = setup({
    onMarket: async () => response({ ok: false, message }),
  });
  try {
    const toasts = [];
    const mounted = env.mount({ toast: (entry) => toasts.push(entry), part: 'market' });
    const refresh = findButton(mounted.tree, '刷新市场');
    assert.ok(refresh, '市场页应保留主动刷新按钮');

    await refresh.props.onClick();
    await flush();

    const requests = marketRequests(env.requests);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].body.arg.refresh, true);
    assert.deepEqual(toasts, [message]);
    mounted.unmount();
  } finally {
    env.restore();
  }
});
