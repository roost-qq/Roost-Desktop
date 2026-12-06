import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  EXPECTED_ADDONS,
  main as runElectronNodeProbe,
} from '../packaging/probe-electron-node.mjs';

const testFileDirectory = dirname(fileURLToPath(import.meta.url));
const testBase = resolve(
  testFileDirectory,
  '..',
  '.test-tmp',
  'electron-node-probe',
);

async function makeFixture() {
  await mkdir(testBase, { recursive: true });
  return mkdtemp(join(testBase, 'case-'));
}

test.after(async () => {
  await rm(testBase, { recursive: true, force: true });
});

test('system Node substitute proves the process, SQLite, ESM, and Chinese-path flow', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const dataRoot = join(fixture, '中文 空格 数据根');
  const outputPath = join(fixture, '报告 输出', 'electron-node-report.json');

  const result = await runElectronNodeProbe([
    '--electron',
    process.execPath,
    '--data-root',
    dataRoot,
    '--out',
    outputPath,
  ]);
  const report = result.report;

  assert.equal(report.status, 'not-verified');
  assert.equal(report.outcome, 'not-verified');
  assert.equal(report.runtime.evidenceKind, 'system-node-substitute');
  assert.equal(report.runtime.runtimeKind, 'system-node');
  assert.equal(report.runtime.electronVersion, null);
  assert.equal(report.runtime.requestedPathMatches, true);
  assert.equal(report.checks.environment.status, 'passed');
  assert.equal(report.checks.fetch.status, 'passed');
  assert.equal(report.checks.websocket.status, 'passed');
  assert.equal(report.checks.esmImport.status, 'passed');
  assert.equal(report.checks.childProcess.status, 'passed');
  assert.equal(report.checks.sqlitePersistence.status, 'passed');
  assert.equal(report.checks.nativeAddons.status, 'not-verified');
  assert.equal(report.processes.sqliteWrite.status, 'passed');
  assert.equal(report.processes.sqliteRead.status, 'passed');
  assert.notEqual(report.processes.sqliteWrite.process.pid, null);
  assert.notEqual(report.processes.sqliteRead.process.pid, null);
  assert.match(report.isolatedPaths.runDirectory, /Electron Node 能力 探测/);
  assert.match(report.isolatedPaths.databasePath, /SQLite 数据库/);
  assert.match(report.isolatedPaths.esmPath, /ESM 中文 模块/);
  assert.equal(report.scope.networkUsed, false);
  assert.equal(report.scope.guiOpened, false);
  assert.equal(report.scope.qqIntegration, 'not-verified');

  const written = JSON.parse(await readFile(outputPath, 'utf8'));
  assert.equal(written.schemaVersion, 1);
  assert.equal(written.checks.sqlitePersistence.status, 'passed');
});

test('native addon failures stay independent and do not hide successful core probes', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const dataRoot = join(fixture, '中文 空格 数据根');
  const addonDirectory = join(fixture, '原生 模块');
  const outputPath = join(fixture, '报告.json');
  await mkdir(addonDirectory, { recursive: true });
  for (const name of EXPECTED_ADDONS) {
    await writeFile(join(addonDirectory, name), `not-a-native-binary:${name}`, 'utf8');
  }

  const result = await runElectronNodeProbe([
    '--electron',
    process.execPath,
    '--data-root',
    dataRoot,
    '--out',
    outputPath,
    '--addon-directory',
    addonDirectory,
  ]);
  const report = result.report;

  assert.equal(report.status, 'failed');
  assert.equal(report.checks.sqlitePersistence.status, 'passed');
  assert.equal(report.checks.nativeAddons.status, 'failed');
  assert.equal(report.checks.nativeAddons.records.length, EXPECTED_ADDONS.length);
  for (const record of report.checks.nativeAddons.records) {
    assert.equal(record.status, 'failed');
    assert.equal(record.present, true);
    assert.match(
      record.error?.message ?? record.evidence?.error?.message ?? '',
      /invalid|valid|magic|module|ELF|PE/i,
    );
  }
  assert.equal(result.exitCode, 1);
});
