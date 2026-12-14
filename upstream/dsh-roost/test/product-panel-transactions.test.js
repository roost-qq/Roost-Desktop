import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryReader, saveGroupMode } from '../client/src/shared/panel-transactions.js'
import { chatOf } from '../src/inbound.js'
import { pickPersonaId } from '../src/personas.js'
import { createDecider } from '../src/roost-decide.js'

test('memory publishes one consistent snapshot, never A after B, including errors and A → B → A', async () => {
  const pending = []
  const snapshots = []
  const reader = createMemoryReader(path => new Promise((resolve, reject) => pending.push({ path, resolve, reject })),
    (snapshot, id) => snapshots.push({ snapshot, id }))
  function answer(id, body, fail = false) {
    const [m, g, c] = pending.splice(0, 3)
    assert.deepEqual([m.path, g.path, c.path], ['/memory?chatId=' + id, '/graph?chatId=' + id, '/closing'])
    return () => {
      if (fail) m.reject(Error('failed'))
      else m.resolve({ chatId: id, scene: { title: '同名群', chatId: id }, chat: [body] })
      g.resolve({ chatId: id, entities: [body] })
      c.resolve({ state: body })
    }
  }
  const a = reader.load('A'), finishA = answer('A', 'late')
  const b = reader.load('B'), finishB = answer('B', 'current')
  finishB(); await b; finishA(); await a
  assert.equal(snapshots.length, 1)
  assert.equal(snapshots[0].snapshot.scene.chatId, 'B')
  assert.deepEqual(snapshots[0].snapshot.chat, ['current'])
  assert.deepEqual(snapshots[0].snapshot.graph.entities, ['current'])
  assert.equal(snapshots[0].snapshot.closing.state, 'current')
  const first = reader.load('A'), old = answer('A', 'old')
  const middle = reader.load('B'), failed = answer('B', 'bad', true)
  const newest = reader.load('A'), done = answer('A', 'new')
  done(); await newest; failed(); old(); await Promise.all([first, middle])
  assert.equal(snapshots.length, 2)
  assert.deepEqual(snapshots[1].snapshot.chat, ['new'])
  const broken = reader.load('B')
  answer('B', '', true)(); await broken
  assert.deepEqual(snapshots.at(-1), { snapshot: null, id: 'B' })
  const gone = reader.load('A')
  reader.leave()
  answer('A', 'late')(); await gone
  assert.equal(snapshots.length, 3)
})

test('lost mode acknowledgment reads only the selected group, retries only after reconciliation', async () => {
  const change = { chatId: 'B', mode: 'observe', revision: '1' }
  const calls = []
  let latest
  const request = async (path, options) => {
    calls.push(path)
    if (options.method) {
      assert.deepEqual(JSON.parse(options.body), { chatId: 'B', mode: 'observe', __revision: '1' })
      throw Error('connection closed')
    }
    return latest
  }
  assert.equal((await saveGroupMode(request, change)).unknown, true)
  latest = { ok: true, chatId: 'A', revision: '2', mode: 'observe', override: 'observe' }
  assert.equal((await saveGroupMode(request, change, true)).unknown, true)
  latest.chatId = 'B'
  assert.equal((await saveGroupMode(request, change, true)).ok, true)
  latest.override = ''
  assert.equal((await saveGroupMode(request, change, true)).httpStatus, 409)
  assert.deepEqual(calls, ['/group/response-mode', ...Array(4).fill('/group/response-mode?chatId=B')])
})

test('decisions filter by group before limiting, omit messages, never advance the ring on reads', () => {
  let at = 0
  const d = createDecider({ cfg: () => ({ enabled: false }), now: () => ++at })
  const add = (chatId, kind = 'group') => d.check({ chat: { kind, chatId }, text: 'must not be disclosed' })
  for (let i = 0; i < 7; i++) add('B')
  for (let i = 0; i < 25; i++) add('A')
  add('B', 'c2c')
  const log = d.recent(40)
  const rows = d.recent(100, 'B')
  assert.deepEqual(rows, log.filter(x => x.kind === 'group' && x.chatId === 'B').slice(0, 5)
    .map(({ at, go, observe, reason }) => ({ at, go, observe, reason })))
  assert.equal(rows.length, 5)
  assert.deepEqual(d.recent(40), log)
  for (let i = 0; i < 40; i++) add('A')
  assert.deepEqual(d.recent(5, 'B'), [])
})

test('session binding covers guild, channel and DM while the QQ delivery address stays physical', () => {
  for (const [kind, sessionMode, key] of [['guild', 'guild', 'guild:club'],
    ['guild', 'channel', 'guild:club:ch:sub'], ['dm', 'guild', 'dm:member']]) {
    const chat = chatOf({ chat: { chatId: 'physical', guildId: 'club', channelId: 'sub', kind },
      sender: { id: 'member' } }, { sessionMode })
    assert.equal(chat.sessionKey, key)
    const persona = { current: '丙', byChat: { [key]: '甲', physical: 'legacy' }, bySender: { member: '乙' } }
    assert.equal(pickPersonaId({ ...chat, persona, runtimePick: 'temporary' }), 'temporary')
    assert.equal(pickPersonaId({ ...chat, persona }), '乙')
    assert.equal(pickPersonaId({ ...chat, persona, senderId: 'other' }), '甲')
    delete persona.byChat[key]
    assert.equal(pickPersonaId({ ...chat, persona, senderId: 'other' }), 'legacy')
    delete persona.byChat.physical
    assert.equal(pickPersonaId({ ...chat, persona, senderId: 'other' }), '丙')
    assert.equal(chat.chatId, 'physical')
  }
})
