// Optional stdio example for Roost Desktop. Requires Node.js 18 or newer.
// It reads JSON-RPC on stdin and returns the computer's time. No files or network.
import { createInterface } from 'node:readline'

const tool = {
  name: 'local_time',
  description: '读取这台电脑当前的本地日期和时间。',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
}
const clock = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'full', timeStyle: 'long' })

function handle({ method, params }) {
  switch (method) {
    case 'initialize':
      return { result: {
        protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(params?.protocolVersion)
          ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'roost-clock-example', version: '1.0.0' },
      } }
    case 'ping': return { result: {} }
    case 'tools/list': return { result: { tools: [tool] } }
    case 'tools/call':
      if (params?.name !== tool.name || Object.keys(params.arguments ?? {}).length)
        return { error: { code: -32602, message: 'Expected local_time with no arguments' } }
      return { result: { content: [{ type: 'text', text: clock.format(new Date()) }] } }
    default: return { error: { code: -32601, message: 'Unknown method' } }
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  let request
  try { request = JSON.parse(line) } catch {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }))
    continue
  }
  if (request?.id === undefined) continue
  console.log(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...handle(request) }))
}
