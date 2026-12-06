import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  collectBaseline,
  main as recordBaselineMain,
  sanitizeOriginUrl,
} from '../packaging/record-baseline.mjs';

const testFileDirectory = dirname(fileURLToPath(import.meta.url));
const testBase = resolve(testFileDirectory, '..', '.test-tmp', 'record-baseline');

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

function commitFor(id) {
  return createHash('sha1').update(`commit:${id}`).digest('hex');
}

const fixtures = [
  {
    id: 'deepseek-harness',
    repository: 'https://github.com/deepseek-ai/deepseek-harness',
    version: '0.2.3-alpha.3',
    hasDesktop: true,
  },
  {
    id: 'dsh-roost',
    repository: 'https://github.com/roost-qq/dsh-roost',
    version: '1.4.12',
    hasDesktop: false,
  },
  {
    id: 'qq-bot-roost',
    repository: 'https://github.com/roost-qq/qq-bot-roost',
    version: '1.2.5',
    hasDesktop: false,
  },
];

async function createCompleteFixture(root) {
  const components = [];
  for (const fixture of fixtures) {
    const relativeDirectory = `upstream/${fixture.id}`;
    const archiveName = `${fixture.id}-commit.zip`;
    const archiveContent = `archive:${fixture.id}`;
    await writeJson(join(root, relativeDirectory, 'package.json'), {
      name: fixture.id,
      version: fixture.version,
    });
    await writeText(join(root, relativeDirectory, 'pnpm-lock.yaml'), `lockfile:${fixture.id}\n`);
    await writeText(join(root, 'upstream', archiveName), archiveContent);
    if (fixture.hasDesktop) {
      await writeJson(
        join(root, relativeDirectory, 'apps/desktop/package.json'),
        {
          name: '@deepseek-ai/dsh-desktop',
          version: fixture.version,
        },
      );
    }
    components.push({
      id: fixture.id,
      repository: fixture.repository,
      commit: commitFor(fixture.id),
      version: fixture.version,
      source: {
        kind: 'github-commit-archive',
        archive: `upstream/${archiveName}`,
        sha256: sha256(archiveContent),
        directory: relativeDirectory,
      },
    });
  }
  await writeJson(join(root, 'product/source-lock.json'), {
    schemaVersion: 1,
    components,
  });
  return components;
}

test.after(async () => {
  await rm(testBase, { recursive: true, force: true });
});

test('origin URL sanitization removes credentials, queries, and fragments', () => {
  const httpsUrl = sanitizeOriginUrl(
    'https://user:super-secret@example.com/org/repo.git?token=also-secret#fragment',
  );
  assert.equal(httpsUrl, 'https://example.com/org/repo.git');
  assert.doesNotMatch(httpsUrl, /@|\?|#|also-secret/);

  assert.equal(
    sanitizeOriginUrl('git@github.com:roost-qq/dsh-roost.git'),
    'github.com:roost-qq/dsh-roost.git',
  );
  assert.equal(
    sanitizeOriginUrl('ssh://git@example.com/org/repo.git?credential=secret'),
    'ssh://example.com/org/repo.git',
  );
});

test('missing source lock and repositories are explicit and do not invent Git metadata', async (t) => {
  const root = await makeFixture();
  t.after(() => rm(root, { recursive: true, force: true }));

  const report = await collectBaseline({
    rootDir: root,
    now: new Date('2026-12-05T00:00:00.000Z'),
    commandRunner: async () => {
      throw new Error('Git must not be queried without source metadata');
    },
  });

  assert.equal(report.status, 'blocked');
  assert.equal(report.sourceLock.present, false);
  assert.equal(report.components.length, 3);
  for (const component of report.components) {
    assert.equal(component.git, null);
    assert.equal(component.expectedCommit, null);
    assert.equal(component.expectedVersion, null);
    assert.equal(component.status, 'blocked');
    assert.ok(component.errors.some((message) => /missing/i.test(message)));
  }
});

test('archive baseline verifies SHA-256, package versions, and lock file hashes without Git claims', async (t) => {
  const root = await makeFixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceComponents = await createCompleteFixture(root);
  let commandCalls = 0;

  const report = await collectBaseline({
    rootDir: root,
    platform: 'win32',
    now: new Date('2026-12-05T00:00:00.000Z'),
    commandRunner: async () => {
      commandCalls += 1;
      throw new Error('Archive baselines must not run Git commands');
    },
  });

  assert.equal(report.status, 'not-verified');
  assert.equal(report.extractedSourceIntegrity.status, 'not-verified');
  assert.equal(commandCalls, 0);
  assert.equal(report.components.length, 3);
  for (const [index, component] of report.components.entries()) {
    assert.equal(component.id, sourceComponents[index].id);
    assert.equal(component.expectedCommit, sourceComponents[index].commit);
    assert.equal(component.sourceKind, 'github-commit-archive');
    assert.equal(component.extractedSourceIntegrity, 'not-verified');
    assert.equal(component.git, null);
    assert.equal(component.archive.matches, true);
    assert.equal(component.package.rootMatchesSourceLock, true);
    assert.equal(component.lockFiles.status, 'passed');
    assert.equal(component.lockFiles.files[0].sha256.length, 64);
    assert.ok(
      component.warnings.some((message) =>
        message.includes('extracted source tree was not compared byte-for-byte'),
      ),
    );
  }

  const outputPath = join(root, 'baseline-output.json');
  const cliResult = await recordBaselineMain(
    ['--root', root, '--output', outputPath],
    {
      platform: 'win32',
      commandRunner: async () => {
        throw new Error('Archive baselines must not run Git commands');
      },
    },
  );
  assert.equal(cliResult.exitCode, 0);
  const written = JSON.parse(await readFile(outputPath, 'utf8'));
  assert.equal(written.schemaVersion, 1);
  assert.equal(written.components[0].git, null);
});

test('a source-lock row with a missing extracted directory is blocked and remains non-Git', async (t) => {
  const root = await makeFixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  await createCompleteFixture(root);
  await rm(join(root, 'upstream/dsh-roost'), { recursive: true, force: true });

  const report = await collectBaseline({
    rootDir: root,
    platform: 'win32',
    commandRunner: async () => {
      throw new Error('Archive baselines must not run Git commands');
    },
  });

  const component = report.components.find((entry) => entry.id === 'dsh-roost');
  assert.equal(component.directory.present, false);
  assert.equal(component.archive.matches, true);
  assert.equal(component.package.root.version, null);
  assert.equal(component.git, null);
  assert.equal(component.status, 'blocked');
  assert.ok(
    component.errors.some((message) =>
      message.includes('Extracted source directory "upstream/dsh-roost" is missing.'),
    ),
  );
});

test('archive digest mismatch blocks the component and exposes expected and actual hashes', async (t) => {
  const root = await makeFixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  await createCompleteFixture(root);
  await writeFile(join(root, 'upstream/dsh-roost-commit.zip'), 'tampered', 'utf8');

  const report = await collectBaseline({
    rootDir: root,
    platform: 'win32',
    commandRunner: async () => {
      throw new Error('Archive baselines must not run Git commands');
    },
  });

  const component = report.components.find((entry) => entry.id === 'dsh-roost');
  assert.equal(component.status, 'blocked');
  assert.equal(component.archive.matches, false);
  assert.equal(component.archive.actualSha256, sha256('tampered'));
  assert.match(component.archive.error, /does not match/);
  assert.equal(report.status, 'blocked');
});

test('extracted package version mismatch is blocked without replacing it with the lock value', async (t) => {
  const root = await makeFixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  await createCompleteFixture(root);
  await writeJson(join(root, 'upstream/qq-bot-roost/package.json'), {
    name: 'qq-bot-roost',
    version: '1.2.4',
  });

  const report = await collectBaseline({
    rootDir: root,
    platform: 'win32',
    commandRunner: async () => {
      throw new Error('Archive baselines must not run Git commands');
    },
  });

  const component = report.components.find((entry) => entry.id === 'qq-bot-roost');
  assert.equal(component.package.root.version, '1.2.4');
  assert.equal(component.package.rootMatchesSourceLock, false);
  assert.equal(component.status, 'blocked');
  assert.ok(
    component.errors.some((message) =>
      message.includes('does not match source lock version 1.2.5'),
    ),
  );
});

test('Git checkout metadata reports dirty state and a sanitized origin', async (t) => {
  const root = await makeFixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  const components = await createCompleteFixture(root);
  const dshComponent = components.find((component) => component.id === 'dsh-roost');
  dshComponent.source = {
    kind: 'git-checkout',
    directory: 'upstream/dsh-roost',
  };
  await writeJson(join(root, 'product/source-lock.json'), {
    schemaVersion: 1,
    components,
  });
  await mkdir(join(root, 'upstream/dsh-roost/.git'), { recursive: true });

  const report = await collectBaseline({
    rootDir: root,
    platform: 'win32',
    commandRunner: async (command, args) => {
      assert.equal(command, 'git');
      assert.ok(Array.isArray(args));
      if (args.includes('rev-parse')) {
        return {
          status: 'passed',
          exitCode: 0,
          stdout: dshComponent.commit,
          stderr: '',
          error: null,
        };
      }
      if (args.includes('config')) {
        return {
          status: 'passed',
          exitCode: 0,
          stdout: 'https://user:secret@example.com/repo.git?token=hidden',
          stderr: '',
          error: null,
        };
      }
      return {
        status: 'passed',
        exitCode: 0,
        stdout: ' M src/host.js\0',
        stderr: '',
        error: null,
      };
    },
  });

  const component = report.components.find((entry) => entry.id === 'dsh-roost');
  assert.equal(component.sourceKind, 'git-checkout');
  assert.equal(component.git.head, dshComponent.commit);
  assert.equal(component.git.commitMatches, true);
  assert.equal(component.git.dirty, true);
  assert.equal(component.git.origin.url, 'https://example.com/repo.git');
  assert.equal(component.git.origin.redacted, true);
  assert.doesNotMatch(JSON.stringify(component), /secret|token=hidden/);
  assert.equal(component.status, 'blocked');
});
