/** Optional companion to phase5-inbound-check. Uses only the machine's own LAN address and synthetic data. */
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { connect } from 'node:tls'
import { lanAdapters } from '../upstream/dsh-roost/src/memory-link.js'
import { address, fingerprint } from '../upstream/dsh-roost/src/memory-link-data.js'
import { linkPin } from '../upstream/dsh-roost/src/memory-link-tls.js'

const appId = '123456789'
const bot = fingerprint('bot', appId)
const randomKey = () => randomBytes(32).toString('base64url')

/** Only use an address offered by both the managed Host and local interface enumeration. */
export async function openTestLink(ready) {
  const url = new URL('/roost/api/desktop/memory-sync', ready.url)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  const request = async (action, ip, { cookie = true, header = true, expected = [200] } = {}) => {
    const response = await fetch(url, {
      redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { ...(cookie ? { cookie: ready.authenticationCookie } : {}), 'sec-fetch-site': 'same-origin',
        ...(header ? { 'x-roost-link': '1' } : {}), 'content-type': 'application/json' },
      ...(action ? { method: 'POST', body: JSON.stringify({ action, ip }) } : {}),
    })
    assert.ok(expected.includes(response.status), 'Unexpected memory link HTTP status ' + response.status)
    return response.status === 200 ? response.json() : null
  }
  await request('', '', { cookie: false, expected: [401, 403] })
  await request('start', '', { header: false, expected: [403] })
  const initial = await request()
  assert.equal(initial.paired, false)
  assert.equal(initial.masked, '•••• 6789')
  const ip = initial.choices.find(c => lanAdapters().some(a => a.ip === c.ip))?.ip
  assert.ok(ip, 'This opt-in check needs one local private IPv4 interface')
  const offer = await request('start', ip)
  assert.ok(offer.inviting)
  assert.equal('invitation' in await request(), false)
  const [, host, port, pin, code] = offer.invitation.split(':')
  assert.equal(host, ip)
  const token = randomKey()
  const send = (op, args = {}) => new Promise((resolve, reject) => {
    const socket = connect({ host, localAddress: ip, port: Number(port), rejectUnauthorized: false, minVersion: 'TLSv1.3' })
    socket.setTimeout(9000, () => socket.destroy(new Error('Local link timeout')))
    let buffer = Buffer.alloc(0)
    socket.once('error', reject)
    socket.once('secureConnect', () => {
      if (linkPin(socket.getPeerCertificate().raw) !== pin) return socket.destroy(new Error('Unexpected link certificate'))
      const body = Buffer.from(JSON.stringify({ v: 1, op, bot, token, ...args }))
      const header = Buffer.alloc(4)
      header.writeUInt32BE(body.length)
      socket.write(Buffer.concat([header, body]))
    })
    socket.on('data', chunk => { buffer = Buffer.concat([buffer, chunk]) })
    socket.once('end', () => {
      if (buffer.length < 4 || buffer.readUInt32BE() !== buffer.length - 4) return reject(new Error('Incomplete link frame'))
      try { resolve(JSON.parse(buffer.subarray(4))) } catch (error) { reject(error) }
    })
  })
  assert.ok((await send('pair', { code })).ok)
  const fact = 'memory-from-phone-' + randomUUID()
  const changes = [{ key: randomKey(), action: 'add', room: 'all', scene: 'ALL', text: fact }]
  const make = (kind, chatId, senderId) => ({
    ...address(appId, { kind, chatId, senderId }), id: randomKey(), at: Date.now() - 800,
    user: 'question-' + randomUUID(), answer: 'phone-reply-' + randomUUID(),
  })
  const turns = [make('c2c', 'fixture-friend', 'fixture-friend'), make('group', 'fixture-group', 'fixture-member'),
    make('group', 'fixture-group', 'different-member')]
  const sync = () => send('sync', { at: Date.now(), since: 0, history: true, turns, changes })
  const first = await sync()
  assert.ok(first.ok)
  assert.equal(first.facts.filter(row => row.text === fact).length, 1)
  assert.equal(first.turns.length, 0)
  assert.deepEqual(first.ack, [changes[0].key])
  assert.equal((await request('history')).history.length, 3)
  const events = []
  return {
    async verify({ group, otherMember, marker, modelMessages, messageId, waitFor }) {
      const observed = JSON.stringify(modelMessages)
      const own = turns[otherMember ? 2 : Number(group)]
      assert.ok(observed.includes(own.answer), 'Missing matching mobile reply in packaged model request')
      assert.ok(turns.filter(t => t !== own).every(t => !observed.includes(t.answer)), 'Cross-chat memory reached the model')
      assert.ok(observed.includes(fact), 'Mobile fact missing from native desktop memory injection')
      const expected = fingerprint('message', appId, own.scene, group ? 'fixture-group' : 'fixture-friend', messageId)
      const output = await waitFor(async () => {
        const result = await sync()
        assert.ok(result.ok)
        assert.equal(result.facts.filter(row => row.text === fact).length, 1)
        return result.turns.find(t => t.id === expected)
      }, 'delivered desktop question and answer in the mobile snapshot')
      assert.equal(output.user, marker)
      assert.equal(output.answer, 'hello')
      assert.equal(output.thread, own.thread)
      assert.equal(output.room, own.room)
      events.push({ scene: own.scene, otherMember, nativeFact: true, modelHistory: true, otherMemberIsolated: true, desktopTurn: true })
    },
    async finish() {
      assert.equal((await request('sync')).pending, true)
      assert.ok((await sync()).ok)
      assert.equal((await request()).pending, false)
      assert.ok((await send('unlink')).ok)
      const after = await request()
      assert.ok(!after.enabled && !after.paired && !after.received)
      return { pairing: true, protectedPanel: true, manualSync: true, revoked: true, events }
    },
  }
}
