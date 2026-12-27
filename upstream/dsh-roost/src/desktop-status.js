/** Normalize both llm.stream failures and errors wrapped by the QQ turn runner. */
export function modelFailureCode(error) {
  const failure = error?.failure ?? error?.reason?.error ?? error?.reason?.failure ?? error;
  const code = failure?.code || error?.code;
  if (['MODEL_AUTH', 'MODEL_FORBIDDEN', 'MODEL_QUOTA', 'MODEL_RATE_LIMIT',
    'MODEL_UNAVAILABLE', 'MODEL_EMPTY_REPLY', 'MODEL_TEST_FAILED'].includes(code)) return code;
  const status = Number(failure?.status || error?.status || error?.httpStatus);
  if (status === 403 || code === 'HTTP_403' || code === 'FORBIDDEN') return 'MODEL_FORBIDDEN';
  if (status === 402 || ['QUOTA', 'ACCOUNT_QUOTA', 'HTTP_402'].includes(code)) return 'MODEL_QUOTA';
  if (status === 429 || code === 'RATE_LIMIT' || code === 'HTTP_429') return 'MODEL_RATE_LIMIT';
  if (code === 'MISSING_CREDENTIAL' || code === 'ACCOUNT_SIGN_IN_REQUIRED') return 'MISSING_CREDENTIAL';
  if (status === 401 || ['AUTH', 'HTTP_401', 'INVALID_CREDENTIAL', 'INVALID_API_KEY', 'ACCOUNT_TOKEN_INVALID'].includes(code)) {
    return 'MODEL_AUTH';
  }
  // Older adapters only supply a message. Match it locally; never forward it.
  const text = String(failure?.message ?? error?.message ?? error ?? '').slice(0, 2048);
  if (/\b(?:permission_error|forbidden|permission denied|HTTP\s+403)\b/i.test(text)) return 'MODEL_FORBIDDEN';
  if (/\b(?:quota exceeded|insufficient[_ ](?:balance|quota)|HTTP\s+402)\b/i.test(text)) return 'MODEL_QUOTA';
  if (/\b(?:rate[_ ]limit(?:ed|_error)?|too many requests|HTTP\s+429)\b/i.test(text)) return 'MODEL_RATE_LIMIT';
  if (/\b(?:no api key for provider|missing[_ ]credential)\b/i.test(text)) return 'MISSING_CREDENTIAL';
  if (/\b(?:authentication[_ ](?:fails?|failed|failure|error)|unauthorized|HTTP\s+401|invalid[_ -]api[_ -]?key|api[_ -]?key\b.{0,256}?\bis invalid)\b/i.test(text)) {
    return 'MODEL_AUTH';
  }
  if ((status >= 500 && status < 600) || ['SERVER', 'TIMEOUT', 'TRANSPORT', 'NO_ADAPTER'].includes(code)) {
    return 'MODEL_UNAVAILABLE';
  }
  return 'MODEL_TEST_FAILED';
}

/** Return only local copy and a UUID, never arbitrary provider response fields. */
export function modelTestFailure(error, provider) {
  const code = modelFailureCode(error);
  const account = provider === 'deepseek-account';
  const official = provider === 'deepseek-official';
  const message = {
    MODEL_AUTH: account ? 'DeepSeek 账号验证失败。请重新登录后再测试。'
      : official ? 'DeepSeek 官方 API 拒绝了当前密钥。请在供应商设置中更新 API Key，确认密钥与服务地址匹配后再测试。'
        : '模型供应商验证失败。请检查所选供应商的凭据和服务地址。',
    MISSING_CREDENTIAL: account ? '请先登录 DeepSeek 账号。'
      : official ? '请先在供应商设置中保存 DeepSeek 官方 API Key。' : '请先在供应商设置中配置模型凭据。',
    MODEL_FORBIDDEN: '供应商拒绝访问。请确认当前账号或密钥有权使用所选模型。',
    MODEL_QUOTA: '可用额度不足。请检查供应商的余额或用量限制。',
    MODEL_RATE_LIMIT: '请求过于频繁。请稍后再测试。',
    MODEL_UNAVAILABLE: '暂时无法连接模型服务。请检查网络和服务状态后重试。',
    MODEL_EMPTY_REPLY: '没有收到模型回复正文，可能是思考用完了本次测试的输出额度。可更换模型或稍后再测试，本次请求可能已计费。',
    MODEL_TEST_FAILED: '模型连接测试失败。请检查所选供应商、服务地址和模型名称。',
  }[code];
  const id = error?.failure?.requestId ?? error?.requestId
    ?? String(error?.message ?? error ?? '').match(/\(request[_-]id:\s*([\da-f-]{36})\)\s*$/i)?.[1];
  const safeId = typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
  return { ok: false, code, message, ...(safeId ? { requestId: id } : {}) };
}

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

  async function read(options = {}, inspectSources) {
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
    // Reuse these reads for the workbench's configuration check. Never put
    // the original responses in the retained snapshot or a diagnostics file.
    inspectSources?.({ '/setup': setupOutcome, '/config': configOutcome,
      '/account/bots': qqHealthOutcome, model: modelStateOutcome });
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
    available: Boolean(status && setup && !status.stale && !setup.stale),
    value: {
      state: setup?.running ? 'ready' : setup?.installed ? 'stopped' : 'unavailable',
      installed: setup?.installed === true,
      running: setup?.running === true,
      listening: status?.listening === true,
      desktopManaged: setup?.desktopManaged === true,
      port: numberOr(status?.actualPort, setup?.port, 0),
      roostPort: numberOr(setup?.port, 0),
      version: text(setup?.version),
      reason: text(status?.serverError),
    },
  });

  const reportedState = text(status?.roost?.state);
  const roostState = reportedState === 'online' && setup?.running === false ? 'offline'
    : reportedState === 'online' && status.roost.subscribed === false ? 'connecting' : reportedState;
  const directLink = section(previous.directLink, {
    checkedAt,
    now,
    staleAfterMs,
    source: '/status.roost',
    available: Boolean(status?.roost && !status.stale && !status.roost.stale),
    value: {
      state: directLinkState(roostState),
      connected: roostState === 'online',
      subscribed: typeof status?.roost?.subscribed === 'boolean'
        ? roostState === 'online' && status.roost.subscribed : null,
      transport: text(status?.roost?.transport),
      transportPreference: text(status?.roost?.transportPref),
      lastError: text(status?.roost?.lastError),
      bot: safeBot(status?.roost?.bot),
      lastAt: numberOr(status?.roost?.lastAt, 0),
    },
  });

  const qqAccount = accountState(setup, qqHealth, status?.roost?.bot);
  const selected = Array.isArray(setup?.bots) ? setup.bots.find(bot => bot?.id === (qqAccount.botId || 'main')) : null;
  const ownerCount = selected?.ownerCount ?? setup?.ownerCount ?? (Array.isArray(setup?.owners) ? setup.owners.length : null);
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
      botId: qqAccount.botId || '',
      appIdSuffix: qqAccount.appIdSuffix || '',
      takenOver: qqAccount.takenOver === true,
      retrying: qqAccount.retrying === true,
      quotaWaiting: qqAccount.quotaWaiting === true,
      nextRetryAt: qqAccount.nextRetryAt ?? null,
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
      tested: credentials !== 'missing' && modelState?.wizardModel?.revision
        && ['passed', 'failed'].includes(modelState.wizardModel.test)
        && modelState.effective?.provider === effectiveDefault?.provider
        && modelState.effective?.model === effectiveDefault?.model
        ? modelState.wizardModel.test : 'untested',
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
      reviewEnabled: typeof config?.review?.enabled === 'boolean' ? config.review.enabled : null,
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
    reception: receptionStatus({ service, qq, directLink }),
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

// A connected QQ account alone does not prove that the desktop subscription
// can receive messages. Reply policy and model availability are independent.
export function receptionStatus({ service, qq, directLink } = {}) {
  const state = service?.stale || qq?.stale || directLink?.stale ? 'stale'
    : service?.state === 'unknown' ? 'unknown'
    : qq?.configured === false ? 'unconfigured'
    : service?.running === false ? 'stopped'
    : !qq?.configured || qq.state === 'unknown' ? 'unknown'
    : qq.takenOver ? 'takenOver'
    : qq.quotaWaiting ? 'quotaWaiting'
    : qq.retrying ? 'retrying'
    : qq.state === 'checking' ? 'connecting'
    : !qq.online ? 'offline'
    : directLink?.state === 'unknown' || directLink?.subscribed === null ? 'subscriptionPending'
    : !service?.running || !directLink?.connected ? 'disconnected'
    : directLink.subscribed !== true ? 'subscriptionPending' : 'ready';
  return Object.freeze({ state, ready: state === 'ready' });
}

export function accountState(setup, qqHealth, linkBot) {
  const bots = Array.isArray(qqHealth?.bots) ? qqHealth.bots : [];
  const onlineOf = (bot) => {
    if (typeof bot?.online === 'boolean') return bot.online;
    if (bot?.state === 'online') return true;
    if (bot?.state === 'offline') return false;
    return undefined;
  };
  const onlineCount = bots.filter(onlineOf).length;
  if (setup?.hasCreds === false) {
    return { known: !setup.stale, state: 'unconfigured', online: false, total: 0, onlineCount: 0 };
  }
  if (setup?.installed === true && setup.running === false && setup.hasCreds === true) {
    return { known: true, state: 'offline', online: false, total: setup.bots?.length || 1, onlineCount: 0 };
  }
  // The subscribed bot, not the count of online runtimes, determines readiness.
  const configured = Array.isArray(setup?.bots) ? setup.bots : [];
  const id = text(linkBot?.id || qqHealth?.current || (configured.length === 1 && configured[0]?.id) || '');
  const matches = bots.filter(bot => (!id || bot?.id === id)
    && (!linkBot?.appId || text(bot?.appId) === text(linkBot.appId)));
  const bot = matches.length === 1 ? matches[0] : null;
  const saved = configured.find(item => item?.id === bot?.id);
  const appId = text(bot?.appId).trim();
  const online = onlineOf(bot);
  const known = qqHealth?.ok === true && !qqHealth.stale && !setup?.stale && online !== undefined
    && (!configured.length || (saved && (saved.appId == null || (appId && text(saved.appId).trim() === appId))));
  if (!known) {
    return {
      known: false,
      state: 'unknown',
      online: null,
      total: bots.length,
      onlineCount,
    };
  }
  const takenOver = !online && bot.takenOver === true;
  const quotaWaiting = !online && !takenOver && bot.quotaWaiting === true;
  const retrying = !online && !takenOver && (quotaWaiting || bot.retrying === true);
  return {
    known: true,
    state: online ? 'online' : !takenOver && (bot.state === 'starting' || retrying) ? 'checking' : 'offline',
    botId: text(bot.id),
    appIdSuffix: /^\d{5,}$/.test(appId) ? appId.slice(-4) : '',
    takenOver,
    retrying,
    quotaWaiting,
    nextRetryAt: retrying && Number.isSafeInteger(bot.nextRetryAt) && bot.nextRetryAt > 0 ? bot.nextRetryAt : null,
    online,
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
