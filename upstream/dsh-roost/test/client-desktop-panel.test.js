import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function loadClient(React, windowPatch = {}) {
  const source = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8');
  let mod = null;
  const window = {
    __ModuleLoader__: {
      load: ({ factory }) => {
        mod = factory((name) => (name === 'react' ? React : {}));
      },
    },
    open() {},
    ...windowPatch,
  };
  new Function('window', source)(window);
  return mod;
}

function responseFor(routes) {
  return async (url) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    const route = path.replace(/^\/roost\/api/, '');
    const body = routes[route];
    if (body === undefined) throw new Error(`unexpected request: ${path}`);
    return {
      status: body?.ok === false ? 409 : 200,
      text: async () => JSON.stringify(body),
    };
  };
}

function makeSlotContext() {
  const entries = [];
  const cleanups = [];
  const slots = {
    register(options, component) {
      const entry = { options, component };
      entries.push(entry);
      return () => {
        const index = entries.indexOf(entry);
        if (index >= 0) entries.splice(index, 1);
      };
    },
    inject(name, factory) {
      const disposers = [];
      const result = factory();
      const take = (value) => {
        if (typeof value === 'function') disposers.push(value);
        else if (value && typeof value[Symbol.iterator] === 'function') {
          for (const item of value) take(item);
        }
      };
      take(result);
      return () => {
        for (const dispose of disposers.reverse()) dispose();
      };
    },
  };
  const selected = [];
  const layout = { selectPanel(id) { selected.push(id); } };
  const ctx = {
    get(name) {
      if (name === 'slots') return slots;
      if (name === 'layout') return layout;
      return undefined;
    },
    effect(factory) {
      cleanups.push(factory());
    },
  };
  return { ctx, entries, cleanups, selected };
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function installStyleDocument() {
  const hadDocument = 'document' in globalThis;
  const previousDocument = globalThis.document;
  const appended = [];
  globalThis.document = {
    getElementById(id) {
      return appended.find((element) => element.id === id) || null;
    },
    createElement(tagName) {
      return {
        tagName,
        id: '',
        textContent: '',
        remove() {
          const index = appended.indexOf(this);
          if (index >= 0) appended.splice(index, 1);
        },
      };
    },
    head: {
      appendChild(element) {
        appended.push(element);
        return element;
      },
    },
  };
  return {
    appended,
    cleanup() {
      if (hadDocument) globalThis.document = previousDocument;
      else delete globalThis.document;
    },
  };
}

function makeReact() {
  const hooks = [];
  let cursor = 0;
  let dirty = false;
  let pending = [];

  const same = (left, right) =>
    left && right && left.length === right.length
    && left.every((value, index) => Object.is(value, right[index]));

  return {
    reset() {
      hooks.length = 0;
      cursor = 0;
      dirty = false;
      pending = [];
    },
    begin() {
      cursor = 0;
    },
    get dirty() {
      return dirty;
    },
    clearDirty() {
      dirty = false;
    },
    takeEffects() {
      const effects = pending;
      pending = [];
      return effects;
    },
    React: {
      createElement: (type, props, ...children) => ({
        type,
        props: { ...(props || {}), children },
      }),
      useState(initial) {
        const index = cursor++;
        if (!(index in hooks)) {
          hooks[index] = {
            value: typeof initial === 'function' ? initial() : initial,
          };
        }
        return [hooks[index].value, (next) => {
          const value = typeof next === 'function' ? next(hooks[index].value) : next;
          if (!Object.is(value, hooks[index].value)) {
            hooks[index].value = value;
            dirty = true;
          }
        }];
      },
      useCallback(fn, deps) {
        const index = cursor++;
        const previous = hooks[index];
        if (!previous || !same(previous.deps, deps)) hooks[index] = { fn, deps };
        return hooks[index].fn;
      },
      useEffect(fn, deps) {
        const index = cursor++;
        const previous = hooks[index];
        if (!previous || !same(previous.deps, deps)) {
          previous?.cleanup?.();
          hooks[index] = { deps, fn, cleanup: undefined };
          pending.push(index);
        }
      },
      useRef(initial) {
        const index = cursor++;
        if (!(index in hooks)) hooks[index] = { current: initial };
        return hooks[index];
      },
      Fragment: 'fragment',
    },
    hooks,
  };
}

async function renderStable(module, react, props = {}) {
  let tree;
  for (let round = 0; round < 20; round++) {
    react.clearDirty();
    react.begin();
    tree = module.DesktopRoostPanel(props);
    for (const index of react.takeEffects()) {
      const cleanup = await react.hooks[index].fn();
      react.hooks[index].cleanup = typeof cleanup === 'function' ? cleanup : undefined;
    }
    await settle();
    if (!react.dirty) return tree;
  }
  throw new Error('DesktopRoostPanel did not settle');
}

function find(node, predicate) {
  if (node == null || typeof node !== 'object') return null;
  if (predicate(node)) return node;
  const children = node.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = find(child, predicate);
    if (found) return found;
  }
  return null;
}

function textOf(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return textOf(node.props?.children);
}

test('managed client keeps compatibility mains, installs one product nav, and brands Roost Desktop', async () => {
  const react = makeReact().React;
  const opened = [];
  const module = loadClient(react, { open: (...args) => opened.push(args) });
  const setup = { ok: true, desktopManaged: true };
  const realFetch = globalThis.fetch;
  globalThis.fetch = responseFor({ '/setup': setup });
  try {
    const { ctx, entries, cleanups, selected } = makeSlotContext();
    module.apply(ctx);
    await settle();

    const mainKeys = entries
      .filter((entry) => entry.options.name === 'main')
      .map((entry) => entry.options.key);
    assert.deepEqual(new Set(mainKeys), new Set([
      'roost',
      'roost-desktop',
      'roost-product-home',
      'roost-product-sessions',
      'roost-product-connections',
      'roost-product-models',
      'roost-product-plugins',
      'roost-product-persona-memory',
      'roost-product-permissions',
      'roost-product-settings',
      'roost-product-diagnostics',
    ]));

    const sidebar = entries.filter((entry) => entry.options.name === 'sidebar.panellist');
    assert.deepEqual(sidebar.map((entry) => [entry.options.id, entry.options.label()]), [
      ['roost-product-home', '工作台'],
      ['roost-product-sessions', '会话'],
      ['roost-product-connections', '连接'],
      ['roost-product-models', '模型'],
      ['roost-product-plugins', '插件管理'],
      ['roost-product-persona-memory', '人设与记忆'],
      ['roost-product-permissions', '响应与权限'],
      ['roost-product-settings', '设置'],
      ['roost-product-diagnostics', '诊断'],
    ]);

    const brandEntries = entries.filter((entry) =>
      entry.options.name === 'sidebar.brand.mark' || entry.options.name === 'sidebar.brand.name');
    assert.equal(brandEntries.length, 2);
    const brandName = brandEntries.find((entry) => entry.options.name === 'sidebar.brand.name');
    assert.equal(textOf(brandName.component({})), 'Roost Desktop');
    await module.openRoostPanelWithFallback();
    assert.deepEqual(selected, ['roost-product-home', 'roost-desktop']);
    assert.equal(opened.length, 0);

    for (const cleanup of cleanups.reverse()) cleanup?.();
    assert.equal(entries.some((entry) => entry.options.name === 'sidebar.brand.mark'), false);
    assert.equal(entries.some((entry) => entry.options.name === 'sidebar.brand.name'), false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('ordinary dsh-roost keeps one Roost panel and opens the external webui', async () => {
  const opened = [];
  const module = loadClient(makeReact().React, { open: (...args) => opened.push(args) });
  const realFetch = globalThis.fetch;
  globalThis.fetch = responseFor({ '/setup': { ok: true, desktopManaged: false } });
  try {
    const { ctx, entries, selected } = makeSlotContext();
    module.apply(ctx);
    await settle();
    assert.deepEqual(
      entries.filter((entry) => entry.options.name === 'main').map((entry) => entry.options.key),
      ['roost'],
    );
    assert.deepEqual(
      entries.filter((entry) => entry.options.name === 'sidebar.panellist').map((entry) => entry.options.id),
      ['roost'],
    );
    assert.equal(entries.some((entry) => String(entry.options.name).startsWith('sidebar.brand.')), false);
    await module.openRoostPanelWithFallback('http://127.0.0.1:15210/?key=EXTERNAL');
    assert.deepEqual(selected, []);
    assert.deepEqual(opened, [['http://127.0.0.1:15210/?key=EXTERNAL', '_blank', 'noopener']]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('managed panel renders a validated loopback iframe with no-referrer', async () => {
  const managed = makeReact();
  const listeners = new Set();
  const module = loadClient(managed.React, {
    addEventListener(type, listener) {
      if (type === 'message') listeners.add(listener)
    },
    removeEventListener(type, listener) {
      if (type === 'message') listeners.delete(listener)
    },
  });
  const realFetch = globalThis.fetch;
  const styleDocument = installStyleDocument();
  globalThis.fetch = responseFor({
    '/setup': { ok: true, desktopManaged: true, installed: true, running: true },
    '/setup/embed': {
      ok: true,
      desktopManaged: true,
      desktopUrl: 'dsh-app://roost/',
    },
  });
  try {
    const beforeLoad = await renderStable(module, managed);
    assert.equal(beforeLoad.props.className, 'roost-root');
    assert.equal(beforeLoad.props.style.fontWeight, 500);
    assert.equal(styleDocument.appended.length, 1, 'panel injects the existing Roost CSS');
    assert.equal(styleDocument.appended[0].id, 'roost-style');
    const frame = find(beforeLoad, (node) => node.type === 'iframe');
    assert.ok(frame, 'running managed core renders an iframe');
    assert.equal(frame.props.src, 'dsh-app://roost/');
    assert.equal(frame.props.referrerPolicy, 'no-referrer');
    assert.equal(frame.props.onLoad, undefined, 'browser error documents cannot mark the panel ready');
    assert.match(textOf(beforeLoad), /正在加载机器人面板/);

    const contentWindow = {};
    frame.props.ref.current = { contentWindow };
    for (const listener of listeners) {
      listener({
        source: contentWindow,
        origin: 'dsh-app://app',
        data: { type: 'dsh-roost-ready' },
      })
    }
    const spoofed = await renderStable(module, managed);
    assert.match(textOf(spoofed), /正在加载机器人面板/, 'wrong origins cannot mark the panel ready');

    for (const listener of listeners) {
      listener({
        source: contentWindow,
        origin: 'dsh-app://roost',
        data: { type: 'dsh-roost-ready' },
      })
    }
    const loaded = await renderStable(module, managed);
    assert.ok(find(loaded, (node) => node.type === 'iframe'));
    assert.doesNotMatch(textOf(loaded), /正在加载机器人面板/);
    assert.ok(find(loaded, (node) => node.type === 'button' && textOf(node) === '刷新'));
  } finally {
    globalThis.fetch = realFetch;
    styleDocument.cleanup();
  }
});

test('managed panel updates the fixed plugins hash when initialTab changes', async () => {
  const managed = makeReact();
  const module = loadClient(managed.React);
  const realFetch = globalThis.fetch;
  const styleDocument = installStyleDocument();
  globalThis.fetch = responseFor({
    '/setup': { ok: true, desktopManaged: true, installed: true, running: true },
    '/setup/embed': {
      ok: true,
      desktopManaged: true,
      desktopUrl: 'dsh-app://roost/',
    },
  });
  try {
    const defaultTree = await renderStable(module, managed);
    assert.equal(
      find(defaultTree, (node) => node.type === 'iframe').props.src,
      'dsh-app://roost/',
    );

    const pluginsTree = await renderStable(module, managed, { initialTab: 'plugins' });
    const pluginsFrame = find(pluginsTree, (node) => node.type === 'iframe');
    assert.equal(pluginsFrame.props.src, 'dsh-app://roost/#plugins');
    assert.equal(pluginsFrame.props.title, 'Roost 原生插件与插件市场');
    assert.match(textOf(pluginsTree), /插件管理/);

    const rejectedTree = await renderStable(module, managed, { initialTab: 'plugins/../../other' });
    assert.equal(
      find(rejectedTree, (node) => node.type === 'iframe').props.src,
      'dsh-app://roost/',
    );
  } finally {
    globalThis.fetch = realFetch;
    styleDocument.cleanup();
  }
});

test('managed panel exposes stopped, retry, start, and invalid-URL failure states', async () => {
  const realFetch = globalThis.fetch;
  const styleDocument = installStyleDocument();
  try {
    const stoppedReact = makeReact();
    const stoppedModule = loadClient(stoppedReact.React);
    globalThis.fetch = responseFor({
      '/setup': { ok: true, desktopManaged: true, installed: true, running: false },
      '/setup/embed': { ok: true, desktopManaged: true, url: '' },
    });
    const stoppedTree = await renderStable(
      stoppedModule,
      stoppedReact,
      { openRoostSettings() {}, initialTab: 'plugins' },
    );
    const stopped = textOf(stoppedTree);
    assert.match(stopped, /机器人服务未启动/);
    assert.match(stopped, /启动机器人/);
    assert.match(stopped, /重试/);
    const startButton = find(
      stoppedTree,
      (node) => node.type === 'button' && textOf(node) === '启动机器人',
    );
    assert.ok(startButton);
    assert.equal(startButton.props.style.fontWeight, 500);

    const failedReact = makeReact();
    const failedModule = loadClient(failedReact.React);
    globalThis.fetch = responseFor({
      '/setup': { ok: true, desktopManaged: true, installed: true, running: true },
      '/setup/embed': {
        ok: true,
        desktopManaged: true,
        url: 'https://example.com/?key=PANEL_KEY',
      },
    });
    const failed = textOf(await renderStable(
      failedModule,
      failedReact,
      { openRoostSettings() {} },
    ));
    assert.match(failed, /受管内嵌地址不可用/);
    assert.match(failed, /重试/);
    assert.match(failed, /打开接入设置/);

    const spoofedReact = makeReact();
    const spoofedModule = loadClient(spoofedReact.React);
    globalThis.fetch = responseFor({
      '/setup': { ok: true, desktopManaged: true, installed: true, running: true },
      '/setup/embed': {
        ok: true,
        desktopManaged: true,
          desktopUrl: 'dsh-app://evil/',
      },
    });
    const spoofed = textOf(await renderStable(
      spoofedModule,
      spoofedReact,
      { initialTab: 'plugins' },
    ));
    assert.match(spoofed, /受管内嵌地址不可用/);
  } finally {
    globalThis.fetch = realFetch;
    styleDocument.cleanup();
  }
});

test('managed iframe exposes the native login page on its login-required handshake', async () => {
  const modes = [
    { name: 'default', props: {}, src: 'dsh-app://roost/' },
    { name: 'plugins', props: { initialTab: 'plugins' }, src: 'dsh-app://roost/#plugins' },
  ];

  for (const mode of modes) {
    const react = makeReact();
    const listeners = new Set();
    const module = loadClient(react.React, {
      addEventListener(type, listener) {
        if (type === 'message') listeners.add(listener)
      },
      removeEventListener(type, listener) {
        if (type === 'message') listeners.delete(listener)
      },
    });
    const realFetch = globalThis.fetch;
    const styleDocument = installStyleDocument();
    globalThis.fetch = responseFor({
      '/setup': { ok: true, desktopManaged: true, installed: true, running: true },
      '/setup/embed': {
        ok: true,
        desktopManaged: true,
        url: 'http://127.0.0.1:15210/',
        desktopUrl: 'dsh-app://roost/',
      },
    });
    try {
      const loading = await renderStable(module, react, mode.props);
      const frame = find(loading, (node) => node.type === 'iframe');
      assert.ok(frame, `${mode.name}: loading iframe`);
      assert.equal(frame.props.src, mode.src, `${mode.name}: loading src`);

      const contentWindow = {};
      frame.props.ref.current = { contentWindow };
      for (const listener of listeners) {
        listener({
          source: contentWindow,
          origin: 'dsh-app://roost',
          data: { type: 'dsh-roost-login-required' },
        })
      }
      const login = await renderStable(module, react, mode.props);
      const loginFrame = find(login, (node) => node.type === 'iframe');
      assert.ok(loginFrame, `${mode.name}: native login page remains visible`);
      assert.equal(loginFrame.props.src, mode.src, `${mode.name}: login src`);
      assert.doesNotMatch(textOf(login), /正在加载机器人面板/);
      assert.doesNotMatch(textOf(login), /正在加载插件管理/);
      assert.match(textOf(login), /需要登录/);
      assert.ok(find(login, (node) => node.type === 'button' && textOf(node) === '刷新'));

      for (const listener of listeners) {
        listener({
          source: contentWindow,
          origin: 'dsh-app://roost',
          data: { type: 'dsh-roost-ready' },
        })
      }
      const authenticated = await renderStable(module, react, mode.props);
      const authenticatedFrame = find(authenticated, (node) => node.type === 'iframe');
      assert.doesNotMatch(textOf(authenticated), /需要登录/);
      assert.ok(authenticatedFrame, `${mode.name}: authenticated iframe`);
      assert.equal(authenticatedFrame.props.src, mode.src, `${mode.name}: authenticated src`);
    } finally {
      globalThis.fetch = realFetch;
      styleDocument.cleanup();
    }
  }
});

test('plugins mode preserves external webui credentials and fixes the hash', async () => {
  const opened = [];
  const react = makeReact();
  const module = loadClient(react.React, { open: (...args) => opened.push(args) });
  const realFetch = globalThis.fetch;
  const styleDocument = installStyleDocument();
  globalThis.fetch = responseFor({
    '/setup': { ok: true, desktopManaged: true, installed: true, running: true },
    '/setup/embed': {
      ok: true,
      desktopManaged: true,
      desktopUrl: 'dsh-app://roost/',
    },
    '/setup/browser-url': {
      ok: true,
      url: 'http://127.0.0.1:15210/',
    },
  });
  try {
    const tree = await renderStable(module, react, { initialTab: 'plugins' });
    const open = find(tree, (node) => node.type === 'button' && textOf(node) === '在浏览器打开');
    assert.ok(open);
    await open.props.onClick();
    assert.deepEqual(opened, [[
      'http://127.0.0.1:15210/#plugins',
      '_blank',
      'noopener',
    ]]);

    // The integrated page gets both actions without the standalone toolbar.
    let actions;
    const integrated = { initialTab: 'plugins', renderPluginPage(body, next) {
      actions = next;
      return body;
    } };
    const body = await renderStable(module, react, integrated);
    assert.doesNotMatch(textOf(body), /Roost Desktop|刷新|在浏览器打开/);
    assert.equal(actions.authRequired, false);
    await actions.openExternal();
    assert.deepEqual(opened[1], opened[0]);
    const frame = find(body, (node) => node.type === 'iframe');
    actions.refresh();
    const refreshed = await renderStable(module, react, integrated);
    const newFrame = find(refreshed, (node) => node.type === 'iframe');
    assert.notEqual(newFrame.props.key, frame.props.key);
    assert.equal(newFrame.props.src, 'dsh-app://roost/#plugins');
  } finally {
    globalThis.fetch = realFetch;
    styleDocument.cleanup();
  }
});

test('successful panel health after a credentialless start response loads the native panel', async () => {
  const realFetch = globalThis.fetch;
  const styleDocument = installStyleDocument();
  const react = makeReact();
  const module = loadClient(react.React);
  let setupReads = 0;
  globalThis.fetch = async (url) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '').replace(/^\/roost\/api/, '');
    let body;
    if (path === '/setup') {
      setupReads++;
      body = setupReads === 1
        ? { ok: true, desktopManaged: true, installed: true, running: false }
        : { ok: true, desktopManaged: true, installed: true, running: true };
    } else if (path === '/setup/embed') {
      body = {
        ok: true,
        desktopManaged: true,
          desktopUrl: 'dsh-app://roost/',
      };
    } else if (path === '/setup/start') {
      body = { ok: false, message: '面板起来了，但机器人没连上' };
    } else {
      throw new Error(`unexpected request: ${path}`);
    }
    return {
      status: body?.ok === false ? 409 : 200,
      text: async () => JSON.stringify(body),
    };
  };
  try {
    const stopped = await renderStable(module, react);
    const start = find(stopped, (node) => node.type === 'button' && textOf(node) === '启动机器人');
    assert.ok(start);
    await start.props.onClick();
    const loaded = await renderStable(module, react);
    const frame = find(loaded, (node) => node.type === 'iframe');
    assert.ok(frame, 'a live panel is loaded even when start reports no connected bot');
    assert.equal(frame.props.src, 'dsh-app://roost/');
  } finally {
    globalThis.fetch = realFetch;
    styleDocument.cleanup();
  }
});
