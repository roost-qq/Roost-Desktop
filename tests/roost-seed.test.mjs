import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  main,
  prepareRoostSeed,
} from '../packaging/prepare-roost-seed.mjs';
import {
  resolveContainedPath,
  SeedSafetyError,
} from '../packaging/roost-seed-ownership.mjs';

const testFileDirectory = dirname(fileURLToPath(import.meta.url));
const testBase = resolve(testFileDirectory, '..', '.test-tmp', 'roost-seed');

async function writeText(target, value) {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, value, 'utf8');
}

async function writeJson(target, value) {
  await writeText(target, `${JSON.stringify(value, null, 2)}\n`);
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function makeFixture({ version = '1.2.5' } = {}) {
  await mkdir(testBase, { recursive: true });
  const root = await mkdtemp(join(testBase, 'case-'));
  const source = join(root, 'upstream', 'qq-bot-roost');
  const sourceLock = join(root, 'product', 'source-lock.json');
  const archive = join(root, 'upstream', 'qq-bot-roost.zip');
  const archiveContent = 'fixture archive for the locked Roost commit';

  await writeText(archive, archiveContent);
  await writeJson(join(source, 'package.json'), {
    name: 'qq-bot-roost',
    version,
    type: 'module',
  });
  await writeText(join(source, 'LICENSE'), 'fixture license\n');
  await writeText(
    join(source, 'src', 'main.js'),
    "import './dev/helper.js';\nconsole.log('fixture runner');\n",
  );
  await writeText(join(source, 'src', 'dev', 'helper.js'), 'export const ok = true;\n');
  await writeText(join(source, 'web', 'index.html'), '<main>fixture panel</main>\n');
  await writeText(join(source, 'web', 'app.js'), 'export const panel = true;\n');
  await writeText(
    join(source, 'sdk', 'node', 'roost.mjs'),
    'export const sdk = true;\n',
  );
  await writeText(
    join(source, 'sdk', 'python', 'roost_sdk.py'),
    'SDK_VALUE = True\n',
  );
  await writeText(
    join(source, 'types', 'roost.d.ts'),
    'export interface RoostFixture {}\n',
  );

  await writeText(join(source, 'config', 'bot.json'), '{"secret":"do-not-copy"}\n');
  await writeText(join(source, 'data', 'events.db'), 'private-event-data\n');
  await writeText(join(source, 'logs', 'bot.log'), 'private-log-line\n');
  await writeText(
    join(source, 'plugins', 'user-plugin', 'index.js'),
    'export const userPlugin = true;\n',
  );
  await writeText(join(source, '.git', 'config'), '[remote "private"]\n');
  await writeText(join(source, 'test', 'e2e.mjs'), 'private test fixture\n');
  await writeText(join(source, 'src', '.env'), 'APP_SECRET=do-not-copy\n');
  await writeText(
    join(source, 'src', 'node_modules', 'private', 'index.js'),
    'export const cachedDependency = true;\n',
  );
  await writeText(
    join(source, 'src', 'cache', 'private.js'),
    'export const cache = true;\n',
  );
  await writeText(
    join(source, 'src', 'private-notes.txt'),
    'not part of the release\n',
  );

  await writeJson(sourceLock, {
    schemaVersion: 1,
    components: [
      {
        id: 'qq-bot-roost',
        repository: 'https://github.com/roost-qq/qq-bot-roost',
        commit: 'ac6b0cde65843b0da3e2d1ea03117cf0a6322e6d',
        version,
        source: {
          kind: 'github-commit-archive',
          archive: 'upstream/qq-bot-roost.zip',
          sha256: sha256(archiveContent),
          directory: 'upstream/qq-bot-roost',
          archiveRoot:
            'qq-bot-roost-ac6b0cde65843b0da3e2d1ea03117cf0a6322e6d',
        },
      },
    ],
  });

  return {
    root,
    source,
    sourceLock,
    archive,
    destination: join(root, 'seed'),
  };
}

async function walkFiles(root, prefix = '') {
  const result = [];
  const entries = await readdir(prefix ? join(root, prefix) : root, {
    withFileTypes: true,
  });
  entries.sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolutePath = join(root, ...relativePath.split('/'));
    const info = await lstat(absolutePath);
    if (info.isDirectory()) {
      result.push(...(await walkFiles(root, relativePath)));
    } else if (info.isFile()) {
      result.push(relativePath);
    }
  }
  return result;
}

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof SeedSafetyError);
    assert.equal(error.code, code);
    return true;
  });
}

test.after(async () => {
  await rm(testBase, { recursive: true, force: true });
});

test('builds a clean seed with locked provenance, digest matching, and ownership declarations', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));

  const result = await prepareRoostSeed({
    source: fixture.source,
    destination: fixture.destination,
    sourceLock: fixture.sourceLock,
  });
  const manifestText = await readFile(result.manifestPath, 'utf8');
  const manifest = JSON.parse(manifestText);

  assert.equal(result.manifestPath, join(fixture.destination, 'roost-seed-manifest.json'));
  assert.deepEqual(manifest.component, {
    id: 'qq-bot-roost',
    repository: 'https://github.com/roost-qq/qq-bot-roost',
    version: '1.2.5',
    commit: 'ac6b0cde65843b0da3e2d1ea03117cf0a6322e6d',
    packageName: 'qq-bot-roost',
  });
  assert.equal(
    manifest.source.sourceLockSha256,
    sha256(await readFile(fixture.sourceLock)),
  );
  assert.equal(
    manifest.source.archiveSha256,
    sha256(await readFile(fixture.archive)),
  );
  assert.deepEqual(
    manifest.ownership.userOwned.directories.map((entry) => ({
      path: entry.path,
      base: entry.base,
    })),
    [
      { path: 'config', base: 'ROOST_HOME' },
      { path: 'data', base: 'ROOST_HOME' },
      { path: 'logs', base: 'ROOST_HOME' },
      { path: 'plugins', base: 'ROOST_ROOT' },
    ],
  );
  assert.equal(manifest.ownership.userOwned.createdBySeed, false);
  assert.deepEqual(manifest.ownership.frameworkPlugins, []);
  assert.ok(manifest.ownership.managed.directories.includes('src'));
  assert.ok(manifest.ownership.managed.directories.includes('src/dev'));
  assert.ok(manifest.ownership.managed.directories.includes('web'));

  const actualFiles = await walkFiles(fixture.destination);
  const expectedFiles = [
    ...manifest.ownership.managed.files.map((entry) => entry.path),
    'roost-seed-manifest.json',
  ].sort();
  assert.deepEqual(actualFiles.sort(), expectedFiles);

  for (const entry of manifest.ownership.managed.files) {
    const content = await readFile(join(fixture.destination, ...entry.path.split('/')));
    assert.equal(content.length, entry.size);
    assert.equal(sha256(content), entry.sha256);
  }

  const copiedText = manifestText.toLocaleLowerCase();
  for (const forbidden of [
    'app_secret',
    'private-event-data',
    'private-log-line',
    'user-plugin',
    'cachedependency',
    'private-notes',
    '.git/config',
  ]) {
    assert.equal(copiedText.includes(forbidden), false);
  }
  for (const forbiddenPath of [
    'config',
    'data',
    'logs',
    'plugins',
    'test/',
    'node_modules',
    '.git/',
  ]) {
    assert.equal(
      manifest.ownership.managed.files.some((entry) =>
        entry.path.startsWith(forbiddenPath),
      ),
      false,
    );
  }
});

test('CLI accepts the explicit source, destination, and source-lock parameters', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));

  const result = await main([
    '--source',
    fixture.source,
    '--destination',
    fixture.destination,
    '--source-lock',
    fixture.sourceLock,
  ]);
  const receipt = JSON.parse(result.text);

  assert.equal(result.exitCode, 0);
  assert.equal(receipt.status, 'prepared');
  assert.equal(receipt.component.version, '1.2.5');
  assert.equal(receipt.managedFileCount, 9);
  assert.equal(
    receipt.userOwnedDirectories.some((entry) => entry.path === 'plugins'),
    true,
  );
});

test('rejects malformed packages, corrupted locks, and version mismatches', async (t) => {
  const malformedPackage = await makeFixture();
  t.after(() => rm(malformedPackage.root, { recursive: true, force: true }));
  await writeText(join(malformedPackage.source, 'package.json'), '{broken');
  await expectCode(
    prepareRoostSeed({
      source: malformedPackage.source,
      destination: malformedPackage.destination,
      sourceLock: malformedPackage.sourceLock,
    }),
    'SOURCE_PACKAGE_INVALID',
  );

  const mismatchedVersion = await makeFixture();
  t.after(() => rm(mismatchedVersion.root, { recursive: true, force: true }));
  await writeJson(join(mismatchedVersion.source, 'package.json'), {
    name: 'qq-bot-roost',
    version: '1.2.4',
    type: 'module',
  });
  await expectCode(
    prepareRoostSeed({
      source: mismatchedVersion.source,
      destination: mismatchedVersion.destination,
      sourceLock: mismatchedVersion.sourceLock,
    }),
    'SOURCE_VERSION_MISMATCH',
  );

  const corruptedLock = await makeFixture();
  t.after(() => rm(corruptedLock.root, { recursive: true, force: true }));
  await writeText(corruptedLock.sourceLock, '{"schemaVersion":1,"components":');
  await expectCode(
    prepareRoostSeed({
      source: corruptedLock.source,
      destination: corruptedLock.destination,
      sourceLock: corruptedLock.sourceLock,
    }),
    'SOURCE_LOCK_INVALID',
  );
});

test('rejects symbolic links and path escapes', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const outside = join(fixture.root, 'outside');
  await writeText(join(outside, 'secret.js'), 'export const outside = true;\n');

  try {
    await symlink(outside, join(fixture.source, 'src', 'linked'), 'junction');
  } catch (error) {
    if (error?.code === 'EPERM' || error?.code === 'EACCES') {
      t.skip(`Cannot create a fixture link on this host: ${error.code}`);
      return;
    }
    throw error;
  }

  await expectCode(
    prepareRoostSeed({
      source: fixture.source,
      destination: fixture.destination,
      sourceLock: fixture.sourceLock,
    }),
    'LINK_REJECTED',
  );

  assert.throws(
    () => resolveContainedPath(fixture.root, '../outside/secret.js'),
    (error) =>
      error instanceof SeedSafetyError && error.code === 'PATH_ESCAPE',
  );
  assert.throws(
    () => resolveContainedPath(fixture.root, 'C:\\outside\\secret.js'),
    (error) =>
      error instanceof SeedSafetyError && error.code === 'PATH_ESCAPE',
  );
});

test('rejects overlapping source and destination paths', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));

  await expectCode(
    prepareRoostSeed({
      source: fixture.source,
      destination: join(fixture.source, 'seed'),
      sourceLock: fixture.sourceLock,
    }),
    'PATH_OVERLAP',
  );
  await expectCode(
    prepareRoostSeed({
      source: fixture.source,
      destination: fixture.source,
      sourceLock: fixture.sourceLock,
    }),
    'PATH_OVERLAP',
  );
});

test('rejects a non-empty destination without changing existing files', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  await writeText(join(fixture.destination, 'keep.txt'), 'existing user content\n');

  await expectCode(
    prepareRoostSeed({
      source: fixture.source,
      destination: fixture.destination,
      sourceLock: fixture.sourceLock,
    }),
    'DESTINATION_NOT_EMPTY',
  );
  assert.equal(
    await readFile(join(fixture.destination, 'keep.txt'), 'utf8'),
    'existing user content\n',
  );
  await assert.rejects(lstat(join(fixture.destination, 'roost-seed-manifest.json')));
});
