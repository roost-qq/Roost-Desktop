import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CONNECTION_ACCOUNT_KEYS,
  ownerBindingCapability,
  readAccountBots,
} from '../client/src/product/connection-panels.js'
import { createClientServices } from '../client/src/shared/index.js'

function jsonResponse(status, body) {
  return {
    status,
    text: async () => JSON.stringify(body),
  }
}

test('real client services do not self-cancel a page generation and API request with different keys', async () => {
  const requests = []
  const services = createClientServices({
    now: () => 100,
    fetch: async (url, init) => {
      requests.push({ url, signal: init.signal })
      if (url.endsWith('/registrations')) {
        return jsonResponse(200, {
          ok: true,
          current: 'qr',
          list: [{ name: 'qr', label: '扫码' }],
        })
      }
      throw new Error(`unexpected URL ${url}`)
    },
  })

  const pageGeneration = services.requestScope.capture('connections:page', { timeoutMs: 5000 })
  const result = await services.api.get('/registrations', {
    key: 'connections:registrations',
    signal: pageGeneration.signal,
    timeoutMs: 5000,
  })
  pageGeneration.complete()

  assert.equal(result.kind, 'ok')
  assert.equal(result.value.current, 'qr')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].signal.aborted, false)
  assert.equal(services.requestScope.size, 0)
  services.dispose()
})

test('write request key is independent from reused page keys and preserves timeout uncertainty', async () => {
  const services = createClientServices({
    fetch: async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      return jsonResponse(200, { ok: true })
    },
  })
  const parent = services.requestScope.capture('connections:save-page', {
    write: true,
    timeoutMs: 5000,
  })
  const result = await services.api.post('/setup/bot', {
    name: 'main',
    appId: 'app',
    appSecret: 'secret',
  }, {
    key: 'connections:bot-save',
    signal: parent.signal,
    timeoutMs: 1,
    write: true,
  })
  parent.complete()
  assert.equal(result.kind, 'unavailable')
  assert.equal(result.code, 'timeout')
  assert.equal(result.mayHaveCommitted, true)
  assert.equal(result.retryable, false)
  services.dispose()
})

test('account status uses a page ownership key and a distinct API request key', async () => {
  const requests = []
  const services = createClientServices({
    fetch: async (url, init) => {
      requests.push({ url, signal: init.signal })
      return jsonResponse(200, {
        ok: true,
        bots: [{ id: 'bot-1', online: true, state: 'online' }],
      })
    },
  })
  assert.notEqual(CONNECTION_ACCOUNT_KEYS.page, CONNECTION_ACCOUNT_KEYS.request)
  const result = await readAccountBots(services)
  assert.equal(result.kind, 'ok')
  assert.equal(result.value.bots[0].online, true)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].signal.aborted, false)
  assert.equal(services.requestScope.isCurrent(CONNECTION_ACCOUNT_KEYS.page), false)
  assert.equal(services.requestScope.isCurrent(CONNECTION_ACCOUNT_KEYS.request), false)
  services.dispose()
})

test('owner binding distinguishes offline, unknown service state and unsupported framework', () => {
  assert.equal(ownerBindingCapability({ running: false, ownersApi: false }).kind, 'service-offline')
  assert.equal(ownerBindingCapability({ running: undefined, ownersApi: false }).kind, 'service-unknown')
  assert.equal(ownerBindingCapability({ running: null, ownersApi: false }).kind, 'service-unknown')
  assert.equal(ownerBindingCapability({ running: true, ownersApi: false }).kind, 'unsupported')
  assert.equal(ownerBindingCapability({ running: true, ownersApi: true }).kind, 'available')
  assert.equal(ownerBindingCapability({ running: false, ownersApi: false }).canManage, true)
  assert.equal(ownerBindingCapability({ running: true, ownersApi: false }).canManage, false)
  for (const setup of [{}, { running: true }, { running: true, ownersApi: false }]) {
    assert.doesNotMatch(ownerBindingCapability(setup).message, /高级机器人管理/)
  }
})

