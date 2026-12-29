import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDesktopMcp } from '../src/desktop-mcp.js'

const config = { transport: 'streamable-http', url: 'https://example.test/mcp' }
const stdio = { transport: 'stdio', command: 'node', args: ['test.mjs'], cwd: 'C:\\tools' }
const secret = 'fake-sensitive-value'
const create = { action: 'save', name: 'notes', create: true, enabled: false, config, secrets: { Authorization: secret } }

function fixture(options = {}) {
  const vault = new Map()
  const servers = structuredClone(options.servers ?? {})
  const base = options.base || {}
  const state = { revision: 3, writes: 0 }
  const services = {
    settings: {
      describe: () => [{ ns: 'mcp-manager', revision: state.revision, base: { servers: base },
        user: { servers }, value: { servers: { ...base, ...servers } } }],
      async mutate(ns, [change], revision) {
        assert.equal(ns, 'mcp-manager')
        assert.equal(revision, state.revision)
        assert.equal(change.path[0], 'servers')
        await options.beforeWrite?.()
        const [, name, key] = change.path
        if (change.op === 'unset') delete servers[name]
        else if (key) servers[name][key] = change.value
        else servers[name] = change.value
        state.revision++
        state.writes++
      },
    },
    mcpManager: {
      list: () => options.rows || [],
      probe: options.probe,
      restart: options.restart,
    },
    credentials: { set: (key, value) => vault.set(key, value), unset: key => vault.delete(key) },
  }
  const manage = createDesktopMcp({ service: key => services[key], extensions: options.extensions,
    toolList: options.toolList, forced: options.forced })
  const send = (body, name = 'notes') => manage({ revision: state.revision, name, ...body })
  return { send, services, servers, vault, state }
}

test('desktop MCP lists sources without exposing commands, headers or manager errors for read-only services', async () => {
  const { send, state } = fixture({
    base: { builtin: { ...stdio, args: [secret] } },
    servers: { manual: { ...config, headers: { Authorization: secret } } },
    extensions: () => ['ext'],
    rows: [{ name: 'dynamic', status: { state: 'failed', error: secret } }],
    toolList: () => ['mcp__ext__hello', 'mcp__ext2__other', 'other'],
    forced: () => true,
  })
  const { body } = await send({ action: 'list' })
  assert.equal(body.forced, true)
  assert.equal(JSON.stringify(body).includes(secret), false)
  assert.deepEqual(body.servers.map(row => row.source), ['inherited', 'user', 'plugin', 'extension'])
  assert.deepEqual(body.servers[3].tools, ['hello'])
  for (const row of body.servers) {
    assert.equal(row.editable, false)
    assert.equal(row.config, undefined)
    for (const action of ['save', 'remove', 'toggle', 'probe', 'restart'])
      assert.equal((await send({ action }, row.name)).status, 403)
    assert.equal((await send({ ...create, name: row.name })).status, 409)
  }
  assert.equal(state.writes, 0)
})

test('desktop MCP rejects invalid targets, injected references, ambiguous headers and unsafe keys before writing', async () => {
  const { send, vault, state } = fixture()
  for (const url of ['ftp://localhost', 'http://example.test', 'http://localhost.example', 'https://u:p@example.test',
    'https://example.test?token=abc', 'https://example.test/#token', 'https://example.test/${credential:OTHER}'])
    assert.equal((await send({ ...create, config: { ...config, url } })).status, 400, url)
  for (const patch of [{ command: '' }, { command: '${credential:OTHER}' }, { args: ['--api-key', secret] },
    { args: ['--token', secret] }, { args: ['--token=' + secret] }, { args: ['--client-secret', secret] },
    { args: ['${env:OTHER}'] }, { cwd: '../' }, { args: ['bad\r\nline'] }])
    assert.equal((await send({ ...create, config: { ...stdio, ...patch } })).status, 400)
  for (const name of ['constructor', 'prototype', '__proto__', 'a__b', 'x.y', 'a'.repeat(33)])
    assert.equal((await send({ ...create, name })).status, 400)
  for (const secrets of [{ Host: 'override' }, { Authorization: 'x', authorization: 'y' },
    { ['__proto__']: 'test' }, { Authorization: null }, { Header: 'test\r\nTest: hi' }])
    assert.equal((await send({ ...create, secrets })).status, 400)
  assert.equal(vault.size + state.writes, 0)
})

test('desktop MCP rotates owned references only after a committed change, never reuses them for another destination', async () => {
  const { send, vault, servers, services } = fixture({ toolList: () => { throw Error(secret) } })
  assert.equal((await send(create)).status, 200)
  assert.equal(JSON.stringify(servers).includes(secret), false)
  const key = [...vault.keys()][0]
  const preview = (await send({ action: 'list' })).body
  assert.deepEqual(preview.servers[0].config.secretKeys, ['Authorization'])
  assert.equal(JSON.stringify(preview).includes(key), false)
  assert.equal((await send({ action: 'restart' })).status, 400)
  const keep = { ...create, create: false, secrets: { Authorization: null } }
  assert.equal((await send({ ...keep, config: { ...config, url: 'https://other.test/mcp' } })).status, 400)
  assert.equal((await send(keep)).status, 200)
  assert.equal(vault.get(key), secret)
  assert.equal((await send({ ...keep, secrets: { Authorization: 'rotated' } })).status, 200)
  assert.equal(vault.has(key), false)
  assert.deepEqual([...vault.values()], ['rotated'])
  services.credentials.unset = () => { throw Error(secret) }
  const deleted = await send({ action: 'remove' })
  assert.equal(deleted.status, 200)
  assert.match(deleted.body.message, /旧凭据/)
  assert.equal(deleted.body.message.includes(secret), false)
  assert.deepEqual(servers, {})
})

test('desktop MCP rejects a second writer and rolls back new credentials on a settings conflict', async () => {
  let release
  const wait = new Promise(resolve => { release = resolve })
  const { send, vault, state } = fixture({ beforeWrite: async () => {
    await wait
    throw Object.assign(Error(secret), { code: 'SETTINGS_CONFLICT' })
  } })
  assert.equal((await send({ ...create, revision: 0 })).status, 409)
  const pending = send(create)
  assert.equal((await send(create)).status, 409)
  assert.equal((await send({ action: 'list' })).status, 200)
  assert.equal(vault.size, 1)
  release()
  assert.equal((await pending).status, 409)
  assert.equal(vault.size + state.writes, 0)
})

test('an existing user service can be stopped and removed after installing a same-name extension', async () => {
  const { send } = fixture({ servers: { notes: stdio }, extensions: () => ['notes'] })
  const row = (await send({ action: 'list' })).body.servers[0]
  assert.match(row.message, /同名/)
  assert.equal((await send({ action: 'toggle', enabled: false })).status, 200)
  assert.equal((await send({ action: 'remove' })).status, 200)
  assert.equal((await send({ action: 'list' })).body.servers[0].source, 'extension')
  assert.equal((await send(create)).status, 409)
})

test('desktop MCP redacts failures, requires probe cleanup and reports unavailable runtime', async () => {
  const { services, send } = fixture({ servers: { notes: stdio },
    restart() { throw Error(secret) } })
  for (const result of [{ ok: true, closeConfirmed: false }, { ok: false, closeConfirmed: true, stage: 'list' },
    { ok: true, closeConfirmed: true, cleanupError: secret }]) {
    services.mcpManager.probe = () => ({ ...result, error: secret, toolNames: [secret] })
    const reply = await send({ action: 'probe' })
    assert.equal(reply.status, 502)
    assert.equal(JSON.stringify(reply).includes(secret), false)
  }
  const restart = await send({ action: 'restart' })
  assert.equal(restart.status, 503)
  assert.equal(JSON.stringify(restart).includes(secret), false)
  delete services.mcpManager
  assert.equal((await send({ action: 'list' })).status, 503)
})
