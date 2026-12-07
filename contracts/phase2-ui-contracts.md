# Roost Phase 2 UI Contracts

This file freezes the shared client surface used by product views. Product and
app code inject one service object; shared modules do not register navigation,
slots, lifecycle owners, databases, or persistent user state at module load.

## Client service factory

File: `upstream/dsh-roost/client/src/shared/index.js`

```js
createClientServices({
  fetch,
  now = Date.now,
  location,
  navigationAdapters = location,
}) => Object.freeze({
  api,
  requestScope,
  configDraft,
  scopeContext,
  dirtyForms,
  diagnostics,
  desktopStatus,
  navigation,
  navigationAdapters,
  modelSettings,
  onboarding,
  dispose,
})
```

`configDraft(options)` creates a `createConfigDraft(options)` instance.
`modelSettings.open(adapters)` is an alias for
`navigation.openModelSettings(adapters)`.

## UiOutcome

All API and service operations resolve to a value-shaped result:

```js
{ kind: 'ok', value, checkedAt, status? }
{ kind: 'conflict', message, currentRevision, current, httpStatus, value?, status? }
{ kind: 'refused', message, field?, code?, httpStatus?, value?, status? }
{ kind: 'unavailable', message, retryable, mayHaveCommitted, code?, httpStatus?, value?, status? }
{ kind: 'cancelled', reason }
```

Business status such as QR `pending|done|expired|error` is retained at both
`outcome.status` and `outcome.value.status` when present.

For non-success HTTP responses and HTTP 200 `{ok:false}`, the refusal message
comes from a non-empty string `value.message`, then a non-empty string
`value.error`, then a non-empty string `value.error.message`; otherwise the
adapter uses its generic HTTP fallback. Messages pass through the shared
bounded `cleanMessage` redaction and are never produced by stringifying the
response payload.

Writes are single-attempt. A request that may have reached the authority returns
`retryable: false` and `mayHaveCommitted: true`. This includes timeout after the
operation started, 5xx, invalid JSON, empty success body, response-read failure,
and cancellation after a write started. Callers must read back state before
offering a manual action.

## API paths and bodies

File: `upstream/dsh-roost/client/src/shared/api.js`

Base path: `/roost/api`.

```js
api.request(path, { method, body, headers, key, scope, signal, timeoutMs, write, onTimeout })
api.get(path, options)
api.post(path, body, options)
api.quick(op, arg = {}, { scope, chatId, signal, key, timeoutMs, ... })
```

`api.quick` sends exactly:

```js
{
  viaExt: '@panel',
  op,
  arg,
  chatId: String(options.chatId ?? '')
}
```

### P0 adapters

```js
api.status.read(options)
api.setup.read(options)
api.setup.start(options)
api.setup.stop(options)
api.setup.bindOwner({ openid, remove }, options)
api.setup.createBot({ name, appId, appSecret }, options)
api.setup.qrStart(options)
api.setup.qrPoll(taskId, options) // body: { taskId }

api.registrations.list(options)

api.config.read(options)
api.config.patch(patch, revision, options)
api.config.full(config, revision, options)
// POST /config?mode=patch|full; body always carries top-level __revision

api.directLink.inspect(options)
api.directLink.enable(body, options)
api.directLink.disable(options)
api.directLink.test(options)

api.models.get(arg = {}, options)
api.models.list(arg = {}, options) // explicit user action; may use model quota
api.models.ping(arg = {}, options) // explicit user action; may use model quota
api.models.set(arg = {}, options)
api.models.setVersioned(arg, revision, options)

api.personas.list(options)
api.personas.read(id, options)
api.personas.save(body, options)
api.personas.saveVersioned(body, revision, options)
api.personas.use(body, options)
api.personas.unuse(body, options)

api.personaScope.read(options)
api.personaScope.save(body, options)
api.personaScope.saveVersioned(body, revision, options)

api.memory.read({ kind, id }, options)
api.memory.browse(query, options)
api.memory.add(body, options)
api.memory.fact(body, options)
api.memory.factRead(query, options)
api.memory.factVersioned(body, revision, options)

api.chats.list(options)
api.account.bots(options)
api.logs.read(query, options)
api.onboarding.read(options)
api.onboarding.save(progress, revision, options)
```

### Resource revisions

New product writes must send the revision read from the same resource. Legacy
plugin calls without a revision remain accepted.

- Persona: `GET /personas/read?id=...` returns
  `revision = SHA-256(raw document)`. `POST /personas/save` accepts top-level
  `__revision`; stale writes return HTTP 409 with
  `{ ok:false, httpStatus:409, message, revision, current:{id,label,name,raw} }`.
- Persona scope: `GET /persona/scope` returns a revision hash of
  `{ wanted, policy, owner, byChat, marks }`. `POST /persona/scope/save` accepts
  top-level `__revision`; stale writes return the current safe snapshot and its
  revision with HTTP 409.
- Roost model selection: `quick model.get` reloads `cfg = loadConfig()` before
  returning both `modelStateOf(...)` and the current config-file revision.
  `quick model.set` accepts `arg.__revision`; conflict checking, the 409
  `current` snapshot, and its revision all use the same fresh disk snapshot
  before `setModelFor` is called.
- Config: `configDraft.toRequest()` refuses an empty revision.
- Memory fact: `GET /memory/fact?id=...&scope=global|chat&chatId=...` returns
  the exact fact and an independent revision derived only from that fact's
  current identity, text and metadata. `POST /memory/fact` accepts top-level
  `__revision`; stale writes return HTTP 409 with the current safe fact and
  revision. New product writes use `api.memory.factVersioned`; legacy callers
  without a revision remain accepted. Product must not use a prior `/memory`
  list snapshot as the concurrency token.
- Memory scopes fast path: `GET /memory?view=scopes&chatId=<optional>` returns
  exactly `{ok:true,chatId,scene,chats}`. It constructs `scene` and `chats`
  through the same host helper as default `/memory`, but returns before
  `memory.list`, `memory.listFull`, journal, graph, profile, event, or backup
  reads. Calls without `view=scopes` retain the complete legacy response.

## RequestScope

File: `upstream/dsh-roost/client/src/shared/request-scope.js`

```js
createRequestScope({
  now,
  setTimeout,
  clearTimeout,
  createAbortController,
}) => Object.freeze({
  capture(key, { write, timeoutMs, signal, onTimeout }) => token,
  run(key, operation, options) => Promise<UiOutcome | operation value>,
  isCurrent(tokenOrKey, generation?),
  cancel(key?),
  dispose(),
  size,
  disposed,
})
```

Token fields and methods:

```js
token.key
token.generation
token.signal
token.write
token.started
token.startedAt
token.isCurrent()
token.complete()
token.cancel(reason)
token.abort(reason)
token.dispose()
token.settle(value)
```

Semantics:

- A newer read with the same key supersedes the old read.
- An operation is not called if its token becomes stale before the operation
  microtask begins.
- A second write with the same key while the first is active returns
  `kind:'unavailable', code:'write_in_flight', retryable:false,
  mayHaveCommitted:false`; the first write is not cancelled and fetch is not
  called again.
- A write cancelled after it started returns
  `code:'write_result_unknown', mayHaveCommitted:true, retryable:false`.
- A timeout after a write started returns `code:'timeout',
  mayHaveCommitted:true, retryable:false`.
- Late resolve or reject is observed and discarded.
- Cancellation of a read is silent (`kind:'cancelled'`) and does not produce an
  error message.

## Config draft

File: `upstream/dsh-roost/client/src/shared/config-draft.js`

```js
createConfigDraft({ config, value, revision, scope })
```

Methods:

```js
get()
getBaseline()
getRevision()
getChanges()
isDirty()
hasRevision()
applyChanges(patch)
clearChanges()
toRequest('patch'|'full')
rebase({ config, revision })
consume(UiOutcome)
getConflict()
dispose()
```

`toRequest()` returns `{ mode, path, body, expectedRevision }`; `body` has a
non-empty top-level `__revision`. A 409 keeps `changes`, records
`currentRevision`/`diff`/`localChanges`, and does not replace the user's draft.

## Scope context

File: `upstream/dsh-roost/client/src/shared/scope-context.js`

Canonical scope: `{ kind:'global'|'chat'|'group'|'c2c'|'sender', id }`.
Aliases `private -> c2c`, `person|user -> sender`. A global scope forces `id` to
empty.

```js
createScopeContext(initial) => {
  normalize, get, set, capture, invalidate, toQuery, isGlobal, isReady,
  scopeKey, dispose
}
```

`capture()` returns `{ scope, key, generation, isCurrent() }`. Navigation or
scope changes invalidate the token even when the new scope later returns to the
same text.

## Dirty forms

File: `upstream/dsh-roost/client/src/shared/dirty-forms.js`

```js
createDirtyForms({ now }) => {
  register({ id, label, isDirty, getValue, save, discard, timeoutMs }),
  hasDirty,
  list,
  listBarrier,
  requestLeave({ action:'save'|'discard'|'continue', target, timeoutMs }),
  subscribe,
  dispose
}
```

One instance is injected through services. Cancelled, timed-out, failed, or
conflicting saves keep the dirty draft and prevent navigation. A cancelled save
returns `kind:'refused'`, never an allowed `ok`.

## Onboarding

Host route: `GET|POST /roost/api/desktop/onboarding`.

```js
services.onboarding.read(options) => Promise<UiOutcome>
services.onboarding.save(canonical, revision, options) => Promise<UiOutcome>
```

The save method also accepts an `{ onboarding, revision }` wrapper. Success and
conflict outcomes expose both `value.onboarding` and `value.progress`; they are
the same canonical object.

GET success:

```js
{ ok:true, onboarding, revision, warning? }
```

POST body adds top-level `__revision`. Success:

```js
{ ok:true, onboarding, revision }
```

Conflict:

```js
{
  ok:false,
  httpStatus:409,
  message,
  onboarding,
  revision
}
```

Canonical top level:

```js
{
  schemaVersion: 1,
  currentStep: 'environment|model|qq|directLink|permissions|completion',
  steps: {
    <fixed step>: {
      status,
      checkedAt,
      targetFingerprint,
      saved,
      savedAt,
      skipped,
      check: { status, checkedAt, targetFingerprint }
    }
  },
  completed,
  skipped,
  checkedAt
}
```

`status/checkedAt/targetFingerprint` are schema-v1 compatibility projections.
Save state and check state are independent. A failed check does not erase a
successful save. Incoming target text is stored only as SHA-256; an existing
64-hex fingerprint is preserved unchanged, making repeated reads idempotent.

The auxiliary file is
`<DSH_ROOST_DATA>/desktop/phase2-onboarding.json`. A malformed file is
quarantined with a visible `onboarding_store_corrupt` warning. The legacy
`/setup/wizard*` routes and files are not read or modified.

## Desktop status

File: `upstream/dsh-roost/src/desktop-status.js`

```js
createDesktopStatusReader({ api, now, staleAfterMs }) => {
  read(options) // alias: refresh
  subscribe(listener) -> unsubscribe
  getSnapshot()
  shape(parts)
  dispose()
}
shapeDesktopStatus({ status, setup, config, qqHealth, modelState })
```

Read-only sources: `/status`, `/setup`, `/config`, `/account/bots`, and
`quick model.get`. The model read is non-billing. The reader never sends QQ,
runs model tests, starts or stops services, or creates a database.

Each completed read publishes its frozen snapshot to `subscribe` listeners and
makes it available through `getSnapshot()`. The initial snapshot is `null`;
`dispose()` clears the cached snapshot and subscription list. Consumers can
call `read()` once and then use the shared snapshot without polling.

- `/status.roost.state` is direct-link transport state and does not imply QQ is
  online.
- QQ online comes only from `/account/bots` bot `online`/`state`; missing or
  partial data is `unknown`.
- Response enabled comes from top-level `config.enabled`.
- `config.permissions` supplies tool tiers only.
- Model selection can be explicit in `config.model.default` or inherited from
  `quick model.get` `effective/global`. Credentials remain `unknown` until a
  credentials describe adapter is integrated. No model test is implied.
- Failed sections retain the last successful flat section as `stale`.

## Diagnostics

File: `upstream/dsh-roost/client/src/shared/diagnostics.js`

```js
createDiagnosticsServices({ now }) => {
  createPreview(input),
  toJson(input),
  download(input, { filename, saveAs })
}
```

The preview is allowlisted to versions, bounded runtime scalars, counts, safe
model labels, safe health fields, and redacted errors. It does not include raw
logs, chat, persona text, memory text, tokens, credentials, app secrets, or
complete sensitive URLs. Error strings go through `cleanMessage`, which strips
HTML, JSON/query/header secrets, URL userinfo, private keys, Windows user path
segments, and bare user-context names.

## Navigation and panel IDs

File: `upstream/dsh-roost/client/src/shared/navigation.js`

```js
P0_PANEL_IDS = {
  home: 'roost-product-home',
  sessions: 'roost-product-sessions',
  connections: 'roost-product-connections',
  models: 'roost-product-models',
  personaMemory: 'roost-product-persona-memory',
  permissions: 'roost-product-permissions',
  settings: 'roost-product-settings',
  diagnostics: 'roost-product-diagnostics'
}
```

Compatibility panel IDs `roost` and `roost-desktop` remain accepted, with no new
section keys.

```js
NAVIGATION_TARGETS.modelSettings =
  { kind:'dsh-settings', section:'models' }
NAVIGATION_TARGETS.advancedManagement =
  { panelId:'roost-desktop' }
```

Adapters:

```js
selectPanel(panelId) => boolean | void | Promise<boolean | void>
route(productRoute) => boolean | void | Promise<boolean | void>
openDshModelSettings(section = 'models') => boolean | void | Promise<boolean | void>
```

Missing adapters and adapter `false` return `kind:'refused'`. Model settings
never fall back to the product models panel.
