import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { launcherPath, renderBlock, assertManagedShape } from '../src/ext-patch.js';
import { planLaunch } from '../src/ext-launcher.mjs';

const id = 'fixture';
const apiUrl = 'http://127.0.0.1:17321/v1';
const env = {
  ROOST_DESKTOP_MANAGED: '1', ROOST_EXT_ID: id, ROOST_API_URL: apiUrl,
  ROOST_LAUNCHER_DIR: join(tmpdir(), '桌面 扩展'),
  PATH: '', ELECTRON_RUN_AS_NODE: '1', ROOST_PARENT_SECRET: 'hidden',
  DSH_DESKTOP_NODE_EXECUTABLE: 'forbidden.exe',
};

test('desktop writes the current host and its own launcher to the managed MCP block', t => {
  const old = process.env.ROOST_DESKTOP_MANAGED;
  t.after(() => {
    if (old === undefined) delete process.env.ROOST_DESKTOP_MANAGED;
    else process.env.ROOST_DESKTOP_MANAGED = old;
  });
  process.env.ROOST_DESKTOP_MANAGED = '1';
  const block = renderBlock([id], { apiUrl, dir: env.ROOST_LAUNCHER_DIR, roostDir: 'retired' });
  const yaml = value => "'" + value.replaceAll('\\', '/').replaceAll("'", "''") + "'";
  assert.ok(block.includes('command: ' + yaml(process.execPath)));
  assert.ok(block.includes('args: [' + yaml(launcherPath()) + ']'));
  assert.ok(!block.includes('retired'));
  assert.ok(block.includes("ELECTRON_RUN_AS_NODE: '1'"));
  assert.equal(assertManagedShape(block).ok, true);
  assert.equal(assertManagedShape(block.replace("ELECTRON_RUN_AS_NODE: '1'", "ELECTRON_RUN_AS_NODE: '0'")).ok, false);
  assert.equal(assertManagedShape(block.replace('ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS')).ok, false);
});

test('desktop extensions resolve built-in interpreters and retain explicit extension commands', () => {
  const plan = command => planLaunch({
    env, readJsonFn: file => file.endsWith('plugin.json')
      ? { transport: 'stdio', command, args: ['relative.js', '保留 参数'], cwd: 'sub' } : null,
  });
  for (const cmd of ['node', 'node.exe', 'Node.EXE']) {
    const row = plan(cmd);
    assert.equal(row.command, process.execPath);
    assert.equal(row.cwd, join(env.ROOST_LAUNCHER_DIR, 'extensions', id, 'sub'));
    assert.deepEqual(row.args, ['relative.js', '保留 参数']);
    for (const key of ['ELECTRON_RUN_AS_NODE', 'ROOST_PARENT_SECRET', 'ROOST_LAUNCHER_DIR', 'DSH_DESKTOP_NODE_EXECUTABLE']) {
      assert.equal(row.childEnv[key], undefined);
    }
  }
  for (const cmd of ['python', 'python3', 'python.exe', 'python3.exe']) {
    assert.equal(plan(cmd).command, join(dirname(process.execPath), 'resources', 'runtime', 'primary-runtime', 'dependencies', 'python', 'python.exe'));
  }
  const executable = join(env.ROOST_LAUNCHER_DIR, 'extensions', id, 'bin', 'fixture.exe');
  assert.equal(plan(executable).command, executable);
  assert.equal(plan(executable).childEnv.ROOST_PARENT_SECRET, undefined);
});

test('desktop stdio extension works with an empty PATH and a user directory containing spaces', t => {
  const dir = mkdtempSync(join(tmpdir(), 'Roost 测试-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const ext = join(dir, 'extensions', id);
  mkdirSync(ext, { recursive: true });
  writeFileSync(join(ext, 'plugin.json'), JSON.stringify({
    transport: 'stdio', command: 'node', args: ['hello.mjs', '保留 参数'],
  }));
  writeFileSync(join(ext, 'hello.mjs'), 'console.log(JSON.stringify([process.argv[2], process.env.ROOST_EXT_ID, process.env.ROOST_PARENT_SECRET]))');
  const result = spawnSync(process.execPath, [resolve(launcherPath())], {
    env: { ...env, ROOST_LAUNCHER_DIR: dir, SystemRoot: process.env.SystemRoot },
    encoding: 'utf8', timeout: 10000, windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), ['保留 参数', id, null]);
});
