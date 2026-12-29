import { randomUUID } from 'node:crypto'
import { isAbsolute, win32 } from 'node:path'

const NS = 'mcp-manager'
const invalidKey = key => ['constructor', 'prototype', '__proto__'].includes(key.toLowerCase())
const validName = name => typeof name === 'string' && /^[a-z][a-z0-9_-]{0,31}$/i.test(name)
  && !name.includes('__') && !invalidKey(name)
const record = v => v && typeof v === 'object' && !Array.isArray(v)
const text = (v, max) => typeof v === 'string' && v.length <= max && !/[\x00-\x1f\x7f]/.test(v)
const clean = (v, max) => text(v, max) && !v.includes('${')
const has = (object, key) => Object.hasOwn(object || {}, key)
const success = body => ({ status: 200, body: { ok: true, ...body } })
const failure = (status, message) => ({ status, body: { ok: false, message } })
const conflict = () => failure(409, '服务配置已变化，请刷新列表后再操作。')
const inactive = () => failure(503, 'MCP 管理服务暂不可用，请重新打开桌面版。')
const toolNames = names => Array.isArray(names)
  ? names.filter(name => text(name, 180) && name.length > 0).slice(0, 100) : []

// No interpolation in editable fields. Secrets travel only through the credential
// provider, with a fresh reference for each rotation and no caller-chosen refs.
function targetOf(raw) {
  if (!record(raw)) return null
  if (raw.transport === 'streamable-http') {
    if (!clean(raw.url, 2048) || /[?#\\\s]/.test(raw.url) || !/^https?:\/\//i.test(raw.url)) return null
    let url
    try { url = new URL(raw.url) } catch { return null }
    if (url.username || url.password || (url.protocol !== 'https:'
      && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return null
    return { transport: raw.transport, url: url.href }
  }
  const { command, args = [], cwd = '' } = raw
  if (raw.transport !== 'stdio' || !clean(command, 1024) || !command.trim()
    || !clean(cwd, 1024) || (cwd && !isAbsolute(cwd) && !win32.isAbsolute(cwd))
    || !Array.isArray(args) || args.length > 96
    || !args.every(arg => clean(arg, 4096))
    || [command, ...args].some(arg => /(?:^|[\s?&])(?:--?)?(?:api[-_]?key|password|(?:(?:access|auth|api|refresh)[-_]?)?token|auth(?:orization)?|(?:client[-_]?)?secret)(?:[=: ]|$)|\bBearer\s+|\bsk-[\w-]{12,}/i.test(arg))) return null
  return { transport: 'stdio', command: command.trim(), args, cwd }
}

function secretKey(key, http) {
  return !invalidKey(key) && (http
    ? /^[a-z][a-z0-9-]{0,63}$/i.test(key)
      && !/^(?:host|connection|content-length|transfer-encoding|content-type|accept|cookie|mcp-session-id|mcp-protocol-version|upgrade|proxy-authorization)$/i.test(key)
    : /^[a-z_][a-z0-9_]{0,63}$/i.test(key))
}

const prefixFor = name => 'ROOST_MCP_' + Buffer.from(name).toString('hex').toUpperCase() + '_'
function ownRef(name, value) {
  const ref = typeof value === 'string' && /^\$\{credential:([A-Z0-9_]+)\}$/.exec(value)?.[1]
  const prefix = prefixFor(name)
  return ref && ref.startsWith(prefix) && /^[A-F0-9]{32}$/.test(ref.slice(prefix.length)) ? ref : null
}
function editableEntry(name, entry) {
  const target = targetOf(entry)
  if (!validName(name) || !target || entry.oauth || entry.reconnect || entry.toolLoading === 'on-demand'
    || entry.toolCallTimeoutMs != null || entry.closeTimeoutMs != null
    || (entry.startupTimeoutMs != null && entry.startupTimeoutMs !== 30000)) return null
  const http = target.transport === 'streamable-http'
  const values = (http ? entry.headers : entry.env) ?? {}
  if (!record(values) || !Object.entries(values).every(([key, value]) =>
    secretKey(key, http) && ownRef(name, value))) return null
  return { target, values }
}

function statusOf(status) {
  switch (status?.state) {
    case 'connected': return ['connected', '服务已连接']
    case 'connecting': return ['connecting', '正在连接…']
    case 'reconnecting': return ['connecting', '连接中断，正在自动重试。']
    case 'waiting-credentials': return ['failed', '缺少凭据，请重新填写环境变量或请求头。']
    case 'waiting-authorization': return ['failed', '请先在服务提供方完成授权。']
    case 'closed': return ['disconnected', '连接已关闭。']
    case 'disabled': return ['disabled', '已停用']
    case 'failed': return ['failed', status.reason === 'cleanup'
      ? '上次连接未完全关闭，请重启桌面版。' : '连接失败，请检查服务配置后重试。']
    default: return ['unknown', '等待服务状态']
  }
}

function snapshot(settings, manager, extensions, names) {
  const form = settings.describe().find(row => row.ns === NS)
  if (!form || !Number.isSafeInteger(form.revision)) return null
  const configured = form.value?.servers || {}
  const installed = new Set(extensions())
  const statuses = new Map(manager.list().map(row => [row.name, row.status]))
  const all = new Set([...Object.keys(configured), ...statuses.keys(), ...installed])
  let tools = []
  // A missing tool catalog should not prevent disabling or repairing a service.
  try { tools = names().filter(name => typeof name === 'string') } catch { /* optional preview */ }
  const rows = new Map()
  for (const name of all) {
    const entry = has(configured, name) ? configured[name] : null
    const custom = entry && has(form.user?.servers, name) && !has(form.base?.servers, name)
    const source = custom ? 'user' : installed.has(name) ? 'extension' : entry ? 'inherited' : 'plugin'
    const editable = source === 'user' ? editableEntry(name, entry) : null
    const status = statuses.get(name)
    const prefix = 'mcp__' + name + '__'
    const visible = toolNames(tools.filter(tool => tool.startsWith(prefix)).map(tool => tool.slice(prefix.length)))
    const enabled = entry ? entry.enabled !== false : status?.state !== 'disabled'
    const [state, message] = source === 'extension'
      ? [visible.length ? 'connected' : 'unknown', '在扩展管理中调整此服务。']
      : statusOf(!enabled ? { state: 'disabled' } : status)
    const view = {
      name, source, editable: !!editable, enabled, state,
      message: custom && installed.has(name) ? '与已安装的扩展同名，请停用其中一个服务并更换名称。' : message,
      transport: ['stdio', 'streamable-http'].includes(entry?.transport) ? entry.transport : '',
      tools: visible, toolCount: status?.state === 'connected' ? status.toolCount ?? visible.length : visible.length,
      ...(editable ? { config: { ...editable.target, secretKeys: Object.keys(editable.values) } } : {}),
    }
    rows.set(name, { view, editable })
  }
  return { rows, revision: form.revision }
}

async function removeRefs(credentials, refs) {
  const results = await Promise.allSettled(refs.map(async ref => credentials.unset(ref)))
  return results.every(result => result.status === 'fulfilled')
}

async function save(settings, credentials, body, previous) {
  const { name, revision, enabled, secrets = {} } = body
  const target = targetOf(body.config)
  if (!target || typeof enabled !== 'boolean' || !record(secrets) || Object.keys(secrets).length > 32) {
    return failure(400, '请检查命令、参数与工作目录，或填写 HTTPS 地址。密钥请放在环境变量或请求头中。')
  }
  const same = JSON.stringify(previous?.target) === JSON.stringify(target)
  const http = target.transport === 'streamable-http'
  const old = previous?.values || {}
  const fresh = []
  const values = {}
  const seen = new Set()
  for (const [key, value] of Object.entries(secrets)) {
    if (!secretKey(key, http) || seen.has(key.toLowerCase())) return failure(400, '请检查重复或不支持的请求头、环境变量名称。')
    seen.add(key.toLowerCase())
    if (value === null) {
      if (!same || !has(old, key)) return failure(400, '服务目标已更改，请重新输入凭据。')
      values[key] = old[key]
    } else {
      if (!text(value, 8192) || !value.trim()) return failure(400, '请填写完整的请求头或环境变量值。')
      const ref = prefixFor(name) + randomUUID().replaceAll('-', '').toUpperCase()
      fresh.push([ref, value])
      values[key] = '${credential:' + ref + '}'
    }
  }
  if (fresh.length && (!credentials?.set || !credentials?.unset)) return failure(503, '本机凭据服务不可用，未保存。')
  const entry = { ...target, enabled, [http ? 'headers' : 'env']: values }
  const allocated = []
  try {
    for (const [ref, value] of fresh) {
      await credentials.set(ref, value)
      allocated.push(ref)
    }
    await settings.mutate(NS, [{ op: 'set', path: ['servers', name], value: entry }], revision)
  } catch (error) {
    await removeRefs(credentials, allocated)
    throw error
  }
  const retired = Object.values(old).filter(value => !Object.values(values).includes(value))
  return changed(credentials, name, retired, enabled ? '已保存，正在连接。' : '已保存，服务未启用。')
}

async function changed(credentials, name, retired, message) {
  const removed = await removeRefs(credentials, retired.map(value => ownRef(name, value)).filter(Boolean))
  return success({ message: removed ? message : message + ' 部分旧凭据未能清理，请检查本机凭据服务。' })
}

/** The authenticated desktop panel is the only caller. Never expose raw errors or descriptors. */
export function createDesktopMcp({ service, extensions = () => [], toolList = () => [], forced = () => false }) {
  let writing = false
  return async function manage(body) {
    const action = body?.action
    if (!['list', 'probe', 'restart', 'toggle', 'remove', 'save'].includes(action)) return failure(400, '不支持的操作。')
    if (writing && action !== 'list') return failure(409, '正在处理其他更改，请稍后再试。')
    if (action !== 'list') writing = true
    try {
      const settings = service('settings')
      const manager = service('mcpManager')
      if (!settings?.describe || !settings.mutate || !manager?.list) return inactive()
      const current = snapshot(settings, manager, extensions, toolList)
      if (!current) return inactive()
      const { rows, revision } = current
      if (action === 'list') return success({
        revision, forced: forced(), servers: [...rows.values()].map(row => row.view),
      })
      const { name } = body
      if (!validName(name)) return failure(400, '名称请用英文字母开头，最多 32 位，不能含连续下划线。')
      if (body.revision !== revision) return conflict()
      const row = rows.get(name)
      if (action === 'save' && body.create === true) {
        if (row) return failure(409, '已有同名服务或扩展，请换一个名称。')
      } else if (!row?.editable) return failure(403, '只能管理在本页配置的服务。')
      if (action === 'save') {
        if (typeof body.create !== 'boolean') return failure(400, '请选择新增或编辑。')
        return await save(settings, service('credentials'), body, row?.editable)
      }
      if (action === 'probe') {
        const result = await manager.probe(name, { timeoutMs: 10000, maxToolNames: 100 })
        if (!result.closeConfirmed || result.cleanupError) return failure(502, '测试连接未能关闭，请重启桌面版。')
        if (!result.ok) return failure(502, result.stage === 'list' ? '已连接，但读取工具列表失败。' : '无法连接，请检查命令、地址或凭据。')
        const tools = toolNames(result.toolNames)
        return success({ message: result.truncated ? '连接成功，仅列出前 100 个工具。' : '连接成功。', tools, toolCount: tools.length })
      }
      if (action === 'restart') {
        if (!row.view.enabled) return failure(400, '请先启用服务。')
        await manager.restart(name)
        return success({ message: '已请求重新连接。' })
      }
      const path = ['servers', name]
      if (action === 'toggle') {
        if (typeof body.enabled !== 'boolean') return failure(400, '请指定启用状态。')
        await settings.mutate(NS, [{ op: 'set', path: [...path, 'enabled'], value: body.enabled }], revision)
        return success({ message: body.enabled ? '已启用，正在连接。' : '已停用。' })
      }
      await settings.mutate(NS, [{ op: 'unset', path }], revision)
      return await changed(service('credentials'), name, Object.values(row.editable.values), '已删除服务。')
    } catch (error) {
      if (error?.code === 'SETTINGS_CONFLICT') return conflict()
      return failure(503, '操作未完成，请检查服务配置和本机凭据后重试。')
    } finally {
      if (action !== 'list') writing = false
    }
  }
}
