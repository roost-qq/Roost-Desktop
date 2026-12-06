import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rmdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import {
  basename,
  dirname,
  join,
  parse,
  relative,
  resolve,
  sep,
} from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CONFIRMED_FRAMEWORK_PLUGINS,
  MANAGED_DIRECTORY_RULES,
  MANAGED_EXACT_FILES,
  SeedSafetyError,
  USER_OWNED_DIRECTORIES,
  managedDirectoriesForFiles,
  managedRuleFor,
  pathsOverlap,
  resolveContainedPath,
  shouldExcludeManagedPath,
} from './roost-seed-ownership.mjs';

export const ROOST_SEED_MANIFEST = 'roost-seed-manifest.json';
const COMPONENT_ID = 'qq-bot-roost';
const COMPONENT_REPOSITORY = 'https://github.com/roost-qq/qq-bot-roost';
const REQUIRED_MANAGED_FILES = Object.freeze([
  'LICENSE',
  'package.json',
  'src/main.js',
  'web/index.html',
]);

function seedError(code, message, details = {}) {
  return new SeedSafetyError(code, message, details);
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function lstatIfPresent(target) {
  try {
    return await lstat(target);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

async function assertNoLinksInPath(target, label) {
  const absolute = resolve(target);
  const root = parse(absolute).root;
  const parts = absolute
    .slice(root.length)
    .split(sep)
    .filter(Boolean);
  let current = root;

  const rootInfo = await lstatIfPresent(root);
  if (rootInfo?.isSymbolicLink()) {
    throw seedError('LINK_REJECTED', `${label} root is a symbolic link.`);
  }

  for (const part of parts) {
    current = join(current, part);
    const info = await lstatIfPresent(current);
    if (!info) {
      break;
    }
    if (info.isSymbolicLink()) {
      throw seedError(
        'LINK_REJECTED',
        `${label} contains a symbolic link or junction at "${current}".`,
      );
    }
  }
}

async function readRegularFile(target, label) {
  const info = await lstatIfPresent(target);
  if (!info) {
    throw seedError('FILE_MISSING', `${label} is missing: ${target}`);
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw seedError('LINK_REJECTED', `${label} must be a regular file: ${target}`);
  }
  return readFile(target);
}

function parseJson(buffer, code, label) {
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch (error) {
    throw seedError(code, `${label} is not valid JSON: ${error.message}`);
  }
}

function normalizePathForCompare(value) {
  const normalized = resolve(value);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function assertSamePath(actual, expected, label) {
  if (normalizePathForCompare(actual) !== normalizePathForCompare(expected)) {
    throw seedError(
      'SOURCE_LOCK_DIRECTORY_MISMATCH',
      `${label} must match the source directory pinned by the source lock.`,
      { actual, expected },
    );
  }
}

async function findSourceLockRoot(sourceLockPath, sourceRoot, component) {
  let candidateRoot = dirname(sourceLockPath);
  for (;;) {
    const candidateSource = resolveContainedPath(
      candidateRoot,
      component.source.directory,
      'source directory',
    );
    if (
      normalizePathForCompare(candidateSource) ===
      normalizePathForCompare(sourceRoot)
    ) {
      return candidateRoot;
    }

    const parent = dirname(candidateRoot);
    if (parent === candidateRoot) {
      throw seedError(
        'SOURCE_LOCK_DIRECTORY_MISMATCH',
        'Source must match the source directory pinned by the source lock.',
      );
    }
    candidateRoot = parent;
  }
}

function validateSourceLock(lock) {
  if (!lock || typeof lock !== 'object' || lock.schemaVersion !== 1) {
    throw seedError(
      'SOURCE_LOCK_INVALID',
      'Source lock must be an object using schemaVersion 1.',
    );
  }
  if (!Array.isArray(lock.components)) {
    throw seedError(
      'SOURCE_LOCK_INVALID',
      'Source lock must contain a components array.',
    );
  }

  const matches = lock.components.filter(
    (component) => component?.id === COMPONENT_ID,
  );
  if (matches.length !== 1) {
    throw seedError(
      'SOURCE_LOCK_COMPONENT_INVALID',
      `Source lock must contain exactly one ${COMPONENT_ID} component.`,
    );
  }

  const component = matches[0];
  if (component.repository !== COMPONENT_REPOSITORY) {
    throw seedError(
      'SOURCE_LOCK_COMPONENT_INVALID',
      `${COMPONENT_ID} repository does not match the expected upstream repository.`,
    );
  }
  if (typeof component.version !== 'string' || component.version.length === 0) {
    throw seedError(
      'SOURCE_LOCK_COMPONENT_INVALID',
      `${COMPONENT_ID} must have a non-empty version in the source lock.`,
    );
  }
  if (!/^[0-9a-f]{40}$/i.test(component.commit ?? '')) {
    throw seedError(
      'SOURCE_LOCK_COMPONENT_INVALID',
      `${COMPONENT_ID} must have a 40-character commit in the source lock.`,
    );
  }
  if (
    component.source?.kind !== 'github-commit-archive' ||
    typeof component.source.archive !== 'string' ||
    typeof component.source.directory !== 'string' ||
    !/^[0-9a-f]{64}$/i.test(component.source.sha256 ?? '')
  ) {
    throw seedError(
      'SOURCE_LOCK_COMPONENT_INVALID',
      `${COMPONENT_ID} source metadata is incomplete or invalid.`,
    );
  }
  return component;
}

async function verifyArchive(lockRoot, component) {
  const archivePath = resolveContainedPath(
    lockRoot,
    component.source.archive,
    'source archive',
  );
  await assertNoLinksInPath(archivePath, 'Source archive');
  const archive = await readRegularFile(archivePath, 'Source archive');
  const digest = sha256(archive);
  if (digest !== component.source.sha256.toLowerCase()) {
    throw seedError(
      'SOURCE_ARCHIVE_DIGEST_MISMATCH',
      'Source archive digest does not match the source lock.',
      {
        expectedSha256: component.source.sha256.toLowerCase(),
        actualSha256: digest,
      },
    );
  }
  return digest;
}

async function collectManagedFiles(sourceRoot) {
  const files = [];

  async function walk(relativeDirectory) {
    const absoluteDirectory = resolveContainedPath(
      sourceRoot,
      relativeDirectory,
      'managed directory',
    );
    const entries = await readdir(absoluteDirectory);
    entries.sort();

    for (const entryName of entries) {
      const childRelative = `${relativeDirectory}/${entryName}`;
      const childAbsolute = resolveContainedPath(
        sourceRoot,
        childRelative,
        'managed source',
      );
      const info = await lstat(childAbsolute);

      if (info.isSymbolicLink()) {
        throw seedError(
          'LINK_REJECTED',
          `Source contains a symbolic link or junction at "${childRelative}".`,
        );
      }
      if (info.isDirectory()) {
        if (!shouldExcludeManagedPath(`${childRelative}/placeholder`)) {
          await walk(childRelative);
        }
        continue;
      }
      if (!info.isFile()) {
        throw seedError(
          'SOURCE_SPECIAL_FILE',
          `Source contains a non-regular file at "${childRelative}".`,
        );
      }
      if (shouldExcludeManagedPath(childRelative) || !managedRuleFor(childRelative)) {
        continue;
      }

      const content = await readFile(childAbsolute);
      files.push({
        path: childRelative,
        content,
      });
    }
  }

  for (const file of MANAGED_EXACT_FILES) {
    const absolute = resolveContainedPath(sourceRoot, file, 'managed file');
    const content = await readRegularFile(absolute, `Managed file "${file}"`);
    files.push({ path: file, content });
  }

  for (const rule of MANAGED_DIRECTORY_RULES) {
    const absolute = resolveContainedPath(
      sourceRoot,
      rule.path,
      'managed directory',
    );
    const info = await lstatIfPresent(absolute);
    if (!info) {
      continue;
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw seedError(
        'LINK_REJECTED',
        `Managed directory "${rule.path}" must be a real directory.`,
      );
    }
    await walk(rule.path);
  }

  files.sort((left, right) => left.path.localeCompare(right.path));
  return files;
}

async function inspectDestination(destination) {
  await assertNoLinksInPath(dirname(destination), 'Destination parent');
  const info = await lstatIfPresent(destination);
  if (!info) {
    return { exists: false, empty: true };
  }
  if (info.isSymbolicLink()) {
    throw seedError('LINK_REJECTED', 'Destination must not be a symbolic link.');
  }
  if (!info.isDirectory()) {
    throw seedError(
      'DESTINATION_INVALID',
      'Destination must be a directory or an unused path.',
    );
  }
  const entries = await readdir(destination);
  if (entries.length > 0) {
    throw seedError(
      'DESTINATION_NOT_EMPTY',
      'Destination must be absent or empty; refusing to overwrite it.',
      { entryCount: entries.length },
    );
  }
  return { exists: true, empty: true };
}

function makeManifest(component, sourceLockSha256, archiveSha256, files) {
  const digestedFiles = files.map((file) => ({
    path: file.path,
    size: file.content.length,
    sha256: sha256(file.content),
  }));

  return {
    schemaVersion: 1,
    kind: 'roost-seed',
    component: {
      id: component.id,
      repository: component.repository,
      version: component.version,
      commit: component.commit.toLowerCase(),
      packageName: 'qq-bot-roost',
    },
    source: {
      sourceLockSha256,
      archiveSha256,
    },
    seedMetadata: {
      path: ROOST_SEED_MANIFEST,
      includedInFileDigests: false,
    },
    ownership: {
      managed: {
        directories: managedDirectoriesForFiles(digestedFiles),
        files: digestedFiles,
      },
      userOwned: {
        directories: USER_OWNED_DIRECTORIES.map((directory) => ({
          path: directory.path,
          base: directory.base,
        })),
        createdBySeed: false,
      },
      frameworkPlugins: CONFIRMED_FRAMEWORK_PLUGINS.map((pluginId) => ({
        id: pluginId,
        path: `plugins/${pluginId}`,
      })),
    },
  };
}

async function verifyStagedSeed(stage, manifest) {
  const actual = [];

  async function walk(relativeDirectory) {
    const absoluteDirectory = relativeDirectory
      ? join(stage, ...relativeDirectory.split('/'))
      : stage;
    const entries = await readdir(absoluteDirectory);
    entries.sort();
    for (const entryName of entries) {
      const childRelative = relativeDirectory
        ? `${relativeDirectory}/${entryName}`
        : entryName;
      if (childRelative === ROOST_SEED_MANIFEST) {
        continue;
      }
      const childAbsolute = join(stage, ...childRelative.split('/'));
      const info = await lstat(childAbsolute);
      if (info.isSymbolicLink()) {
        throw seedError(
          'LINK_REJECTED',
          `Staged seed unexpectedly contains a link at "${childRelative}".`,
        );
      }
      if (info.isDirectory()) {
        await walk(childRelative);
      } else if (info.isFile()) {
        const content = await readFile(childAbsolute);
        actual.push({
          path: childRelative,
          size: content.length,
          sha256: sha256(content),
        });
      } else {
        throw seedError(
          'SOURCE_SPECIAL_FILE',
          `Staged seed contains a non-regular file at "${childRelative}".`,
        );
      }
    }
  }

  await walk('');
  actual.sort((left, right) => left.path.localeCompare(right.path));
  const expected = [...manifest.ownership.managed.files].sort((left, right) =>
    left.path.localeCompare(right.path),
  );
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw seedError(
      'SEED_DIGEST_MISMATCH',
      'Staged seed files do not match the generated digest manifest.',
    );
  }
}

export async function prepareRoostSeed({ source, destination, sourceLock }) {
  if (!source || !destination || !sourceLock) {
    throw seedError(
      'INVALID_ARGUMENT',
      'source, destination, and sourceLock are all required.',
    );
  }

  const sourceRoot = resolve(source);
  const destinationRoot = resolve(destination);
  const sourceLockPath = resolve(sourceLock);

  if (!basename(destinationRoot)) {
    throw seedError(
      'DESTINATION_INVALID',
      'Destination must not be a filesystem root.',
    );
  }
  if (pathsOverlap(sourceRoot, destinationRoot)) {
    throw seedError(
      'PATH_OVERLAP',
      'Source and destination must not overlap.',
    );
  }

  await assertNoLinksInPath(sourceRoot, 'Source');
  await assertNoLinksInPath(sourceLockPath, 'Source lock');
  const sourceInfo = await lstatIfPresent(sourceRoot);
  if (!sourceInfo?.isDirectory()) {
    throw seedError('SOURCE_NOT_DIRECTORY', 'Source must be a real directory.');
  }

  const sourceLockContent = await readRegularFile(
    sourceLockPath,
    'Source lock',
  );
  const sourceLockValue = parseJson(
    sourceLockContent,
    'SOURCE_LOCK_INVALID',
    'Source lock',
  );
  const component = validateSourceLock(sourceLockValue);
  const lockRoot = await findSourceLockRoot(
    sourceLockPath,
    sourceRoot,
    component,
  );
  const lockedSource = resolveContainedPath(
    lockRoot,
    component.source.directory,
    'source directory',
  );
  assertSamePath(sourceRoot, lockedSource, 'Source');
  await assertNoLinksInPath(lockedSource, 'Locked source');
  const archiveSha256 = await verifyArchive(lockRoot, component);

  const packageBuffer = await readRegularFile(
    join(sourceRoot, 'package.json'),
    'Source package.json',
  );
  const packageValue = parseJson(
    packageBuffer,
    'SOURCE_PACKAGE_INVALID',
    'Source package.json',
  );
  if (packageValue.name !== 'qq-bot-roost') {
    throw seedError(
      'SOURCE_PACKAGE_INVALID',
      'Source package name must be qq-bot-roost.',
    );
  }
  if (packageValue.version !== component.version) {
    throw seedError(
      'SOURCE_VERSION_MISMATCH',
      'Source package version does not match the locked component version.',
      {
        expectedVersion: component.version,
        actualVersion: packageValue.version ?? null,
      },
    );
  }

  await inspectDestination(destinationRoot);
  const files = await collectManagedFiles(sourceRoot);
  const presentPaths = new Set(files.map((file) => file.path));
  const missingRequired = REQUIRED_MANAGED_FILES.filter(
    (file) => !presentPaths.has(file),
  );
  if (missingRequired.length > 0) {
    throw seedError(
      'REQUIRED_SOURCE_MISSING',
      'The source is missing required Roost runtime files.',
      { missing: missingRequired },
    );
  }

  const manifest = makeManifest(
    component,
    sha256(sourceLockContent),
    archiveSha256,
    files,
  );
  const parent = dirname(destinationRoot);
  await mkdir(parent, { recursive: true });
  await assertNoLinksInPath(parent, 'Destination parent');

  let stage = null;
  try {
    stage = await mkdtemp(join(parent, '.roost-seed-'));
    for (const file of files) {
      const outputPath = resolveContainedPath(stage, file.path, 'seed output');
      await mkdir(dirname(outputPath), { recursive: true });
      await writeFile(outputPath, file.content, { flag: 'wx' });
    }
    await writeFile(
      resolveContainedPath(stage, ROOST_SEED_MANIFEST, 'seed manifest'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { flag: 'wx' },
    );
    await verifyStagedSeed(stage, manifest);

    const currentDestination = await inspectDestination(destinationRoot);
    if (currentDestination.exists) {
      await rmdir(destinationRoot);
    }
    await rename(stage, destinationRoot);
    stage = null;
  } finally {
    if (stage) {
      await rm(stage, { recursive: true, force: true });
    }
  }

  return {
    destination: destinationRoot,
    manifestPath: join(destinationRoot, ROOST_SEED_MANIFEST),
    manifest,
  };
}

function parseArguments(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      result.help = true;
      continue;
    }
    if (
      argument !== '--source' &&
      argument !== '--destination' &&
      argument !== '--source-lock'
    ) {
      throw seedError('INVALID_ARGUMENT', `Unknown argument "${argument}".`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw seedError('INVALID_ARGUMENT', `${argument} requires a path.`);
    }
    const key =
      argument === '--source-lock'
        ? 'sourceLock'
        : argument.slice(2);
    result[key] = value;
    index += 1;
  }
  return result;
}

function usage() {
  return [
    'Usage: node packaging/prepare-roost-seed.mjs --source <dir> --destination <dir> --source-lock <file>',
    'The destination must be absent or empty. The source and source lock are validated before writing.',
  ].join('\n');
}

export async function main(argv = process.argv.slice(2)) {
  const parsed = parseArguments(argv);
  if (parsed.help) {
    return { exitCode: 0, text: usage() };
  }
  if (!parsed.source || !parsed.destination || !parsed.sourceLock) {
    throw seedError(
      'INVALID_ARGUMENT',
      '--source, --destination, and --source-lock are required.',
    );
  }

  const result = await prepareRoostSeed({
    source: parsed.source,
    destination: parsed.destination,
    sourceLock: parsed.sourceLock,
  });
  return {
    exitCode: 0,
    text: `${JSON.stringify(
      {
        status: 'prepared',
        destination: result.destination,
        manifest: result.manifestPath,
        component: result.manifest.component,
        managedFileCount: result.manifest.ownership.managed.files.length,
        userOwnedDirectories:
          result.manifest.ownership.userOwned.directories,
      },
      null,
      2,
    )}\n`,
  };
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  main()
    .then((result) => {
      process.stdout.write(result.text);
      process.exitCode = result.exitCode;
    })
    .catch((error) => {
      process.stderr.write(
        `${JSON.stringify(
          {
            status: 'failed',
            code: error.code ?? 'UNEXPECTED_ERROR',
            message: error.message,
            ...(error.details && Object.keys(error.details).length > 0
              ? { details: error.details }
              : {}),
          },
          null,
          2,
        )}\n${error.code === 'INVALID_ARGUMENT' ? `${usage()}\n` : ''}`,
      );
      process.exitCode = 1;
    });
}
