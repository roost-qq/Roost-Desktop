import { createHash } from 'node:crypto';
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { createReadStream } from 'node:fs';
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runLocalCommand } from './preflight.mjs';

const moduleDirectory = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROJECT_ROOT = resolve(moduleDirectory, '..');

const REQUIRED_COMPONENTS = [
  {
    id: 'deepseek-harness',
    repository: 'deepseek-ai/deepseek-harness',
    relativeDirectory: 'upstream/deepseek-harness',
    hasDesktopPackage: true,
  },
  {
    id: 'dsh-roost',
    repository: 'roost-qq/dsh-roost',
    relativeDirectory: 'upstream/dsh-roost',
    hasDesktopPackage: false,
  },
  {
    id: 'qq-bot-roost',
    repository: 'roost-qq/qq-bot-roost',
    relativeDirectory: 'upstream/qq-bot-roost',
    hasDesktopPackage: false,
  },
];

const LOCK_FILE_NAMES = [
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
];

async function pathExists(target) {
  try {
    await access(target, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function readJson(target) {
  return JSON.parse(await readFile(target, 'utf8'));
}

function normalizeRelativePath(value) {
  return value.replaceAll('\\', '/');
}

function normalizeDeclaredPath(value) {
  return normalizeRelativePath(normalize(value));
}

async function sha256File(target) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(target)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

function stripPathQuery(value) {
  const queryIndex = value.search(/[?#]/);
  return queryIndex === -1 ? value : value.slice(0, queryIndex);
}

export function sanitizeOriginUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  const trimmed = value.trim();
  if (/^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\')) {
    return stripPathQuery(trimmed);
  }

  if (trimmed.includes('://')) {
    try {
      const parsed = new URL(trimmed);
      parsed.username = '';
      parsed.password = '';
      parsed.search = '';
      parsed.hash = '';
      return parsed.toString().replace(/\/$/, '');
    } catch {
      const withoutUserInfo = trimmed.replace(
        /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/@]*@/,
        '$1',
      );
      return stripPathQuery(withoutUserInfo);
    }
  }

  const scpLike = trimmed.match(/^(?:[^@/\\]+@)?([^:/\s]+:.+)$/);
  if (scpLike) {
    return stripPathQuery(scpLike[1]);
  }

  return stripPathQuery(trimmed.replace(/^[^@/\\]+@/, ''));
}

function sanitizeOriginDetails(value) {
  const sanitized = sanitizeOriginUrl(value);
  const redacted =
    typeof value === 'string' &&
    (value !== sanitized || /@(?:[^/]*?:)?[^/]+|\?|#/.test(value));
  return { url: sanitized, redacted };
}

async function loadSourceLock(rootDir) {
  const relativePath = 'product/source-lock.json';
  const absolutePath = join(rootDir, relativePath);
  if (!(await pathExists(absolutePath))) {
    return {
      path: relativePath,
      present: false,
      valid: false,
      schemaVersion: null,
      sha256: null,
      components: [],
      error: 'Source lock is missing; archive commits and versions cannot be verified.',
    };
  }

  try {
    const sha256 = await sha256File(absolutePath);
    const document = await readJson(absolutePath);
    if (document?.schemaVersion !== 1 || !Array.isArray(document?.components)) {
      return {
        path: relativePath,
        present: true,
        valid: false,
        schemaVersion: document?.schemaVersion ?? null,
        sha256,
        components: [],
        error: 'Source lock must use schemaVersion 1 and contain a components array.',
      };
    }
    return {
      path: relativePath,
      present: true,
      valid: true,
      schemaVersion: document.schemaVersion,
      sha256,
      components: document.components,
      error: null,
    };
  } catch (error) {
    return {
      path: relativePath,
      present: true,
      valid: false,
      schemaVersion: null,
      sha256: await sha256File(absolutePath).catch(() => null),
      components: [],
      error: `Cannot read source lock: ${error.message}`,
    };
  }
}

async function inspectPackage(repositoryDirectory, relativePath) {
  const absolutePath = join(repositoryDirectory, ...relativePath.split('/'));
  if (!(await pathExists(absolutePath))) {
    return {
      path: relativePath,
      status: 'missing',
      version: null,
      error: `${relativePath} is missing.`,
    };
  }
  try {
    const document = await readJson(absolutePath);
    return {
      path: relativePath,
      status: 'passed',
      name: typeof document.name === 'string' ? document.name : null,
      version: typeof document.version === 'string' ? document.version : null,
      error:
        typeof document.version === 'string'
          ? null
          : `${relativePath} does not declare a package version.`,
    };
  } catch (error) {
    return {
      path: relativePath,
      status: 'blocked',
      version: null,
      error: `${relativePath} is not valid JSON: ${error.message}`,
    };
  }
}

async function inspectLockFiles(repositoryDirectory) {
  const files = [];
  for (const name of LOCK_FILE_NAMES) {
    const absolutePath = join(repositoryDirectory, name);
    if (!(await pathExists(absolutePath))) {
      continue;
    }
    try {
      const fileStat = await stat(absolutePath);
      if (!fileStat.isFile()) {
        continue;
      }
      files.push({
        name,
        path: name,
        bytes: fileStat.size,
        sha256: await sha256File(absolutePath),
      });
    } catch (error) {
      files.push({
        name,
        path: name,
        bytes: null,
        sha256: null,
        error: `Cannot hash ${name}: ${error.message}`,
      });
    }
  }
  return {
    status: files.length > 0 ? 'passed' : 'not-verified',
    files,
    reason:
      files.length > 0
        ? null
        : 'No recognized dependency lock file is present at the repository root.',
  };
}

async function inspectArchive(rootDir, source) {
  if (typeof source?.archive !== 'string' || source.archive.trim() === '') {
    return {
      status: 'blocked',
      declaredPath: null,
      present: false,
      bytes: null,
      expectedSha256: null,
      actualSha256: null,
      matches: false,
      error: 'Archive source does not declare an archive path.',
    };
  }

  const declaredPath = normalizeDeclaredPath(source.archive);
  const absolutePath = resolve(rootDir, declaredPath);
  const expectedSha256 =
    typeof source.sha256 === 'string' ? source.sha256.trim().toLowerCase() : null;
  if (!(await pathExists(absolutePath))) {
    return {
      status: 'blocked',
      declaredPath,
      present: false,
      bytes: null,
      expectedSha256,
      actualSha256: null,
      matches: false,
      error: `Source archive "${declaredPath}" is missing.`,
    };
  }

  try {
    const fileStat = await stat(absolutePath);
    const actualSha256 = await sha256File(absolutePath);
    const matches =
      Boolean(expectedSha256) && actualSha256.toLowerCase() === expectedSha256;
    return {
      status: matches ? 'passed' : 'blocked',
      declaredPath,
      present: true,
      bytes: fileStat.size,
      expectedSha256,
      actualSha256,
      matches,
      error: matches
        ? null
        : expectedSha256
          ? 'Archive SHA-256 does not match the source lock.'
          : 'Source lock does not declare an archive SHA-256.',
    };
  } catch (error) {
    return {
      status: 'blocked',
      declaredPath,
      present: true,
      bytes: null,
      expectedSha256,
      actualSha256: null,
      matches: false,
      error: `Cannot hash source archive: ${error.message}`,
    };
  }
}

function gitEnvironment(platform) {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: platform === 'win32' ? 'NUL' : '/dev/null',
  };
}

async function readGitMetadata(repositoryDirectory, commandRunner, options) {
  const platform = options.platform ?? process.platform;
  const commandOptions = {
    cwd: options.rootDir,
    env: gitEnvironment(platform),
    platform,
    timeoutMs: options.commandTimeoutMs ?? 10_000,
    maxOutputBytes: 512 * 1024,
  };
  const runGit = (args) => commandRunner('git', ['-C', repositoryDirectory, ...args], commandOptions);

  const headResult = await runGit(['rev-parse', '--verify', 'HEAD']);
  const originResult = await runGit(['config', '--local', '--get', 'remote.origin.url']);
  const statusResult = await runGit([
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=normal',
  ]);

  const gitAvailable =
    headResult.status !== 'unavailable' ||
    originResult.status !== 'unavailable' ||
    statusResult.status !== 'unavailable';
  const head =
    headResult.status === 'passed' && headResult.stdout
      ? headResult.stdout.split(/\r?\n/)[0].trim()
      : null;
  const rawOrigin =
    originResult.status === 'passed' && originResult.stdout
      ? originResult.stdout.split(/\r?\n/)[0].trim()
      : null;
  const origin = sanitizeOriginDetails(rawOrigin);
  const rawChanges = statusResult.stdout
    ? statusResult.stdout.split('\0').map((entry) => entry.trim()).filter(Boolean)
    : [];
  const dirty = statusResult.status === 'passed' ? rawChanges.length > 0 : null;
  const errors = [];

  if (!gitAvailable) {
    errors.push(headResult.error ?? originResult.error ?? statusResult.error ?? 'Git is unavailable.');
  }
  if (!head) {
    errors.push('Git HEAD is unavailable.');
  }
  if (!rawOrigin) {
    errors.push('origin remote is missing.');
  }
  if (statusResult.status !== 'passed') {
    errors.push(statusResult.error ?? 'Git dirty state is unavailable.');
  } else if (dirty) {
    errors.push(`Git working tree is not clean (${rawChanges.length} status entries).`);
  }

  return {
    available: gitAvailable,
    head,
    origin: {
      url: origin.url,
      redacted: origin.redacted,
    },
    dirty,
    changes: rawChanges.slice(0, 200),
    changesTruncated: rawChanges.length > 200 || statusResult.stdoutTruncated,
    errors,
  };
}

function makeDefaultComponent(component) {
  return {
    id: component.id,
    repository: component.repository,
    commit: null,
    version: null,
    source: null,
  };
}

function validateLockComponents(sourceLock) {
  const errors = [];
  const ids = new Set();
  for (const [index, component] of sourceLock.components.entries()) {
    if (!component || typeof component.id !== 'string' || component.id === '') {
      errors.push({
        id: null,
        message: `components[${index}] has no string id.`,
      });
      continue;
    }
    if (ids.has(component.id)) {
      errors.push({
        id: component.id,
        message: `components contains duplicate id "${component.id}".`,
      });
    }
    ids.add(component.id);
    if (typeof component.commit !== 'string' || !/^[0-9a-f]{40}$/i.test(component.commit)) {
      errors.push({
        id: component.id,
        message: `components[${index}] (${component.id}) has no 40-character commit.`,
      });
    }
    if (typeof component.version !== 'string' || component.version === '') {
      errors.push({
        id: component.id,
        message: `components[${index}] (${component.id}) has no version.`,
      });
    }
  }
  for (const required of REQUIRED_COMPONENTS) {
    if (!ids.has(required.id)) {
      errors.push({
        id: required.id,
        message: `Source lock is missing required component "${required.id}".`,
      });
    }
  }
  return errors;
}

async function inspectComponent(component, sourceLock, options) {
  const required = REQUIRED_COMPONENTS.find((entry) => entry.id === component.id);
  const declaredDirectory =
    typeof component.source?.directory === 'string'
      ? normalizeDeclaredPath(component.source.directory)
      : required?.relativeDirectory ?? null;
  const repositoryDirectory = declaredDirectory
    ? resolve(options.rootDir, declaredDirectory)
    : null;
  const directoryPresent = repositoryDirectory
    ? await pathExists(repositoryDirectory)
    : false;
  const errors = [];
  const warnings = [];

  const sourceKind =
    typeof component.source?.kind === 'string'
      ? component.source.kind
      : (await pathExists(join(repositoryDirectory ?? '', '.git')))
        ? 'git-checkout'
        : 'unknown';
  if (!repositoryDirectory || !directoryPresent) {
    errors.push(
      repositoryDirectory
        ? `Extracted source directory "${declaredDirectory}" is missing.`
        : 'Source directory is not declared.',
    );
  }

  let archive = null;
  let git = null;
  if (sourceKind === 'github-commit-archive') {
    archive = await inspectArchive(options.rootDir, component.source);
    if (archive.status !== 'passed') {
      errors.push(archive.error);
    } else {
      warnings.push(
        'Archive digest and package metadata were verified, but the extracted source tree was not compared byte-for-byte with the archive.',
      );
    }
  } else if (
    sourceKind === 'git-checkout' ||
    (await pathExists(join(repositoryDirectory ?? '', '.git')))
  ) {
    const gitMetadataPath = join(repositoryDirectory ?? '', '.git');
    if (!(await pathExists(gitMetadataPath))) {
      errors.push('Git checkout metadata (.git) is missing.');
    } else {
      git = await readGitMetadata(repositoryDirectory, options.commandRunner, options);
      errors.push(...git.errors);
      const expectedCommit =
        typeof component.commit === 'string' ? component.commit.toLowerCase() : null;
      const actualHead = git.head?.toLowerCase() ?? null;
      git.expectedCommit = expectedCommit;
      git.commitMatches = Boolean(expectedCommit && actualHead === expectedCommit);
      if (!git.commitMatches) {
        errors.push('Git HEAD does not match the source lock commit.');
      }
    }
  } else {
    errors.push(`Unsupported source kind "${sourceKind}".`);
  }

  let rootPackage = {
    path: null,
    status: 'blocked',
    version: null,
    error: 'Source directory is unavailable.',
  };
  let desktopPackage = null;
  let lockFiles = {
    status: 'not-verified',
    files: [],
    reason: 'Source directory is unavailable.',
  };
  if (directoryPresent) {
    rootPackage = await inspectPackage(repositoryDirectory, 'package.json');
    if (rootPackage.error) {
      errors.push(rootPackage.error);
    }
    if (required?.hasDesktopPackage) {
      desktopPackage = await inspectPackage(repositoryDirectory, 'apps/desktop/package.json');
      if (desktopPackage.error) {
        errors.push(desktopPackage.error);
      }
    }
    lockFiles = await inspectLockFiles(repositoryDirectory);
    if (lockFiles.status === 'not-verified') {
      warnings.push(lockFiles.reason);
    }
  }

  const expectedVersion =
    typeof component.version === 'string' ? component.version : null;
  const rootVersionMatches =
    Boolean(expectedVersion && rootPackage.version === expectedVersion);
  const desktopVersionMatches =
    required?.hasDesktopPackage && expectedVersion
      ? desktopPackage?.version === expectedVersion
      : true;
  if (directoryPresent && !rootVersionMatches) {
    errors.push(
      `Root package version ${rootPackage.version ?? '<missing>'} does not match source lock version ${expectedVersion ?? '<missing>'}.`,
    );
  }
  if (directoryPresent && !desktopVersionMatches) {
    errors.push(
      `apps/desktop package version ${desktopPackage?.version ?? '<missing>'} does not match source lock version ${expectedVersion ?? '<missing>'}.`,
    );
  }

  if (!required) {
    warnings.push('Component is not one of the three required P0 source components.');
  }

  return {
    id: component.id,
    repository:
      typeof component.repository === 'string'
        ? sanitizeOriginUrl(component.repository)
        : required?.repository ?? null,
    expectedCommit: typeof component.commit === 'string' ? component.commit : null,
    expectedVersion,
    sourceKind,
    extractedSourceIntegrity:
      sourceKind === 'github-commit-archive' ? 'not-verified' : null,
    directory: {
      declared: declaredDirectory,
      present: directoryPresent,
    },
    archive,
    git,
    package: {
      root: rootPackage,
      desktop: desktopPackage,
      rootMatchesSourceLock: rootVersionMatches,
      desktopMatchesSourceLock: desktopVersionMatches,
    },
    lockFiles,
    status:
      errors.length > 0 ? 'blocked' : warnings.length > 0 ? 'not-verified' : 'passed',
    errors: errors.filter(Boolean),
    warnings,
  };
}

function summarizeComponents(components) {
  const summary = { passed: 0, blocked: 0, notVerified: 0 };
  for (const component of components) {
    if (component.status === 'passed') {
      summary.passed += 1;
    } else if (component.status === 'blocked') {
      summary.blocked += 1;
    } else {
      summary.notVerified += 1;
    }
  }
  return summary;
}

export async function collectBaseline(options = {}) {
  const rootDir = resolve(options.rootDir ?? DEFAULT_PROJECT_ROOT);
  const commandRunner = options.commandRunner ?? runLocalCommand;
  const now = options.now ?? new Date();
  const sourceLock = await loadSourceLock(rootDir);
  const lockValidationErrors = sourceLock.valid
    ? validateLockComponents(sourceLock)
    : [{ id: null, message: sourceLock.error }];
  const lockComponents =
    sourceLock.components.length > 0
      ? sourceLock.components
      : REQUIRED_COMPONENTS.map(makeDefaultComponent);
  const seenIds = new Set();
  const components = [];

  for (const component of lockComponents) {
    if (!component || typeof component.id !== 'string') {
      components.push({
        id: null,
        status: 'blocked',
        sourceKind: null,
        git: null,
        errors: ['Source lock contains an invalid component record.'],
        warnings: [],
      });
      continue;
    }
    if (seenIds.has(component.id)) {
      continue;
    }
    seenIds.add(component.id);
    components.push(
      await inspectComponent(component, sourceLock, {
        rootDir,
        commandRunner,
        platform: options.platform ?? process.platform,
        commandTimeoutMs: options.commandTimeoutMs,
      }),
    );
  }

  for (const required of REQUIRED_COMPONENTS) {
    if (seenIds.has(required.id)) {
      continue;
    }
    components.push(
      await inspectComponent(makeDefaultComponent(required), sourceLock, {
        rootDir,
        commandRunner,
        platform: options.platform ?? process.platform,
        commandTimeoutMs: options.commandTimeoutMs,
      }),
    );
  }

  for (const validationError of lockValidationErrors.filter(
    (entry) => entry?.message,
  )) {
    if (validationError.id) {
      const target = components.find(
        (component) => component.id === validationError.id,
      );
      if (target && !target.errors.includes(validationError.message)) {
        target.errors.push(validationError.message);
        target.status = 'blocked';
      }
    }
  }

  const summary = summarizeComponents(components);
  const hasBlocked =
    summary.blocked > 0 ||
    !sourceLock.valid ||
    lockValidationErrors.some((entry) => entry?.message);
  const hasNotVerified = summary.notVerified > 0;
  const report = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    status: hasBlocked ? 'blocked' : hasNotVerified ? 'not-verified' : 'passed',
    mode: 'local-read-only',
    guarantees: {
      networkUsed: false,
      userDataRead: false,
      gitRemoteQueried: false,
      packageScriptsExecuted: false,
      archiveDirtyStateInferred: false,
      extractedSourceTreeComparedToArchive: false,
    },
    extractedSourceIntegrity: {
      status: 'not-verified',
      method: 'not-performed',
      reason:
        'The baseline verifies archive SHA-256, extracted package versions, and dependency lock hashes. It does not compare the complete extracted source tree to ZIP bytes.',
    },
    sourceLock: {
      path: sourceLock.path,
      present: sourceLock.present,
      valid: sourceLock.valid,
      schemaVersion: sourceLock.schemaVersion,
      sha256: sourceLock.sha256,
      error: sourceLock.error,
      validationErrors: lockValidationErrors
        .filter((entry) => entry?.message)
        .map((entry) => entry.message),
    },
    components,
    summary,
  };
  return report;
}

function parseCliArguments(argv) {
  const result = { rootDir: DEFAULT_PROJECT_ROOT, output: null };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--root') {
      index += 1;
      if (!argv[index]) {
        throw new Error('--root requires a path.');
      }
      result.rootDir = resolve(argv[index]);
      continue;
    }
    if (argument === '--output') {
      index += 1;
      if (!argv[index]) {
        throw new Error('--output requires a path.');
      }
      result.output = argv[index];
      continue;
    }
    if (argument === '--help') {
      result.help = true;
      continue;
    }
    throw new Error(`Unknown argument "${argument}".`);
  }
  return result;
}

function usage() {
  return [
    'Usage: node packaging/record-baseline.mjs [--output reports/baseline.json] [--root <project-root>]',
    'The report is printed as JSON. --output also writes the same JSON to a file.',
  ].join('\n');
}

async function writeReport(outputPath, content) {
  const absolutePath = isAbsolute(outputPath)
    ? outputPath
    : resolve(process.cwd(), outputPath);
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, content, 'utf8');
  return absolutePath;
}

export async function main(argv = process.argv.slice(2), options = {}) {
  const parsed = parseCliArguments(argv);
  if (parsed.help) {
    return { report: null, outputPath: null, exitCode: 0, text: usage() };
  }
  const report = await collectBaseline({
    ...options,
    rootDir: options.rootDir ?? parsed.rootDir,
  });
  const content = `${JSON.stringify(report, null, 2)}\n`;
  const outputPath = parsed.output ? await writeReport(parsed.output, content) : null;
  return {
    report,
    outputPath,
    exitCode: report.status === 'blocked' ? 2 : 0,
    text: content,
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
      process.stderr.write(`record-baseline: ${error.message}\n${usage()}\n`);
      process.exitCode = 1;
    });
}
