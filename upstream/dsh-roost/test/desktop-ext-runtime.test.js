import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { launcherPath, renderBlock, assertManagedShape, createExtPatch, BLOCK_BEGIN, BLOCK_END } from '../src/ext-patch.js';
import { planLaunch } from '../src/ext-launcher.mjs';

const id = 'fixture';
const apiUrl = 'http://127.0.0.1:17321/v1';
const env = {
  ROOST_DESKTOP_MANAGED: '1', ROOST_EXT_ID: id, ROOST_API_URL: apiUrl,
  ROOST_LAUNCHER_DIR: join(tmpdir(), '桌面 扩展'),
  PATH: '', ELECTRON_RUN_AS_NODE: '1', ROOST_PARENT_SECRET: 'hidden',
  DSH_DESKTOP_NODE_EXECUTABLE: 'forbidden.exe',
};

function useDesktop(t) {
  const old = process.env.ROOST_DESKTOP_MANAGED;
  t.after(() => {
    if (old === undefined) delete process.env.ROOST_DESKTOP_MANAGED;
    else process.env.ROOST_DESKTOP_MANAGED = old;
  });
  process.env.ROOST_DESKTOP_MANAGED = '1';
}

test('desktop writes the current host and its own launcher to the managed MCP block', t => {
  useDesktop(t);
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

test('desktop extension updates survive ConfigEditor rewrites and preserve MCP and model settings', t => {
  useDesktop(t);
  // Use the same serializer as DSH ConfigEditor, including long paths that get folded over multiple lines.
  const yaml = createRequire(new URL('../../deepseek-harness/packages/boot/config-editor/package.json', import.meta.url))('yaml');
  const profileDir = mkdtempSync(join(tmpdir(), 'Roost 桌面配置-'));
  t.after(() => rmSync(profileDir, { recursive: true, force: true, maxRetries: 3 }));
  const dir = "C:/Users/O'Brien 测试 User/AppData/Local/Roost Desktop/profile/extension-manager/data";
  const patch = createExtPatch({ profileDir, apiUrl, dir });
  const oldInstall = 'C:/Program Files/Previous version of Roost desktop application installed in a long folder name';
  const oldBlock = renderBlock(['clock', 'old'], { apiUrl, dir })
    .replace(/command: .*/g, "command: '" + oldInstall + "/Roost Desktop.exe'")
    .replace(/args: .*/g, "args: ['" + oldInstall + "/resources/app.asar/roost/src/ext-launcher.mjs']");
  const doc = yaml.parseDocument('- insert:\n    - id: roost\n      name: dsh-roost\n\n' + oldBlock + '\n');
  const servers = {
    '1_test': { transport: 'streamable-http', url: 'https://example.invalid/mcp',
      headers: { Authorization: 'Bearer ${credential:HELLO}' } },
    local: { transport: 'stdio', command: 'node', args: ['server.js'], env: { KEY: '${credential:LOCAL_KEY}' } },
  };
  const manual = { insert: [{ id: 'mcp-manual', name: '@deepseek-ai/dsh-mcp-client',
    config: { serverName: 'manual', transport: 'stdio', command: 'custom.exe' } }] };
  const foreign = [{ id: 'mcp-manager', config: { servers } },
    { id: 'agent-default-model', config: { model: 'keep-me' } }, manual];
  for (const entry of foreign) doc.add(entry);
  const before = String(doc);
  assert.ok(before.indexOf('- id: mcp-manager') > before.indexOf(BLOCK_BEGIN));
  assert.ok(before.indexOf('- id: mcp-manager') < before.indexOf(BLOCK_END));
  assert.match(before, /args:\n +\[/);
  const expected = before.slice(before.indexOf('- id: mcp-manager'), before.indexOf(BLOCK_END)).trimEnd();
  writeFileSync(patch.file, before.replaceAll('\n', '\r\n'));
  for (const ids of [['clock', 'new', 'clock'], [], ['clock']]) {
    const result = patch.render(ids, { apply: true });
    assert.equal(result.written, true);
    const text = readFileSync(patch.file, 'utf8');
    assert.ok(text.includes(expected));
    assert.doesNotMatch(text, /Previous version|mcp-old|\r/);
    assert.deepEqual(yaml.parse(text).slice(-foreign.length), foreign);
    assert.deepEqual(assertManagedShape(text).ids, [...new Set(ids)]);
    assert.equal(patch.render(ids, { apply: true }).written, false);
  }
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
