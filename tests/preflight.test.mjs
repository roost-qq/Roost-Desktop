import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  evaluateVersionRange,
  parsePackageManagerDeclaration,
  runPreflight,
} from '../packaging/preflight.mjs';

const testFileDirectory = dirname(fileURLToPath(import.meta.url));
const testBase = resolve(testFileDirectory, '..', '.test-tmp', 'preflight');

async function makeFixture() {
  await mkdir(testBase, { recursive: true });
  return mkdtemp(join(testBase, 'case-'));
}

async function writeJson(target, value) {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function writeText(target, value) {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, value, 'utf8');
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function createCompleteFixture(root) {
  const versions = {
    'deepseek-harness': '0.2.3-alpha.3',
    'dsh-roost': '1.4.12',
    'qq-bot-roost': '1.2.5',
  };
  const repositories = [
    ['deepseek-harness', 'deepseek-ai/deepseek-harness'],
    ['dsh-roost', 'roost-qq/dsh-roost'],
    ['qq-bot-roost', 'roost-qq/qq-bot-roost'],
  ];
  const components = [];

  for (const [id, repository] of repositories) {
    const relativeDirectory = `upstream/${id}`;
    const archiveName = `${id}-commit.zip`;
    const archiveText = `archive:${id}`;
    await writeJson(join(root, relativeDirectory, 'package.json'), {
      name: id,
      version: versions[id],
      engines: {
        node:
          id === 'deepseek-harness'
            ? '^24.22.3 || >=26.13.1'
            : id === 'dsh-roost'
              ? '>=22'
              : '>=22.13',
      },
      ...(id === 'deepseek-harness' ? { packageManager: 'pnpm@11.28.5' } : {}),
    });
    await writeText(join(root, 'upstream', archiveName), archiveText);
    components.push({
      id,
      repository,
      commit: `${id[0]}${'0'.repeat(39)}`,
      version: versions[id],
      source: {
        kind: 'github-commit-archive',
        archive: `upstream/${archiveName}`,
        sha256: sha256(archiveText),
        directory: relativeDirectory,
      },
    });
  }

  await writeJson(join(root, 'upstream/deepseek-harness/apps/desktop/package.json'), {
    name: '@deepseek-ai/dsh-desktop',
    version: versions['deepseek-harness'],
  });
  await writeJson(join(root, 'product/source-lock.json'), {
    schemaVersion: 1,
    components,
  });
  await writeText(
    join(
      root,
      'fake-program-files',
      'Microsoft Visual Studio',
      'Installer',
      'vswhere.exe',
    ),
    '',
  );
}

function commandResult(stdout) {
  return {
    status: 'passed',
    exitCode: 0,
    signal: null,
    timedOut: false,
    error: null,
    stdout,
    stderr: '',
  };
}

function passingCommandRunner(command) {
  if (command === 'node') {
    return Promise.resolve(commandResult('v24.22.3'));
  }
  if (command === 'pnpm.cmd' || command === 'pnpm') {
    return Promise.resolve(commandResult('11.28.5'));
  }
  if (command === 'git') {
    return Promise.resolve(commandResult('git version 2.56.0.windows.2'));
  }
  if (command === 'pwsh.exe' || command === 'pwsh') {
    return Promise.resolve(commandResult('7.6.9'));
  }
  if (command === 'tar') {
    return Promise.resolve(commandResult('bsdtar 3.8.3'));
  }
  return Promise.resolve({
    status: 'unavailable',
    exitCode: null,
    signal: null,
    timedOut: false,
    error: 'not found',
    stdout: '',
    stderr: '',
  });
}

test.after(async () => {
  await rm(testBase, { recursive: true, force: true });
});

test('version comparison handles only declared semver syntax and rejects unknown ranges', () => {
  assert.deepEqual(evaluateVersionRange('24.20.0', '^24.22.3 || >=26.13.1'), {
    status: 'supported',
    satisfied: false,
  });
  assert.deepEqual(evaluateVersionRange('24.22.3', '^24.22.3 || >=26.13.1'), {
    status: 'supported',
    satisfied: true,
  });
  assert.deepEqual(evaluateVersionRange('25.9.0', '^24.22.3 || >=26.13.1'), {
    status: 'supported',
    satisfied: false,
  });
  assert.deepEqual(evaluateVersionRange('26.13.1', '^24.22.3 || >=26.13.1'), {
    status: 'supported',
    satisfied: true,
  });
  assert.deepEqual(evaluateVersionRange('22.13.0', '>=22.13'), {
    status: 'supported',
    satisfied: true,
  });

  const unsupported = evaluateVersionRange('24.22.3', 'lts/*');
  assert.equal(unsupported.status, 'unknown');
  assert.match(unsupported.reason, /Unsupported version token/);
});

test('package manager parser accepts an exact declaration and rejects ranges', () => {
  assert.deepEqual(parsePackageManagerDeclaration('pnpm@11.28.5'), {
    status: 'supported',
    name: 'pnpm',
    version: '11.28.5',
    hash: null,
  });
  assert.equal(
    parsePackageManagerDeclaration('pnpm@>=11.0.0').status,
    'unknown',
  );
});

test('missing source lock and source directories are accurately blocked', async (t) => {
  const root = await makeFixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  const report = await runPreflight({
    rootDir: root,
    platform: 'win32',
    arch: 'x64',
    commandRunner: passingCommandRunner,
    execFileRunner: async () => ({
      status: 'empty',
      exitCode: 0,
      stdout: '',
      stderr: '',
      error: null,
    }),
    programFilesX86: join(root, 'fake-program-files'),
    now: new Date('2026-12-05T00:00:00.000Z'),
  });

  assert.equal(report.status, 'blocked');
  assert.equal(report.sourceLock.valid, false);
  assert.equal(report.repositories.length, 3);
  for (const repository of report.repositories) {
    assert.equal(repository.package.version, null);
    assert.equal(repository.source.status, 'blocked');
    assert.match(repository.source.reason, /missing|Source lock/i);
  }
  assert.equal(report.deliveryEvidence.desktopBuild, 'not-verified');
  assert.equal(report.deliveryEvidence.qqIntegration, 'not-verified');
});

test('valid archive metadata and toolchain remain not-verified until build and QQ evidence', async (t) => {
  const root = await makeFixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  await createCompleteFixture(root);

  const report = await runPreflight({
    rootDir: root,
    platform: 'win32',
    arch: 'x64',
    commandRunner: passingCommandRunner,
    execFileRunner: async (_file, args) => {
      assert.deepEqual(args, [
        '-latest',
        '-products',
        '*',
        '-requires',
        'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
        '-property',
        'installationPath',
      ]);
      return {
        status: 'passed',
        exitCode: 0,
        stdout: 'C:\\Program Files\\Microsoft Visual Studio\\BuildTools',
        stderr: '',
        error: null,
      };
    },
    programFilesX86: join(root, 'fake-program-files'),
    now: new Date('2026-12-05T00:00:00.000Z'),
  });

  assert.equal(report.summary.blocked, 0);
  assert.equal(report.prerequisiteStatus, 'passed');
  assert.equal(report.status, 'not-verified');
  assert.equal(report.deliveryEvidence.desktopBuild, 'not-verified');
  assert.equal(report.deliveryEvidence.qqIntegration, 'not-verified');
  assert.equal(report.toolchain.windowsCxx.status, 'passed');
  assert.equal(report.repositories[0].sourceKind, 'github-commit-archive');
  assert.equal(report.repositories[0].expectedCommit, 'd000000000000000000000000000000000000000');
});

test('packages are compared with the source lock instead of trusting declared presence', async (t) => {
  const root = await makeFixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  await createCompleteFixture(root);
  await writeJson(join(root, 'upstream/dsh-roost/package.json'), {
    name: 'dsh-roost',
    version: '1.4.11',
    engines: { node: '>=22' },
  });

  const report = await runPreflight({
    rootDir: root,
    platform: 'win32',
    arch: 'x64',
    commandRunner: passingCommandRunner,
    execFileRunner: async () => ({
      status: 'passed',
      exitCode: 0,
      stdout: 'C:\\BuildTools',
      stderr: '',
      error: null,
    }),
    programFilesX86: join(root, 'fake-program-files'),
  });

  const versionCheck = report.checks.find(
    (check) => check.id === 'metadata-version.dsh-roost',
  );
  assert.equal(versionCheck.status, 'blocked');
  assert.equal(versionCheck.actualVersion, '1.4.11');
  assert.equal(versionCheck.expectedVersion, '1.4.12');
  assert.equal(report.status, 'blocked');
});

test('C++ discovery prefers stable and tries Insiders only after a successful empty query', async (t) => {
  const root = await makeFixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  await createCompleteFixture(root);
  const stable = commandResult('C:\\VS\\Release');
  const insiders = commandResult('C:\\VS\\Insiders');
  const empty = { ...commandResult(''), status: 'empty' };
  const failed = { ...empty, status: 'failed', exitCode: 9, error: 'vswhere failed' };
  const args = [
    '-latest', '-products', '*', '-requires',
    'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath',
  ];
  for (const [name, first, second, selected, calls] of [
    ['stable and Insiders', stable, insiders, stable.stdout, 1],
    ['Insiders only', empty, insiders, insiders.stdout, 2],
    ['no compiler', empty, empty, null, 2],
    ['initial query failed', failed, insiders, null, 1],
    ['Insiders query failed', empty, failed, null, 2],
  ]) {
    await t.test(name, async () => {
      const queries = [];
      const report = await runPreflight({
        rootDir: root, platform: 'win32', arch: 'x64',
        commandRunner: passingCommandRunner,
        execFileRunner: async (_file, query) => {
          queries.push(query);
          return query.includes('-prerelease') ? second : first;
        },
        programFilesX86: join(root, 'fake-program-files'),
      });
      const cxx = report.toolchain.windowsCxx;
      assert.deepEqual(queries, [args, [...args, '-prerelease']].slice(0, calls));
      assert.deepEqual(cxx.arguments, queries.at(-1));
      assert.equal(cxx.installationPath, selected);
      assert.equal(cxx.status, selected ? 'passed' : 'blocked');
      if (first === failed || second === failed) assert.equal(cxx.reason, failed.error);
    });
  }
});

test('missing vswhere blocks the report even when PATH tools match', async (t) => {
  const root = await makeFixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  await createCompleteFixture(root);
  await rm(join(root, 'fake-program-files'), { recursive: true, force: true });

  const report = await runPreflight({
    rootDir: root,
    platform: 'win32',
    arch: 'x64',
    commandRunner: passingCommandRunner,
    execFileRunner: async () => {
      throw new Error('execFile runner must not run when vswhere is absent');
    },
    programFilesX86: join(root, 'fake-program-files'),
  });

  const cxxCheck = report.checks.find((check) => check.id === 'tool.windows-cxx');
  assert.equal(cxxCheck.status, 'blocked');
  assert.equal(report.toolchain.node.version, '24.22.3');
  assert.equal(report.toolchain.pnpm.version, '11.28.5');
  assert.equal(report.status, 'blocked');
});
