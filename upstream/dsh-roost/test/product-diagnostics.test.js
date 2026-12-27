import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildDiagnosticHealth,
  buildDiagnosticVersions,
  buildDiagnosticsInput,
  diagnosticCards,
  diagnosticSummary,
  readLatestReview,
  readDesktopMetadataProjection,
  redactDiagnosticText,
} from '../client/src/product/diagnostics-panel.js'
import { createDiagnosticsServices } from '../client/src/shared/diagnostics.js'
import { createRequestScope } from '../client/src/shared/request-scope.js'

const secretToken = `sk-${'a'.repeat(28)}`
const secretAppSecret = `app-${'b'.repeat(36)}`
const privateLog = 'CHAT_BODY_MUST_NOT_EXPORT'
const memoryBody = 'MEMORY_BODY_MUST_NOT_EXPORT'

test('read-only diagnosis separates registration, subscription, model and review without exposing review bodies', async () => {
  const requests = []
  const snapshot = {
    service: { installed: true, running: true },
    qq: { online: false, takenOver: true, state: 'offline' },
    directLink: { connected: false, state: 'checking' },
    model: { state: 'configured', tested: 'untested' },
    response: { enabled: false, reviewEnabled: true },
  }
  const review = await readLatestReview({ async get(path) {
    requests.push(path)
    return { kind: 'ok', value: { ok: true, items: [{ decision: 'blocked', at: 202, text: privateLog, chatId: secretToken }] } }
  } })
  assert.deepEqual(requests, ['/review/log?limit=1'])
  assert.deepEqual(review, { at: 202, decision: 'blocked' })
  const cards = diagnosticCards(snapshot, review)
  assert.deepEqual(cards.map(c => c.status.label), ['运行中', '其他设备已接管', '未接通', '已配置，待验证', '已暂停', '已开启'])
  assert.deepEqual(cards.at(-1).route, { section: 'settings', page: 'automation', tab: 'review' })
  assert.match(cards.at(-1).detail, /拦截/)
  assert.doesNotMatch(JSON.stringify([cards, buildDiagnosticsInput({ snapshot })]), /CHAT_BODY|sk-|blocked|reviewEnabled/)
  const changed = diagnosticCards({ ...snapshot,
    directLink: { stale: true, connected: true }, model: { state: 'configured', tested: 'failed' },
  }, { decision: 'released' })
  assert.equal(changed[2].status.label, '待确认')
  assert.equal(changed[3].status.label, '测试未通过')
  assert.match(changed.at(-1).detail, /已放行/)
  assert.doesNotMatch(changed.at(-1).detail, /拦截/)
  assert.equal(buildDiagnosticHealth({ directLink: { stale: true, connected: true } }).connected, undefined)
})

test('copy and export reject unstructured data even inside allowed fields', () => {
  const sensitive = 'private-name /home/local-path pasted-message https://example.invalid/ ' + secretToken
  const snapshot = {
    checkedAt: 1000,
    service: { installed: true, running: false, listening: false, port: 443, reason: 'EADDRINUSE ' + sensitive, version: sensitive },
    qq: { online: sensitive, owners: sensitive, configured: sensitive },
    directLink: { state: sensitive, transport: sensitive, transportPreference: sensitive, lastError: 'ECONNRESET ' + sensitive },
    model: { default: { provider: sensitive, model: sensitive }, effort: sensitive, credentials: sensitive, tested: sensitive },
    response: { enabled: sensitive },
    errors: ['TIMEOUT ' + sensitive],
  }
  const source = { snapshot, desktopMetadata: { productRelease: '0.4.0-beta.8', dshCoreVersion: sensitive },
    support: { version: '1.5.0', build: sensitive, frameworkVersion: sensitive } }
  const summary = diagnosticSummary(source)
  const json = createDiagnosticsServices().toJson(buildDiagnosticsInput(source))
  assert.doesNotMatch(summary + json, /private-name|local-path|pasted-message|example\.invalid|sk-|443/)
  assert.match(summary, /0\.4\.0-beta\.8/)
  assert.match(summary, /QQ 服务进程 已停止 · 本地端口 未监听/)
  assert.match(summary, /下一步 · 检查是否重复启动/)
  assert.match(json, /CONNECTION_FAILED/)
  assert.deepEqual(JSON.parse(json).errors, ['EADDRINUSE', 'TIMEOUT'])
})

test('summary orders actionable blockers and never treats stale connections as verified', () => {
  const snapshot = {
    service: { running: true, listening: true, port: 2345 },
    qq: { online: true },
    directLink: { connected: true, subscribed: null },
    model: { state: 'configured', tested: 'failed' },
    response: { enabled: false },
  }
  const report = () => diagnosticSummary({ snapshot })
  assert.match(report(), /本地端口 2345/)
  assert.match(report(), /下一步 · 请在直连页/)
  snapshot.directLink.subscribed = true
  assert.match(report(), /下一步 · 收到消息后不会自动回复/)
  snapshot.response.enabled = true
  assert.match(report(), /下一步 · 请查看模型页/)
  snapshot.model.tested = 'passed'
  assert.match(report(), /下一步 · 请在 QQ 私聊/)
  snapshot.service.stale = snapshot.qq.stale = snapshot.directLink.stale = true
  assert.doesNotMatch(report(), /2345|QQ 账号 · 在线|已订阅|服务进程 运行中/)
  assert.match(report(), /下一步 · 未读到最新状态/)
  assert.match(diagnosticSummary(), /暂|稍后/)
})

test('desktop diagnostics download masks legacy links and managed session fields', () => {
  const markers = ['fixture-key', 'fixture-password', 'fixture-session', 'fixture-ticket']
  const statusErrors = [
    'accessKey=' + markers[0], 'loginPassword=' + markers[1],
    'x-roost-desktop-auth: ' + markers[2], 'roost_sid=' + markers[3],
    'http://localhost/?key=' + markers[0],
  ]
  for (const value of statusErrors) assert.doesNotMatch(redactDiagnosticText(value), /fixture-/)
  const service = createDiagnosticsServices({ now: () => 101 })
  let downloaded
  service.download({ statusErrors }, { saveAs: ({ text }) => { downloaded = text } })
  assert.equal(JSON.parse(downloaded).errors.length, statusErrors.length)
  assert.doesNotMatch(downloaded, /fixture-/)
})

test('diagnostic errors redact embedded JSON secrets and Windows usernames', () => {
  const message = `render failed C:\\Users\\alice.real\\AppData\\Local `
    + `{"token":"${secretToken}","appSecret":"${secretAppSecret}","message":"not-a-raw-log"}`
  const cleaned = redactDiagnosticText(message)
  assert.doesNotMatch(cleaned, /alice\.real/)
  assert.doesNotMatch(cleaned, new RegExp(secretToken))
  assert.doesNotMatch(cleaned, new RegExp(secretAppSecret))
  assert.match(cleaned, /\[redacted-user]/)
  assert.match(cleaned, /\[redacted]/)
})

test('whitelist export excludes raw logs, chat, persona and memory bodies', () => {
  const snapshot = {
    checkedAt: 100,
    service: {
      state: 'ready',
      installed: true,
      running: true,
      listening: true,
      port: 1234,
      source: 'desktop+/setup',
      checkedAt: 100,
    },
    qq: { state: 'online', configured: true, owners: 1, source: '/status', checkedAt: 100 },
    directLink: { state: 'ready', connected: true, source: '/status.roost', checkedAt: 100 },
    model: { provider: 'provider', model: 'model', source: '/config', checkedAt: 100 },
    response: { state: 'configured', enabled: true, source: '/config', checkedAt: 100 },
    errors: [
      `C:\\Users\\alice.real\\AppData {"token":"${secretToken}","appSecret":"${secretAppSecret}"}`,
    ],
    logs: [{ message: privateLog }],
    chat: { content: privateLog },
    persona: { body: memoryBody },
    memory: { body: memoryBody },
  }
  const input = buildDiagnosticsInput({
    snapshot,
    support: { versions: { dsh: '1.0', roost: '1.0' }, health: { ok: true } },
  })
  const diagnostics = createDiagnosticsServices({ now: () => 101 })
  const text = diagnostics.toJson(input)
  assert.doesNotMatch(text, /CHAT_BODY_MUST_NOT_EXPORT/)
  assert.doesNotMatch(text, /MEMORY_BODY_MUST_NOT_EXPORT/)
  assert.doesNotMatch(text, /alice\.real/)
  assert.doesNotMatch(text, new RegExp(secretToken))
  assert.doesNotMatch(text, new RegExp(secretAppSecret))
  assert.doesNotMatch(text, /"entries"/)
  assert.doesNotMatch(text, /"logs"/)
  assert.match(text, /redacted-user/)
})

test('real host and desktop version sources fill product, dsh, roost and qqBot', () => {
  const support = {
    ok: true,
    version: '1.4.12',
    frameworkVersion: '1.2.5',
    frameworkRunning: true,
  }
  const desktopMetadata = {
    productRelease: '0.2.0-beta.1',
    dshCoreVersion: '0.2.3-alpha.3',
  }
  const snapshot = {
    checkedAt: 123,
    service: {
      state: 'stopped',
      installed: true,
      running: false,
      listening: false,
      checkedAt: 120,
    },
    qq: { configured: true },
    directLink: { connected: false },
    model: {},
    response: {},
  }
  const input = buildDiagnosticsInput({ snapshot, support, desktopMetadata })
  assert.deepEqual(input.versions, {
    product: '0.2.0-beta.1',
    dsh: '0.2.3-alpha.3',
    roost: '1.4.12',
    qqBot: '1.2.5',
  })
  assert.deepEqual(input.safeHealth, {
    installed: true,
    running: false,
    listening: false,
    configured: true,
    connected: false,
    state: 'stopped',
    checkedAt: 123,
  })
  assert.equal(Object.hasOwn(input.versions, 'build'), false)
  assert.equal(Object.hasOwn(input.safeHealth, 'ok'), false)
})

test('missing desktop metadata never substitutes another component version', () => {
  const versions = buildDiagnosticVersions({
    version: '1.4.12',
    frameworkVersion: '1.2.5',
  }, null)
  assert.deepEqual(versions, {
    roost: '1.4.12',
    qqBot: '1.2.5',
  })
  assert.equal(buildDiagnosticHealth({ service: {}, qq: {}, directLink: {} }).checkedAt, undefined)
})

test('desktop metadata uses one bounded generation and ignores the superseded late read', async () => {
  const requestScope = createRequestScope()
  let calls = 0
  let resolveFirst
  const services = {
    requestScope,
    desktopMetadata: {
      read() {
        calls += 1
        if (calls === 1) {
          return new Promise((resolve) => {
            resolveFirst = resolve
          })
        }
        return Promise.resolve({
          productRelease: '0.2.0-beta.1',
          dshCoreVersion: '0.2.3-alpha.3',
        })
      },
    },
  }
  const first = readDesktopMetadataProjection(services)
  await new Promise((resolve) => setImmediate(resolve))
  const second = readDesktopMetadataProjection(services)
  const [superseded, current] = await Promise.all([first, second])
  resolveFirst({
    productRelease: '0.1.0-old',
    dshCoreVersion: '0.1.0-old',
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(superseded.kind, 'cancelled')
  assert.equal(superseded.reason, 'superseded')
  assert.deepEqual(current.value, {
    productRelease: '0.2.0-beta.1',
    dshCoreVersion: '0.2.3-alpha.3',
  })
  requestScope.dispose()
})

test('frozen diagnostic preview stays byte-identical after clock advances', () => {
  let clock = 1_000
  const diagnostics = createDiagnosticsServices({ now: () => clock })
  const preview = diagnostics.createPreview({
    versions: { product: '0.2.0', dsh: '1.0.0' },
    status: { listening: true, actualPort: 1234 },
    statusErrors: ['{"token":"hidden"}'],
  })
  const frozenText = diagnostics.toJson(preview)
  clock = 99_000
  let saved = null
  const outcome = diagnostics.download(preview, {
    saveAs(payload) {
      saved = payload
    },
  })
  assert.equal(outcome.kind, 'ok')
  assert.equal(saved.text, frozenText)
  assert.equal(saved.preview.generatedAt, preview.generatedAt)
  assert.equal(saved.preview.generatedAt, 1_000)
})

