import { refused } from './outcome.js';

/**
 * Adapt the versioned host onboarding record to product services.
 * `progress` is deliberately an alias of the canonical `onboarding` object;
 * product code must not keep a second numeric-step schema.
 */
export function createOnboardingServices({ api } = {}) {
  if (!api?.onboarding) throw new TypeError('onboarding services require api.onboarding');

  async function read(options) {
    return exposeCanonical(await api.onboarding.read(options));
  }

  async function save(progress, revision, options) {
    const wrapper = isEnvelope(progress) ? progress : null;
    const source = wrapper?.onboarding ?? progress;
    const expectedRevision = revision ?? wrapper?.revision;
    if (expectedRevision === undefined || expectedRevision === null || String(expectedRevision) === '') {
      return refused('向导进度 revision 缺失，请先读取当前进度', { field: 'revision' });
    }
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      return refused('向导进度必须是 canonical 对象', { field: 'progress' });
    }
    const { __revision: ignored, ...canonical } = source;
    void ignored;
    return exposeCanonical(await api.onboarding.save(canonical, expectedRevision, options));
  }

  return Object.freeze({ read, save });
}

function isEnvelope(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.schemaVersion === undefined
    && value.onboarding
    && typeof value.onboarding === 'object',
  );
}

function exposeCanonical(outcome) {
  if (!outcome || typeof outcome !== 'object') return outcome;
  if (outcome.kind === 'ok') {
    const value = outcome.value || {};
    const onboarding = value.onboarding || value.progress;
    if (!onboarding) return outcome;
    return {
      ...outcome,
      value: Object.freeze({ ...value, onboarding, progress: onboarding }),
    };
  }
  if (outcome.kind === 'conflict') {
    const current = outcome.current || outcome.progress;
    return current
      ? {
        ...outcome,
        current,
        progress: current,
        value: Object.freeze({
          ok: false,
          onboarding: current,
          progress: current,
          revision: outcome.currentRevision,
          message: outcome.message,
        }),
      }
      : outcome;
  }
  return outcome;
}
