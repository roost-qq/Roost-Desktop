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
    const [kind, choose] = React.useState('rules')
    const run = React.useCallback(async (action = 'status', selected = '', payload) => {
      if (!api?.get || active.current) return
      const seq = ++counter.current
      const write = action !== 'status'
      if (write) { active.current = true; setBusy(action); setConfirm(false) }
      try {
        const result = write
          ? await api.post(endpoint, { action, ip: selected, ...(payload && { payload }) }, { headers: { 'x-roost-link': '1' }, key: 'link:write' })
          : await api.get(endpoint, { key: 'link:read' })
        if (seq !== counter.current) return
        if (result?.kind !== 'ok' || !Array.isArray(result.value?.choices)) {
          setError(action.startsWith('settings-') ? '设置未同步。请核对两端的共同私聊、插件安装和服务状态。' :
            '暂时无法确认联动状态，请检查桌面端和网络后刷新。')
          return
        }
        const next = result.value
        setState(old => ({
          ...next, invitation: next.inviting && next.expires > Date.now()
            ? next.invitation || (old?.expires === next.expires && old.invitation) || '' : '',
        }))
        setIp(old => next.choices.some(x => x.ip === old) ? old :
          next.choices.some(x => x.ip === next.ip) ? next.ip : next.choices[0]?.ip || '')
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
      const timer = setInterval(() => { if (!document.hidden) void run() }, state?.inviting || state?.pending || state?.switching ? 2000 : 8000)
      return () => clearInterval(timer)
    }, [polling, run, state?.inviting, state?.pending, state?.switching])
    if (!state) return error ? h('section', { className: 'rpp-surface rpp-card rpp-row-between', 'aria-label': '手机联动' },
      h('div', { role: 'alert' }, '手机联动 · ' + error),
      h(Button, { variant: 'secondary', onClick: () => void run() }, '重试')) : null
    const paired = state.paired
    const inviting = state.inviting && state.expires > Date.now()
    const paused = state.paused || !state.enabled
    const status = paired ? paused ? '已暂停' : state.online ? '联动已连接' : '等待手机' : inviting ? '等待扫码' : '未配对'
    const manual = state.phoneMode === 'manual'
    const extra = state.settings
    const labels = { rules: '回复规则', bindings: '私聊专属人设', dice: '掷骰子开关', echo: '回声开关' }
    const transfer = (label, action, payload) => h(Button, { disabled: !!busy || !!state.switching,
      onClick: () => void run('settings-' + action, '', payload) }, label)
    const role = { desktop: '电脑在回复', phone: '手机在回复', both: '两端都在线，请停止其中一端',
      offline: '两端均已停止回复' }[state.role] || '回复设备待确认'
    const address = state.ip + (state.port ? ':' + state.port : '')
    const canMove = paired && !state.paused && ip && (ip !== state.ip || !state.enabled)
    const button = (label, action, variant = 'secondary', disabled = false) =>
      h(Button, { variant, busy: busy === action, disabled: disabled || !!busy || !!state.switching, onClick: () => void run(action, ip) }, label)
    const when = state.last ? new Date(state.last).toLocaleString('zh-CN', { hour12: false }) : '尚未同步'
    return h('section', { className: 'rpp-surface rpp-card rpp-stack rpp-memory-link', 'aria-label': '手机联动' },
      h('div', { className: 'rpp-row-between' },
        h('div', { className: 'rpp-stack' },
          h('div', { className: 'rpp-row' }, h('h3', null, '手机联动'),
            h(Status, { tone: state.online ? 'good' : 'info' }, status)),
          h('div', { className: 'rpp-note' }, paired
            ? (state.masked || '') + ' · ' + address + ' · ' + state.facts + ' 条事实 · 来自手机的 ' + state.received + ' 轮问答'
            : '同一局域网内加密同步长期事实和近期对话。可随时暂停或解除配对。')),
        h('div', { className: 'rpp-row' },
          !inviting && state.choices.length > 1 && h('select', {
            className: 'rpp-select', 'aria-label': '电脑的局域网地址', value: ip,
            onChange: e => setIp(e.target.value),
          }, ...state.choices.map(x => h('option', { key: x.ip, value: x.ip }, x.name + ' · ' + x.ip))),
          paired ? (paused ? (ip === state.ip && button('恢复联动', 'resume', 'primary')) :
            !manual && button(state.pending ? '等待手机响应' : '立即同步', 'sync', 'primary', !!state.pending))
            : inviting ? button('取消配对', 'cancel')
              : button('配对手机', 'start', 'primary', !ip || !state.masked),
          paired && !paused && button('暂停', 'pause'),
          paired && !confirm && h(Button, { variant: 'quiet', disabled: !!busy || !!state.switching, onClick: () => setConfirm(true) }, '解除配对'),
          !paired && !inviting && button('刷新', 'status', 'quiet'))),
      state.reason && h('div', { className: 'rpp-note' }, state.reason),
      paired && (canMove || (state.paused && ip && ip !== state.ip)) && h('div', { className: 'rpp-row' },
        button(state.paused ? '更新地址并恢复联动' : '更新电脑地址', 'relocate'),
        h('span', { className: 'rpp-note' }, '切换至 ' + ip + ' 后，在手机「电脑联动 → 更新电脑地址」输入上方的新地址和端口。')),
      paired && !paused && h('div', { className: 'rpp-row-between' },
        h('div', { className: 'rpp-stack' },
          h('strong', null, role),
          h('div', { className: 'rpp-note', 'aria-live': 'polite' },
            state.handoff || (manual ? '手机已设为手动同步，请在手机「电脑联动」点「立即同步」。' :
              state.handoffReady ? '先同步记忆，确认手机已停止回复后再连接电脑。' :
                state.role === 'desktop' ? '要改用手机回复，请在手机「电脑联动」里切换。' : '同一机器人只需一端在线。')),
          state.phonePending > 0 && h('span', { className: 'rpp-note' }, '手机有 ' + state.phonePending + ' 项更改待同步。')),
        state.handoffReady && !manual && button('切换到电脑回复', 'takeover', 'primary')),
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
          disabled: !!busy || !!state.switching, variant: state.personaAllowed ? 'secondary' : 'primary',
          onClick: () => run(state.personaAllowed ? 'persona-off' : 'persona-on') },
        state.personaAllowed ? '关闭人格同步' : '允许同步人格')),
      paired && !paused && extra && h('details', null,
        h('summary', null, '按需同步设置'),
        h('div', { className: 'rpp-stack' },
          h('div', { className: 'rpp-note' }, '每次只同步所选项，双方确认后生效。回复规则仅含私聊和默认群回复。专属人设只合并共同私聊，插件需已安装。密钥留在本机。'),
          extra.id ? h('div', { className: 'rpp-row' },
            h('strong', null, labels[extra.kind] + ' · ' + (extra.direction === 'pc' ? '电脑 → 手机' : '手机 → 电脑')),
            extra.summary && h('span', null, extra.summary),
            extra.ready && transfer('确认应用到电脑', 'apply', { id: extra.id }),
            transfer('取消传输', 'cancel')) :
            h('div', { className: 'rpp-row' },
              h('select', { value: kind, 'aria-label': '同步内容', onChange: e => choose(e.target.value) },
                Object.entries(labels).map(([key, name]) => h('option', { key, value: key }, name))),
              transfer('发到手机', 'offer', { kind, direction: 'pc' }),
              transfer('从手机接收', 'offer', { kind, direction: 'phone' })),
          extra.note && h('div', { className: 'rpp-note', role: 'status' }, extra.note),
          extra.privateEnabled === false && transfer('恢复电脑私聊回复', 'restore-private'))),
      error && h('div', { role: 'alert', className: 'rpp-error' }, error),
      inviting && (state.invitation ? h(Invitation, { value: state.invitation, expires: state.expires, key: state.expires })
        : button('重新生成配对码', 'start')),
      paired && h('div', { className: 'rpp-note', 'aria-live': 'polite' },
        '上次同步 · ' + when + '。' + (!paused && !state.online ? '请打开手机版，换网后请在手机上更新电脑地址。' : '')),
      paired && state.waitingFacts > 0 && h('div', { className: 'rpp-note' },
        '有 ' + state.waitingFacts + ' 条事实等待电脑收到对应会话的首条消息。解除配对会清除这些待匹配事实。'),
      paired && !paused && state.received > 0 && h(History, { api, last: state.last, received: state.received }),
      confirm && paired && h('div', { className: 'rpp-row' },
        h('span', { className: 'rpp-note' }, '解除后将清除电脑上的联动缓存，保留已写入记忆库的事实。'),
        button('确认解除', 'unpair', 'danger'), h(Button, { onClick: () => setConfirm(false) }, '取消')))
  }
}
