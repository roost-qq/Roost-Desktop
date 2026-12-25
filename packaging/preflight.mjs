import { execFile, spawn } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const moduleDirectory = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROJECT_ROOT = resolve(moduleDirectory, '..');
export const SUPPORTED_VERSION_RANGE_SYNTAX =
  'semver clauses separated by ||; comparators <, <=, >, >=, =; ^ and ~; full or partial versions; and * wildcards';

const REQUIRED_COMPONENTS = [
  {
    id: 'deepseek-harness',
    repository: 'deepseek-ai/deepseek-harness',
    relativeDirectory: 'upstream/deepseek-harness',
    desktopRelativeDirectory: 'apps/desktop',
  },
  {
    id: 'dsh-roost',
    repository: 'roost-qq/dsh-roost',
    relativeDirectory: 'upstream/dsh-roost',
  },
  {
    id: 'qq-bot-roost',
    repository: 'roost-qq/qq-bot-roost',
    relativeDirectory: 'upstream/qq-bot-roost',
  },
];

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

async function pathExists(target) {
  try {
    await access(target, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function readJson(target) {
  const text = await readFile(target, 'utf8');
  return JSON.parse(text);
}

function normalizeRelativePath(value) {
  return value.replaceAll('\\', '/');
}

function sanitizeDisplayUrl(value) {
  if (typeof value !== 'string' || value === '') {
    return null;
  }
  try {
    const parsed = new URL(value);
    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return value.includes('@') || /[?#]/.test(value)
      ? '<redacted-url>'
      : value;
  }
}

function parseFullVersion(value) {
  const match = String(value)
    .trim()
    .match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) {
    return null;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function compareVersions(left, right) {
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) {
      return left[key] < right[key] ? -1 : 1;
    }
  }

  if (left.prerelease.length === 0 && right.prerelease.length === 0) {
    return 0;
  }
  if (left.prerelease.length === 0) {
    return 1;
  }
  if (right.prerelease.length === 0) {
    return -1;
  }

  const count = Math.max(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < count; index += 1) {
    const leftPart = left.prerelease[index];
    const rightPart = right.prerelease[index];
    if (leftPart === undefined) {
      return -1;
    }
    if (rightPart === undefined) {
      return 1;
    }
    if (leftPart === rightPart) {
      continue;
    }
    const leftNumeric = /^\d+$/.test(leftPart);
    const rightNumeric = /^\d+$/.test(rightPart);
    if (leftNumeric && rightNumeric) {
      return Number(leftPart) < Number(rightPart) ? -1 : 1;
    }
    if (leftNumeric !== rightNumeric) {
      return leftNumeric ? -1 : 1;
    }
    return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

function makeVersion(major, minor = 0, patch = 0, prerelease = []) {
  return { major, minor, patch, prerelease };
}

function parsePartialVersion(value) {
  const text = value.trim();
  const wildcardMatch = text.match(
    /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?$/,
  );
  if (!wildcardMatch) {
    return null;
  }

  const rawParts = wildcardMatch.slice(1, 4);
  const parts = [];
  let wildcardSeen = false;
  for (const rawPart of rawParts) {
    if (rawPart === undefined) {
      break;
    }
    const wildcard = rawPart === '*' || rawPart.toLowerCase() === 'x';
    if (wildcard) {
      wildcardSeen = true;
      parts.push(null);
      continue;
    }
    if (wildcardSeen) {
      return null;
    }
    parts.push(Number(rawPart));
  }

  if (parts.length === 0 || parts[0] === null) {
    return { any: true, specifiedParts: 0, prerelease: [] };
  }
  if (wildcardMatch[4] && parts.some((part) => part === null)) {
    return null;
  }

  return {
    any: false,
    major: parts[0],
    minor: parts[1] ?? 0,
    patch: parts[2] ?? 0,
    specifiedParts: parts.filter((part) => part !== null).length,
    prerelease: wildcardMatch[4] ? wildcardMatch[4].split('.') : [],
  };
}

function nextPartialVersion(partial) {
  if (partial.specifiedParts <= 1) {
    return makeVersion(partial.major + 1, 0, 0);
  }
  if (partial.specifiedParts === 2) {
    return makeVersion(partial.major, partial.minor + 1, 0);
  }
  return makeVersion(partial.major, partial.minor, partial.patch + 1);
}

function tokenSatisfied(actual, rawToken) {
  if (/^[xX*]$/.test(rawToken)) {
    return { status: 'supported', satisfied: true };
  }

  const tokenMatch = rawToken.match(/^(<=|>=|<|>|=|\^|~)?(.+)$/);
  if (!tokenMatch) {
    return {
      status: 'unknown',
      reason: `Unsupported version token "${rawToken}".`,
    };
  }

  const operator = tokenMatch[1] ?? '';
  const partial = parsePartialVersion(tokenMatch[2]);
  if (!partial) {
    return {
      status: 'unknown',
      reason: `Unsupported version token "${rawToken}".`,
    };
  }
  if (partial.any) {
    return { status: 'supported', satisfied: true };
  }

  const floor = makeVersion(
    partial.major,
    partial.minor,
    partial.patch,
    partial.prerelease,
  );

  if (operator === '^') {
    if (partial.specifiedParts !== 3) {
      return {
        status: 'unknown',
        reason: `Caret ranges require a full three-part version: "${rawToken}".`,
      };
    }
    let upper;
    if (partial.major > 0) {
      upper = makeVersion(partial.major + 1, 0, 0);
    } else if (partial.minor > 0) {
      upper = makeVersion(0, partial.minor + 1, 0);
    } else {
      upper = makeVersion(0, 0, partial.patch + 1);
    }
    return {
      status: 'supported',
      satisfied:
        compareVersions(actual, floor) >= 0 && compareVersions(actual, upper) < 0,
    };
  }

  if (operator === '~') {
    if (partial.specifiedParts < 2) {
      return {
        status: 'unknown',
        reason: `Tilde ranges require a major and minor version: "${rawToken}".`,
      };
    }
    const upper = makeVersion(partial.major, partial.minor + 1, 0);
    return {
      status: 'supported',
      satisfied:
        compareVersions(actual, floor) >= 0 && compareVersions(actual, upper) < 0,
    };
  }

  if (operator === '' || operator === '=') {
    if (partial.specifiedParts === 3) {
      return {
        status: 'supported',
        satisfied: compareVersions(actual, floor) === 0,
      };
    }
    const upper = nextPartialVersion(partial);
    return {
      status: 'supported',
      satisfied:
        compareVersions(actual, floor) >= 0 && compareVersions(actual, upper) < 0,
    };
  }

  if (operator === '>=') {
    return {
      status: 'supported',
      satisfied: compareVersions(actual, floor) >= 0,
    };
  }
  if (operator === '>') {
    if (partial.specifiedParts < 3) {
      return {
        status: 'supported',
        satisfied: compareVersions(actual, nextPartialVersion(partial)) >= 0,
      };
    }
    return {
      status: 'supported',
      satisfied: compareVersions(actual, floor) > 0,
    };
  }
  if (operator === '<') {
    return {
      status: 'supported',
      satisfied: compareVersions(actual, floor) < 0,
    };
  }
  if (operator === '<=') {
    if (partial.specifiedParts < 3) {
      return {
        status: 'supported',
        satisfied: compareVersions(actual, nextPartialVersion(partial)) < 0,
      };
    }
    return {
      status: 'supported',
      satisfied: compareVersions(actual, floor) <= 0,
    };
  }

  return {
    status: 'unknown',
    reason: `Unsupported version operator "${operator}".`,
  };
}

export function evaluateVersionRange(version, range) {
  const actual = parseFullVersion(version);
  if (!actual) {
    return {
      status: 'unknown',
      reason: `Cannot compare invalid concrete version "${version}".`,
    };
  }
  if (typeof range !== 'string' || range.trim() === '') {
    return { status: 'unknown', reason: 'Version range is missing.' };
  }
  if (range.includes(',') || /\s-\s/.test(range)) {
    return {
      status: 'unknown',
      reason: `Unsupported version range syntax "${range}". Supported syntax: ${SUPPORTED_VERSION_RANGE_SYNTAX}.`,
    };
  }

  const normalizedRange = range.trim().replace(/(<=|>=|<|>|=|\^|~)\s+/g, '$1');
  const clauses = normalizedRange.split('||').map((clause) => clause.trim());
  if (clauses.some((clause) => clause === '')) {
    return {
      status: 'unknown',
      reason: `Malformed OR range "${range}".`,
    };
  }

  for (const clause of clauses) {
    const tokens = clause.split(/\s+/).filter(Boolean);
    let clauseSatisfied = true;
    for (const token of tokens) {
      const result = tokenSatisfied(actual, token);
      if (result.status !== 'supported') {
        return result;
      }
      if (!result.satisfied) {
        clauseSatisfied = false;
        break;
      }
    }
    if (clauseSatisfied) {
      return { status: 'supported', satisfied: true };
    }
  }

  return { status: 'supported', satisfied: false };
}

export function parsePackageManagerDeclaration(value) {
  if (typeof value !== 'string') {
    return { status: 'unknown', reason: 'packageManager declaration is missing.' };
  }
  const match = value.trim().match(/^([A-Za-z0-9._-]+)@([^+\s]+)(?:\+([A-Za-z0-9._-]+))?$/);
  if (!match) {
    return {
      status: 'unknown',
      reason: `Unsupported packageManager syntax "${value}".`,
    };
  }
  const version = parseFullVersion(match[2]);
  if (!version) {
    return {
      status: 'unknown',
      reason: `packageManager version must be an exact three-part version: "${value}".`,
    };
  }
  return {
    status: 'supported',
    name: match[1],
    version: match[2],
    hash: match[3] ?? null,
  };
}

function collectOutput(stream, state) {
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    state.bytes += Buffer.byteLength(chunk);
    if (state.bytes <= state.limit) {
      state.text += chunk;
    } else if (!state.truncated) {
      state.truncated = true;
      state.text += chunk.slice(0, Math.max(0, state.limit - (state.bytes - chunk.length)));
    }
  });
}

export async function runLocalCommand(command, args, options = {}) {
  if (typeof command !== 'string' || !Array.isArray(args)) {
    throw new TypeError('Command must be a string and arguments must be an array.');
  }
  if (args.some((argument) => typeof argument !== 'string')) {
    throw new TypeError('Every command argument must be a string.');
  }

  const platform = options.platform ?? process.platform;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxOutputBytes = options.maxOutputBytes ?? 64 * 1024;
  const useCommandShell = platform === 'win32' && /\.(?:cmd|bat)$/i.test(command);
  const executable =
    useCommandShell && options.commandShell
      ? options.commandShell
      : useCommandShell
        ? process.env.ComSpec || 'cmd.exe'
        : command;
  const executableArgs = useCommandShell
    ? ['/d', '/s', '/c', command, ...args]
    : args;

  return new Promise((resolvePromise) => {
    const stdoutState = { text: '', bytes: 0, limit: maxOutputBytes, truncated: false };
    const stderrState = { text: '', bytes: 0, limit: maxOutputBytes, truncated: false };
    let settled = false;
    let timedOut = false;
    const child = spawn(executable, executableArgs, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      resolvePromise({
        command,
        args,
        stdout: stdoutState.text.trim(),
        stderr: stderrState.text.trim(),
        stdoutTruncated: stdoutState.truncated,
        stderrTruncated: stderrState.truncated,
        ...result,
      });
    };

    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    timeout.unref?.();

    collectOutput(child.stdout, stdoutState);
    collectOutput(child.stderr, stderrState);
    child.on('error', (error) => {
      finish({
        status: 'unavailable',
        exitCode: null,
        signal: null,
        timedOut,
        error: error.message,
      });
    });
    child.on('close', (exitCode, signal) => {
      finish({
        status: exitCode === 0 && !timedOut ? 'passed' : 'failed',
        exitCode,
        signal,
        timedOut,
        error: timedOut ? `Command timed out after ${timeoutMs} ms.` : null,
      });
    });
  });
}

export async function runLocalExecFile(file, args, options = {}) {
  if (typeof file !== 'string' || !Array.isArray(args)) {
    throw new TypeError('Executable must be a string and arguments must be an array.');
  }
  if (args.some((argument) => typeof argument !== 'string')) {
    throw new TypeError('Every executable argument must be a string.');
  }

  return new Promise((resolvePromise) => {
    execFile(
      file,
      args,
      {
        cwd: options.cwd,
        env: options.env ?? process.env,
        encoding: 'utf8',
        maxBuffer: options.maxBuffer ?? 256 * 1024,
        shell: false,
        timeout: options.timeoutMs ?? 10_000,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const timedOut = error?.killed === true || error?.code === 'ETIMEDOUT';
        resolvePromise({
          file,
          args,
          status:
            !error && String(stdout).trim() !== '' ? 'passed' : error ? 'failed' : 'empty',
          exitCode: typeof error?.code === 'number' ? error.code : error ? null : 0,
          signal: error?.signal ?? null,
          stdout: String(stdout ?? '').trim(),
          stderr: String(stderr ?? '').trim(),
          timedOut,
          error: error
            ? timedOut
              ? `Executable timed out after ${options.timeoutMs ?? 10_000} ms.`
              : error.message
            : null,
        });
      },
    );
  });
}

async function probeFirstCommand(commandRunner, candidates, args, options) {
  const attempts = [];
  for (const command of candidates) {
    const result = await commandRunner(command, args, options);
    attempts.push({
      command,
      args,
      status: result.status,
      exitCode: result.exitCode,
      error: result.error,
    });
    if (result.status === 'passed') {
      return { ...result, attempts, command };
    }
  }
  return {
    status: 'failed',
    attempts,
    stdout: '',
    stderr: '',
    exitCode: null,
    error: 'No candidate command succeeded.',
  };
}

function toolChainFromProbe(probe, parser) {
  if (probe.status !== 'passed') {
    return {
      status: 'blocked',
      available: false,
      version: null,
      rawVersion: null,
      command: probe.command ?? null,
      attempts: probe.attempts ?? [],
      reason: probe.error ?? 'Command is unavailable.',
    };
  }
  const rawVersion = probe.stdout || probe.stderr;
  const version = parser(rawVersion);
  return {
    status: version ? 'passed' : 'blocked',
    available: true,
    version,
    rawVersion,
    command: probe.command,
    attempts: probe.attempts ?? [],
    reason: version ? null : `Could not parse a version from "${rawVersion}".`,
  };
}

function parseNodeVersion(output) {
  const match = String(output).match(/v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
  return match ? match[1] : null;
}

function parsePnpmVersion(output) {
  const match = String(output).match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
  return match ? match[1] : null;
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
      components: [],
      error: 'Source lock is missing; commit archive metadata cannot be verified.',
    };
  }

  try {
    const document = await readJson(absolutePath);
    if (document?.schemaVersion !== 1 || !Array.isArray(document?.components)) {
      return {
        path: relativePath,
        present: true,
        valid: false,
        schemaVersion: document?.schemaVersion ?? null,
        components: [],
        error: 'Source lock must use schemaVersion 1 and contain a components array.',
      };
    }
    return {
      path: relativePath,
      present: true,
      valid: true,
      schemaVersion: document.schemaVersion,
      components: document.components,
      error: null,
    };
  } catch (error) {
    return {
      path: relativePath,
      present: true,
      valid: false,
      schemaVersion: null,
      components: [],
      error: `Cannot read source lock: ${error.message}`,
    };
  }
}

async function inspectSource(rootDir, repoDirectory, component, sourceLock) {
  const gitMetadataPath = join(repoDirectory, '.git');
  const lockComponent = sourceLock.components.find(
    (candidate) => candidate?.id === component.id,
  );
  if (!sourceLock.valid || !lockComponent) {
    if (await pathExists(gitMetadataPath)) {
      return {
        status: 'passed',
        sourceKind: 'git',
        expectedCommit: null,
        gitMetadataPresent: true,
        archive: null,
        reason: 'Git metadata is present but source-lock commit verification is unavailable.',
      };
    }
    return {
      status: 'blocked',
      sourceKind: sourceLock.present ? 'undeclared' : 'missing-source-lock',
      expectedCommit: null,
      gitMetadataPresent: false,
      archive: null,
      reason: sourceLock.error ?? `Source lock has no component "${component.id}".`,
    };
  }

  const source = lockComponent.source;
  if (source?.kind === 'git-checkout') {
    const gitMetadataPresent = await pathExists(gitMetadataPath);
    return {
      status: gitMetadataPresent ? 'passed' : 'blocked',
      sourceKind: source.kind,
      expectedCommit: lockComponent.commit ?? null,
      gitMetadataPresent,
      archive: null,
      reason: gitMetadataPresent
        ? 'Git checkout metadata is present; commit equality is recorded by baseline.'
        : 'Source lock declares a Git checkout but .git metadata is missing.',
    };
  }

  if (
    source?.kind !== 'github-commit-archive' ||
    typeof source.archive !== 'string' ||
    typeof source.directory !== 'string' ||
    typeof lockComponent.commit !== 'string'
  ) {
    return {
      status: 'blocked',
      sourceKind: source?.kind ?? 'unknown',
      expectedCommit: lockComponent.commit ?? null,
      gitMetadataPresent: false,
      archive: null,
      reason: 'Source lock component lacks a valid github-commit-archive declaration.',
    };
  }

  const archivePath = resolve(rootDir, source.archive);
  const archivePresent = await pathExists(archivePath);
  const directoryMatchesLock =
    normalizeRelativePath(source.directory) === component.relativeDirectory;
  return {
    status: archivePresent && directoryMatchesLock ? 'passed' : 'blocked',
    sourceKind: source.kind,
    expectedCommit: lockComponent.commit,
    gitMetadataPresent: false,
    archive: {
      declaredPath: normalizeRelativePath(source.archive),
      present: archivePresent,
      directory: normalizeRelativePath(source.directory),
      directoryMatchesExpected: directoryMatchesLock,
    },
    reason:
      archivePresent && directoryMatchesLock
        ? null
        : archivePresent
          ? `Source directory "${source.directory}" does not match "${component.relativeDirectory}".`
          : `Commit archive "${source.archive}" is missing.`,
  };
}

async function inspectPackageMetadata(path, relativePath) {
  if (!(await pathExists(path))) {
    return {
      path: normalizeRelativePath(relativePath),
      present: false,
      valid: false,
      name: null,
      version: null,
      nodeEngine: null,
      packageManager: null,
      error: `${normalizeRelativePath(relativePath)} is missing.`,
    };
  }
  try {
    const document = await readJson(path);
    return {
      path: normalizeRelativePath(relativePath),
      present: true,
      valid: true,
      name: typeof document.name === 'string' ? document.name : null,
      version: typeof document.version === 'string' ? document.version : null,
      nodeEngine:
        typeof document.engines?.node === 'string' ? document.engines.node : null,
      packageManager:
        typeof document.packageManager === 'string' ? document.packageManager : null,
      error: null,
    };
  } catch (error) {
    return {
      path: normalizeRelativePath(relativePath),
      present: true,
      valid: false,
      name: null,
      version: null,
      nodeEngine: null,
      packageManager: null,
      error: `${normalizeRelativePath(relativePath)} is not valid JSON: ${error.message}`,
    };
  }
}

function makeCheck(id, category, status, message, details = {}) {
  return { id, category, status, message, ...details };
}

function summarizeChecks(checks) {
  const result = { passed: 0, blocked: 0, notVerified: 0 };
  for (const check of checks) {
    if (check.status === 'passed') {
      result.passed += 1;
    } else if (check.status === 'blocked') {
      result.blocked += 1;
    } else if (check.status === 'not-verified') {
      result.notVerified += 1;
    }
  }
  return result;
}

async function inspectRepositories(rootDir, sourceLock) {
  const repositories = [];
  for (const component of REQUIRED_COMPONENTS) {
    const pinned = sourceLock.components.find((entry) => entry?.id === component.id);
    const extractedDirectory =
      typeof pinned?.source?.directory === 'string'
        ? normalizeRelativePath(pinned.source.directory)
        : component.relativeDirectory;
    const repositoryDirectory = resolve(rootDir, extractedDirectory);
    const packageMetadata = await inspectPackageMetadata(
      join(repositoryDirectory, 'package.json'),
      `${extractedDirectory}/package.json`,
    );
    const source = await inspectSource(rootDir, repositoryDirectory, component, sourceLock);
    const desktopPackage =
      component.id === 'deepseek-harness'
        ? await inspectPackageMetadata(
            join(repositoryDirectory, 'apps', 'desktop', 'package.json'),
            `${extractedDirectory}/apps/desktop/package.json`,
          )
        : null;
    const packageMatchesLock =
      !pinned?.version ||
      (packageMetadata.version && pinned.version === packageMetadata.version);
    const desktopMatchesLock =
      !desktopPackage ||
      !pinned?.version ||
      (desktopPackage.version && desktopPackage.version === pinned.version);
    const status =
      source.status === 'passed' &&
      packageMetadata.status !== 'blocked' &&
      packageMetadata.valid &&
      packageMatchesLock &&
      (!desktopPackage || (desktopPackage.valid && desktopMatchesLock))
        ? 'passed'
        : 'blocked';

    repositories.push({
      id: component.id,
      repository:
        typeof pinned?.repository === 'string'
          ? sanitizeDisplayUrl(pinned.repository)
          : component.repository,
      declaredDirectory: component.relativeDirectory,
      directory: extractedDirectory,
      expectedCommit: pinned?.commit ?? null,
      expectedVersion: pinned?.version ?? null,
      sourceKind: source.sourceKind,
      source,
      package: packageMetadata,
      desktopPackage,
      packageMatchesLock,
      desktopPackageMatchesLock: desktopMatchesLock,
      status,
    });
  }
  return repositories;
}

export async function runPreflight(options = {}) {
  const rootDir = resolve(options.rootDir ?? DEFAULT_PROJECT_ROOT);
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const osRelease = options.osRelease ?? null;
  const executingNode = options.executingNode ?? process.version;
  const commandRunner = options.commandRunner ?? runLocalCommand;
  const execFileRunner = options.execFileRunner ?? runLocalExecFile;
  const now = options.now ?? new Date();
  const commandOptions = {
    cwd: rootDir,
    env: options.env ?? process.env,
    platform,
    timeoutMs: options.commandTimeoutMs ?? 10_000,
  };

  const sourceLock = await loadSourceLock(rootDir);
  const repositories = await inspectRepositories(rootDir, sourceLock);
  const checks = [];

  checks.push(
    makeCheck(
      'platform.windows-x64',
      'prerequisite',
      platform === 'win32' && arch === 'x64' ? 'passed' : 'blocked',
      platform === 'win32' && arch === 'x64'
        ? 'Current host reports Windows x64.'
        : `Current host is ${platform}/${arch}; P0 targets Windows x64.`,
      { observed: { platform, arch, release: osRelease } },
    ),
  );

  checks.push(
    makeCheck(
      'source-lock',
      'source',
      sourceLock.valid ? 'passed' : 'blocked',
      sourceLock.error ?? 'Source lock is readable and uses schemaVersion 1.',
      {
        path: sourceLock.path,
        schemaVersion: sourceLock.schemaVersion,
      },
    ),
  );

  for (const repository of repositories) {
    checks.push(
      makeCheck(
        `source.${repository.id}`,
        'source',
        repository.source.status,
        repository.source.reason ??
          `${repository.id} is present as ${repository.sourceKind}`,
        {
          repository: repository.repository,
          directory: repository.directory,
          sourceKind: repository.sourceKind,
          expectedCommit: repository.expectedCommit,
        },
      ),
    );

    checks.push(
      makeCheck(
        `package.${repository.id}`,
        'metadata',
        repository.package.valid ? 'passed' : 'blocked',
        repository.package.error ??
          `${repository.package.path} declares ${repository.package.name}@${repository.package.version}.`,
        {
          path: repository.package.path,
          name: repository.package.name,
          version: repository.package.version,
        },
      ),
    );

    if (repository.desktopPackage) {
      checks.push(
        makeCheck(
          'package.deepseek-harness.desktop',
          'metadata',
          repository.desktopPackage.valid ? 'passed' : 'blocked',
          repository.desktopPackage.error ??
            `${repository.desktopPackage.path} declares ${repository.desktopPackage.name}@${repository.desktopPackage.version}.`,
          {
            path: repository.desktopPackage.path,
            name: repository.desktopPackage.name,
            version: repository.desktopPackage.version,
          },
        ),
      );
    }

    if (repository.expectedVersion) {
      const versionMatches =
        repository.packageMatchesLock && repository.desktopPackageMatchesLock;
      checks.push(
        makeCheck(
          `metadata-version.${repository.id}`,
          'metadata',
          versionMatches ? 'passed' : 'blocked',
          versionMatches
            ? `Extracted package metadata matches source lock version ${repository.expectedVersion}.`
            : `Extracted package version does not match source lock version ${repository.expectedVersion}.`,
          {
            expectedVersion: repository.expectedVersion,
            actualVersion: repository.package.version,
            desktopActualVersion: repository.desktopPackage?.version ?? null,
          },
        ),
      );
    } else {
      checks.push(
        makeCheck(
          `metadata-version.${repository.id}`,
          'metadata',
          'blocked',
          `Source lock has no expected version for ${repository.id}.`,
        ),
      );
    }
  }

  const nodeProbe = await probeFirstCommand(commandRunner, ['node'], ['--version'], commandOptions);
  const nodeToolchain = toolChainFromProbe(nodeProbe, parseNodeVersion);
  checks.push(
    makeCheck(
      'tool.node.available',
      'toolchain',
      nodeToolchain.status,
      nodeToolchain.reason ?? `PATH Node is ${nodeToolchain.version}.`,
      {
        version: nodeToolchain.version,
        command: nodeToolchain.command,
        executingNode,
      },
    ),
  );

  const deepseekCheckout = repositories.find((entry) => entry.id === 'deepseek-harness');
  const rootNodeRange = deepseekCheckout?.package?.nodeEngine ?? null;
  if (!rootNodeRange) {
    checks.push(
      makeCheck(
        'tool.node.range',
        'toolchain',
        'blocked',
        'DeepSeek Harness root package does not declare engines.node.',
      ),
    );
  } else if (!nodeToolchain.version) {
    checks.push(
      makeCheck(
        'tool.node.range',
        'toolchain',
        'blocked',
        'Cannot compare Node because its PATH version is unavailable.',
        { range: rootNodeRange },
      ),
    );
  } else {
    const comparison = evaluateVersionRange(nodeToolchain.version, rootNodeRange);
    checks.push(
      makeCheck(
        'tool.node.range',
        'toolchain',
        comparison.status === 'supported' && comparison.satisfied ? 'passed' : 'blocked',
        comparison.status !== 'supported'
          ? `Node range is unknown (${comparison.reason})`
          : comparison.satisfied
            ? `PATH Node ${nodeToolchain.version} satisfies ${rootNodeRange}.`
            : `PATH Node ${nodeToolchain.version} does not satisfy ${rootNodeRange}.`,
        {
          version: nodeToolchain.version,
          range: rootNodeRange,
          evaluation: comparison.status,
          satisfies: comparison.status === 'supported' ? comparison.satisfied : null,
        },
      ),
    );
  }

  for (const repository of repositories) {
    const nodeRange = repository.package.nodeEngine;
    if (!nodeRange || repository.id === 'deepseek-harness') {
      continue;
    }
    const comparison = nodeToolchain.version
      ? evaluateVersionRange(nodeToolchain.version, nodeRange)
      : { status: 'unknown', reason: 'PATH Node version is unavailable.' };
    checks.push(
      makeCheck(
        `tool.node.range.${repository.id}`,
        'toolchain',
        comparison.status === 'supported' && comparison.satisfied ? 'passed' : 'blocked',
        comparison.status !== 'supported'
          ? `Node range for ${repository.id} is unknown (${comparison.reason})`
          : comparison.satisfied
            ? `PATH Node ${nodeToolchain.version} satisfies ${nodeRange}.`
            : `PATH Node ${nodeToolchain.version} does not satisfy ${nodeRange}.`,
        {
          version: nodeToolchain.version,
          range: nodeRange,
          evaluation: comparison.status,
          satisfies: comparison.status === 'supported' ? comparison.satisfied : null,
        },
      ),
    );
  }

  const packageManagerDeclaration = deepseekCheckout?.package?.packageManager ?? null;
  const packageManagerInfo = parsePackageManagerDeclaration(packageManagerDeclaration);
  const pnpmCandidates = platform === 'win32' ? ['pnpm.cmd', 'pnpm'] : ['pnpm'];
  const pnpmProbe = await probeFirstCommand(
    commandRunner,
    pnpmCandidates,
    ['--version'],
    commandOptions,
  );
  const pnpmToolchain = toolChainFromProbe(pnpmProbe, parsePnpmVersion);
  checks.push(
    makeCheck(
      'tool.pnpm.available',
      'toolchain',
      pnpmToolchain.status,
      pnpmToolchain.reason ?? `PATH pnpm is ${pnpmToolchain.version}.`,
      { version: pnpmToolchain.version, command: pnpmToolchain.command },
    ),
  );

  if (packageManagerInfo.status !== 'supported') {
    checks.push(
      makeCheck(
        'tool.pnpm.range',
        'toolchain',
        'blocked',
        `packageManager is unknown (${packageManagerInfo.reason})`,
        {
          declaration: packageManagerDeclaration,
          evaluation: 'unknown',
        },
      ),
    );
  } else if (!pnpmToolchain.version) {
    checks.push(
      makeCheck(
        'tool.pnpm.range',
        'toolchain',
        'blocked',
        `Cannot compare ${packageManagerInfo.name} because its PATH version is unavailable.`,
        {
          declaration: packageManagerDeclaration,
          expectedVersion: packageManagerInfo.version,
        },
      ),
    );
  } else {
    const matches =
      packageManagerInfo.name === 'pnpm' &&
      pnpmToolchain.version === packageManagerInfo.version;
    checks.push(
      makeCheck(
        'tool.pnpm.range',
        'toolchain',
        matches ? 'passed' : 'blocked',
        matches
          ? `PATH pnpm ${pnpmToolchain.version} matches ${packageManagerDeclaration}.`
          : `PATH pnpm ${pnpmToolchain.version} does not match ${packageManagerDeclaration}.`,
        {
          declaration: packageManagerDeclaration,
          expectedVersion: packageManagerInfo.version,
          actualVersion: pnpmToolchain.version,
          exactMatch: matches,
        },
      ),
    );
  }

  const gitProbe = await probeFirstCommand(commandRunner, ['git'], ['--version'], commandOptions);
  const gitToolchain = toolChainFromProbe(gitProbe, (output) => output || null);
  checks.push(
    makeCheck(
      'tool.git.available',
      'toolchain',
      gitToolchain.status,
      gitToolchain.reason ?? gitToolchain.rawVersion,
      { version: gitToolchain.rawVersion, command: gitToolchain.command },
    ),
  );

  const programFilesX86 =
    options.programFilesX86 ??
    options.env?.['ProgramFiles(x86)'] ??
    process.env['ProgramFiles(x86)'] ??
    'C:\\Program Files (x86)';
  const vswherePath = join(
    programFilesX86,
    'Microsoft Visual Studio',
    'Installer',
    'vswhere.exe',
  );
  const vswhereArguments = [
    '-latest',
    '-products',
    '*',
    '-requires',
    'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
    '-property',
    'installationPath',
  ];
  let windowsCxx;
  if (platform !== 'win32') {
    windowsCxx = {
      status: 'blocked',
      available: false,
      vswherePath,
      installationPath: null,
      reason: 'Windows C++ toolchain checks require Windows.',
    };
  } else if (!(await pathExists(vswherePath))) {
    windowsCxx = {
      status: 'blocked',
      available: false,
      vswherePath,
      installationPath: null,
      arguments: vswhereArguments,
      reason: 'vswhere.exe was not found at the standard Visual Studio Installer path.',
    };
  } else {
    let args = vswhereArguments;
    let result = await execFileRunner(vswherePath, args, commandOptions);
    // -prerelease also includes stable installations. Prefer stable even if Insiders is newer.
    if (result.exitCode === 0 && (result.status === 'empty' || result.status === 'passed') &&
        !result.stdout?.trim() && !result.error && !result.timedOut) {
      args = [...vswhereArguments, '-prerelease'];
      result = await execFileRunner(vswherePath, args, commandOptions);
    }
    const installationPath = result.status === 'passed' && result.stdout
      ? result.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? null
      : null;
    windowsCxx = {
      status: result.status === 'passed' && installationPath ? 'passed' : 'blocked',
      available: true,
      vswherePath,
      installationPath,
      arguments: args,
      exitCode: result.exitCode,
      reason:
        result.status === 'passed' && installationPath
          ? null
          : result.error ??
            'vswhere returned no Visual Studio installation with VC.Tools.x86.x64.',
    };
  }
  checks.push(
    makeCheck(
      'tool.windows-cxx',
      'toolchain',
      windowsCxx.status,
      windowsCxx.reason ??
        `Visual Studio C++ tools found at ${windowsCxx.installationPath}.`,
      {
        vswherePath: windowsCxx.vswherePath,
        installationPath: windowsCxx.installationPath,
        arguments: windowsCxx.arguments ?? vswhereArguments,
      },
    ),
  );

  const pwshProbe = await probeFirstCommand(
    commandRunner,
    platform === 'win32' ? ['pwsh.exe', 'pwsh'] : ['pwsh'],
    ['--version'],
    commandOptions,
  );
  const pwshToolchain = toolChainFromProbe(pwshProbe, (output) => output || null);
  checks.push(
    makeCheck(
      'tool.pwsh.available',
      'optional-tool',
      pwshToolchain.status === 'passed' ? 'passed' : 'not-verified',
      pwshToolchain.status === 'passed'
        ? `PowerShell 7 is available: ${pwshToolchain.rawVersion}.`
        : 'PowerShell 7 was not found; no P0 decision is inferred from this optional check.',
      { version: pwshToolchain.rawVersion, command: pwshToolchain.command },
    ),
  );

  const tarProbe = await probeFirstCommand(commandRunner, ['tar'], ['--version'], commandOptions);
  const tarToolchain = toolChainFromProbe(tarProbe, (output) => output || null);
  checks.push(
    makeCheck(
      'tool.tar.available',
      'optional-tool',
      tarToolchain.status === 'passed' ? 'passed' : 'not-verified',
      tarToolchain.status === 'passed'
        ? `tar is available: ${tarToolchain.rawVersion}.`
        : 'tar was not found; no P0 decision is inferred from this optional check.',
      { version: tarToolchain.rawVersion, command: tarToolchain.command },
    ),
  );

  checks.push(
    makeCheck(
      'evidence.desktop-build',
      'delivery-evidence',
      'not-verified',
      'This preflight does not build the Desktop application and cannot establish build success.',
    ),
  );
  checks.push(
    makeCheck(
      'evidence.qq-integration',
      'delivery-evidence',
      'not-verified',
      'This preflight does not connect QQ or run a message round trip.',
    ),
  );

  const summary = summarizeChecks(checks);
  const blocked = summary.blocked > 0;
  const report = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    status: blocked ? 'blocked' : 'not-verified',
    prerequisiteStatus: blocked ? 'blocked' : 'passed',
    scope:
      'Local P0 prerequisite checks only. Build artifacts, packaged runtime behavior, model calls, and QQ integration are outside this report.',
    guarantees: {
      networkUsed: false,
      packageScriptsExecuted: false,
      childProcessShell: false,
      childProcessWindowsHide: true,
    },
    supportedVersionRangeSyntax: SUPPORTED_VERSION_RANGE_SYNTAX,
    host: {
      platform,
      arch,
      release: osRelease,
      executingNode,
      pathNode: nodeToolchain.version,
    },
    toolchain: {
      node: nodeToolchain,
      pnpm: pnpmToolchain,
      git: gitToolchain,
      windowsCxx,
      pwsh: pwshToolchain,
      tar: tarToolchain,
    },
    sourceLock: {
      path: sourceLock.path,
      present: sourceLock.present,
      valid: sourceLock.valid,
      schemaVersion: sourceLock.schemaVersion,
      error: sourceLock.error,
    },
    repositories,
    checks,
    summary,
    deliveryEvidence: {
      desktopBuild: 'not-verified',
      qqIntegration: 'not-verified',
    },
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
    'Usage: node packaging/preflight.mjs [--output reports/preflight.json] [--root <project-root>]',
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
  const report = await runPreflight({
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
      process.stderr.write(`preflight: ${error.message}\n${usage()}\n`);
      process.exitCode = 1;
    });
}
