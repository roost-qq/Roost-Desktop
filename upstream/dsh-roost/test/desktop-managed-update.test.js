import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createUpdater, PKG } from '../src/update.js';

const MANAGED_ENV = 'ROOST_DESKTOP_MANAGED';
const MANAGED_MESSAGE =
  'Roost Desktop 统一管理核心；请使用新的 Roost Desktop 安装包更新。';

async function withManagedEnv(value, run) {
  const previous = process.env[MANAGED_ENV];
  process.env[MANAGED_ENV] = value;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env[MANAGED_ENV];
    else process.env[MANAGED_ENV] = previous;
  }
}

function withProfile(run) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-roost-managed-update-'));
  const profileDir = join(root, 'profile');
  const packageDir = join(profileDir, 'node_modules', PKG);
  mkdirSync(packageDir, { recursive: true });
  writeFileSync(
    join(packageDir, 'package.json'),
    JSON.stringify({ name: PKG, version: '1.4.11' }),
    'utf8',
  );
  return Promise.resolve(run({ root, profileDir }))
    .finally(() => rmSync(root, { recursive: true, force: true }));
}

function packument(latest) {
  return async (url) => {
    if (!String(url).endsWith(`/${PKG}`)) throw new Error(`unexpected URL: ${url}`);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        'dist-tags': { latest },
        time: { [latest]: new Date(Date.now() - 48 * 3600_000).toISOString() },
      }),
    };
  };
}

test('managed check returns installer-owned state without network, pluginManager, or profile package reads', async () => {
  await withManagedEnv('1', () => withProfile(async ({ profileDir }) => {
    let fetchCalls = 0;
    let managerLookups = 0;
    const updater = createUpdater({
      ctx: {
        get(name) {
          managerLookups++;
          assert.equal(name, 'pluginManager');
          return { updateBundle: async () => assert.fail('updateBundle must not run') };
        },
      },
      profileDir,
      fetchImpl: async () => {
        fetchCalls++;
        throw new Error('managed check must not access the network');
      },
    });

    const result = await updater.check({ force: true });

    assert.equal(result.ok, true);
    assert.equal(result.managed, true);
    assert.equal(result.updateMode, 'manual');
    assert.equal(result.kind, 'desktop-managed');
    assert.equal(result.installed, updater.own());
    assert.notEqual(result.installed, '1.4.11');
    assert.equal(result.latest, '');
    assert.equal(result.hasUpdate, false);
    assert.equal(result.canSelf, false);
    assert.equal(result.hasManager, false);
    assert.equal(result.command, '');
    assert.equal(result.message, MANAGED_MESSAGE);
    assert.equal(fetchCalls, 0);
    assert.equal(managerLookups, 0);

    const snapshot = updater.snapshot();
    assert.equal(snapshot.kind, 'desktop-managed');
    assert.equal(snapshot.message, MANAGED_MESSAGE);
    assert.ok(snapshot.at);
  }));
});

test('managed watch reports synchronously, leaves a snapshot, and schedules no work', async () => {
  await withManagedEnv('1', () => withProfile(async ({ profileDir }) => {
    let fetchCalls = 0;
    let managerLookups = 0;
    let received = null;
    const updater = createUpdater({
      ctx: {
        get() {
          managerLookups++;
          return null;
        },
      },
      profileDir,
      fetchImpl: async () => {
        fetchCalls++;
        throw new Error('managed watch must not access the network');
      },
    });

    const stop = updater.watch({
      firstDelayMs: 0,
      onResult(result) {
        received = result;
      },
    });

    assert.equal(received?.kind, 'desktop-managed');
    assert.equal(received?.canSelf, false);
    assert.equal(received?.message, MANAGED_MESSAGE);
    assert.equal(fetchCalls, 0);
    assert.equal(managerLookups, 0);
    assert.equal(updater.snapshot()?.kind, 'desktop-managed');
    assert.doesNotThrow(stop);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(received?.kind, 'desktop-managed');
  }));
});

test('stopping watch suppresses a result that arrives after its in-flight check', async () => {
  await withManagedEnv('0', () => withProfile(async ({ profileDir }) => {
    let fetchStarted;
    const started = new Promise((resolve) => {
      fetchStarted = resolve;
    });
    let releaseFetch;
    const fetchGate = new Promise((resolve) => {
      releaseFetch = resolve;
    });
    let fetchCalls = 0;
    let resultCalls = 0;
    const updater = createUpdater({
      ctx: { get: () => null },
      profileDir,
      fetchImpl: async (url) => {
        fetchCalls++;
        fetchStarted();
        await fetchGate;
        return packument('9.9.9')(url);
      },
    });

    const stop = updater.watch({
      firstDelayMs: 0,
      everyMs: 60_000,
      onResult() {
        resultCalls++;
      },
    });

    await started;
    stop();
    releaseFetch();
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(fetchCalls, 1);
    assert.equal(resultCalls, 0);
  }));
});

test('managed self rejects before pluginManager or update files are touched', async () => {
  await withManagedEnv('1', () => withProfile(async ({ profileDir }) => {
    const workspace = join(profileDir, 'pnpm-workspace.yaml');
    const original = 'minimumReleaseAge: 1440\n';
    writeFileSync(workspace, original, 'utf8');
    let managerLookups = 0;
    let updateCalls = 0;
    const updater = createUpdater({
      ctx: {
        get() {
          managerLookups++;
          return {
            updateBundle: async () => {
              updateCalls++;
            },
            installBundle: async () => {
              updateCalls++;
            },
          };
        },
      },
      profileDir,
      fetchImpl: async () => {
        throw new Error('managed self must not access the network');
      },
    });

    const result = await updater.self({ fresh: true });

    assert.equal(result.ok, false);
    assert.equal(result.code, 'desktop-managed');
    assert.equal(result.command, '');
    assert.equal(result.shell, '');
    assert.equal(result.message, MANAGED_MESSAGE);
    assert.equal(managerLookups, 0);
    assert.equal(updateCalls, 0);
    assert.equal(readFileSync(workspace, 'utf8'), original);
    assert.equal(existsSync(`${workspace}.roost-bak`), false);
    assert.equal(existsSync(`${workspace}.tmp`), false);
  }));
});

test('managed exempt rejects before reading or rewriting pnpm workspace state', async () => {
  await withManagedEnv('1', () => withProfile(async ({ profileDir }) => {
    const workspace = join(profileDir, 'pnpm-workspace.yaml');
    const original = 'minimumReleaseAge: 1440\n';
    writeFileSync(workspace, original, 'utf8');
    const updater = createUpdater({
      ctx: { get: () => assert.fail('pluginManager must not be looked up') },
      profileDir,
      fetchImpl: async () => assert.fail('network must not be used'),
    });

    assert.throws(
      () => updater.exempt('9.9.9'),
      (error) => {
        assert.match(error.message, /Roost Desktop 统一管理核心/);
        assert.match(error.message, /新的 Roost Desktop 安装包/);
        return true;
      },
    );
    assert.equal(readFileSync(workspace, 'utf8'), original);
    assert.equal(existsSync(`${workspace}.roost-bak`), false);
    assert.equal(existsSync(`${workspace}.tmp`), false);
  }));
});

test('non-managed check keeps the existing registry behavior', async () => {
  await withManagedEnv('0', () => withProfile(async ({ profileDir }) => {
    let fetchCalls = 0;
    const updater = createUpdater({
      ctx: { get: () => null },
      profileDir,
      fetchImpl: async (...args) => {
        fetchCalls++;
        return packument('9.9.9')(...args);
      },
    });

    const result = await updater.check({ force: true });

    assert.equal(result.managed, undefined);
    assert.equal(result.kind, 'real');
    assert.equal(result.latest, '9.9.9');
    assert.equal(result.hasUpdate, true);
    assert.equal(fetchCalls, 1);
  }));
});
