import assert from 'node:assert/strict'
import test from 'node:test'
import { waitForRoostReady } from '../packaging/roost-readiness.mjs'

test('adapter waits for the requested phase, even when the panel is already available', async () => {
  let reads = 0
  const page = { isClosed: () => false, evaluate: async (fn, phase) => fn(phase) }
  const panel = { version: 1, panelReady: true, settingsReady: true, receiveReady: false }
  globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__ = {
    getReadiness: () => panel,
    refreshReadiness: async () => ({ ...panel, receiveReady: ++reads === 2 }),
  }
  try {
    assert.equal(await waitForRoostReady(page, { phase: 'panel' }), panel)
    assert.equal(reads, 0)
    assert.equal((await waitForRoostReady(page, { phase: 'receive' })).receiveReady, true)
    assert.equal(reads, 2)
  } finally {
    delete globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
  }
})

test('a stalled request, invalid phase, closed page and renderer failure cannot pass', async () => {
  const page = { isClosed: () => false, evaluate: () => new Promise(() => {}) }
  await assert.rejects(waitForRoostReady(page, { phase: 'typo' }), /Invalid Roost phase/)
  await assert.rejects(waitForRoostReady(page, { timeoutMs: 0 }), /Invalid readiness timeout/)
  await assert.rejects(waitForRoostReady(page, { timeoutMs: 25 }), /timed out: settings$/)
  page.evaluate = async () => { throw new Error('private') }
  await assert.rejects(waitForRoostReady(page, { timeoutMs: 25 }), /timed out: settings$/)
  page.isClosed = () => true
  await assert.rejects(waitForRoostReady(page), /page closed/)
})
