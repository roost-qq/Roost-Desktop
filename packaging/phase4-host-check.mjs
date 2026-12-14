import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { saveGroupMode } from '../upstream/dsh-roost/client/src/shared/panel-transactions.js'
import { pickPersonaId } from '../upstream/dsh-roost/src/personas.js'
import { chatOf } from '../upstream/dsh-roost/src/inbound.js'

const session = (kind, id) => ({ kind, sessionId: id, title: '同名群' })
export async function seedPanel(data) {
  await mkdir(data, { recursive: true })
  await writeFile(join(data, 'sessions.json'), JSON.stringify({ chats: {
    A: session('group', 'project'), B: session('group', 'chat'), friend: session('c2c', 'friend'),
    'guild:club': session('guild', 'shared'), 'guild:club:ch:news': session('guild', 'news'),
    'dm:member': session('dm', 'member'),
  } }))
  await writeFile(join(data, 'config.json'), JSON.stringify({
    enabled: false, dryRun: true, persona: { current: 'default', name: '隔离验证' },
    group: { responseDefault: 'chat', responseModes: {}, overrides: { B: { windowMin: 17 } } },
    channel: { fixturePolicy: 'preserve' }, futureField: { keep: true },
  }))
}

// No QQ event, model call, account credential or update network is required.
// Only the local Host's authenticated panel endpoints are contacted.
export async function exercisePanel(data, ready, report, restart = false) {
  const disk = async () => JSON.parse(await readFile(join(data, 'config.json'), 'utf8'))
  const endpoint = path => new URL('/roost/api' + path, ready.url)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(endpoint('').hostname))
  const request = async (path, options = {}) => {
    const response = await fetch(endpoint(path), { ...options, redirect: 'error',
      signal: options.signal || AbortSignal.timeout(10000),
      headers: { cookie: ready.authenticationCookie, 'sec-fetch-site': 'same-origin', ...options.headers } })
    const body = await response.json()
    return { ...body, httpStatus: response.status }
  }
  const post = (path, body) => request(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const models = await post('/quick', { op: 'model.get', arg: {}, viaExt: '@panel' })
  assert.equal(models.httpStatus, 200)
  assert.equal(models.ok, true)
  assert.equal(models.routeCredentials?.['deepseek-official'], restart ? 'configured' : 'missing')
  assert.equal(models.routeCredentials?.['deepseek-account'], 'missing')
  assert.doesNotMatch(JSON.stringify(models), /roost-offline-fixture|DEEPSEEK_API_KEY/)
  report.modelCredentials ??= {}
  report.modelCredentials[restart ? 'withFixture' : 'empty'] = models.routeCredentials
  const view = id => request('/group/response-mode?chatId=' + id)
  const state = async () => Promise.all(['A', 'B'].map(async id => {
    const r = await view(id)
    assert.equal(r.httpStatus, 200, 'Read group ' + id + ' ' + r.httpStatus)
    assert.equal(r.chatId, id)
    return { id, mode: r.mode, source: r.source, revision: r.revision, enabled: r.enabled, dryRun: r.dryRun }
  }))
  const current = await state()
  assert.ok(current.every(row => !row.enabled && row.dryRun))
  const before = await disk()
  if (!restart) {
    report.before = current
    assert.ok(current.every(row => row.mode === 'chat' && row.source === 'default'))
    const anonymous = await fetch(endpoint('/group/response-mode?chatId=A'), {
      signal: AbortSignal.timeout(5000), redirect: 'manual',
    })
    assert.ok([401, 403].includes(anonymous.status), 'Unauthenticated panel access ' + anonymous.status)
    report.noCookie = anonymous.status
    for (const id of ['friend', 'guild:club', 'dm:member', 'missing']) assert.equal((await view(id)).httpStatus, 400)
    const revision = current[0].revision
    const first = await saveGroupMode(request, { chatId: 'A', mode: 'observe', revision })
    assert.equal(first.ok, true)
    const stale = await saveGroupMode(request, { chatId: 'A', mode: 'off', revision })
    assert.equal(stale.httpStatus, 409)
    assert.equal(stale.mode, 'observe')
    assert.equal(stale.revision, first.revision)
    report.conflict = { status: stale.httpStatus, latest: stale.mode, attempted: 'off' }
    const expected = structuredClone(before)
    expected.group.responseModes.A = 'observe'
    assert.deepEqual(await disk(), expected, 'narrow mode write changed other fields')
    report.changedKeys = ['group.responseModes.A']
    report.afterWrite = await state()
    assert.equal(report.afterWrite[1].mode, 'chat')
    return
  }
  report.afterRestart = current
  assert.deepEqual(current.map(x => x.mode), ['observe', 'chat'])
  assert.deepEqual(before.group.overrides, { B: { windowMin: 17 } })
  assert.equal(before.futureField.keep, true)
  assert.equal(before.channel.fixturePolicy, 'preserve')
  assert.deepEqual((await request('/group/decisions?chatId=A&limit=5')).items, [])
  const trace = []
  const discardReceipt = async (path, options) => {
    const response = await request(path, options)
    trace.push([options.method || 'GET', response.httpStatus])
    if (options.method === 'POST') throw new DOMException('Injected lost receipt', 'TimeoutError')
    return response
  }
  const confirmed = await saveGroupMode(discardReceipt, { chatId: 'A', mode: '', revision: current[0].revision })
  assert.equal(confirmed.ok && confirmed.reconciled, true)
  assert.deepEqual(trace, [['POST', 200], ['GET', 200]])
  assert.equal(Object.hasOwn((await disk()).group.responseModes, 'A'), false)
  report.recovery = { cause: 'injected loss after real POST', requests: trace, overrideDeleted: true }
  report.restored = await state()
  assert.ok(report.restored.every(row => row.mode === 'chat' && row.source === 'default'))
  const bindings = await request('/personas')
  const doc = await post('/personas/save', { id: 'phase4-test', raw: '隔离验证正文', __revision: '' })
  assert.equal(doc.httpStatus, 200)
  const conflict = await post('/personas/save', { id: 'phase4-test', raw: '不允许覆盖', __revision: '' })
  assert.equal(conflict.httpStatus, 409)
  assert.equal((await request('/personas')).bindingRevision, bindings.bindingRevision)
  const [one, two] = bindings.personas.filter(x => x.id !== bindings.current)
  const use = await post('/personas/use', { chatId: 'A', id: one.id, bindingRevision: bindings.bindingRevision })
  assert.equal(use.httpStatus, 200)
  const stale = await post('/personas/unuse', { chatId: 'A', bindingRevision: bindings.bindingRevision })
  assert.equal(stale.httpStatus, 409)
  const member = await post('/personas/by-sender', { id: two.id, senderId: 'member', bindingRevision: use.bindingRevision })
  assert.equal(member.httpStatus, 200)
  const persona = (await disk()).persona
  assert.equal(pickPersonaId({ persona, chatId: 'A' }), one.id)
  assert.equal(pickPersonaId({ persona, chatId: 'B' }), bindings.current)
  assert.equal(pickPersonaId({ persona, chatId: 'A', senderId: 'member' }), two.id)
  assert.equal(pickPersonaId({ persona, chatId: 'A', senderId: 'member', runtimePick: 'temporary' }), 'temporary')
  const clear = await post('/personas/unuse', { chatId: 'A', bindingRevision: member.bindingRevision })
  assert.equal(clear.httpStatus, 200)
  const cleared = (await disk()).persona
  assert.equal(pickPersonaId({ persona: cleared, chatId: 'A' }), bindings.current)
  assert.equal(pickPersonaId({ persona: cleared, chatId: 'A', senderId: 'member' }), two.id)
  assert.equal((await request('/personas')).byChat.A, undefined)
  assert.equal((await disk()).futureField.keep, true)
  report.bindings = { memberPreserved: true, conflict: stale.httpStatus, temporaryPersisted: false, globalRestored: true }
  assert.equal((await request('/personas/read?id=phase4-test')).revision, doc.revision)
  report.bindings.independentDocumentVersion = true
  const { chats } = await request('/chats')
  report.channelChecks = []
  for (const [kind, mode, key] of [['guild', 'guild', 'guild:club'], ['guild', 'channel', 'guild:club:ch:news'],
    ['dm', 'guild', 'dm:member']]) {
    assert.ok(chats.some(row => row.chatId === key && row.kind === kind))
    const chat = chatOf({ chat: { kind, chatId: 'physical', guildId: 'club', channelId: 'news' },
      sender: { id: 'member' } }, { sessionMode: mode })
    assert.equal(chat.sessionKey, key)
    const list = await request('/personas')
    const result = await post('/personas/use', { id: one.id, chatId: key, bindingRevision: list.bindingRevision })
    assert.equal(result.httpStatus, 200)
    const current = (await disk()).persona
    assert.equal(pickPersonaId({ ...chat, persona: current, senderId: '' }), one.id)
    assert.equal(pickPersonaId({ ...chat, persona: current }), two.id)
    assert.equal(chat.chatId, 'physical')
    report.channelChecks.push({ key, listed: true, stored: true, resolver: 'session', physicalTargetUnchanged: true })
  }
  const changed = await post('/config?mode=patch', { group: { responseDefault: 'off' } })
  assert.equal(changed.httpStatus, 200)
  report.afterGlobal = await state()
  assert.ok(report.afterGlobal.every(row => row.mode === 'off' && row.source === 'default'))
}
