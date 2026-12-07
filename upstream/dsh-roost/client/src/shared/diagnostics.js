import { cleanMessage, ok, refused } from './outcome.js';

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
          lastError: redactText(roost.lastError),
        },
        statusErrors: sanitizeErrors(status.statusErrors),
      },
      setup: {
        ...pickScalars(setup, SETUP_KEYS),
        botCount: Array.isArray(setup.bots) ? setup.bots.length : undefined,
        version: safeText(setup.version, 80),
      },
      model: {
        provider: safeText(defaultModel.provider, 120),
        model: safeText(defaultModel.model, 160),
        effort: safeText(model.effort, 64),
      },
      health: pickScalars(input.safeHealth, HEALTH_KEYS),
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
    .map((value) => redactText(value))
    .filter(Boolean);
}

function pickScalars(source, keys) {
  if (!source || typeof source !== 'object') return {};
  return Object.fromEntries(keys.flatMap((key) => {
    const value = source[key];
    if (!['string', 'number', 'boolean'].includes(typeof value)) return [];
    return [[key, typeof value === 'string' ? redactText(value, 300) : value]];
  }));
}

function redactText(value, maxLength = 600) {
  return cleanMessage(value, maxLength)
    .replace(/\b(?:sk|rk|pk)-[A-Za-z0-9_-]{8,}\b/g, '[redacted-key]')
    .replace(/\b[0-9a-f]{16,64}\b/gi, '[redacted-id]')
    .replace(/\b[A-Za-z0-9+/=_-]{48,}\b/g, '[redacted-value]');
}

function safeText(value, maxLength) {
  return redactText(value, maxLength);
}

function safeCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : 0;
}

function safeTime(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function fileTime(value) {
  return new Date(safeTime(value) || Date.now()).toISOString().replace(/[:.]/g, '-');
}
