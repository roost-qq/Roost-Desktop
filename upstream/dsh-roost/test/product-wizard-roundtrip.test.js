import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  emptyWizardProgress,
  normalizeWizardProgress,
  updateWizardProgress,
} from '../client/src/product/home-pages.js'
import { createClientServices } from '../client/src/shared/index.js'
import { createDesktopOnboarding } from '../src/desktop-onboarding.js'

function jsonResponse(status, body) {
  return {
    status,
    text: async () => JSON.stringify(body),
  }
}

function createHostFetch(store) {
  return async (url, init = {}) => {
    assert.equal(url, '/roost/api/desktop/onboarding')
    if ((init.method || 'GET') === 'GET') {
      const value = store.read()
      return jsonResponse(200, {
        ok: true,
        onboarding: value.onboarding,
        revision: value.revision,
      })
    }
    if (init.method === 'POST') {
      const body = JSON.parse(init.body)
      const value = store.save(body)
      return jsonResponse(value.status, value.body)
    }
    throw new Error(`unexpected method ${init.method}`)
  }
}

function progressOf(outcome) {
  assert.equal(outcome.kind, 'ok', outcome.message)
  assert.equal(outcome.value.onboarding, outcome.value.progress)
  return {
    progress: outcome.value.onboarding,
    revision: outcome.value.revision,
  }
}

test('canonical onboarding survives host, shared client and UI helper roundtrip', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'roost-product-onboarding-'))
  t.after(() => rmSync(dataDir, { recursive: true, force: true }))
  let clock = 1_000
  const now = () => ++clock
  const store = createDesktopOnboarding({ dataDir, now })
  const services = createClientServices({ fetch: createHostFetch(store), now })
  t.after(() => services.dispose())

  const initial = progressOf(await services.onboarding.read({
    key: 'test:onboarding:initial',
  }))
  assert.deepEqual(normalizeWizardProgress(initial.progress), normalizeWizardProgress(emptyWizardProgress()))

  const savedEnvironment = updateWizardProgress(
    initial.progress,
    'environment',
    'saved',
    { currentStep: 'model' },
    now(),
  )
  const firstSave = progressOf(await services.onboarding.save(
    savedEnvironment,
    initial.revision,
    { key: 'test:onboarding:save-environment', write: true },
  ))
  assert.equal(firstSave.progress.currentStep, 'model')
  assert.equal(firstSave.progress.steps.environment.saved, true)
  assert.equal(firstSave.progress.steps.environment.check.status, 'pending')
  assert.notEqual(firstSave.revision, initial.revision)

  const checkedEnvironment = updateWizardProgress(
    firstSave.progress,
    'environment',
    'checked',
    {
      checked: true,
      currentStep: 'model',
      targetFingerprint: 'desktop+/setup',
    },
    now(),
  )
  const secondSave = progressOf(await services.onboarding.save(
    checkedEnvironment,
    firstSave.revision,
    { key: 'test:onboarding:check-environment', write: true },
  ))
  const environment = secondSave.progress.steps.environment
  assert.equal(environment.saved, true)
  assert.equal(environment.check.status, 'passed')
  assert.ok(environment.check.checkedAt > 0)
  assert.match(environment.check.targetFingerprint, /^[0-9a-f]{64}$/)
  assert.notEqual(environment.check.targetFingerprint, 'desktop+/setup')

  const savedModel = updateWizardProgress(
    secondSave.progress,
    'model',
    'saved',
    { currentStep: 'qq' },
    now(),
  )
  const thirdSave = progressOf(await services.onboarding.save(
    savedModel,
    secondSave.revision,
    { key: 'test:onboarding:save-model', write: true },
  ))
  const failedModel = updateWizardProgress(
    thirdSave.progress,
    'model',
    'checked',
    {
      checked: false,
      currentStep: 'qq',
      targetFingerprint: '/config.model',
    },
    now(),
  )
  const fourthSave = progressOf(await services.onboarding.save(
    failedModel,
    thirdSave.revision,
    { key: 'test:onboarding:fail-model', write: true },
  ))
  assert.equal(fourthSave.progress.steps.model.saved, true)
  assert.equal(fourthSave.progress.steps.model.check.status, 'failed')
  assert.equal(fourthSave.progress.steps.environment.check.status, 'passed')

  const reread = progressOf(await services.onboarding.read({
    key: 'test:onboarding:reread',
  }))
  assert.equal(reread.revision, fourthSave.revision)
  assert.equal(reread.progress.steps.model.saved, true)
  assert.equal(reread.progress.steps.model.check.status, 'failed')

  const rebuilt = createDesktopOnboarding({ dataDir, now })
  const rebuiltRead = rebuilt.read()
  assert.equal(rebuiltRead.revision, fourthSave.revision)
  assert.deepEqual(rebuiltRead.onboarding, fourthSave.progress)
})

