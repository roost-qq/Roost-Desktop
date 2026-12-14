export function modelCredentialStatus(modelState, provider) {
  if (provider !== 'deepseek-official' && provider !== 'deepseek-account') return 'unknown';
  const status = modelState?.routeCredentials?.[provider];
  return status === 'configured' || status === 'missing' ? status : 'unknown';
}

export function modelCredentialIssue(modelState, selection) {
  if (modelCredentialStatus(modelState, selection?.provider) !== 'missing') return '';
  return selection.provider === 'deepseek-official'
    ? 'DeepSeek 官方 API 缺少 API Key。请打开供应商与凭据设置保存密钥，或登录后选择标有“DeepSeek 账号”的模型。'
    : 'DeepSeek 账号尚未登录。请先登录，或配置 API Key 后选择标有“DeepSeek 官方 API”的模型。';
}

const DEFAULT_STALE_AFTER_MS = 5 * 60_000;

/**
 * Create a read-only status reader. It calls `/status`, `/setup`, `/config`,
 * `/account/bots`, and the non-billing `quick model.get`; it never sends QQ
 * messages or invokes a model test.
 */
export function createDesktopStatusReader({
  api,
  now = Date.now,
  staleAfterMs = DEFAULT_STALE_AFTER_MS,
} = {}) {
  if (!api) throw new TypeError('desktop status reader requires api');
  const lastGood = new Map();
  const listeners = new Set();
  let lastSnapshot = null;
  let readGeneration = 0;
  let disposed = false;

  async function read(options = {}) {
    if (disposed) throw new Error('desktop status reader is disposed');
    const generation = ++readGeneration;
    const [statusOutcome, setupOutcome, configOutcome, qqHealthOutcome, modelStateOutcome] = await Promise.all([
      api.status.read({ ...options, key: statusKey(options, 'status') }),
      api.setup.read({ ...options, key: statusKey(options, 'setup') }),
      api.config.read({ ...options, key: statusKey(options, 'config') }),
      api.account.bots({ ...options, key: statusKey(options, 'accountBots') }),
      typeof api.models?.get === 'function'
        ? api.models.get({}, { ...options, key: statusKey(options, 'modelState') })
        : Promise.resolve(null),
    ]);
    const checkedAt = now();
    const snapshot = shapeDesktopStatus({
      status: valueOf(statusOutcome),
      setup: valueOf(setupOutcome),
      config: configValueOf(configOutcome),
      qqHealth: valueOf(qqHealthOutcome),
      modelState: valueOf(modelStateOutcome),
      checkedAt,
      previous: Object.fromEntries(lastGood),
      now: checkedAt,
      staleAfterMs,
      sourceErrors: [
        ...outcomeErrors(statusOutcome, 'status'),
        ...outcomeErrors(setupOutcome, 'setup'),
        ...outcomeErrors(configOutcome, 'config'),
        ...outcomeErrors(qqHealthOutcome, 'accountBots'),
        ...outcomeErrors(modelStateOutcome, 'model.get'),
      ],
    });
    if (generation === readGeneration && !disposed) {
      for (const key of ['service', 'qq', 'directLink', 'model', 'response']) {
        if (!snapshot[key].stale && snapshot[key].state !== 'unknown') {
          lastGood.set(key, snapshot[key]);
        }
      }
      lastSnapshot = snapshot;
      for (const listener of [...listeners]) {
        try {
          listener(snapshot);
        } catch {
          /* A consumer error must not break status reads or other listeners. */
        }
      }
    }
    return snapshot;
  }

  function subscribe(listener) {
    if (disposed) throw new Error('desktop status reader is disposed');
    if (typeof listener !== 'function') throw new TypeError('listener must be a function');
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return Object.freeze({
    read,
    refresh: read,
    shape: (parts) => shapeDesktopStatus({ ...parts, now: parts.now ?? now() }),
    subscribe,
    getSnapshot: () => lastSnapshot,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      lastGood.clear();
      listeners.clear();
      lastSnapshot = null;
    },
  });
}

/** Shape existing status/setup/config values without performing any action. */
export function shapeDesktopStatus({
  status,
  setup,
  config,
  qqHealth,
  modelState,
  checkedAt = Date.now(),
  previous = {},
  now = checkedAt,
  staleAfterMs = DEFAULT_STALE_AFTER_MS,
  sourceErrors = [],
} = {}) {
  const errors = [
    ...sourceErrors,
    ...(Array.isArray(status?.statusErrors) ? status.statusErrors : []),
  ].filter(Boolean).slice(0, 20);

  const service = section(previous.service, {
    checkedAt,
    now,
    staleAfterMs,
    source: 'desktop+/setup',
    available: Boolean(status && setup),
    value: {
      state: setup?.running ? 'ready' : setup?.installed ? 'stopped' : 'unavailable',
      installed: setup?.installed === true,
      running: setup?.running === true,
      listening: status?.listening === true,
      desktopManaged: setup?.desktopManaged === true,
      port: numberOr(status?.actualPort, setup?.port, 0),
      version: text(setup?.version),
      reason: text(status?.serverError),
    },
  });

  const roostState = text(status?.roost?.state);
  const directLink = section(previous.directLink, {
    checkedAt,
    now,
    staleAfterMs,
    source: '/status.roost',
    available: Boolean(status?.roost),
    value: {
      state: directLinkState(roostState),
      connected: roostState === 'online',
      transport: text(status?.roost?.transport),
      transportPreference: text(status?.roost?.transportPref),
      lastError: text(status?.roost?.lastError),
      bot: safeBot(status?.roost?.bot),
      lastAt: numberOr(status?.roost?.lastAt, 0),
    },
  });

  const qqAccount = accountState(setup, qqHealth);
  const main = Array.isArray(setup?.bots) ? setup.bots.find(bot => bot?.id === 'main') : null;
  const ownerCount = main?.ownerCount ?? setup?.ownerCount ?? (Array.isArray(setup?.owners) ? setup.owners.length : null);
  const qq = section(previous.qq, {
    checkedAt,
    now,
    staleAfterMs,
    source: '/setup+/account.bots',
    available: qqAccount.known,
    value: {
      state: qqAccount.state,
      configured: setup?.hasCreds === true,
      online: qqAccount.online,
      bots: qqAccount.total,
      onlineBots: qqAccount.onlineCount,
      owners: Number.isSafeInteger(ownerCount) && ownerCount >= 0 ? ownerCount : null,
    },
  });

  const defaultModel = config?.model?.default || {};
  const byKind = config?.model?.byKind || {};
  const byChat = config?.model?.byChat || {};
  const inheritedModel = validSelection(modelState?.effective)
    ? modelState.effective
    : validSelection(modelState?.global) ? modelState.global : null;
  const explicitDefault = validSelection(defaultModel) ? defaultModel : null;
  const effectiveDefault = explicitDefault || inheritedModel;
  const credentials = modelCredentialStatus(modelState, effectiveDefault?.provider);
  const hasOverrides = Object.keys(byKind).length > 0 || Object.keys(byChat).length > 0;
  const modelKnown = config?.model !== undefined || modelState !== null && modelState !== undefined;
  const model = section(previous.model, {
    checkedAt,
    now,
    staleAfterMs,
    source: '/config.model+/quick model.get',
    available: modelKnown,
    value: {
      state: credentials === 'missing' ? 'unconfigured' : effectiveDefault ? 'configured' : hasOverrides ? 'partial' : 'unknown',
      provider: text(effectiveDefault?.provider),
      model: text(effectiveDefault?.model),
      effort: text(config?.model?.effort),
      default: safeSelection(effectiveDefault),
      selection: explicitDefault ? 'explicit' : inheritedModel ? 'inherited' : 'unknown',
      credentials,
      tested: 'untested',
      byKind: safeSelections(byKind),
      byChatCount: Object.keys(byChat).length,
    },
  });

  const permissionConfig = config?.permissions;
  const responseEnabled = typeof config?.enabled === 'boolean' ? config.enabled : undefined;
  const response = section(previous.response, {
    checkedAt,
    now,
    staleAfterMs,
    source: '/config.enabled+/config.permissions',
    available: responseEnabled !== undefined,
    value: {
      state: responseEnabled === undefined
        ? 'unknown'
        : responseEnabled ? 'enabled' : 'disabled',
      enabled: responseEnabled,
      permissionTiers: permissionConfig && typeof permissionConfig === 'object'
        ? Object.keys(permissionConfig)
        : [],
      ownerAliases: Array.isArray(config?.ownerAliases) ? config.ownerAliases.length : 0,
    },
  });

  return Object.freeze({
    checkedAt,
    errors: Object.freeze(errors),
    service,
    qq,
    directLink,
    model,
    response,
  });
}

function section(previousValue, { checkedAt, now, staleAfterMs, source, available, value }) {
  if (!available && previousValue?.checkedAt !== undefined) {
    return Object.freeze({
      ...previousValue,
      stale: true,
      state: 'stale',
      source: previousValue.source,
      checkedAt: previousValue.checkedAt,
      staleAt: now,
    });
  }
  const stale = checkedAt > 0 && now - checkedAt > staleAfterMs;
  return Object.freeze({
    ...value,
    state: available ? value.state : 'unknown',
    source,
    checkedAt,
    stale,
  });
}

function accountState(setup, qqHealth) {
  const bots = Array.isArray(qqHealth?.bots) ? qqHealth.bots : [];
  const indicators = bots.map((bot) => {
    if (typeof bot?.online === 'boolean') return bot.online;
    if (bot?.state === 'online') return true;
    if (bot?.state === 'offline') return false;
    return undefined;
  });
  const knownIndicators = indicators.filter((value) => value !== undefined);
  const known = qqHealth?.ok === true && knownIndicators.length === bots.length && bots.length > 0;
  const onlineCount = knownIndicators.filter(Boolean).length;
  if (setup?.hasCreds === false) {
    return { known: qqHealth?.ok === true, state: 'unconfigured', online: false, total: 0, onlineCount: 0 };
  }
  if (!known) {
    return {
      known: false,
      state: 'unknown',
      online: null,
      total: bots.length,
      onlineCount,
    };
  }
  return {
    known: true,
    state: onlineCount > 0 ? 'online' : 'offline',
    online: onlineCount > 0,
    total: bots.length,
    onlineCount,
  };
}

function directLinkState(state) {
  if (state === 'online') return 'ready';
  if (state === 'connecting') return 'checking';
  if (state === 'error') return 'error';
  if (state) return 'offline';
  return 'unknown';
}

function valueOf(outcome) {
  return outcome?.kind === 'ok' ? outcome.value : null;
}

function configValueOf(outcome) {
  const value = valueOf(outcome);
  if (
    value
    && typeof value === 'object'
    && value.ok === true
    && Object.prototype.hasOwnProperty.call(value, 'config')
  ) {
    return value.config;
  }
  return value;
}

function outcomeErrors(outcome, source) {
  if (!outcome || outcome.kind === 'ok') return [];
  if (outcome.kind === 'cancelled') return [];
  return [`${source}: ${outcome.message || outcome.kind}`];
}

function statusKey(options, endpoint) {
  return options.key ? `${options.key}|${endpoint}` : `desktop-status|${endpoint}`;
}

function safeBot(bot) {
  if (!bot || typeof bot !== 'object') return null;
  return {
    id: text(bot.id),
    name: text(bot.name),
    appId: text(bot.appId),
  };
}

function safeSelection(value) {
  if (!validSelection(value)) return null;
  return {
    provider: text(value.provider),
    model: text(value.model),
    reasoningEffort: text(value.reasoningEffort),
  };
}

function validSelection(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && text(value.provider)
    && text(value.model),
  );
}

function safeSelections(value) {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(
    ['c2c', 'group']
      .filter((key) => value[key])
      .map((key) => [key, safeSelection(value[key])]),
  );
}

function text(value) {
  return value === undefined || value === null ? '' : String(value);
}

function numberOr(...values) {
  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return 0;
}
