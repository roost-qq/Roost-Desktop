import { ok, refused } from './outcome.js';

const VERSION_KEYS = Object.freeze(['product', 'dsh', 'roost', 'qqBot', 'build']);
const STATUS_KEYS = Object.freeze(['listening', 'fenceDegraded', 'wantPort', 'actualPort']);
const SETUP_KEYS = Object.freeze([
  'desktopManaged',
  'installed',
  'running',
  'hasCreds',
  'ownersConfigured',
  'ownerCount',
  'verifyIdentity',
]);
const ROOST_KEYS = Object.freeze(['state', 'transport', 'transportPref', 'lastAt']);
const HEALTH_KEYS = Object.freeze([
  'ok',
  'ready',
  'installed',
  'running',
  'listening',
  'configured',
  'connected',
  'state',
  'code',
  'checkedAt',
]);
const ISSUED_PREVIEWS = new WeakSet();
const STATES = new Set(['ready', 'stopped', 'unavailable', 'offline', 'online', 'unknown', 'checking',
  'connecting', 'connected', 'disconnected', 'running', 'stale', 'error', 'disabled', 'unconfigured']);
const TRANSPORTS = new Set(['ws', 'sse', 'auto', 'http', 'websocket']);
const FLOW_KEYS = ['online', 'subscribed', 'takenOver', 'retrying', 'quotaWaiting', 'enabled', 'tested', 'credentials'];

// Custom version metadata and errors can contain entire URLs, log lines or chat bodies.
// Only version numbers and locally generated issue codes may cross the export boundary.
export function safeDiagnosticVersion(value, key) {
  if (key === 'build' && Number.isSafeInteger(value) && value >= 0 && value <= 999999) return value;
  if (typeof value !== 'string') return undefined;
  const version = value.trim();
  return /^v?\d{1,6}(?:\.\d{1,6}){1,3}(?:-(?:alpha|beta|rc|dev|preview)(?:\.?\d{1,6})?)?$/i.test(version)
    ? version : undefined;
}

export function diagnosticErrorCode(value) {
  if (!value) return undefined;
  const text = typeof value === 'string' ? value.slice(0, 4096) : '';
  if (/\bEADDRINUSE\b|address already in use|端口.{0,8}占用/i.test(text)) return 'EADDRINUSE';
  if (/\b(?:EACCES|EPERM)\b|permission denied/i.test(text)) return 'EACCES';
  if (/\b(?:ETIMEDOUT|TIMEOUT)\b|timed? out|超时/i.test(text)) return 'TIMEOUT';
  if (/\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|CONNECTION_FAILED)\b/i.test(text)) return 'CONNECTION_FAILED';
  if (/\b(?:MISSING_CREDENTIAL|MODEL_AUTH)\b/i.test(text)) return 'MODEL_AUTH';
  if (/redacted-user|[\\/]Users[\\/]|[\\/]home[\\/]/i.test(text)) return '[redacted-user]';
  return 'UNAVAILABLE';
}

/** Build a diagnostic preview from an explicit allowlist and no raw logs. */
export function createDiagnosticPreview(input = {}, checkedAt = Date.now()) {
  const status = input.status && typeof input.status === 'object' ? input.status : {};
  const setup = input.setup && typeof input.setup === 'object' ? input.setup : {};
  const roost = status.roost && typeof status.roost === 'object' ? status.roost : {};
  const config = input.config && typeof input.config === 'object' ? input.config : {};
  const model = config.model && typeof config.model === 'object' ? config.model : {};
  const defaultModel = model.default && typeof model.default === 'object' ? model.default : {};

  const value = deepFreeze({
      schemaVersion: 1,
      generatedAt: safeTime(checkedAt),
      versions: pickScalars(input.versions, VERSION_KEYS),
      status: {
        ...pickScalars(status, STATUS_KEYS),
        chatCount: safeCount(status.chats),
        roost: {
          ...pickScalars(roost, ROOST_KEYS),
          lastError: diagnosticErrorCode(roost.lastError),
        },
        statusErrors: sanitizeErrors(status.statusErrors),
      },
      setup: {
        ...pickScalars(setup, SETUP_KEYS),
        botCount: Array.isArray(setup.bots) ? setup.bots.length : undefined,
        version: safeDiagnosticVersion(setup.version),
      },
      model: {
        selected: model.default === undefined ? undefined : Boolean(defaultModel.provider && defaultModel.model),
        effort: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'].includes(model.effort) ? model.effort : undefined,
      },
      health: pickScalars(input.safeHealth, HEALTH_KEYS),
      flow: pickScalars(input.flow, FLOW_KEYS),
      errors: sanitizeErrors(input.statusErrors),
  });
  ISSUED_PREVIEWS.add(value);
  return value;
}

export function createDiagnosticsServices({ now = Date.now } = {}) {
  const preview = (input = {}, options = {}) => createDiagnosticPreview(
    input,
    plainOptions(options).checkedAt ?? now(),
  );
  const resolve = (input, options) => {
    const opts = plainOptions(options);
    const hasPreviewOption = Object.prototype.hasOwnProperty.call(opts, 'preview');
    const supplied = hasPreviewOption ? opts.preview : input;
    if (hasPreviewOption || isPreviewShape(input)) {
      if (!ISSUED_PREVIEWS.has(supplied)) {
        return {
          error: refused('诊断导出只接受 createPreview 生成并冻结的快照', {
            field: 'preview',
          }),
        };
      }
      return { value: supplied };
    }
    return {
      value: preview(input, Object.prototype.hasOwnProperty.call(opts, 'checkedAt')
        ? { checkedAt: opts.checkedAt }
        : {}),
    };
  };
  const toJson = (input = {}, options = {}) => {
    const resolved = resolve(input, plainOptions(options));
    if (resolved.error) throw new TypeError(resolved.error.message);
    return `${JSON.stringify(resolved.value, null, 2)}\n`;
  };
  const download = (input = {}, options = {}) => {
    const opts = plainOptions(options);
    const resolved = resolve(input, opts);
    if (resolved.error) return resolved.error;
    const value = resolved.value;
    const text = `${JSON.stringify(value, null, 2)}\n`;
    const filename = opts.filename || `roost-diagnostics-${fileTime(value.generatedAt)}.json`;
    const blob = typeof Blob === 'function'
      ? new Blob([text], { type: 'application/json' })
      : undefined;
    const payload = Object.freeze({ filename, text, blob, preview: value });
    if (typeof opts.saveAs === 'function') {
      opts.saveAs(payload);
      return ok(payload, now());
    }
    if (typeof opts.saveAs === 'string') {
      return refused('诊断导出需要二进制写入适配器，字符串不是保存适配器', {
        field: 'saveAs',
        value: payload,
      });
    }
    return ok(payload, now());
  };
  return Object.freeze({ createPreview: preview, toJson, download });
}

function plainOptions(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function isPreviewShape(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && value.schemaVersion === 1
    && Object.prototype.hasOwnProperty.call(value, 'generatedAt'),
  );
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function sanitizeErrors(values) {
  if (!Array.isArray(values)) return [];
  return values
    .slice(0, 20)
    .map(diagnosticErrorCode)
    .filter(Boolean);
}

function pickScalars(source, keys) {
  if (!source || typeof source !== 'object') return {};
  return Object.fromEntries(keys.flatMap((key) => {
    const value = source[key];
    const safe = allowedValue(key, value);
    return safe === undefined ? [] : [[key, safe]];
  }));
}

function allowedValue(key, value) {
  if (VERSION_KEYS.includes(key)) return safeDiagnosticVersion(value, key);
  switch (key) {
    case 'actualPort':
    case 'wantPort': return Number.isInteger(value) && value > 0 && value <= 65535 ? value : undefined;
    case 'checkedAt':
    case 'lastAt': return Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000 ? value : undefined;
    case 'ownerCount': return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
    case 'state': return STATES.has(value) ? value : undefined;
    case 'code': return diagnosticErrorCode(value);
    case 'transport':
    case 'transportPref': return TRANSPORTS.has(value) ? value : undefined;
    case 'tested': return ['passed', 'failed', 'untested'].includes(value) ? value : undefined;
    case 'credentials': return ['configured', 'missing', 'unknown'].includes(value) ? value : undefined;
    default: return typeof value === 'boolean' ? value : undefined;
  }
}

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function safeTime(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 && number <= 8640000000000000 ? number : 0;
}

function fileTime(value) {
  return new Date(safeTime(value) || Date.now()).toISOString().replace(/[:.]/g, '-');
}
