import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CSP_MAIN } from '../src/web/server.js';
import { createDesktopReadyReporter as createReporter } from '../web/desktop-ready.js';
import {
  DESKTOP_MANAGED_ENV,
  DESKTOP_PARENT_ORIGIN_ENV,
  desktopFramePolicy,
  desktopParentOrigin,
} from '../src/web/desktop-embed.js';

const managed = (origin) => ({
  [DESKTOP_MANAGED_ENV]: '1',
  [DESKTOP_PARENT_ORIGIN_ENV]: origin,
});

test('Desktop embedding defaults to frame-ancestors none and X-Frame-Options DENY', () => {
  for (const env of [
    {},
    { [DESKTOP_MANAGED_ENV]: 'true', [DESKTOP_PARENT_ORIGIN_ENV]: 'http://127.0.0.1:43123' },
    { [DESKTOP_MANAGED_ENV]: '0', [DESKTOP_PARENT_ORIGIN_ENV]: 'http://127.0.0.1:43123' },
  ]) {
    const policy = desktopFramePolicy(CSP_MAIN, env);
    assert.equal(policy.frameAncestorOrigin, null);
    assert.equal(policy.xFrameOptions, 'DENY');
    assert.equal(policy.contentSecurityPolicy, CSP_MAIN);
    assert.match(policy.contentSecurityPolicy, /frame-ancestors 'none'/);
  }
});

test('only the exact managed loopback origin replaces frame-ancestors and removes XFO', () => {
  for (const origin of [
    'dsh-app://app',
    'http://127.0.0.1:43123',
    'https://localhost:4433',
    'http://[::1]:43123',
  ]) {
    const policy = desktopFramePolicy(CSP_MAIN, managed(origin));
    assert.equal(policy.frameAncestorOrigin, origin);
    assert.equal(policy.xFrameOptions, null);
    assert.ok(policy.contentSecurityPolicy.includes(`frame-ancestors ${origin}`));
    assert.ok(!policy.contentSecurityPolicy.includes("frame-ancestors 'none'"));

    const before = CSP_MAIN.split('; ').filter((x) => !x.startsWith('frame-ancestors '));
    const after = policy.contentSecurityPolicy
      .split('; ')
      .filter((x) => !x.startsWith('frame-ancestors '));
    assert.deepEqual(after, before, 'all non-frame CSP directives stay unchanged');
  }
});

test('invalid or non-exact Desktop origins fail closed', () => {
  for (const origin of [
    'http://127.0.0.1',
    'http://localhost:80',
    'http://127.0.0.1:43123/',
    'http://127.0.0.1:43123/path',
    'http://127.0.0.1:43123?x=1',
    'http://127.0.0.1:43123?key=x',
    'http://127.0.0.1:43123#x',
    `http://user:${'credential'}@127.0.0.1:43123`,
    'http://192.168.1.5:43123',
    'http://localhost.evil:43123',
    'dsh-app://app/',
    'dsh-app://app/path',
    'dsh-app://roost',
    'dsh-app://app?x=1',
    'null',
    'http://127.0.0.1:99999',
  ]) {
    assert.equal(desktopParentOrigin(managed(origin)), null, origin);
    const policy = desktopFramePolicy(CSP_MAIN, managed(origin));
    assert.equal(policy.xFrameOptions, 'DENY', origin);
    assert.equal(policy.contentSecurityPolicy, CSP_MAIN, origin);
  }
});

test('the original panel waits for both authenticated API paths and retries the gate', () => {
  const calls = []
  const parentWindow = {
    parent: {
      postMessage(...args) { calls.push(args) },
    },
  }
  const reporter = createReporter(parentWindow, { protocol: 'dsh-app:', hostname: 'roost' })
  assert.equal(reporter.note('bots', true), false)
  assert.equal(reporter.note('status', false), false)
  assert.deepEqual(calls, [])
  assert.equal(reporter.note('status', true), true)
  assert.deepEqual(calls, [[{ type: 'dsh-roost-ready' }, 'dsh-app://app']])
  assert.equal(reporter.note('bots', true), false, 'ready is sent once')
  assert.equal(calls.length, 1)

  const retryCalls = []
  const retryWindow = { parent: { postMessage: (...args) => retryCalls.push(args) } }
  const retryReporter = createReporter(retryWindow, { protocol: 'dsh-app:', hostname: 'roost' })
  assert.equal(retryReporter.note('bots', false), false)
  assert.equal(retryReporter.note('status', true), false)
  assert.equal(retryReporter.note('bots', true), true)
  assert.equal(retryCalls.length, 1)

  assert.equal(
    createReporter({ parent: { postMessage() { throw new Error('must not post') } } }, {
      protocol: 'https:', hostname: 'roost',
    }).note('bots', true),
    false,
  )
  const entry = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  for (const [module, kind] of [['bots', 'bots'], ['pages-overview', 'status']]) {
    const source = readFileSync(new URL('../web/' + module + '.js', import.meta.url), 'utf8');
    assert.ok(entry.includes("import './" + module + ".js'"));
    assert.ok(source.includes("from './desktop-ready.js'"));
    const call = source.indexOf("await api('/api/" + kind + "')");
    const ready = source.indexOf("desktopReady.note('" + kind + "', true)");
    const failure = source.indexOf("desktopReady.note('" + kind + "', false)");
    assert.ok(call >= 0 && call < ready && ready < failure, kind + ' must signal after a successful API call');
  }
});

test('the 401 login page notifies only the exact Desktop subframe boundary', () => {
  const source = readFileSync(new URL('../web/login.js', import.meta.url), 'utf8')
  const start = source.indexOf('function notifyDesktopLoginRequired')
  const end = source.indexOf('\n\n(function ()', start)
  assert.ok(start >= 0 && end > start)
  const notify = new Function(source.slice(start, end) + '\nreturn notifyDesktopLoginRequired')()

  const calls = []
  const frameWindow = { parent: { postMessage: (...args) => calls.push(args) } }
  const desktopLocation = { protocol: 'dsh-app:', hostname: 'roost' }
  assert.equal(notify(frameWindow, desktopLocation), true)
  assert.deepEqual(calls, [[{ type: 'dsh-roost-login-required' }, 'dsh-app://app']])

  assert.equal(notify({ parent: { postMessage() { throw new Error('must not post') } } }, {
    protocol: 'https:', hostname: 'roost',
  }), false)
  assert.equal(notify({ parent: { postMessage() { throw new Error('must not post') } } }, {
    protocol: 'dsh-app:', hostname: 'evil',
  }), false)
  const top = {}
  top.parent = top
  assert.equal(notify(top, desktopLocation), false)
})
