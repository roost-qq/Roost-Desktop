import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { disposeRoostHostResources } from '../src/host.js';
import { createSetup, healthDirHash } from '../src/setup.js';

const ENV_KEYS = [
  'ROOST_DESKTOP_MANAGED',
  'ROOST_HOME',
  'ROOST_DESKTOP_QQ_DIR',
  'DSH_ROOST_DATA',
];
const TEST_PORT = 46321;
const ACCESS_KEY = 'desktop-lifecycle-key';

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

async function withManagedEnvironment(run) {
  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  const root = mkdtempSync(join(tmpdir(), 'dsh-roost-managed-lifecycle-'));
  const dataDir = join(root, 'dsh-data');
  const roostHome = join(root, '服务 目录', 'roost core');

  const program = join(root, 'Roost Desktop', 'resources', 'roost-qq');
  mkdirSync(join(program, 'src'), { recursive: true });
  mkdirSync(join(roostHome, 'config'), { recursive: true });
  mkdirSync(join(roostHome, 'data'), { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(program, 'src', 'main.js'), '// lifecycle fixture\n', 'utf8');
  writeFileSync(
    join(program, 'package.json'),
    JSON.stringify({ name: 'qq-bot-roost', version: 'test' }),
    'utf8',
  );
  writeFileSync(
    join(roostHome, 'config', 'bot.json'),
    JSON.stringify({ webui: { port: TEST_PORT, accessKey: ACCESS_KEY } }),
    'utf8',
  );

  process.env.ROOST_DESKTOP_MANAGED = '1';
  process.env.ROOST_HOME = roostHome;
  process.env.ROOST_DESKTOP_QQ_DIR = program;
  process.env.DSH_ROOST_DATA = dataDir;

  try {
    return await run({ root, dataDir, roostHome, program });
  } finally {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    rmSync(root, { recursive: true, force: true });
  }
}

function makeManagedSetup({
  dataDir,
  roostHome,
  spawnRoost,
  shutdownWaitMs = 3000,
  fallbackWaitMs = 500,
  healthWaitMs = 500,
  stopBudgetMs = 4000,
}) {
  return createSetup({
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
    spawnRoost,
    managedShutdownWaitMs: shutdownWaitMs,
    managedFallbackWaitMs: fallbackWaitMs,
    managedHealthWaitMs: healthWaitMs,
    managedStopBudgetMs: stopBudgetMs,
  });
}

function makeFakeChild(pid, { onKill = () => {}, onExit = () => {} } = {}) {
  const proc = new EventEmitter();
  proc.pid = pid;
  proc.exitCode = null;
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.kill = (signal) => {
    proc.killed = signal;
    onKill(proc, signal);
  };
  proc.emitExit = (code = 0, signal = null) => {
    proc.exitCode = code;
    proc.emit('exit', code, signal);
    onExit(proc, code, signal);
  };
  return proc;
}

async function withRunningManaged(options, run) {
  return withManagedEnvironment(async ({ dataDir, roostHome }) => {
    const realFetch = globalThis.fetch;
    const requests = [];
    let started = false;
    let foreignIdentity = false;
    let healthVariant = 'valid';
    let proc = null;
    let shutdownMode = options.shutdownMode || 'exit';

    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      requests.push({ url: target, init });

      if (target.includes('/healthz')) {
        if (!started) {
          throw Object.assign(new Error('not started'), { code: 'ECONNREFUSED' });
        }
        if (healthVariant === 'hang') {
          return new Promise((resolve, reject) => {
            const abort = () => reject(
              Object.assign(new Error('aborted'), { name: 'AbortError' }),
            );
            if (init.signal?.aborted) abort();
            else init.signal?.addEventListener('abort', abort, { once: true });
          });
        }
        if (healthVariant === 'slow-valid') {
          const port = Number(new URL(target).port);
          if (port === TEST_PORT) {
            return jsonResponse({
              ok: true,
              bots: [],
              online: 0,
              total: 0,
              pid: proc?.pid,
              dirHash: healthDirHash(join(roostHome, 'fast-invalid-core')),
            });
          }
          if (port !== 15207) {
            throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' });
          }
          await new Promise((resolve) => setTimeout(resolve, 40));
          return jsonResponse({
            ok: true,
            bots: [],
            online: 0,
            total: 0,
            pid: proc?.pid,
            dirHash: healthDirHash(roostHome),
          });
        }
        return jsonResponse({
          ok: true,
          bots: [],
          online: 0,
          total: 0,
          ...(healthVariant === 'missing-pid' ? {} : { pid: proc?.pid }),
          ...(healthVariant === 'missing-dir'
            ? {}
            : {
                dirHash: foreignIdentity || healthVariant === 'foreign-dir'
                  ? healthDirHash(join(roostHome, 'foreign-core'))
                  : healthDirHash(roostHome),
              }),
        });
      }

      if (target.includes('/api/shutdown')) {
        if (shutdownMode === 'exit') {
          setTimeout(() => proc?.emitExit(0), 15);
        }
        return jsonResponse({ ok: true, message: '正在关闭' });
      }

      throw new Error(`unexpected request: ${target}`);
    };

    try {
      const setup = makeManagedSetup({
        dataDir,
        roostHome,
        shutdownWaitMs: options.shutdownWaitMs,
        fallbackWaitMs: options.fallbackWaitMs,
        healthWaitMs: options.healthWaitMs,
        stopBudgetMs: options.stopBudgetMs,
        spawnRoost: () => {
          started = true;
          proc = makeFakeChild(options.pid || 41001, {
            onKill: (owned) => queueMicrotask(() => owned.emitExit(0, 'SIGKILL')),
          });
          proc.connected = true;
          proc.send = ({ type }) => queueMicrotask(() => proc.emit('message', {
            type, port: healthVariant === 'slow-valid' ? 15207 : TEST_PORT, sid: 'a'.repeat(64),
          }));
          return proc;
        },
      });

      const startedResult = await setup.start();
      assert.equal(startedResult.ok, true, startedResult.message);

      return await run({
        dataDir,
        roostHome,
        setup,
        proc,
        requests,
        setForeignIdentity: (value) => {
          foreignIdentity = value;
        },
        setHealthVariant: (value) => {
          healthVariant = value;
        },
        setShutdownMode: (value) => {
          shutdownMode = value;
        },
      });
    } finally {
      globalThis.fetch = realFetch;
    }
  });
}

async function waitForPid(pid, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  return false;
}

test('managed stop requests keyed shutdown, waits for the owned child, and leaves historical PIDs alone', async () => {
  await withRunningManaged({}, async ({
    setup,
    proc,
    roostHome,
    requests,
  }) => {
    const bystander = spawn(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)'],
      { stdio: 'ignore', windowsHide: true },
    );
    try {
      assert.equal(await waitForPid(bystander.pid), true);
      writeFileSync(
        join(roostHome, 'data', 'instances.json'),
        JSON.stringify({ bystander: { pid: bystander.pid } }),
        'utf8',
      );

      const result = await setup.stop();
      assert.equal(result.ok, true, result.message);
      assert.equal(proc.exitCode, 0, 'stop() 必须等到 owned child 真正退出');
      assert.equal(proc.killed, undefined, '身份匹配时不应先 kill owned child');

      const shutdown = requests.find(({ url }) => url.includes('/api/shutdown'));
      assert.ok(shutdown, '应调用 /api/shutdown');
      assert.equal(new URL(shutdown.url).search, '');
      assert.equal(shutdown.init.headers.cookie, 'roost_sid=' + 'a'.repeat(64));
      assert.equal(shutdown.init.method, 'POST');
      assert.ok(shutdown.init.signal, 'shutdown 请求必须有自己的超时信号');

      assert.doesNotThrow(
        () => process.kill(bystander.pid, 0),
        'instances.json 中的历史 PID 不得被终止',
      );
    } finally {
      try {
        bystander.kill();
      } catch {}
    }
  });
});

test('managed stop falls back only to the owned ChildProcess when shutdown does not exit it', async () => {
  await withRunningManaged(
    { shutdownMode: 'hang', shutdownWaitMs: 25, pid: 41002 },
    async ({ setup, proc }) => {
      const result = await setup.stop();
      assert.equal(result.ok, true, result.message);
      assert.match(result.message, /仅终止当前 Host 持有的子进程/);
      assert.equal(proc.killed, 'SIGKILL');
      assert.equal(proc.exitCode, 0);
    },
  );
});

test('managed stop does not call shutdown for a health identity mismatch and only kills its owned child', async () => {
  await withRunningManaged(
    { shutdownWaitMs: 25, pid: 41003 },
    async ({ setup, proc, requests, setForeignIdentity }) => {
      setForeignIdentity(true);
      const result = await setup.stop();
      assert.equal(result.ok, true, result.message);
      assert.equal(
        requests.some(({ url }) => url.includes('/api/shutdown')),
        false,
        '身份不匹配时不得向端口上的其他 Roost 发 shutdown',
      );
      assert.equal(proc.killed, 'SIGKILL');
    },
  );
});

test('managed health ignores a faster invalid candidate and selects a slower matching candidate', async () => {
  await withRunningManaged(
    { shutdownWaitMs: 100, pid: 41007 },
    async ({ setup, proc, requests, setHealthVariant }) => {
      setHealthVariant('slow-valid');
      const result = await setup.stop();
      assert.equal(result.ok, true, result.message);
      assert.equal(proc.killed, undefined, '较慢但身份正确时应走优雅 shutdown');

      const shutdown = requests.find(({ url }) => url.includes('/api/shutdown'));
      assert.ok(shutdown, '有效候选胜出后必须调用 shutdown');
      assert.match(shutdown.url, /127\.0\.0\.1:15207\/api\/shutdown/);
    },
  );
});

test('managed health requires both exact dirHash and a positive integer PID without instance-table fallback', async () => {
  for (const scenario of [
    { variant: 'missing-pid', pid: 41004 },
    { variant: 'missing-dir', pid: 41005 },
  ]) {
    await withRunningManaged(
      { shutdownWaitMs: 20, fallbackWaitMs: 100, pid: scenario.pid },
      async ({ setup, proc, roostHome, requests, setHealthVariant }) => {
        const beat = '00000000000000000001';
        mkdirSync(join(roostHome, 'data', 'instance-beats'), { recursive: true });
        writeFileSync(join(roostHome, 'data', 'instance-beats', `${beat}.beat`), '', 'utf8');
        writeFileSync(
          join(roostHome, 'data', 'instances.json'),
          JSON.stringify({ current: { pid: proc.pid, beat } }),
          'utf8',
        );

        setHealthVariant(scenario.variant);
        const result = await setup.stop();
        assert.equal(result.ok, true, result.message);
        assert.equal(
          requests.some(({ url }) => url.includes('/api/shutdown')),
          false,
          `${scenario.variant}: managed 不得借旧实例表绕过严格身份校验`,
        );
        assert.equal(proc.killed, 'SIGKILL');
      },
    );
  }
});

test('managed stop without an owned child reports a conflict and does not kill a service it does not own', async () => {
  await withManagedEnvironment(async ({ dataDir, roostHome }) => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (String(url).includes('/healthz')) {
        return jsonResponse({
          ok: true,
          bots: [],
          online: 0,
          total: 0,
          pid: 99999,
          dirHash: healthDirHash(roostHome),
        });
      }
      throw new Error(`unexpected request: ${url}`);
    };

    try {
      const setup = makeManagedSetup({
        dataDir,
        roostHome,
        spawnRoost: () => {
          throw new Error('stop() 不得为此场景启动进程');
        },
      });
      const result = await setup.stop();
      assert.equal(result.ok, false);
      assert.match(result.message, /当前 Host 没有持有对应的子进程/);
      assert.match(result.message, /拒绝按实例表历史 PID/);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

test('managed stop keeps health, graceful wait, and owned fallback inside one total budget', async () => {
  await withRunningManaged(
    {
      shutdownWaitMs: 1000,
      fallbackWaitMs: 80,
      healthWaitMs: 80,
      stopBudgetMs: 180,
      pid: 41006,
    },
    async ({ setup, proc, requests, setHealthVariant }) => {
      setHealthVariant('hang');
      const startedAt = Date.now();
      const result = await setup.stop();
      const elapsed = Date.now() - startedAt;

      assert.equal(result.ok, true, result.message);
      assert.ok(elapsed < 600, `managed stop 应在注入的 180ms 预算附近完成，实际 ${elapsed}ms`);
      assert.equal(
        requests.some(({ url }) => url.includes('/api/shutdown')),
        false,
        '健康超时后不得继续发 shutdown',
      );
      assert.equal(proc.killed, 'SIGKILL');
    },
  );
});

test('managed host disposer awaits core stop, cleans up after failure, and skips core stop when unmanaged', async () => {
  const order = [];
  let releaseCore;
  const coreGate = new Promise((resolve) => {
    releaseCore = resolve;
  });

  const managed = disposeRoostHostResources({
    managed: true,
    stopExternal: () => order.push('external'),
    stopCore: async () => {
      order.push('core-start');
      await coreGate;
      order.push('core-end');
      return { ok: true };
    },
    cleanup: () => order.push('cleanup'),
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ['external', 'core-start']);
  releaseCore();
  await managed;
  assert.deepEqual(order, ['external', 'core-start', 'core-end', 'cleanup']);

  const failedOrder = [];
  await assert.rejects(
    disposeRoostHostResources({
      managed: true,
      stopExternal: () => failedOrder.push('external'),
      stopCore: async () => ({
        ok: false,
        message: '当前 Host 没有持有对应的子进程',
      }),
      cleanup: () => failedOrder.push('cleanup'),
    }),
    /当前 Host 没有持有对应的子进程/,
  );
  assert.deepEqual(failedOrder, ['external', 'cleanup']);

  let unmanagedStopCalled = false;
  await disposeRoostHostResources({
    managed: false,
    stopExternal: () => {},
    stopCore: async () => {
      unmanagedStopCalled = true;
      return { ok: true };
    },
    cleanup: () => {},
  });
  assert.equal(unmanagedStopCalled, false);
});
