// Scope the whole memory snapshot, including partial failures, to one request.
export function createMemoryReader(get, publish) {
  let generation = 0
  let target = ''
  return {
    leave() { generation++ },
    async load(chatId = '') {
      const request = ++generation
      target = String(chatId || '')
      const selected = target
      const query = selected ? '?chatId=' + encodeURIComponent(selected) : ''
      const read = async path => {
        try { return await get(path) } catch { return null }
      }
      const [memory, graph, closing] = await Promise.all([
        read('/memory' + query), read('/graph' + query), read('/closing'),
      ])
      if (request !== generation || selected !== target) return
      const matches = result => result && result.ok !== false &&
        (!result.chatId || String(result.chatId) === String(selected || memory?.chatId || ''))
      if (!matches(memory) || (selected && memory.chatId !== selected)) {
        publish(null, selected)
        return
      }
      publish({
        ...memory,
        graph: {
          ...(memory.graph || {}),
          ...(matches(graph) ? { stats: graph.stats, entities: graph.entities, edges: graph.edges, ended: graph.ended } : {}),
        },
        closing: matches(closing) ? closing : null,
      }, selected)
    },
  }
}

// A lost reply never authorizes a second write. First reconcile the target
// and revision with the Host, including when the initial POST timed out.
export async function saveGroupMode(request, { chatId, mode, revision }, readOnly = false) {
  const read = () => request('/group/response-mode?chatId=' + encodeURIComponent(chatId), {
    signal: AbortSignal.timeout(5000),
  })
  const valid = r => r?.chatId === chatId && r.revision && ['chat', 'observe', 'off'].includes(r.mode)
  const body = { chatId, __revision: revision, ...(mode ? { mode } : { restore: true }) }
  let result
  if (!readOnly) {
    try {
      result = await request('/group/response-mode', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(6500),
      })
    } catch { /* The server may already have committed the write. */ }
    if (valid(result) && (result.ok === true || result.httpStatus === 409)) return result
    if (result?.httpStatus >= 400 && result.httpStatus < 500 && ![408, 409].includes(result.httpStatus)) return result
  }
  let latest
  try { latest = await read() } catch { /* Leave the write locked until a successful read. */ }
  if (!valid(latest) || !latest.ok) return { ok: false, unknown: true, message: '保存结果未确认，请先重新读取本群设置。' }
  const applied = (latest.override || '') === mode && latest.revision !== revision
  return { ...latest, ok: applied, reconciled: true,
    httpStatus: applied ? 200 : 409, message: applied ? '已回读确认本群响应模式。' : '最新设置与选择不同，请核对后再确认。' }
}
