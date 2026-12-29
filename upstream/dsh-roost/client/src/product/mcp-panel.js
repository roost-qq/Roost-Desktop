import { createUi } from './ui.js'
import { cleanMessage } from '../shared/outcome.js'

const states = {
  connected: ['已连接', 'good'],
  connecting: ['连接中', 'info'],
  failed: ['连接失败', 'bad'],
  disabled: ['已停用', 'unknown'],
  disconnected: ['已断开', 'warn'],
  unknown: ['待确认', 'unknown'],
}
const sources = { user: '自定义', inherited: '预设', plugin: '插件', extension: '扩展' }
const names = { stdio: '本机程序', 'streamable-http': '远程服务' }
const fail = message => ({ kind: 'refused', message })

async function request(api, body) {
  try {
    const reply = await api.post('/desktop/mcp', body, {
      key: 'desktop:mcp:' + body.action, headers: { 'x-roost-mcp': '1' },
      // Allow a full startup or probe plus transport cleanup before timing out.
      ...(body.action === 'list' ? { write: false } : { write: true, timeoutMs: 45_000 }),
    })
    if (reply?.kind === 'ok' && reply.value?.ok) return reply.value
    // The API adapter keeps conflict diagnostics only at the top level.
    const message = cleanMessage(reply?.message || reply?.value?.message)
    if (message) return fail(message)
    if (reply?.kind === 'conflict') return fail('配置已更新，请刷新列表后再操作。')
  } catch { /* A transport exception may contain command arguments or credentials. */ }
  return fail('未能确认操作结果，请刷新列表检查服务状态。')
}

function newDraft(server) {
  const config = server?.config
  return {
    name: server?.name || '', create: !server, active: !!server?.enabled, transport: config?.transport || 'streamable-http',
    command: config?.command || '', args: config?.args?.join('\n') || '',
    cwd: config?.cwd || '', url: config?.url || '',
    secrets: (config?.secretKeys || []).map((key, id) => ({ id, key, value: '', saved: true })),
    generation: 0,
  }
}

function buildSave(form, revision, enabled) {
  const name = form.name.trim()
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(name) || name.includes('__')) {
    return fail('请以英文字母开头，使用 1 至 32 个字母、数字、短横线或下划线，不可连续使用两个下划线。')
  }
  const local = form.transport === 'stdio'
  if (local && !form.command.trim()) return fail('请填写要运行的本机程序。')
  const url = form.url.trim()
  if (!local) {
    let parsed
    try { parsed = new URL(url) } catch { return fail('请填写完整的 MCP 服务地址。') }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
    if (parsed.protocol !== 'https:' && !(loopback && parsed.protocol === 'http:')) {
      return fail('请使用 HTTPS 地址，本机回环地址也可以使用 HTTP。')
    }
    if (parsed.username || parsed.password || /[?#]/.test(url)) return fail('请移除地址中的账号、密码、查询参数和片段。')
  }
  const secrets = Object.create(null)
  const used = new Set()
  for (const row of form.secrets) {
    const key = row.key.trim()
    if (!key) return fail('请填写名称，或移除空行。')
    if (used.has(key.toLowerCase())) return fail('名称不能重复，请检查后重试。')
    if (!row.saved && !row.value.trim()) return fail('请填写凭据值，或移除不需要的行。')
    used.add(key.toLowerCase())
    secrets[key] = row.value || null
  }
  return {
    action: 'save', name, revision, create: form.create, enabled, secrets,
    config: local
      ? { transport: 'stdio', command: form.command.trim(), args: form.args ? form.args.split(/\r?\n/) : [], cwd: form.cwd.trim() }
      : { transport: 'streamable-http', url },
  }
}

export function createMcpPanel(React, ui = createUi(React)) {
  const h = React.createElement
  const { Page, Section, Button, Notice, Status, Field, Empty } = ui

  function Editor({ form, update, cancel, save, pending, dirty, error }) {
    const local = form.transport === 'stdio'
    const secretLabel = local ? '环境变量' : '请求头'
    const sequence = React.useRef(form.secrets.length)
    const change = (key, value) => {
      if (key === 'name') return update({ ...form, name: value })
      // Never forward a credential (including one typed in this draft) to a new destination.
      update({ ...form, [key]: value, generation: form.generation + 1,
        secrets: form.secrets.map(row => ({ ...row, saved: false, value: '' })) })
    }
    const field = (key, label, placeholder, hint = '') => h(Field, { label, hint },
      h(key === 'args' ? 'textarea' : 'input', {
        'data-testid': 'mcp-' + key, className: key === 'args' ? 'rpp-textarea' : 'rpp-input',
        'aria-label': label, autoComplete: 'off', spellCheck: false, disabled: !!pending, placeholder,
        readOnly: key === 'name' && !form.create, autoFocus: form.create ? key === 'name' : key === (local ? 'command' : 'url'),
        value: form[key], onChange: e => change(key, e.target.value),
      }))
    const modifySecret = (item, patch) => update({ ...form, secrets: form.secrets.map(row => row === item ? { ...row, ...patch } : row) })
    return h(Section, { title: form.create ? '添加服务' : '编辑服务',
      actions: dirty && h(Status, { tone: 'warn' }, '未保存') },
      h('form', { className: 'rpp-card rpp-surface rpp-stack', autoComplete: 'off',
        onSubmit: e => { e.preventDefault(); void save(false) } },
        h('div', { className: 'rpp-grid' },
          field('name', '服务名称', '例如 notes', form.create ? '以英文字母开头，保存后不可改名。' : ''),
          h(Field, { label: '连接方式' },
            h('select', { className: 'rpp-select', 'data-testid': 'mcp-transport', value: form.transport,
              disabled: !!pending, onChange: e => change('transport', e.target.value) },
              h('option', { value: 'streamable-http' }, '远程服务 · Streamable HTTP'),
              h('option', { value: 'stdio' }, '本机程序 · stdio')))),
        local ? h(React.Fragment, null,
          h('div', { className: 'rpp-grid' }, field('command', '程序路径或命令', '例如 node'),
            field('cwd', '工作目录（选填）', '例如 C:\\tools\\notes')),
          field('args', '启动参数（每行一个）', '例如 C:\\tools\\notes\\server.js',
            '不要把密钥写入命令或参数，请在下方添加环境变量。'))
          : field('url', '服务地址', 'https://example.com/mcp', '不要把密钥写入地址，请在下方添加请求头。'),
        h('div', { className: 'rpp-row-between' },
          h('strong', null, secretLabel + '（选填）'),
          h(Button, { 'data-testid': 'mcp-add-secret', disabled: !!pending,
            onClick: () => update({ ...form, secrets: [...form.secrets, { id: sequence.current++, key: '', value: '' }] }) },
          '添加' + secretLabel)),
        form.secrets.length > 0 && h('div', { className: 'rpp-note' },
          '值保存在本机凭据服务，不回显。改变连接目标或启动参数后需重新填写。',
          !local && '请填写完整请求头值，例如 Bearer 加空格和令牌。'),
        form.secrets.map((row, index) => h('div', { className: 'rpp-mcp-secret', key: row.id },
          h('input', { className: 'rpp-input', 'aria-label': secretLabel + '名称 ' + (index + 1),
            'data-testid': 'mcp-secret-key-' + index, value: row.key, disabled: !!pending, readOnly: row.saved,
            placeholder: local ? 'API_KEY' : 'Authorization', autoComplete: 'off', spellCheck: false,
            onChange: e => modifySecret(row, { key: e.target.value }) }),
          h('input', { type: 'password', key: form.generation, className: 'rpp-input',
            'aria-label': secretLabel + '值 ' + (index + 1), 'data-testid': 'mcp-secret-value-' + index,
            disabled: !!pending, autoComplete: 'new-password', placeholder: row.saved ? '已保存，留空保持不变' : '填写完整值',
            onChange: e => modifySecret(row, { value: e.target.value }) }),
          h(Button, { variant: 'quiet', disabled: !!pending, 'aria-label': '移除' + secretLabel + ' ' + (index + 1),
            onClick: () => update({ ...form, secrets: form.secrets.filter(item => item !== row) }) }, '移除'))),
        h('div', { className: 'rpp-note' }, local
          ? '启用或测试会在电脑上运行此程序，请确认来源可信。'
          : '启用或测试会连接该地址并发送已填写的请求头，请确认服务可信。'),
        form.active && h('div', { className: 'rpp-note' }, '离开页面时选择保存会停用此服务。希望继续运行，请选「保存并启用」。'),
        error && h(Notice, { tone: 'bad' }, error),
        h('div', { className: 'rpp-actions' },
          h(Button, { 'data-testid': 'mcp-cancel', disabled: !!pending, onClick: cancel }, '取消'),
          h(Button, { 'data-testid': 'mcp-save', type: 'submit', disabled: !!pending, busy: pending === 'save' },
            form.active ? '保存并停用' : '仅保存'),
          h(Button, { 'data-testid': 'mcp-save-enable', variant: 'primary', disabled: !!pending, busy: pending === 'enable',
            onClick: () => void save(true) }, '保存并启用'))))
  }

  function Server({ server, pending, edit, run, confirm, setConfirm }) {
    const { name } = server
    const [label, tone] = states[server.state] || states.unknown
    const action = (id, text, onClick, variant) => h(Button, {
      'data-testid': 'mcp-' + id + '-' + name, variant, disabled: !!pending, onClick,
      busy: pending === id + ':' + name,
    }, text)
    const editable = server.source === 'user' && server.editable
    return h('article', { className: 'rpp-surface rpp-card rpp-stack', 'data-testid': 'mcp-service-' + name,
      'aria-label': name, 'data-state': server.state },
      h('div', { className: 'rpp-row-between' },
        h('h3', null, name), h(Status, { tone }, label)),
      h('div', { className: 'rpp-note' },
        [sources[server.source], names[server.transport], !editable && '只读'].filter(Boolean).join(' · ')),
      server.message && ![label, '服务已连接'].includes(server.message) && h('div', null, server.message),
      server.tools?.length ? h('details', null,
        h('summary', null, '查看工具（' + server.toolCount + '）'),
        h('ul', { className: 'rpp-code' }, server.tools.map(tool => h('li', { key: tool }, tool))))
        : server.state === 'connected' && h('span', { className: 'rpp-note' }, server.toolCount + ' 个工具'),
      editable && (confirm ? h('div', { className: 'rpp-row-between', role: 'group', 'aria-label': '确认删除服务' },
        h('strong', null, '删除「' + name + '」及其配置？'),
        h('div', { className: 'rpp-actions' },
          action('cancel-remove', '取消', () => setConfirm(null)),
          action('confirm-remove', '确认删除', () => run('remove', server), 'danger')))
        : h('div', { className: 'rpp-row-between' },
          h('div', { className: 'rpp-row' },
            action('toggle', server.enabled ? '停用' : '启用', () => run('toggle', server), server.enabled ? 'secondary' : 'primary'),
            action('probe', '测试连接', () => run('probe', server)),
            server.enabled && action('restart', '重新连接', () => run('restart', server))),
          h('div', { className: 'rpp-actions' },
            action('edit', '编辑', () => edit(server), 'quiet'),
            action('remove', '删除', () => setConfirm(name), 'danger')))))
  }

  return function McpPanel({ services, navigate }) {
    const [data, setData] = React.useState(null)
    const [pending, setPending] = React.useState(null)
    const [notice, setNotice] = React.useState(null)
    const [form, setForm] = React.useState(null)
    const [confirm, setConfirm] = React.useState(null)
    const current = React.useRef(null)
    const initial = React.useRef(null)
    const dirty = React.useRef(false)
    const handlers = React.useRef({})
    const registry = React.useRef(null)
    const api = services?.api
    const start = (key) => {
      const ticket = {}
      current.current = ticket
      setPending(key)
      setNotice(null)
      return ticket
    }
    const done = (ticket, notice) => {
      if (current.current !== ticket) return
      current.current = null
      setNotice(notice)
      setPending(null)
    }
    const update = next => {
      setForm(next)
      dirty.current = !!next && JSON.stringify({ ...next, generation: 0 }) !== JSON.stringify(initial.current)
      registry.current?.notify()
    }
    const close = () => {
      initial.current = null
      update(null)
      setNotice(null)
    }
    const edit = server => {
      initial.current = newDraft(server)
      setConfirm(null)
      update(initial.current)
      setNotice(null)
    }
    async function refresh(ticket, notice) {
      const list = await request(api, { action: 'list' })
      if (current.current !== ticket) return
      if (!list.ok) {
        setData(null)
        done(ticket, { tone: 'bad', message: [notice?.message, list.message].filter(Boolean).join(' ') })
        return
      }
      setData(list)
      done(ticket, notice)
    }
    const reload = () => {
      if (!current.current && !form) {
        setConfirm(null)
        void refresh(start('list'))
      }
    }
    React.useEffect(() => {
      void refresh(start('list'))
      return () => { current.current = null }
    }, [api])
    React.useEffect(() => {
      if (form || confirm || pending || !data?.servers.some(s =>
        s.state === 'connecting' || (s.enabled && s.editable && ['unknown', 'disabled'].includes(s.state)))) return
      const doc = globalThis.document
      const poll = () => {
        if (!current.current && !doc?.hidden) void refresh(start('poll'), notice)
      }
      const timer = doc?.hidden ? null : setTimeout(poll, 2500)
      doc?.addEventListener('visibilitychange', poll)
      return () => {
        clearTimeout(timer)
        doc?.removeEventListener('visibilitychange', poll)
      }
    }, [data, form, confirm, pending, notice])

    async function run(action, server) {
      if (current.current) return
      const name = server.name
      const ticket = start((action === 'remove' ? 'confirm-remove' : action) + ':' + name)
      const result = await request(api, { action, name, revision: data.revision,
        ...(action === 'toggle' ? { enabled: !server.enabled } : {}) })
      if (current.current !== ticket) return
      setConfirm(null)
      if (!result.ok) return done(ticket, { tone: 'bad', message: result.message })
      if (action === 'probe') return done(ticket, { tone: 'good',
        message: name + ' · ' + (result.message || '测试通过') + ' · ' + result.toolCount + ' 个工具',
        tools: result.tools })
      await refresh(ticket, { tone: 'good', message: result.message || '操作完成' })
    }
    async function save(enabled) {
      if (current.current) return fail('正在保存，请稍后再试。')
      const body = buildSave(form, data.revision, enabled)
      if (body.kind) {
        setNotice({ tone: 'bad', message: body.message })
        return body
      }
      const ticket = start(enabled ? 'enable' : 'save')
      const result = await request(api, body)
      if (current.current !== ticket) return fail('服务页面已关闭。')
      if (!result.ok) {
        done(ticket, { tone: 'bad', message: result.message })
        return result
      }
      close()
      void refresh(ticket, { tone: 'good', message: result.message || '已保存' })
      return { kind: 'ok' }
    }

    handlers.current = { save, close }
    React.useEffect(() => {
      const entry = services?.dirtyForms?.register?.({
        id: 'roost-mcp-editor', label: 'MCP 服务', isDirty: () => dirty.current,
        save: () => handlers.current.save(false),
        discard: () => { if (!current.current) handlers.current.close() },
      })
      registry.current = entry
      return () => { registry.current = null; entry?.dispose() }
    }, [services?.dirtyForms])

    const permissions = () => navigate?.({ section: 'permissions', page: 'tools', tab: 'caps' })
    const back = () => navigate?.({ section: 'plugins', page: 'management', tab: 'plugins' })
    return h(Page, {
      title: 'MCP 服务', icon: 'plugins', description: '接入外部工具，QQ 会话按工具权限使用。',
      actions: h(React.Fragment, null,
        h(Button, { icon: 'back', 'data-testid': 'mcp-back', onClick: back }, '插件管理'),
        !form && h(Button, { 'data-testid': 'mcp-refresh', icon: 'refresh', disabled: !!pending,
          busy: pending === 'list', onClick: reload }, '刷新'),
        !form && h(Button, { 'data-testid': 'mcp-add', variant: 'primary', disabled: !!pending || !data,
          onClick: () => edit(null) }, '添加服务')),
    },
      form ? h(Editor, { form, update, cancel: close, save, pending, dirty: dirty.current, error: notice?.message })
        : h('div', { className: 'rpp-stack' },
          notice && h(Notice, { tone: notice.tone }, notice.message,
            notice.tools?.length > 0 && h('div', { className: 'rpp-code' }, notice.tools.join('、'))),
          !data && !notice && h('div', { role: 'status' }, '正在读取服务…'),
          data && h(React.Fragment, null,
            data.forced && h(Notice, { tone: 'warn' }, '强制委派已开启，QQ 主会话无法直接调用 MCP 工具。请先在后台任务设置中关闭强制委派。'),
            h(Section, { title: '服务列表',
              description: '测试会启动本机程序或连接远程服务。请只启用或测试你信任的服务。',
              actions: h(Button, { 'data-testid': 'mcp-permissions', onClick: permissions }, '工具权限') },
              data.servers.length ? h('div', { className: 'rpp-stack' },
                data.servers.map(server => h(Server, { key: server.name, server, pending, edit, run, setConfirm, confirm: confirm === server.name })))
                : h(Empty, { title: '尚未添加 MCP 服务', icon: 'plugins' }, '点击「添加服务」连接远程服务或本机程序。')))))
  }
}
