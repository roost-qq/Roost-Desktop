import * as qrLibrary from '../../../../qq-bot-roost/web/vendor/qrcode.js'

const endpoint = '/desktop/memory-sync'

/** Generate only geometry, never inject HTML or send an invitation to an external QR service. */
export function codeGeometry(text, generate = qrLibrary.default) {
  if (!text || !generate) return null
  const qr = generate(0, 'M')
  qr.addData(text)
  qr.make()
  const n = qr.getModuleCount()
  let path = ''
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) if (qr.isDark(y, x)) path += 'M' + x + ' ' + y + 'h1v1h-1z'
  }
  return { path, box: '-4 -4 ' + (n + 8) + ' ' + (n + 8) }
}

export function createMemorySyncPanel(React, { Button, Status }) {
  const h = React.createElement
  function History({ api, last, received }) {
    const [open, setOpen] = React.useState(false)
    const [rows, setRows] = React.useState(null)
    React.useEffect(() => {
      if (!open) return undefined
      let cancelled = false
      setRows(null)
      void (async () => {
        try {
          const reply = await api.post(endpoint, { action: 'history' }, {
            key: 'link:history', write: false, headers: { 'x-roost-link': '1' },
          })
          if (!cancelled) setRows(reply?.kind === 'ok' && Array.isArray(reply.value?.history) ? reply.value.history : false)
        } catch { if (!cancelled) setRows(false) }
      })()
      return () => { cancelled = true }
    }, [open, api, last, received])
    return h('div', { className: 'rpp-stack' },
      h('div', { className: 'rpp-row' },
        h(Button, { variant: 'secondary', onClick: () => { setRows(null); setOpen(!open) } },
          open ? '收起手机问答' : '查看手机问答')),
      open && h('div', { className: 'rpp-link-history', 'aria-label': '手机近期问答' },
        rows === null ? '正在读取…' : rows === false ? '暂时无法读取，请检查联动状态。' :
          rows.length === 0 ? '暂无近期问答' : rows.map((row, index) =>
            h('article', { key: index, className: 'rpp-stack rpp-surface-flat' },
              h('div', { className: 'rpp-note' }, (row.scene === 'DIRECT' ? '私聊' : '群成员') + ' · ' +
                row.label + ' · ' + new Date(row.at).toLocaleTimeString('zh-CN', { hour12: false })),
              h('div', null, h('strong', null, '提问　'), row.user),
              h('div', null, h('strong', null, '回复　'), row.answer)))))
  }
  function Invitation({ value, expires }) {
    const image = React.useMemo(() => codeGeometry(value), [value])
    const [, ip, port, fingerprint, code] = value.split(':')
    const [copied, setCopied] = React.useState('')
    async function copy() {
      try {
        await navigator.clipboard.writeText(value)
        setCopied('已复制，请勿分享')
      } catch { setCopied('请用手机扫码，或手动输入下方内容') }
    }
    return h('div', { className: 'rpp-link-invite' },
      image && h('svg', { viewBox: image.box, role: 'img', 'aria-label': '一次性手机配对二维码',
        shapeRendering: 'crispEdges', width: 180, height: 180 },
      h('path', { fill: '#101c17', d: image.path })),
      h('div', { className: 'rpp-stack' },
        h('strong', null, '在手机「设置 → 电脑联动」里扫码'),
        h('div', { className: 'rpp-note' }, '请连接同一局域网，核对两端使用同一机器人。配对后会双向同步通用和会话事实、最近 30 分钟的文字问答。'),
        h('div', { className: 'rpp-link-code' },
          h('div', null, ip + ':' + port),
          h('div', null, fingerprint.match(/.{4}/g).join(' ') + ' · ' + code)),
        h('div', { className: 'rpp-row' },
          h(Button, { onClick: copy }, '复制配对信息'),
          h('span', { className: 'rpp-note', 'aria-live': 'polite' }, copied ||
            '仅可使用一次，' + new Date(expires).toLocaleTimeString('zh-CN', { hour12: false }) + ' 失效'))))
  }

  return function MemorySyncPanel({ api }) {
    const [state, setState] = React.useState(null)
    const [ip, setIp] = React.useState('')
    const [busy, setBusy] = React.useState('')
    const [error, setError] = React.useState('')
    const [confirm, setConfirm] = React.useState(false)
    const counter = React.useRef(0)
    const active = React.useRef(false)
    const run = React.useCallback(async (action = 'status', selected = '') => {
      if (!api?.get || active.current) return
      const seq = ++counter.current
      const write = action !== 'status'
      if (write) { active.current = true; setBusy(action); setConfirm(false) }
      try {
        const result = write
          ? await api.post(endpoint, { action, ip: selected }, { headers: { 'x-roost-link': '1' }, key: 'link:write' })
          : await api.get(endpoint, { key: 'link:read' })
        if (seq !== counter.current) return
        if (result?.kind !== 'ok' || !Array.isArray(result.value?.choices)) {
          setError('暂时无法确认联动状态，请检查桌面端和网络后刷新。')
          return
        }
        const next = result.value
        setState(old => ({
          ...next, invitation: next.inviting && next.expires > Date.now()
            ? next.invitation || (old?.expires === next.expires && old.invitation) || '' : '',
        }))
        setIp(old => next.ip || (next.choices.some(x => x.ip === old) ? old : next.choices[0]?.ip || ''))
        setError('')
      } catch {
        if (seq === counter.current) setError('暂时读不到联动状态，请稍后刷新。')
      } finally {
        if (seq === counter.current && write) { active.current = false; setBusy('') }
      }
    }, [api])
    React.useEffect(() => {
      void run()
      return () => { ++counter.current; active.current = false }
    }, [run])
    const polling = state?.inviting || state?.paired
    React.useEffect(() => {
      if (!polling) return undefined
      const timer = setInterval(() => { if (!document.hidden) void run() }, state?.inviting || state?.pending ? 2000 : 8000)
      return () => clearInterval(timer)
    }, [polling, run, state?.inviting, state?.pending])
    if (!state) return error ? h('section', { className: 'rpp-surface rpp-card rpp-row-between', 'aria-label': '手机联动' },
      h('div', { role: 'alert' }, '手机联动 · ' + error),
      h(Button, { variant: 'secondary', onClick: () => void run() }, '重试')) : null
    const paired = state.paired
    const inviting = state.inviting && state.expires > Date.now()
    const paused = state.paused || !state.enabled
    const status = paired ? paused ? '已暂停' : state.online ? '手机在线' : '等待手机' : inviting ? '等待扫码' : '未配对'
    const button = (label, action, variant = 'secondary', disabled = false) =>
      h(Button, { variant, busy: busy === action, disabled: disabled || !!busy, onClick: () => void run(action, ip) }, label)
    const when = state.last ? new Date(state.last).toLocaleString('zh-CN', { hour12: false }) : '尚未同步'
    return h('section', { className: 'rpp-surface rpp-card rpp-stack rpp-memory-link', 'aria-label': '手机联动' },
      h('div', { className: 'rpp-row-between' },
        h('div', { className: 'rpp-stack' },
          h('div', { className: 'rpp-row' }, h('h3', null, '手机联动'),
            h(Status, { tone: state.online ? 'good' : 'info' }, status)),
          h('div', { className: 'rpp-note' }, paired
            ? (state.masked || '') + ' · ' + state.ip + ' · ' + state.facts + ' 条事实 · 来自手机的 ' + state.received + ' 轮问答'
            : '同一局域网内加密同步长期事实和近期对话。可随时暂停或解除配对。')),
        h('div', { className: 'rpp-row' },
          !paired && !inviting && state.choices.length > 1 && h('select', {
            className: 'rpp-select', 'aria-label': '电脑的局域网地址', value: ip,
            onChange: e => setIp(e.target.value),
          }, ...state.choices.map(x => h('option', { key: x.ip, value: x.ip }, x.name + ' · ' + x.ip))),
          paired ? (paused ? button('恢复联动', 'resume', 'primary') :
            button(state.pending ? '等待手机响应' : '立即同步', 'sync', 'primary', !!state.pending))
            : inviting ? button('取消配对', 'cancel')
              : button('配对手机', 'start', 'primary', !ip || !state.masked),
          paired && !paused && button('暂停', 'pause'),
          paired && !confirm && h(Button, { variant: 'quiet', onClick: () => setConfirm(true) }, '解除配对'),
          !paired && !inviting && button('刷新', 'status', 'quiet'))),
      state.reason && h('div', { className: 'rpp-note' }, state.reason),
      paired && state.personaSupported && h('div', { className: 'rpp-row-between' },
        h('div', { className: 'rpp-stack' },
          h('strong', null, '同步人格'),
          h('div', { className: 'rpp-note' }, state.personaConflict
            ? '两端都修改了人格，请在手机上选择保留哪一份。'
            : state.personaActive
              ? '双向同步默认人格。关闭后，两端保留已使用的人格。'
              : state.personaAllowed ? '请在手机“电脑联动”中开启，并选择首次以哪端为准。'
                : '仅同步默认人格。群聊和好友的专属人设、工具权限留在本机。')),
        h(Button, { role: 'switch', 'aria-label': '同步人格', 'aria-checked': !!state.personaAllowed,
          disabled: !!busy, variant: state.personaAllowed ? 'secondary' : 'primary',
          onClick: () => run(state.personaAllowed ? 'persona-off' : 'persona-on') },
        state.personaAllowed ? '关闭人格同步' : '允许同步人格')),
      error && h('div', { role: 'alert', className: 'rpp-error' }, error),
      inviting && (state.invitation ? h(Invitation, { value: state.invitation, expires: state.expires, key: state.expires })
        : button('重新生成配对码', 'start')),
      paired && h('div', { className: 'rpp-note', 'aria-live': 'polite' },
        '上次同步 · ' + when + '。' + (!paused && !state.online ? '请打开手机版，或让手机的机器人服务保持运行。' : '') +
        '同一机器人请只在一端开启自动回复。'),
      paired && state.waitingFacts > 0 && h('div', { className: 'rpp-note' },
        '有 ' + state.waitingFacts + ' 条事实等待电脑收到对应会话的首条消息。解除配对会清除这些待匹配事实。'),
      paired && !paused && state.received > 0 && h(History, { api, last: state.last, received: state.received }),
      confirm && paired && h('div', { className: 'rpp-row' },
        h('span', { className: 'rpp-note' }, '解除后将清除电脑上的联动缓存，保留已写入记忆库的事实。'),
        button('确认解除', 'unpair', 'danger'), h(Button, { onClick: () => setConfirm(false) }, '取消')))
  }
}
