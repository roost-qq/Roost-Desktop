import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadConfig, saveConfig } from '../src/config.js';
import { readDesktopComponentUpdates } from '../src/desktop-component-updates.js';
import {
  applyDesktopManagedConfig,
  createDesktopHostTarget,
  DESKTOP_PARENT_ORIGIN_ENV,
  desktopManagedRoostHome,
  isDesktopManaged,
} from '../src/desktop-managed.js';
import { createSetup } from '../src/setup.js';

test('managed local host never calls a previous port and follows the owned child across restarts', async () => {
  let generation = null;
  let state = { state: 'running', port: 6808 };
  let tokenSet = true;
  const calls = [];
  const config = { url: 'http://127.0.0.1:6807', enabled: true, token: 'test-only' };
  const target = createDesktopHostTarget({
    desktopChildGeneration: () => generation,
    api: async path => {
      calls.push(path);
      return { cfg: { enabled: true, tokenSet }, state };
    },
  }, () => config);
  assert.equal(target.local(), true);
  assert.equal(target.current(), '');
  assert.equal(await target.discover(), false);
  assert.equal(calls.length, 0);
  generation = 1;
  assert.equal(await target.discover(), true);
  assert.equal(target.current(), 'http://127.0.0.1:6808');
  assert.deepEqual(calls, ['/api/host']);
  generation = 2;
  assert.equal(target.current(), '');
  const oldResponse = target.discover();
  generation = 3;
  assert.equal(await oldResponse, false);
  for (state of [{ state: 'starting', port: 6808 }, { state: 'running', port: 0 }, { state: 'running', port: 65536 }]) {
    assert.equal(await target.discover(), false);
    assert.equal(target.current(), '');
  }
  state = { state: 'running', port: 6812 };
  tokenSet = false;
  assert.equal(await target.discover(), false);
  tokenSet = true;
  assert.equal(await target.discover(), true);
  assert.equal(target.current(), 'http://127.0.0.1:6812');
  assert.equal(config.url, 'http://127.0.0.1:6807');
  config.url = 'https://remote.example';
  assert.equal(target.local(), false);
  assert.equal(target.current(), config.url);
});

const MANAGED_KEYS = [
  'ROOST_DESKTOP_MANAGED',
  'ROOST_DESKTOP_PARENT_ORIGIN',
  'ROOST_HOME',
  'DSH_ROOST_DATA',
];

async function withManagedEnvironment(run) {
  const previous = Object.fromEntries(
    MANAGED_KEYS.map((key) => [key, process.env[key]]),
  );
  const root = mkdtempSync(join(tmpdir(), 'dsh-roost-desktop-managed-'));
  const dataDir = join(root, 'dsh-roost-data');
  const roostHome = join(root, 'services', 'roost');

  mkdirSync(join(roostHome, 'src'), { recursive: true });
  mkdirSync(join(roostHome, 'data'), { recursive: true });
  writeFileSync(join(roostHome, 'src', 'main.js'), '// test fixture\n', 'utf8');
  writeFileSync(
    join(roostHome, 'package.json'),
    JSON.stringify({ name: 'qq-bot-roost', version: 'test' }),
    'utf8',
  );

  process.env.ROOST_DESKTOP_MANAGED = '1';
  process.env.ROOST_HOME = roostHome;
  process.env.DSH_ROOST_DATA = dataDir;

  try {
    return await run({ root, dataDir, roostHome });
  } finally {
    for (const key of MANAGED_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    rmSync(root, { recursive: true, force: true });
  }
}

test('managed mode only activates for ROOST_DESKTOP_MANAGED=1 and requires absolute ROOST_HOME', () => {
  assert.equal(isDesktopManaged({ ROOST_DESKTOP_MANAGED: '1' }), true);
  assert.equal(isDesktopManaged({ ROOST_DESKTOP_MANAGED: 'true' }), false);
  assert.equal(
    desktopManagedRoostHome({
      ROOST_DESKTOP_MANAGED: '0',
      ROOST_HOME: 'relative',
    }),
    null,
  );
  assert.throws(
    () => desktopManagedRoostHome({ ROOST_DESKTOP_MANAGED: '1' }),
    /ROOST_HOME.*绝对路径/,
  );
  assert.throws(
    () =>
      desktopManagedRoostHome({
        ROOST_DESKTOP_MANAGED: '1',
        ROOST_HOME: 'relative\\roost',
      }),
    /ROOST_HOME.*绝对路径/,
  );
});

test('config load and save enforce managed setup values without replacing other settings', async () => {
  await withManagedEnvironment(async ({ dataDir, roostHome, root }) => {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(
      join(dataDir, 'config.json'),
      JSON.stringify({
        setup: {
          roostDir: 'C:\\other\\roost',
          verifyIdentity: false,
          frameworkAutoUpdate: true,
          wizardVersion: 7,
        },
        persona: { name: '保留的用户设置' },
        dryRun: true,
      }),
      'utf8',
    );

    const loaded = loadConfig();
    assert.equal(loaded.setup.roostDir, roostHome);
    assert.equal(loaded.setup.verifyIdentity, true);
    assert.equal(loaded.setup.frameworkAutoUpdate, false);
    assert.equal(loaded.setup.wizardVersion, 7);
    assert.equal(loaded.persona.name, '保留的用户设置');
    assert.equal(loaded.dryRun, true);

    const saved = saveConfig({
      ...loaded,
      setup: {
        ...loaded.setup,
        roostDir: join(root, 'configured-elsewhere'),
        verifyIdentity: false,
        frameworkAutoUpdate: true,
        wizardVersion: 8,
      },
      persona: { name: '保存时仍保留' },
      dryRun: false,
    });
    const persisted = JSON.parse(
      readFileSync(join(dataDir, 'config.json'), 'utf8'),
    );

    for (const cfg of [saved, persisted]) {
      assert.equal(cfg.setup.roostDir, roostHome);
      assert.equal(cfg.setup.verifyIdentity, true);
      assert.equal(cfg.setup.frameworkAutoUpdate, false);
      assert.equal(cfg.setup.wizardVersion, 8);
      assert.equal(cfg.persona.name, '保存时仍保留');
      assert.equal(cfg.dryRun, false);
    }

    const source = {
      setup: {
        roostDir: 'C:\\wrong',
        verifyIdentity: false,
        frameworkAutoUpdate: true,
      },
      dryRun: true,
    };
    const normalized = applyDesktopManagedConfig(source);
    assert.equal(normalized.setup.roostDir, roostHome);
    assert.equal(normalized.setup.verifyIdentity, true);
    assert.equal(normalized.setup.frameworkAutoUpdate, false);
    assert.equal(source.setup.roostDir, 'C:\\wrong');
    assert.equal(source.dryRun, true);
  });
});

test('stopped managed core shows its installed version without starting a process or checking upstream', async (t) => {
  await withManagedEnvironment(async ({ dataDir, roostHome }) => {
    writeFileSync(join(roostHome, 'package.json'), JSON.stringify({ name: 'qq-bot-roost', version: '1.2.5' }));
    const fetch = t.mock.method(globalThis, 'fetch', async () => {
      throw new Error('offline');
    });
    const spawnRoost = t.mock.fn(() => { throw new Error('unexpected launch'); });
    const setup = createSetup({
      cfgOf: () => ({ server: { port: 17321 }, setup: {} }),
      setCfg: () => {},
      dataDir: () => dataDir,
      log: () => {},
      spawnRoost,
    });
    for (const force of [false, true]) {
      const result = await readDesktopComponentUpdates(setup, { force });
      assert.equal(result.running, false);
      assert.equal(result.framework.state, 'unavailable');
      assert.equal(result.framework.current, '1.2.5');
      assert.equal(result.framework.latest, '');
      assert.equal(result.framework.hasUpdate, false);
      assert.equal(result.plugins.state, 'unavailable');
      assert.match(result.framework.message, /尚未运行/);
      assert.match(result.plugins.message, /尚未运行/);
    }
    assert.equal(spawnRoost.mock.callCount(), 0);
    for (const call of fetch.mock.calls) {
      assert.match(String(call.arguments[0]), /^http:\/\/127\.0\.0\.1:\d+\/healthz$/);
    }
  });
});

test('managed mode rejects core install, replacement, removal, directory changes, and framework updates', async () => {
  await withManagedEnvironment(async ({ dataDir }) => {
    const setup = createSetup({
      cfgOf: () => ({
        server: { port: 17321, token: '' },
        setup: {
          roostDir: 'C:\\configured-elsewhere',
          verifyIdentity: false,
          frameworkAutoUpdate: true,
        },
      }),
      setCfg: () => {},
      dataDir: () => dataDir,
      log: () => {},
    });

    for (const operation of [
      () => setup.install(),
      () => setup.uninstall(),
      () => setup.reinstall(),
    ]) {
      await assert.rejects(
        operation,
        /Roost Desktop 统一管理核心，受管模式不允许/,
      );
    }
    assert.throws(
      () => setup.setDir('C:\\other\\roost'),
      /Roost Desktop 统一管理核心，受管模式不允许/,
    );

    const manual = await setup.frameworkUpdateApply();
    assert.equal(manual.ok, false);
    assert.match(manual.error, /Roost Desktop 统一管理核心/);

    const automatic = await setup.maybeAutoUpdate();
    assert.equal(automatic.ok, false);
    assert.equal(automatic.skipped, 'desktop_managed');
    assert.match(automatic.error, /Roost Desktop 统一管理核心/);

  });
});

test('managed Electron launch keeps process.execPath and argument array, sets the child environment, and retains start exclusion', async () => {
  await withManagedEnvironment(async ({ dataDir, roostHome }) => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async () => {
      throw Object.assign(new Error('offline'), { code: 'ECONNREFUSED' });
    };

    try {
      const setup = createSetup({
        cfgOf: () => ({
          server: { port: 17321, token: '' },
          setup: {
            roostDir: 'C:\\configured-elsewhere',
            verifyIdentity: false,
            frameworkAutoUpdate: true,
          },
        }),
        setCfg: () => {},
        dataDir: () => dataDir,
        log: () => {},
        isElectronHost: true,
        desktopParentOrigin: () => 'http://127.0.0.1:17321',
        spawnRoost: (...args) => {
          calls.push(args);
          const proc = new EventEmitter();
          proc.stdout = new EventEmitter();
          proc.stderr = new EventEmitter();
          proc.kill = () => {};
          queueMicrotask(() => proc.emit('exit', 1, null));
          return proc;
        },
      });

      process.env[DESKTOP_PARENT_ORIGIN_ENV] = 'dsh-app://app';
      const first = setup.start();
      await assert.rejects(() => setup.start(), /正在启动/);
      await assert.rejects(first, /启动后马上退出了/);

      assert.equal(calls.length, 1, '并发启动只能调用一次 spawn');
      const [command, args, options] = calls[0];
      assert.equal(command, process.execPath);
      assert.deepEqual(args, ['src/main.js', '--serve', '--no-open']);
      assert.equal(options.cwd, roostHome);
      assert.equal(options.env.ROOST_HOME, roostHome);
      assert.equal(
        options.env[DESKTOP_PARENT_ORIGIN_ENV],
        'dsh-app://app',
        'the managed Desktop application origin takes precedence over the Host HTTP origin',
      );
      assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1');
      assert.equal(options.windowsHide, true);
      assert.deepEqual(options.stdio, ['ignore', 'pipe', 'pipe', 'ipc']);
      assert.equal(options.detached, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test('managed embed URL uses the real loopback port and ignores webuiPublicUrl', async () => {
  await withManagedEnvironment(async ({ dataDir, roostHome }) => {
    mkdirSync(join(roostHome, 'config'), { recursive: true });
    writeFileSync(
      join(roostHome, 'data', 'ports.json'),
      JSON.stringify({ roost: { want: 15432, actual: 15433 } }),
      'utf8',
    );
    writeFileSync(
      join(roostHome, 'config', 'bot.json'),
      JSON.stringify({ webui: { accessKey: 'EMBED_KEY' } }),
      'utf8',
    );
    const setup = createSetup({
      cfgOf: () => ({
        server: { port: 17321, token: '' },
        setup: {
          roostDir: roostHome,
          verifyIdentity: true,
          frameworkAutoUpdate: false,
          webuiPublicUrl: 'https://public.example.com',
        },
      }),
      setCfg: () => {},
      dataDir: () => dataDir,
      log: () => {},
    });

    assert.equal(setup.externalWebuiUrl(), 'http://127.0.0.1:15433/');
    assert.equal(setup.desktopEmbedUrl(), 'dsh-app://roost/');
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('offline test') };
    try {
      const state = await setup.detect();
      assert.equal(state.desktopManaged, true);
      assert.equal(state.webui, 'dsh-app://roost/');
      assert.ok(!JSON.stringify(state).includes('EMBED_KEY'));
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

test('/setup/embed revalidates the managed core before exposing its bootstrap URL', () => {
  const host = readFileSync(new URL('../src/host.js', import.meta.url), 'utf8');
  const start = host.indexOf("route('/setup/embed'");
  const end = host.indexOf("route('/setup/desktop-session'", start);
  assert.ok(start >= 0 && end > start, 'Host 缺少 /setup/embed route');

  const route = host.slice(start, end);
  const detectAt = route.indexOf('await setup.detect()');
  const urlAt = route.indexOf('const desktopUrl = setup.desktopEmbedUrl()');
  assert.ok(detectAt >= 0, 'embed route 必须先执行 setup.detect()');
  assert.ok(urlAt > detectAt, '身份探测必须早于生成 bootstrap URL');
  assert.match(route, /state\?\.installed !== true/);
  assert.match(route, /state\?\.running !== true/);
  assert.match(route, /state\?\.desktopManaged !== true/);

  const denied = route.slice(route.indexOf('return send(res, 409'), urlAt);
  assert.doesNotMatch(denied, /(?:key|url|desktopUrl|port)\s*:/i);
});
