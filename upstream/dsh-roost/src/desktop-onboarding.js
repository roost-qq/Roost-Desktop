import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join } from 'node:path';

export const ONBOARDING_SCHEMA_VERSION = 1;
export const ONBOARDING_STEPS = Object.freeze([
  'environment',
  'model',
  'qq',
  'directLink',
  'permissions',
  'completion',
]);

const STEP_STATUS = new Set(['pending', 'saved', 'checked', 'passed', 'failed', 'skipped']);
const CHECK_STATUS = new Set(['pending', 'checked', 'passed', 'failed']);
const SHA256 = /^[0-9a-f]{64}$/i;
const FILE_NAME = join('desktop', 'phase2-onboarding.json');

/**
 * Versioned product onboarding metadata. The legacy `/setup/wizard` state is
 * owned elsewhere and is never read, migrated, or cleared here.
 *
 * Each step keeps the user's save result (`saved`, `savedAt`) apart from the
 * last target check (`check`). Flat `status`, `checkedAt`, and
 * `targetFingerprint` remain as schema-v1 compatibility projections.
 */
export function createDesktopOnboarding({
  dataDir,
  now = Date.now,
  fs = { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync },
} = {}) {
  if (!dataDir) throw new TypeError('desktop onboarding requires dataDir');
  const file = join(dataDir, FILE_NAME);

  function read() {
    const loaded = loadProgress(fs, file, now());
    return {
      onboarding: loaded.progress,
      revision: revisionOf(loaded.progress),
      ...(loaded.warning ? { warning: loaded.warning } : {}),
    };
  }

  function save(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return { status: 400, body: { ok: false, message: '向导进度必须是一个对象' } };
    }
    if (input.schemaVersion !== ONBOARDING_SCHEMA_VERSION) {
      return { status: 400, body: { ok: false, message: '不支持的向导进度版本' } };
    }
    if (
      !Object.prototype.hasOwnProperty.call(input, '__revision')
      || String(input.__revision ?? '') === ''
    ) {
      return { status: 400, body: { ok: false, message: '缺少 __revision' } };
    }

    const loaded = loadProgress(fs, file, now());
    const current = loaded.progress;
    const currentRevision = revisionOf(current);
    if (String(input.__revision) !== currentRevision) {
      return {
        status: 409,
        body: {
          ok: false,
          httpStatus: 409,
          message: '向导进度在别处更新过，请刷新后继续',
          onboarding: current,
          revision: currentRevision,
        },
      };
    }

    const next = sanitizeOnboarding(input, current, now());
    writeProgress(fs, file, next);
    return {
      status: 200,
      body: {
        ok: true,
        onboarding: next,
        revision: revisionOf(next),
        ...(loaded.warning ? { warning: loaded.warning } : {}),
      },
    };
  }

  return Object.freeze({ read, save, file });
}

/** Returns only versioned, non-sensitive progress fields. */
export function sanitizeOnboarding(input, previous = defaultOnboarding(), timestamp = Date.now()) {
  const source = plainObject(input) ? input : {};
  const old = plainObject(previous) ? previous : defaultOnboarding();
  const at = timestampNow(timestamp);
  const currentStep = normalizeCurrentStep(source.currentStep, old.currentStep);
  const sourceSteps = plainObject(source.steps) ? source.steps : {};
  const steps = {};

  for (const step of ONBOARDING_STEPS) {
    const previousStep = normalizeStoredStep(old.steps?.[step]);
    const next = plainObject(sourceSteps[step]) ? sourceSteps[step] : null;
    steps[step] = normalizeStep(next, previousStep, at);
  }

  const completed = typeof source.completed === 'boolean'
    ? source.completed
    : old.completed === true;
  const skipped = typeof source.skipped === 'boolean'
    ? source.skipped
    : old.skipped === true;
  const summaryTouched = completed !== (old.completed === true) || skipped !== (old.skipped === true);
  const checkedAt = timestampValue(
    source.checkedAt,
    summaryTouched && (completed || skipped) ? at : timestampValue(old.checkedAt, 0),
  );

  return {
    schemaVersion: ONBOARDING_SCHEMA_VERSION,
    currentStep,
    steps,
    completed,
    skipped,
    checkedAt,
  };
}

export function revisionOf(onboarding) {
  const canonical = JSON.stringify(canonicalize(onboarding));
  return createHash('sha256').update(canonical).digest('hex');
}

export function defaultOnboarding() {
  return {
    schemaVersion: ONBOARDING_SCHEMA_VERSION,
    currentStep: ONBOARDING_STEPS[0],
    steps: Object.fromEntries(ONBOARDING_STEPS.map((step) => [step, defaultStep()])),
    completed: false,
    skipped: false,
    checkedAt: 0,
  };
}

function normalizeStep(input, previous, at) {
  if (!input) return cloneStep(previous);

  const legacyStatus = STEP_STATUS.has(input.status) ? input.status : '';
  const save = plainObject(input.save) ? input.save : {};
  const check = plainObject(input.check) ? input.check : {};
  const hasUiCheck = typeof input.checked === 'boolean';
  const saved = typeof input.saved === 'boolean'
    ? input.saved
    : save.status === 'saved'
      || ['saved', 'passed', 'failed', 'checked'].includes(legacyStatus)
      || previous.saved;
  const skipped = input.skipped === true || legacyStatus === 'skipped';
  const savedAt = saved
    ? timestampValue(
      input.savedAt ?? save.savedAt,
      timestampValue(input.checkedAt, previous.savedAt || at),
    )
    : 0;

  let checkStatus = CHECK_STATUS.has(check.status)
    ? check.status
    : checkStatusFromFlat(input.status) || checkStatusFromFlat(legacyStatus) || previous.check.status;

  if (hasUiCheck) {
    if (input.checked) checkStatus = 'passed';
    else if (timestampValue(input.checkedAt, 0) > 0) checkStatus = 'failed';
    else checkStatus = 'pending';
  }

  const checkedAt = checkStatus === 'pending'
    ? 0
    : timestampValue(
      check.checkedAt ?? input.checkedAt,
      previous.check.checkedAt || timestampValue(input.savedAt, at),
    );
  const targetFingerprint = checkStatus === 'pending'
    ? ''
    : fingerprintValue(
      check.targetFingerprint
        ?? input.targetFingerprint
        ?? previous.check.targetFingerprint,
    );

  const normalized = {
    status: 'pending',
    saved: skipped ? false : saved,
    savedAt: skipped ? 0 : savedAt,
    skipped,
    checkedAt,
    targetFingerprint,
    check: {
      status: checkStatus,
      checkedAt,
      targetFingerprint,
    },
  };
  normalized.status = checkStatus !== 'pending'
    ? checkStatus
    : normalized.skipped
      ? 'skipped'
      : normalized.saved
        ? 'saved'
        : 'pending';
  return normalized;
}

function normalizeStoredStep(value) {
  const source = plainObject(value) ? value : {};
  const check = plainObject(source.check) ? source.check : {};
  const flatStatus = STEP_STATUS.has(source.status) ? source.status : 'pending';
  const checkStatus = CHECK_STATUS.has(check.status)
    ? check.status
    : checkStatusFromFlat(flatStatus) || 'pending';
  const checkedAt = checkStatus === 'pending'
    ? 0
    : timestampValue(check.checkedAt ?? source.checkedAt, 0);
  const targetFingerprint = checkStatus === 'pending'
    ? ''
    : fingerprintValue(check.targetFingerprint ?? source.targetFingerprint);
  const skipped = source.skipped === true || flatStatus === 'skipped';
  const saved = typeof source.saved === 'boolean'
    ? source.saved
    : ['saved', 'checked', 'passed', 'failed'].includes(flatStatus);
  return {
    status: checkStatus !== 'pending'
      ? checkStatus
      : skipped ? 'skipped' : saved ? 'saved' : 'pending',
    saved: skipped ? false : saved,
    savedAt: skipped ? 0 : timestampValue(source.savedAt, saved ? checkedAt : 0),
    skipped,
    checkedAt,
    targetFingerprint,
    check: { status: checkStatus, checkedAt, targetFingerprint },
  };
}

function loadProgress(fs, file, at) {
  if (!fs.existsSync(file)) return { progress: defaultOnboarding(), warning: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!plainObject(parsed)) throw new TypeError('向导进度不是对象');
    return {
      progress: sanitizeOnboarding(parsed, defaultOnboarding(), at),
      warning: null,
    };
  } catch {
    const quarantine = quarantineCorruptFile(fs, file, at);
    return {
      progress: defaultOnboarding(),
      warning: {
        code: 'onboarding_store_corrupt',
        message: `向导进度损坏，已${quarantine ? '保留原文件' : '保留原位置'}并恢复为空进度`,
        ...(quarantine ? { quarantineFile: quarantine } : {}),
      },
    };
  }
}

function quarantineCorruptFile(fs, file, at) {
  if (typeof fs.renameSync !== 'function') return '';
  let target = `${file}.corrupt-${at}`;
  let suffix = 1;
  while (fs.existsSync?.(target)) target = `${file}.corrupt-${at}-${suffix++}`;
  try {
    fs.renameSync(file, target);
    return basename(target);
  } catch {
    return '';
  }
}

function writeProgress(fs, file, progress) {
  const dir = dirname(file);
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(progress, null, 2)}\n`, 'utf8');
    fs.renameSync(temp, file);
  } catch (error) {
    try {
      fs.rmSync(temp, { force: true });
    } catch {}
    throw error;
  }
}

function defaultStep() {
  return {
    status: 'pending',
    saved: false,
    savedAt: 0,
    skipped: false,
    checkedAt: 0,
    targetFingerprint: '',
    check: {
      status: 'pending',
      checkedAt: 0,
      targetFingerprint: '',
    },
  };
}

function cloneStep(step) {
  return {
    ...step,
    check: { ...step.check },
  };
}

function checkStatusFromFlat(status) {
  if (['checked', 'passed', 'failed'].includes(status)) return status;
  return '';
}

function normalizeCurrentStep(value, fallback) {
  if (ONBOARDING_STEPS.includes(value)) return value;
  const index = Number(value);
  if (Number.isInteger(index) && index >= 0) {
    return ONBOARDING_STEPS[Math.min(index, ONBOARDING_STEPS.length - 1)];
  }
  return ONBOARDING_STEPS.includes(fallback) ? fallback : ONBOARDING_STEPS[0];
}

function timestampNow(value) {
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric >= 0 ? numeric : Date.now();
}

function timestampValue(value, fallback) {
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric >= 0 ? numeric : fallback;
}

/** Persisted fingerprints pass through; only incoming targets are hashed. */
function fingerprintValue(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'string' && SHA256.test(value)) return value.toLowerCase();
  const raw = typeof value === 'string' ? value : JSON.stringify(canonicalize(value));
  return createHash('sha256').update(String(raw)).digest('hex');
}

function plainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, canonicalize(value[key])]),
  );
}
