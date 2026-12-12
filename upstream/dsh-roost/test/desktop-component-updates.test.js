import assert from 'node:assert/strict';
import test from 'node:test';
import { readDesktopComponentUpdates } from '../src/desktop-component-updates.js';

test('stopped service is not started by a check and is retried when it comes online', async () => {
  let running = false;
  const calls = [];
  const setup = {
    componentStatus: async () => ({ running, version: '1.2.5', webui: 'fixture-private-address' }),
    api: async (path, init) => {
      assert.equal(init.method, 'GET');
      assert.ok(init.signal instanceof AbortSignal);
      calls.push(path);
      return {
        framework: { current: '1.2.5', latest: '1.2.6', state: 'update', checkedAt: 110 },
        plugins: { installed: 0, compared: 0, state: 'empty', checkedAt: 120 },
      };
    },
  };
  const stopped = await readDesktopComponentUpdates(setup);
  assert.equal(stopped.running, false);
  assert.equal(stopped.framework.state, 'unavailable');
  assert.equal(stopped.framework.current, '1.2.5');
  assert.equal(stopped.plugins.state, 'unavailable');
  assert.doesNotMatch(JSON.stringify(stopped), /fixture-private-address/);
  assert.deepEqual(calls, []);
  running = true;
  const online = await readDesktopComponentUpdates(setup);
  assert.equal(online.framework.hasUpdate, true);
  assert.equal(online.plugins.state, 'empty');
  assert.equal(online.plugins.checkedAt, 120);
  await readDesktopComponentUpdates(setup, { force: true });
  assert.deepEqual(calls, ['/api/desktop/component-updates', '/api/desktop/component-updates?force=1']);
});

test('version notices have a narrow public projection and keep partial market coverage visible', async () => {
  const result = await readDesktopComponentUpdates({
    componentStatus: async () => ({ running: true }),
    api: async () => ({
      framework: { state: 'current', current: '1.2.5', latest: '1.2.5', checkedAt: 99, accessKey: 'fixture-secret' },
      plugins: {
        installed: 3, compared: 2, state: 'update', checkedAt: 77, url: 'https://market.invalid/fixture-secret',
        updates: [{ id: 'demo', name: '示例插件', current: '1.2.3', latest: '1.2.4', token: 'fixture-secret' }],
      },
    }),
  });
  assert.equal(result.framework.state, 'current');
  assert.equal(result.framework.hasUpdate, false);
  assert.equal(result.plugins.state, 'update');
  assert.equal(result.plugins.unknown, 1);
  assert.match(result.plugins.message, /1 个无法确认/);
  assert.deepEqual(result.plugins.updates, [{ id: 'demo', name: '示例插件', current: '1.2.3', latest: '1.2.4' }]);
  assert.doesNotMatch(JSON.stringify(result), /fixture-secret/);
});

test('missing data, old panel and transport failures are not reported as current', async () => {
  for (const api of [
    async () => null,
    async () => { throw new Error('fixture-private-token'); },
    async () => ({ framework: { state: 'current' }, plugins: { state: 'current' } }),
  ]) {
    const result = await readDesktopComponentUpdates({ componentStatus: async () => ({ running: true }), api });
    assert.equal(result.ok, true);
    assert.equal(result.running, true);
    assert.equal(result.framework.state, 'unavailable');
    assert.equal(result.framework.hasUpdate, false);
    assert.equal(result.plugins.state, 'unavailable');
    assert.deepEqual(result.plugins.updates, []);
    assert.doesNotMatch(JSON.stringify(result), /fixture-private-token/);
  }
});
