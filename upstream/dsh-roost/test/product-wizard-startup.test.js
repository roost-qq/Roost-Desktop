import assert from 'node:assert/strict'
import test from 'node:test'

import {
  emptyWizardProgress,
  inspectSavedSteps,
  normalizeWizardProgress,
  updateWizardProgress,
  wizardRows,
  wizardTargetFingerprint,
} from '../client/src/product/home-pages.js'

const account = { provider: 'deepseek-account', model: 'deepseek-flash' }
const official = { ...account, provider: 'deepseek-official' }
const bot = { id: 'main', appId: '123456789', online: true }
const rules = { tools: false, group: { mention: true, everyone: false } }
const subscription = { enabled: true, configured: true, subscribed: true }

// Capture the saved projections independently of the startup inspector. The old
// model projection intentionally lacked a credential/configuration revision.
async function fixture({ selection = account, legacy = false, untested = false } = {}) {
  const targets = {
    environment: { installed: true, desktopManaged: true, ...(legacy && { version: '1.2.7' }) },
    model: { ...selection, effort: '', selection: 'explicit', ...(!legacy && { profileRevision: 'profile-1' }) },
    qq: bot,
    directLink: { step: 'ready', ...subscription },
    permissions: { enabled: true, permissions: rules },
  }
  let progress = emptyWizardProgress()
  for (const [id, target] of Object.entries(targets)) {
    progress = updateWizardProgress(progress, id, 'saved', {}, 100)
    progress = updateWizardProgress(progress, id, 'checked', {
      checked: true,
      localOnly: id === 'model' && untested,
      targetFingerprint: await wizardTargetFingerprint(target),
    }, 101)
  }
  progress = updateWizardProgress(progress, 'completion', 'saved', { currentStep: 'completion' }, 102)
  assert.equal(progress.completed, true)
  const sources = {
    '/setup': { installed: true, desktopManaged: true, version: '1.2.8', running: true },
    '/account/bots': { current: 'main', bots: [{ ...bot }] },
    '/roost/pair': { step: 'ready', self: { enabled: true, subscribed: true, tokenSet: true } },
    '/config': { config: { enabled: true, permissions: structuredClone(rules) } },
    model: {
      defaultSel: selection, effective: selection,
      routeCredentials: { 'deepseek-official': 'configured', 'deepseek-account': 'configured' },
      wizardModel: { revision: 'profile-1', test: untested ? 'untested' : 'passed' },
    },
  }
  const reads = []
  const effects = []
  const api = {
    async get(path) {
      reads.push(path)
      if (sources[path] instanceof Error) throw sources[path]
      return sources[path]
    },
    async post(path) { effects.push(path) },
    models: {
      get: () => api.get('model'),
      ping: () => effects.push('ping'),
      set: () => effects.push('set'),
    },
  }
  async function scan(saved = progress, options = {}) {
    reads.length = 0
    const before = structuredClone(saved)
    const live = await inspectSavedSteps(api, saved, options)
    const rows = wizardRows(saved, live)
    assert.deepEqual(saved, before, 'automatic checks must not mutate the stored progress')
    assert.deepEqual(effects, [], 'automatic checks must never call the model, pair or write')
    return {
      ...Object.fromEntries(rows.map(row => [row.id, row])),
      alerts: rows.filter(row => row.reason).map(row => row.id),
      live,
    }
  }
  return { progress, sources, reads, scan }
}

test('unchanged startup checks reuse dashboard reads and do not issue a connection test', async () => {
  const { scan, progress, sources, reads } = await fixture()
  const cached = { ...sources }
  delete cached['/roost/pair']
  const result = await scan(progress, { sources: cached })
  assert.deepEqual(reads, ['/roost/pair'])
  assert.deepEqual(result.alerts, [])
  for (const id of ['environment', 'model', 'qq', 'directLink', 'permissions']) {
    assert.equal(result[id].verified, true, id)
  }
  assert.equal(result.completion.verified, undefined)
  assert.equal(wizardRows(progress, result.live, true).find(s => s.id === 'model').status, '待处理')
})

test('legacy model fingerprints match the same model without treating local checks as connectivity proof', async () => {
  const { progress, sources, scan } = await fixture({ legacy: true })
  // Older records only saved the outer step status and fingerprint.
  delete progress.steps.model.check
  const saved = normalizeWizardProgress(progress)
  sources.model.wizardModel.test = 'untested'
  const pending = await scan(saved)
  assert.equal(pending.model.status, '待测试')
  assert.equal(pending.model.verified, undefined)
  assert.deepEqual(pending.alerts, ['model'])
  sources.model.wizardModel.test = 'passed'
  assert.deepEqual((await scan(saved)).alerts, [])
  sources.model.effective = official
  assert.equal((await scan(saved)).model.status, '需复查')
})

test('a deliberately untested saved model stays neutral until a test succeeds or fails', async () => {
  const { progress, sources, scan } = await fixture({ untested: true })
  assert.equal(progress.steps.model.check.status, 'checked')
  const initial = await scan()
  assert.equal(initial.model.status, '待测试')
  assert.deepEqual(initial.alerts, [])
  sources.model.wizardModel.test = 'failed'
  const failed = await scan()
  assert.deepEqual(failed.alerts, ['model'])
  assert.equal(failed.model.status, '待处理')
  assert.match(failed.model.reason, /登录/)
  assert.doesNotMatch(failed.model.reason, /API Key/)
  sources.model.wizardModel.test = 'passed'
  assert.equal((await scan()).model.verified, true)
})

for (const [selection, other, hint] of [
  [account, official, /登录/],
  [official, account, /API Key/],
]) {
  test('model startup checks only the selected credential route: ' + selection.provider, async () => {
    const { sources, scan } = await fixture({ selection })
    sources.model.routeCredentials[other.provider] = 'missing'
    assert.deepEqual((await scan()).alerts, [])
    sources.model.routeCredentials[other.provider] = 'configured'
    sources.model.routeCredentials[selection.provider] = 'missing'
    const state = await scan()
    assert.equal(state.model.status, '待处理')
    assert.match(state.model.reason, hint)
    assert.deepEqual(state.alerts, ['model'])
  })
}

test('rotating credentials invalidates the previous test even when the provider and model names match', async () => {
  const { progress, sources, scan } = await fixture({ selection: official })
  sources.model.wizardModel = { revision: 'profile-2', test: 'untested' }
  const change = await scan()
  assert.equal(change.model.status, '需复查')
  assert.deepEqual(change.alerts, ['model'])
  const confirmed = updateWizardProgress(progress, 'model', 'checked', {
    checked: true, localOnly: true, targetFingerprint: change.live.model.fingerprint,
  }, 120)
  assert.deepEqual((await scan(confirmed)).alerts, [])
  assert.equal((await scan(confirmed)).model.status, '待测试')
  assert.deepEqual(confirmed.steps.qq, progress.steps.qq)
})

test('upgrading the built-in service is quiet but a missing service requires attention', async () => {
  const { sources, scan } = await fixture({ legacy: true })
  sources['/setup'].version = '2.0.0'
  assert.equal((await scan()).environment.verified, true)
  sources['/setup'].installed = false
  assert.deepEqual((await scan()).alerts, ['environment'])
})

test('fresh, skipped, reopened and explicitly excluded steps do not cause startup reads', async () => {
  const { progress, reads, scan } = await fixture()
  await scan(emptyWizardProgress())
  assert.deepEqual(reads, [])
  const skipped = updateWizardProgress(progress, 'model', 'skipped', {}, 120)
  assert.equal(skipped.completed, false)
  assert.equal(skipped.skipped, true)
  const result = await scan(skipped, { exclude: 'qq' })
  assert.deepEqual(reads.sort(), ['/config', '/roost/pair', '/setup'])
  assert.equal(result.model.status, '已跳过')
  assert.deepEqual(result.alerts, [])
  const reopened = updateWizardProgress(skipped, 'model', 'reopened', {}, 121)
  assert.equal(reopened.skipped, false)
  assert.equal(reopened.steps.model.check.targetFingerprint, '')
  assert.equal((await scan(reopened)).model.status, '待设置')
  assert.ok(!reads.includes('model'))
})

test('a transient QQ disconnect is not an AppID change, even when the service is stopped', async () => {
  const { progress, sources, scan } = await fixture()
  const current = sources['/account/bots'].bots[0]
  current.online = false
  const offline = await scan()
  assert.equal(offline.qq.status, '待上线')
  assert.deepEqual(offline.alerts, [])
  current.appId = '987654321'
  assert.deepEqual((await scan()).alerts, ['qq'])
  current.online = true
  assert.equal((await scan()).qq.status, '需复查')
  sources['/setup'].running = false
  sources['/setup'].bots = [{ id: 'main', appId: bot.appId }]
  assert.deepEqual((await scan(progress, { sources })).alerts, [])
  sources['/setup'].bots[0].appId = current.appId
  assert.deepEqual((await scan(progress, { sources })).alerts, ['qq'])
})

test('a read error never marks a saved step as verified or triggers a false settings-change reminder', async () => {
  const { sources, scan } = await fixture()
  sources['/config'] = new Error('fixture only')
  sources.model = { stale: true }
  const result = await scan()
  assert.equal(result.permissions.status, '暂不可用')
  assert.equal(result.model.status, '暂不可用')
  assert.equal(result.qq.verified, true)
  assert.deepEqual(result.alerts, [])
})

test('a normal subscription cannot clear a failed direct-link self-test', async () => {
  const { progress, sources, scan } = await fixture()
  const failed = updateWizardProgress(progress, 'directLink', 'checked', {
    checked: false, targetFingerprint: progress.steps.directLink.check.targetFingerprint,
  }, 120)
  assert.equal(failed.completed, false)
  const result = await scan(failed)
  assert.equal(result.directLink.status, '待处理')
  assert.deepEqual(result.alerts, ['directLink'])
  sources['/roost/pair'].self.subscribed = false
  const reconnecting = await scan(progress)
  assert.equal(reconnecting.directLink.status, '待连接')
  assert.deepEqual(reconnecting.alerts, [])
})

test('permission key order does not trigger repair, a rule or master switch change does', async () => {
  const { sources, scan } = await fixture()
  const config = sources['/config'].config
  config.permissions = { group: { everyone: false, mention: true }, tools: false }
  assert.deepEqual((await scan()).alerts, [])
  config.permissions.group.mention = false
  assert.deepEqual((await scan()).alerts, ['permissions'])
  config.permissions = rules
  config.enabled = false
  assert.deepEqual((await scan()).alerts, ['permissions'])
})
