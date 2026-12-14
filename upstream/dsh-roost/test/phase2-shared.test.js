import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import {
  P0_PANEL_IDS,
  cleanMessage,
  createApi,
  createClientServices,
  createConfigDraft,
  createDesktopStatusReader,
  createDiagnosticsServices,
  createDirtyForms,
  createRequestScope,
  createScopeContext,
  ok,
} from '../client/src/shared/index.js';
import {
  ONBOARDING_STEPS,
  createDesktopOnboarding,
} from '../src/desktop-onboarding.js';

test('requestScope supersedes truly late results and bounds abort-ignoring operations', async () => {
  const timers = manualTimers();
  const scope = createRequestScope({
    now: () => 10,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
  });
  let resolveOld;
  const old = scope.run('search:group:g1', () => new Promise((resolve) => {
    resolveOld = resolve;
  }));
  await Promise.resolve();
  const current = scope.capture('search:group:g1');
  resolveOld({ items: ['stale'] });
  assert.deepEqual(await old, { kind: 'cancelled', reason: 'superseded' });
  assert.equal(scope.isCurrent(current), true);
  current.complete();

  const never = scope.run('remote:never', () => new Promise(() => {}), {
    timeoutMs: 25,
    write: true,
  });
  await Promise.resolve();
  await Promise.resolve();
  timers.fire();
  const timedOut = await never;
  assert.equal(timedOut.kind, 'unavailable');
  assert.equal(timedOut.code, 'timeout');
  assert.equal(timedOut.retryable, false);
  assert.equal(timedOut.mayHaveCommitted, true);
  scope.dispose();
});

test('requestScope observes a late rejection after cancellation', async () => {
  const scope = createRequestScope();
  let rejectLate;
  const started = scope.run('remote:reject-later', () => new Promise((_, reject) => {
    rejectLate = reject;
  }));
  await Promise.resolve();
  scope.cancel('remote:reject-later');
  assert.deepEqual(await started, { kind: 'cancelled', reason: 'cancelled' });
  rejectLate(new Error('late failure'));
  await new Promise((resolve) => setImmediate(resolve));
  scope.dispose();
});

test('requestScope never starts an operation cancelled before its microtask', async () => {
  const scope = createRequestScope();
  let calls = 0;
  const pending = scope.run('write:not-started', () => {
    calls += 1;
    return ok({ value: true });
  }, { write: true });
  scope.cancel('write:not-started');
  assert.deepEqual(await pending, { kind: 'cancelled', reason: 'cancelled' });
  assert.equal(calls, 0);
  scope.dispose();
});

test('started write cancellation is uncertain and duplicate writes are refused', async () => {
  const scope = createRequestScope();
  let releaseFirst;
  let calls = 0;
  const first = scope.run('write:started', () => {
    calls += 1;
    return new Promise((resolve) => {
      releaseFirst = resolve;
    });
  }, { write: true });
  await Promise.resolve();

  const duplicate = await scope.run('write:started', () => {
    calls += 1;
    return ok({ duplicate: true });
  }, { write: true });
  assert.equal(duplicate.kind, 'unavailable');
  assert.equal(duplicate.code, 'write_in_flight');
  assert.equal(duplicate.retryable, false);
  assert.equal(calls, 1);

  const blockedRead = await scope.run('write:started', () => {
    calls += 1;
    return ok({ readWhileWriting: true });
  });
  assert.equal(blockedRead.code, 'read_blocked_by_write');
  assert.equal(blockedRead.retryable, true);
  assert.equal(calls, 1);

  scope.cancel('write:started');
  const cancelled = await first;
  assert.equal(cancelled.kind, 'unavailable');
  assert.equal(cancelled.code, 'write_result_unknown');
  assert.equal(cancelled.retryable, false);
  assert.equal(cancelled.mayHaveCommitted, true);
  releaseFirst(ok({ committed: true }));
  scope.dispose();
});

test('API refuses a second same-key write without replaying fetch', async () => {
  const calls = [];
  const pendingResponses = [];
  const requestScope = createRequestScope();
  const api = createApi({
    requestScope,
    fetch: async () => {
      calls.push('fetch');
      return new Promise((resolve) => pendingResponses.push(resolve));
    },
  });
  const first = api.post('/setup/start', {}, { key: 'same-write' });
  await Promise.resolve();
  await Promise.resolve();
  const duplicate = await api.post('/setup/start', {}, { key: 'same-write' });
  assert.equal(duplicate.code, 'write_in_flight');
  assert.equal(calls.length, 1);
  pendingResponses[0](jsonResponse({ ok: true }));
  assert.equal((await first).kind, 'ok');
  requestScope.dispose();
});

test('API drops an older same-key response and preserves QR business status', async () => {
  const pendingResponses = [];
  const fetch = () => new Promise((resolve) => pendingResponses.push(resolve));
  const requestScope = createRequestScope();
  const api = createApi({ fetch, now: () => 20, requestScope });
  const first = api.get('/status', { key: 'page:models' });
  await Promise.resolve();
  await Promise.resolve();
  const second = api.get('/status', { key: 'page:models' });
  await Promise.resolve();
  await Promise.resolve();

  pendingResponses[1](jsonResponse({ ok: true, marker: 'new' }));
  assert.equal((await second).value.marker, 'new');
  pendingResponses[0](jsonResponse({ ok: true, marker: 'old' }));
  assert.deepEqual(await first, { kind: 'cancelled', reason: 'superseded' });

  const qrApi = createApi({
    fetch: async () => jsonResponse({ ok: true, status: 'pending', taskId: 't1' }),
    requestScope,
  });
  const qr = await qrApi.setup.qrPoll('t1');
  assert.equal(qr.kind, 'ok');
  assert.equal(qr.status, 'pending');
  assert.equal(qr.value.status, 'pending');
  requestScope.dispose();
});

test('API maps HTTP 200 account failures from string error and error.message', async () => {
  const requestScope = createRequestScope();
  const responses = [
    jsonResponse({
      ok: false,
      error: '连不上 Roost：fixture transport failed',
      bots: [],
      current: null,
    }),
    jsonResponse({
      ok: false,
      error: {
        code: 'offline',
        message: '连不上 Roost：fixture pairing timed out',
      },
      bots: [{ id: 'must-not-be-rendered' }],
    }),
  ];
  const api = createApi({
    requestScope,
    fetch: async () => responses.shift(),
  });

  const stringError = await api.account.bots({ key: 'account:string-error' });
  assert.equal(stringError.kind, 'refused');
  assert.equal(stringError.httpStatus, 200);
  assert.equal(stringError.message, '连不上 Roost：fixture transport failed');

  const objectError = await api.account.bots({ key: 'account:object-error' });
  assert.equal(objectError.kind, 'refused');
  assert.equal(objectError.httpStatus, 200);
  assert.equal(objectError.message, '连不上 Roost：fixture pairing timed out');
  assert.doesNotMatch(JSON.stringify(objectError.message), /must-not-be-rendered/);
  requestScope.dispose();
});

test('API keeps HTTP 200 error messages bounded and redacted', async () => {
  const requestScope = createRequestScope();
  const api = createApi({
    requestScope,
    fetch: async () => jsonResponse({
      ok: false,
      error: [
        '<b>连不上 Roost</b>',
        'token=fixture-not-a-real-token',
        'https://reader:fixture-password@example.test/path',
        'C:\\Users\\alice.fixture\\AppData',
        'x'.repeat(900),
      ].join(' '),
      payload: { private: 'must-not-be-rendered' },
    }),
  });

  const failure = await api.account.bots();
  assert.equal(failure.kind, 'refused');
  assert.ok(failure.message.length <= 600);
  assert.match(failure.message, /连不上 Roost/);
  assert.doesNotMatch(
    failure.message,
    /fixture-not-a-real-token|fixture-password|alice\.fixture|must-not-be-rendered|<b>/,
  );
  assert.doesNotMatch(failure.message, new RegExp('x{601}'));
  assert.match(failure.message, /token=\[redacted\]/);
  assert.match(failure.message, /<redacted-user>/);
  requestScope.dispose();
});

test('API adapters keep exact P0 bodies, query shapes and resource revisions', async () => {
  const calls = [];
  const requestScope = createRequestScope();
  const api = createApi({
    requestScope,
    fetch: async (url, options) => {
      calls.push({ url, options });
      return jsonResponse({ ok: true, status: 'pending' });
    },
  });
  await api.quick('model.set', {
    provider: 'fixture-provider',
    model: 'fixture-model',
  }, { chatId: 'group-fixture', scope: { kind: 'group', id: 'group-fixture' } });
  await api.models.setVersioned({
    default: { provider: 'fixture-provider', model: 'fixture-model' },
  }, 'model-revision', { key: 'model:set' });
  await api.setup.qrPoll('task-fixture');
  await api.config.patch({ enabled: true }, 'config-revision');
  await api.onboarding.save({ schemaVersion: 1, currentStep: 'model' }, 'onboarding-revision');
  await api.personas.saveVersioned({ id: 'fixture-persona', raw: 'fixture text' }, 'persona-revision');
  await api.personaScope.saveVersioned({ enabled: true, policy: 'shared' }, 'scope-revision');
  await api.memory.read({ kind: 'group', id: 'group-fixture' });
  await api.memory.factRead({
    id: 'fact-fixture',
    scope: 'chat',
    chatId: 'group-fixture',
  });
  await api.memory.factVersioned({
    action: 'meta',
    id: 'fact-fixture',
    scope: 'chat',
    chatId: 'group-fixture',
    pin: 0.4,
  }, 'fact-revision');

  const byUrl = (suffix) => calls.find((call) => String(call.url).endsWith(suffix));
  assert.deepEqual(JSON.parse(byUrl('/quick').options.body), {
    viaExt: '@panel',
    op: 'model.set',
    arg: { provider: 'fixture-provider', model: 'fixture-model' },
    chatId: 'group-fixture',
  });
  const versionedModel = calls.filter((call) => String(call.url).endsWith('/quick'))[1];
  assert.deepEqual(JSON.parse(versionedModel.options.body), {
    viaExt: '@panel',
    op: 'model.set',
    arg: {
      default: { provider: 'fixture-provider', model: 'fixture-model' },
      __revision: 'model-revision',
    },
    chatId: '',
  });
  assert.deepEqual(JSON.parse(byUrl('/setup/qr/poll').options.body), { taskId: 'task-fixture' });
  assert.deepEqual(JSON.parse(byUrl('/config?mode=patch').options.body), {
    enabled: true,
    __revision: 'config-revision',
  });
  assert.deepEqual(JSON.parse(byUrl('/desktop/onboarding').options.body), {
    schemaVersion: 1,
    currentStep: 'model',
    __revision: 'onboarding-revision',
  });
  assert.deepEqual(JSON.parse(byUrl('/personas/save').options.body), {
    id: 'fixture-persona',
    raw: 'fixture text',
    __revision: 'persona-revision',
  });
  assert.deepEqual(JSON.parse(byUrl('/persona/scope/save').options.body), {
    enabled: true,
    policy: 'shared',
    __revision: 'scope-revision',
  });
  assert.equal(
    calls.some((call) => String(call.url).endsWith('/memory?chatId=group-fixture')),
    true,
  );
  assert.equal(
    calls.some((call) => String(call.url).endsWith(
      '/memory/fact?id=fact-fixture&scope=chat&chatId=group-fixture',
    )),
    true,
  );
  assert.deepEqual(JSON.parse(byUrl('/memory/fact').options.body), {
    action: 'meta',
    id: 'fact-fixture',
    scope: 'chat',
    chatId: 'group-fixture',
    pin: 0.4,
    __revision: 'fact-revision',
  });
  requestScope.dispose();
});

test('write timeout and response parsing failures are not retryable and never replay', async () => {
  const timers = manualTimers();
  let calls = 0;
  const requestScope = createRequestScope({
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
  });
  const api = createApi({
    fetch: () => {
      calls += 1;
      return new Promise(() => {});
    },
    requestScope,
  });
  const started = api.post('/setup/start', {}, { timeoutMs: 30 });
  await Promise.resolve();
  await Promise.resolve();
  timers.fire();
  const timedOut = await started;
  assert.equal(calls, 1, 'write timeout must not replay');
  assert.equal(timedOut.retryable, false);
  assert.equal(timedOut.mayHaveCommitted, true);

  const invalid = createApi({
    fetch: async () => textResponse('not-json', 502),
    requestScope,
  });
  const writeFailure = await invalid.post('/setup/start', {});
  assert.equal(writeFailure.mayHaveCommitted, true);
  assert.equal(writeFailure.retryable, false);

  const serverError = await createApi({
    fetch: async () => jsonResponse({ ok: false, message: 'upstream failed' }, 503),
    requestScope,
  }).post('/setup/start', {});
  assert.equal(serverError.mayHaveCommitted, true);
  assert.equal(serverError.retryable, false);

  const emptyFailure = await createApi({
    fetch: async () => textResponse('', 204),
    requestScope,
  }).post('/setup/start', {});
  assert.equal(emptyFailure.mayHaveCommitted, true);
  assert.equal(emptyFailure.retryable, false);

  const unreadable = createApi({
    fetch: async () => ({
      status: 200,
      text: async () => { throw new Error('stream failed'); },
    }),
    requestScope,
  });
  const readFailure = await unreadable.post('/setup/start', {});
  assert.equal(readFailure.mayHaveCommitted, true);
  assert.equal(readFailure.retryable, false);
  requestScope.dispose();
});

test('config draft requires revision and retains changes after conflict', () => {
  assert.throws(
    () => createConfigDraft({ config: { persona: { current: 'default' } } }).toRequest(),
    /revision is required/,
  );
  const draft = createConfigDraft({
    config: { persona: { current: 'default' }, speakUp: { prompt: 'keep' } },
    revision: 'r1',
  });
  draft.applyChanges({ persona: { current: 'teacher' } });
  assert.deepEqual(draft.toRequest('patch').body, {
    persona: { current: 'teacher' },
    __revision: 'r1',
  });
  draft.consume({
    kind: 'conflict',
    message: 'stale',
    currentRevision: 'r2',
    current: { persona: { current: 'snarky' }, speakUp: { prompt: 'remote' } },
  });
  assert.equal(draft.isDirty(), true);
  assert.deepEqual(draft.getChanges(), { persona: { current: 'teacher' } });
  assert.equal(draft.getRevision(), 'r1');
  assert.equal(draft.getConflict().currentRevision, 'r2');
  draft.rebase({
    revision: 'r2',
    config: { persona: { current: 'snarky' }, speakUp: { prompt: 'remote' } },
  });
  assert.equal(draft.toRequest().body.__revision, 'r2');
  assert.equal(draft.isDirty(), true);
});

test('shared onboarding keeps canonical store progress and succeeds on idempotent reread', async () => {
  const root = mkdtempSync(join(process.cwd(), 'test', '.phase2-roundtrip-'));
  const store = createDesktopOnboarding({ dataDir: root, now: () => 2_000 });
  const fetch = async (url, options = {}) => {
    assert.equal(String(url), '/roost/api/desktop/onboarding');
    if ((options.method || 'GET') === 'GET') {
      const current = store.read();
      return jsonResponse({ ok: true, onboarding: current.onboarding, revision: current.revision });
    }
    const saved = store.save(JSON.parse(options.body));
    return jsonResponse(saved.body, saved.status);
  };
  const services = createClientServices({ fetch, now: () => 2_000 });
  try {
    const initial = await services.onboarding.read({ key: 'roundtrip:read' });
    assert.equal(initial.kind, 'ok');
    assert.equal(initial.value.onboarding.currentStep, 'environment');
    assert.strictEqual(initial.value.progress, initial.value.onboarding);

    const draft = structuredClone(initial.value.onboarding);
    draft.currentStep = 'model';
    draft.steps.model.saved = true;
    draft.steps.model.savedAt = 2_100;
    draft.steps.model.checkedAt = 2_200;
    draft.steps.model.targetFingerprint = 'fixture target';
    draft.steps.model.check = {
      status: 'failed',
      checkedAt: 2_200,
      targetFingerprint: 'fixture target',
    };
    const firstSave = await services.onboarding.save(
      draft,
      initial.value.revision,
      { key: 'roundtrip:save' },
    );
    assert.equal(firstSave.kind, 'ok');
    assert.equal(firstSave.value.onboarding.steps.model.saved, true);
    assert.equal(firstSave.value.onboarding.steps.model.check.status, 'failed');
    assert.match(firstSave.value.onboarding.steps.model.targetFingerprint, /^[0-9a-f]{64}$/);

    const rereadA = await services.onboarding.read({ key: 'roundtrip:read-a' });
    const rereadB = await services.onboarding.read({ key: 'roundtrip:read-b' });
    assert.equal(rereadA.value.revision, firstSave.value.revision);
    assert.equal(rereadB.value.revision, rereadA.value.revision);
    assert.equal(
      rereadB.value.onboarding.steps.model.targetFingerprint,
      firstSave.value.onboarding.steps.model.targetFingerprint,
    );

    const secondSave = await services.onboarding.save(
      rereadA.value.onboarding,
      rereadA.value.revision,
      { key: 'roundtrip:save-again' },
    );
    assert.equal(secondSave.kind, 'ok');

    const reopened = createDesktopOnboarding({ dataDir: root, now: () => 3_000 }).read();
    assert.equal(reopened.revision, secondSave.value.revision);
    assert.equal(reopened.onboarding.steps.model.saved, true);
    assert.equal(reopened.onboarding.steps.model.check.status, 'failed');
  } finally {
    services.dispose();
    rmSync(root, { recursive: true, force: true });
  }
});

test('cancelled save blocks leave and preserves the dirty draft', async () => {
  const dirty = createDirtyForms({ now: () => 30 });
  let value = 'draft';
  dirty.register({
    id: 'persona',
    isDirty: () => true,
    getValue: () => value,
    save: async () => ({ kind: 'cancelled', reason: 'user' }),
    discard: () => { value = ''; },
  });
  const outcome = await dirty.requestLeave({ action: 'save', target: 'models' });
  assert.equal(outcome.kind, 'refused');
  assert.equal(dirty.hasDirty(), true);
  assert.equal(value, 'draft');
  dirty.dispose();
});

test('scope generation prevents old page responses from crossing a navigation', () => {
  const scope = createScopeContext({ kind: 'group', id: 'g1' });
  const old = scope.capture();
  assert.equal(old.isCurrent(), true);
  scope.set({ kind: 'c2c', id: 'u1' });
  assert.equal(old.isCurrent(), false);
  assert.deepEqual(scope.get(), { kind: 'c2c', id: 'u1' });
  assert.equal(scope.toQuery().chatId, 'u1');
});

test('navigation never falls back to the current model page', async () => {
  const services = createClientServices({ now: () => 40 });
  const missing = services.navigation.openModelSettings();
  assert.equal(missing.kind, 'refused');
  assert.equal(missing.field, 'openDshModelSettings');

  let modelSettingsCalls = 0;
  const opened = await services.navigation.openModelSettings({
    openDshModelSettings: () => { modelSettingsCalls += 1; },
  });
  assert.equal(opened.kind, 'ok');
  assert.equal(modelSettingsCalls, 1);
  assert.equal(P0_PANEL_IDS.models, 'roost-product-models');

  const refusedAdvanced = await services.navigation.openAdvancedManagement({
    selectPanel: async () => false,
  });
  assert.equal(refusedAdvanced.kind, 'refused');
  assert.equal(refusedAdvanced.field, 'selectPanel');
  const openedAdvanced = await services.navigation.openAdvancedManagement({
    selectPanel: async () => true,
  });
  assert.equal(openedAdvanced.kind, 'ok');
  services.dispose();
});

test('diagnostics whitelist redacts JSON, assignments, URL credentials and private keys', () => {
  const fakeCredential = 'fixture-credential';
  const fakePrivateKey = [
    ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
    'private-body',
    ['-----END', 'PRIVATE KEY-----'].join(' '),
  ].join('\n');
  const unsafe = [
    '{"apiKey":"json-fixture-secret","appSecret":"def-secret","authorization":"Bearer xyz"}',
    'token=ghi-secret appSecret=jkl-secret',
    'Authorization: Bearer raw-header-secret',
    ['https://reader:', fakeCredential, '@example.test/path'].join(''),
    ['C:\\Users\\', 'alice.name', '\\AppData\\Roaming'].join(''),
    'user alice.name',
    fakePrivateKey,
  ].join(' ');
  const cleaned = cleanMessage(unsafe);
  assert.doesNotMatch(
    cleaned,
    /abc-secret|def-secret|xyz|ghi-secret|jkl-secret|raw-header-secret|fixture-credential|private-body|alice\.name/,
  );
  assert.match(
    cleaned,
    /\{"apiKey":"\[redacted\]","appSecret":"\[redacted\]","authorization":"\[redacted\]"\}/,
  );
  assert.match(cleaned, /C:\\Users\\<redacted-user>\\AppData\\Roaming/);
  assert.match(cleaned, /user <redacted-user>/);

  const diagnostics = createDiagnosticsServices({ now: () => 50 });
  const preview = diagnostics.createPreview({
    versions: { product: '0.2', dsh: '0.2.3', token: 'bad-token' },
    status: {
      listening: true,
      chats: 3,
      statusErrors: ['{"token":"bad-token"} key=also-bad'],
      roost: { state: 'online', lastError: 'Bearer bad-token' },
    },
    setup: { running: true, bots: [{ appSecret: 'bad-secret' }] },
    config: { model: { default: { provider: 'p', model: 'm' } } },
    logs: [{ text: 'chat-private' }],
    chats: [{ text: 'chat-private' }],
    personas: [{ raw: 'persona-private' }],
    memory: [{ text: 'memory-private' }],
  });
  const json = JSON.stringify(preview);
  assert.doesNotMatch(json, /bad-token|bad-secret|chat-private|persona-private|memory-private/);
  assert.equal(preview.logs, undefined);
  assert.equal(preview.chats, undefined);
});

test('diagnostics download reuses a frozen preview without regenerating data', () => {
  let tick = 100;
  const diagnostics = createDiagnosticsServices({ now: () => tick });
  const input = {
    versions: { product: '0.2', dsh: '0.2.3' },
    status: {
      listening: true,
      chats: 3,
      roost: { state: 'online', transport: 'ws' },
    },
    setup: { running: true, hasCreds: true, bots: [{ id: 'fixture' }] },
    config: { model: { effort: 'medium', default: { provider: 'p', model: 'm' } } },
    safeHealth: { ok: true, checkedAt: 90 },
  };
  const preview = diagnostics.createPreview(input);
  const previewText = diagnostics.toJson(preview);
  assert.equal(preview.generatedAt, 100);
  assert.equal(Object.isFrozen(preview.status), true);
  assert.equal(Object.isFrozen(preview.status.roost), true);

  tick = 9_000;
  const saved = [];
  const direct = diagnostics.download(preview, {
    saveAs(payload) {
      saved.push(payload);
    },
  });
  assert.equal(direct.kind, 'ok');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].text, previewText);
  assert.equal(saved[0].preview, preview);
  assert.equal(saved[0].preview.generatedAt, 100);

  const fromOption = diagnostics.download(input, {
    preview,
    saveAs(payload) {
      saved.push(payload);
    },
  });
  assert.equal(fromOption.kind, 'ok');
  assert.equal(saved[1].text, previewText);

  const sameTimestamp = diagnostics.download(input, {
    checkedAt: 100,
    saveAs(payload) {
      saved.push(payload);
    },
  });
  assert.equal(sameTimestamp.kind, 'ok');
  assert.equal(saved[2].text, previewText);
  assert.equal(diagnostics.toJson(input, { checkedAt: 100 }), previewText);

  let forgedSaveCalled = false;
  const forged = diagnostics.download({}, {
    preview: JSON.parse(previewText),
    saveAs() {
      forgedSaveCalled = true;
    },
  });
  assert.equal(forged.kind, 'refused');
  assert.equal(forged.field, 'preview');
  assert.equal(forgedSaveCalled, false);
});

test('desktop status reads only status/setup/config and keeps last success as stale', async () => {
  let now = 100;
  let failDirectLink = false;
  let failAccount = false;
  let failSetup = false;
  let failConfig = false;
  let failModel = false;
  const calls = [];
  const api = {
    status: { read: async () => {
      calls.push('status');
      return ok({
        listening: true,
        roost: failDirectLink
          ? null
          : { state: 'online', transport: 'ws', bot: { id: 'main', name: 'bot' } },
      });
    } },
    setup: { read: async () => {
      calls.push('setup');
      return failSetup
        ? { kind: 'unavailable', message: 'setup unavailable', retryable: true, mayHaveCommitted: false }
        : ok({ desktopManaged: true, installed: true, running: true, hasCreds: true });
    } },
    config: { read: async () => {
      calls.push('config');
      return failConfig
        ? { kind: 'unavailable', message: 'config unavailable', retryable: true, mayHaveCommitted: false }
        : ok({
        enabled: true,
        model: { default: { provider: 'p', model: 'm' } },
        permissions: { owner: { tools: ['all'] } },
        });
    } },
    account: { bots: async () => {
      calls.push('account.bots');
      return failAccount
        ? { kind: 'unavailable', message: 'offline', retryable: true, mayHaveCommitted: false }
        : ok({ ok: true, bots: [{ id: 'main', online: true }] });
    } },
    models: { get: async () => {
      calls.push('models.get');
      return failModel
        ? { kind: 'unavailable', message: 'model unavailable', retryable: true, mayHaveCommitted: false }
        : ok({
          effective: { provider: 'dsh', model: 'global-default' },
          global: { provider: 'dsh', model: 'global-default' },
        });
    } },
  };
  const reader = createDesktopStatusReader({ api, now: () => now, staleAfterMs: 1_000 });
  assert.equal(reader.getSnapshot(), null);
  const published = [];
  const unsubscribe = reader.subscribe((snapshot) => published.push(snapshot));
  const first = await reader.read();
  assert.equal(reader.getSnapshot(), first);
  assert.deepEqual(published, [first]);
  assert.equal(first.directLink.connected, true);
  assert.equal(first.qq.online, true);
  assert.equal(first.response.enabled, true);
  assert.equal(first.model.state, 'configured');
  assert.equal(first.model.selection, 'explicit');
  assert.equal(first.model.credentials, 'unknown');
  assert.equal(first.model.tested, 'untested');
  failDirectLink = true;
  failAccount = true;
  failSetup = true;
  failConfig = true;
  failModel = true;
  now = 200;
  const second = await reader.read();
  assert.equal(reader.getSnapshot(), second);
  assert.deepEqual(published, [first, second]);
  assert.equal(second.service.stale, true);
  assert.equal(second.service.state, 'stale');
  assert.equal(second.directLink.stale, true);
  assert.equal(second.directLink.connected, true);
  assert.equal(second.qq.stale, true);
  assert.equal(second.qq.online, true);
  assert.equal(second.model.stale, true);
  assert.equal(second.model.state, 'stale');
  assert.equal(second.response.stale, true);
  assert.deepEqual(calls, [
    'status', 'setup', 'config', 'account.bots', 'models.get',
    'status', 'setup', 'config', 'account.bots', 'models.get',
  ]);

  const unknown = reader.shape({
    status: {},
    setup: { hasCreds: true, bots: [{ id: 'main' }] },
    config: { model: {}, permissions: {} },
    qqHealth: { ok: true, bots: [{ id: 'main' }] },
  });
  assert.equal(unknown.qq.state, 'unknown');
  assert.equal(unknown.model.state, 'unknown');
  assert.equal(unknown.response.state, 'unknown');

  const inherited = reader.shape({
    status: {},
    setup: {},
    config: { model: {} },
    modelState: {
      effective: { provider: 'dsh', model: 'global-default' },
      global: { provider: 'dsh', model: 'global-default' },
    },
  });
  assert.equal(inherited.model.state, 'configured');
  assert.equal(inherited.model.selection, 'inherited');
  assert.equal(inherited.model.credentials, 'unknown');
  assert.equal(inherited.model.tested, 'untested');
  const missing = reader.shape({
    config: { model: {} },
    modelState: { effective: { provider: 'deepseek-official', model: 'deepseek-flash' },
      routeCredentials: { 'deepseek-official': 'missing', 'deepseek-account': 'configured' } },
  });
  assert.equal(missing.model.state, 'unconfigured');
  assert.equal(missing.model.credentials, 'missing');
  assert.equal(missing.model.tested, 'untested');
  unsubscribe();
  await reader.read();
  assert.equal(published.length, 2);
  reader.dispose();
  assert.equal(reader.getSnapshot(), null);
});

test('client services unwrap the real config envelope for desktop status only', async () => {
  const calls = [];
  const config = {
    enabled: true,
    model: {
      default: { provider: 'config-provider', model: 'config-model' },
      byKind: {
        c2c: { provider: 'config-provider', model: 'c2c-model' },
      },
      byChat: {
        'group:g1': { provider: 'config-provider', model: 'chat-model' },
      },
      effort: 'high',
    },
    permissions: {
      owner: { tools: ['all'] },
      member: { tools: ['reply'] },
    },
    ownerAliases: ['owner-a', 'owner-b'],
  };
  const fetch = async (url) => {
    const path = String(url);
    calls.push(path);
    if (path === '/roost/api/status') {
      return jsonResponse({
        ok: true,
        listening: true,
        roost: { state: 'online', transport: 'ws' },
      });
    }
    if (path === '/roost/api/setup') {
      return jsonResponse({
        ok: true,
        desktopManaged: true,
        installed: true,
        running: true,
        hasCreds: true,
        ownerCount: 2,
      });
    }
    if (path === '/roost/api/config') {
      return jsonResponse({ ok: true, config, revision: 'config-r1' });
    }
    if (path === '/roost/api/account/bots') {
      return jsonResponse({
        ok: true,
        bots: [{ id: 'bot-a', online: true }],
      });
    }
    if (path === '/roost/api/quick') {
      return jsonResponse({
        ok: true,
        effective: null,
        global: { provider: 'dsh', model: 'global-model' },
        effort: '',
        revision: 'config-r1',
      });
    }
    throw new Error(`unexpected URL: ${path}`);
  };
  const services = createClientServices({ fetch, now: () => 5_000 });
  try {
    const status = await services.desktopStatus.read({ key: 'envelope:status' });
    assert.equal(status.response.state, 'enabled');
    assert.equal(status.response.enabled, true);
    assert.deepEqual(status.response.permissionTiers, ['owner', 'member']);
    assert.equal(status.response.ownerAliases, 2);
    assert.equal(status.model.state, 'configured');
    assert.equal(status.model.selection, 'explicit');
    assert.equal(status.model.provider, 'config-provider');
    assert.equal(status.model.model, 'config-model');
    assert.equal(status.model.effort, 'high');
    assert.deepEqual(status.model.byKind.c2c, {
      provider: 'config-provider',
      model: 'c2c-model',
      reasoningEffort: '',
    });
    assert.equal(status.model.byChatCount, 1);
    assert.equal(status.qq.online, true);

    const configOutcome = await services.api.config.read({
      key: 'envelope:api-contract',
    });
    assert.equal(configOutcome.kind, 'ok');
    assert.equal(configOutcome.value.ok, true);
    assert.equal(configOutcome.value.revision, 'config-r1');
    assert.deepEqual(configOutcome.value.config, config);

    assert.equal(calls.filter((path) => path === '/roost/api/config').length, 2);
  } finally {
    services.dispose();
  }
});

test('onboarding persists only fixed metadata and derives a conflict revision', () => {
  const root = mkdtempSync(join(process.cwd(), 'test', '.phase2-onboarding-'));
  try {
    const legacy = join(root, 'config.json');
    writeFileSync(legacy, '{"setup":{"wizardVersion":1}}', 'utf8');
    const store = createDesktopOnboarding({ dataDir: root, now: () => 500 });
    const first = store.read();
    const result = store.save({
      schemaVersion: 1,
      __revision: first.revision,
      currentStep: 'model',
      completed: false,
      skipped: false,
      checkedAt: 400,
      apiKey: 'secret',
      steps: {
        environment: {
          status: 'passed',
          checkedAt: 300,
          targetFingerprint: ['https:', '//fixture-user', ':fixture-value', '@example.test'].join(''),
          appSecret: 'secret',
        },
        arbitrary: { status: 'passed' },
      },
    });
    assert.equal(result.status, 200);
    const raw = readFileSync(store.file, 'utf8');
    assert.doesNotMatch(raw, /https:|secret|arbitrary|appSecret|apiKey/);
    const disk = JSON.parse(raw);
    assert.deepEqual(Object.keys(disk.steps), ONBOARDING_STEPS);
    assert.match(disk.steps.environment.targetFingerprint, /^[0-9a-f]{64}$/);
    assert.equal(disk.steps.environment.saved, true);
    assert.equal(disk.steps.environment.check.status, 'passed');
    assert.equal(readFileSync(legacy, 'utf8'), '{"setup":{"wizardVersion":1}}');

    const reread = store.read();
    const resaved = store.save({
      schemaVersion: 1,
      __revision: reread.revision,
      currentStep: 'permissions',
      steps: { qq: { saved: true, savedAt: 450 } },
    });
    assert.equal(resaved.status, 200);
    const reopened = createDesktopOnboarding({ dataDir: root, now: () => 600 }).read();
    assert.equal(reopened.revision, resaved.body.revision);
    assert.equal(reopened.onboarding.steps.environment.saved, true);

    const conflict = store.save({
      schemaVersion: 1,
      __revision: first.revision,
      currentStep: 'completion',
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.onboarding.currentStep, 'permissions');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('corrupt onboarding is quarantined and exposed instead of silently overwritten', () => {
  const root = mkdtempSync(join(process.cwd(), 'test', '.phase2-corrupt-'));
  try {
    const desktopDir = join(root, 'desktop');
    mkdirSync(desktopDir, { recursive: true });
    const file = join(desktopDir, 'phase2-onboarding.json');
    writeFileSync(file, '{not-json', 'utf8');
    const read = createDesktopOnboarding({ dataDir: root, now: () => 900 }).read();
    assert.equal(read.warning.code, 'onboarding_store_corrupt');
    assert.match(read.warning.quarantineFile, /^phase2-onboarding\.json\.corrupt-900/);
    assert.equal(readFileSync(join(desktopDir, read.warning.quarantineFile), 'utf8'), '{not-json');
    assert.equal(read.onboarding.currentStep, 'environment');
    assert.deepEqual(
      readdirSync(desktopDir).sort(),
      ['phase2-onboarding.json.corrupt-900'],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function jsonResponse(value, status = 200) {
  return textResponse(JSON.stringify(value), status);
}

function textResponse(text, status = 200) {
  return {
    status,
    text: async () => text,
  };
}

function manualTimers() {
  let sequence = 0;
  const pending = new Map();
  return {
    setTimeout(handler) {
      const id = ++sequence;
      pending.set(id, handler);
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
    fire() {
      const [id, handler] = pending.entries().next().value || [];
      if (!handler) return;
      pending.delete(id);
      handler();
    },
  };
}
