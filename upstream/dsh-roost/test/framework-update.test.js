import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createSetup } from '../src/setup.js'

test('old settings cannot re-enable framework downloads or independent upgrade actions', () => {
  const service = createSetup({
    cfgOf: () => ({ setup: { frameworkAutoUpdate: true } }),
    setCfg: () => assert.fail('should not change user configuration'),
    dataDir: () => process.cwd(),
    log: () => {},
  })
  for (const name of ['frameworkUpdateStatus', 'frameworkUpdateApply', 'maybeAutoUpdate']) {
    assert.equal(name in service, false)
  }
  const source = readFileSync(new URL('../src/setup.js', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /\/api\/update\/(?:apply|check)|maybeAutoUpdate|frameworkUpdateStatus/)
})
