import { isAbsolute, relative, resolve } from 'node:path';

export class SeedSafetyError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'SeedSafetyError';
    this.code = code;
    this.details = details;
  }
}

export const USER_OWNED_DIRECTORIES = Object.freeze([
  Object.freeze({ path: 'config', base: 'ROOST_HOME' }),
  Object.freeze({ path: 'data', base: 'ROOST_HOME' }),
  Object.freeze({ path: 'logs', base: 'ROOST_HOME' }),
  Object.freeze({ path: 'plugins', base: 'ROOST_ROOT' }),
]);

export const MANAGED_EXACT_FILES = Object.freeze([
  'LICENSE',
  'package.json',
]);

export const MANAGED_DIRECTORY_RULES = Object.freeze([
  Object.freeze({
    path: 'src',
    extensions: Object.freeze(['.js', '.json', '.mjs']),
  }),
  Object.freeze({
    path: 'web',
    extensions: Object.freeze([
      '.css',
      '.gif',
      '.html',
      '.ico',
      '.jpeg',
      '.jpg',
      '.js',
      '.json',
      '.mjs',
      '.png',
      '.svg',
      '.ttf',
      '.webp',
      '.woff',
      '.woff2',
    ]),
  }),
  Object.freeze({
    path: 'sdk',
    extensions: Object.freeze(['.cjs', '.js', '.json', '.mjs', '.py']),
  }),
  Object.freeze({
    path: 'types',
    extensions: Object.freeze(['.d.ts', '.ts']),
  }),
]);

export const CONFIRMED_FRAMEWORK_PLUGINS = Object.freeze([]);

const EXCLUDED_DIRECTORIES = new Set([
  '.cache',
  '.git',
  '.hg',
  '.pnpm-store',
  '.svn',
  '.venv',
  '__pycache__',
  'cache',
  'caches',
  'coverage',
  'fixtures',
  'node_modules',
  'test',
  'tests',
  'venv',
]);

const SENSITIVE_FILE_NAMES = new Set([
  '.env',
  '.npmrc',
  '.pypirc',
  '.yarnrc',
  'credentials',
  'credentials.json',
  'id_dsa',
  'id_ed25519',
  'id_rsa',
  'secrets',
  'secrets.json',
]);

const SENSITIVE_EXTENSIONS = [
  '.key',
  '.p12',
  '.pem',
  '.pfx',
];

function lower(value) {
  return value.toLowerCase();
}

export function normalizeRelativeSeedPath(value) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new SeedSafetyError(
      'PATH_ESCAPE',
      'A managed path must be a non-empty relative path.',
    );
  }
  if (value.includes('\0')) {
    throw new SeedSafetyError(
      'PATH_ESCAPE',
      'A managed path must not contain a NUL byte.',
    );
  }

  const normalized = value.replaceAll('\\', '/');
  if (
    normalized.startsWith('/') ||
    /^[A-Za-z]:/.test(normalized)
  ) {
    throw new SeedSafetyError(
      'PATH_ESCAPE',
      `Managed path "${value}" must be relative.`,
    );
  }

  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new SeedSafetyError(
      'PATH_ESCAPE',
      `Managed path "${value}" contains an unsafe segment.`,
    );
  }
  return segments.join('/');
}

export function resolveContainedPath(root, value, label = 'path') {
  const safePath = normalizeRelativeSeedPath(value);
  const rootPath = resolve(root);
  const target = resolve(rootPath, ...safePath.split('/'));
  const fromRoot = relative(rootPath, target);
  if (
    !fromRoot ||
    fromRoot === '..' ||
    fromRoot.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) ||
    isAbsolute(fromRoot)
  ) {
    throw new SeedSafetyError(
      'PATH_ESCAPE',
      `${label} "${value}" resolves outside its root.`,
    );
  }
  return target;
}

export function pathsOverlap(left, right) {
  const leftPath = resolve(left);
  const rightPath = resolve(right);
  const leftToRight = relative(leftPath, rightPath);
  const rightToLeft = relative(rightPath, leftPath);
  return (
    leftToRight === '' ||
    (!leftToRight.startsWith('..') && !isAbsolute(leftToRight)) ||
    (!rightToLeft.startsWith('..') && !isAbsolute(rightToLeft))
  );
}

export function shouldExcludeManagedPath(value) {
  const safePath = normalizeRelativeSeedPath(value);
  const segments = safePath.split('/');
  const fileName = lower(segments.at(-1));

  if (
    segments
      .slice(0, -1)
      .some((segment) => {
        const normalized = lower(segment);
        return normalized.startsWith('.') || EXCLUDED_DIRECTORIES.has(normalized);
      })
  ) {
    return true;
  }

  if (
    fileName.startsWith('.') ||
    SENSITIVE_FILE_NAMES.has(fileName) ||
    SENSITIVE_EXTENSIONS.some((extension) => fileName.endsWith(extension))
  ) {
    return true;
  }
  return false;
}

export function managedRuleFor(value) {
  const safePath = normalizeRelativeSeedPath(value);
  if (MANAGED_EXACT_FILES.includes(safePath)) {
    return { kind: 'exact', path: safePath };
  }

  const firstSegment = safePath.split('/')[0];
  const rule = MANAGED_DIRECTORY_RULES.find(
    (candidate) => candidate.path === firstSegment,
  );
  if (
    rule &&
    rule.extensions.some((extension) => lower(safePath).endsWith(extension))
  ) {
    return { kind: 'directory', path: rule.path };
  }
  return null;
}

export function managedDirectoriesForFiles(files) {
  const directories = new Set();
  for (const file of files) {
    const segments = file.path.split('/').slice(0, -1);
    for (let index = 1; index <= segments.length; index += 1) {
      directories.add(segments.slice(0, index).join('/'));
    }
  }
  return [...directories].sort();
}
