const releases = 'https://github.com/roost-qq/Roost-Desktop/releases'
const version = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-(alpha|beta|rc)\.(\d{1,6}))?$/
export function isAhead(candidate, local) {
  function parts(v) {
    const m = typeof v === 'string' && v.match(version)
    return m ? [+m[1], +m[2], +m[3], ({ alpha: 0, beta: 1, rc: 2 })[m[4]] ?? 3, +(m[5] || 0)] : null
  }
  const a = parts(candidate), b = parts(local)
  if (!a || !b) return false
  const i = a.findIndex((v, i) => v !== b[i])
  return i !== -1 && a[i] > b[i]
}

async function request(api, action, data = {}) {
  const reply = await api.post('/desktop/maintenance', { action, ...data }, {
    write: false, key: 'desktop:maintenance:' + action, headers: { 'x-roost-maintenance': '1' },
  })
  if (reply?.kind !== 'ok' || !reply.value?.ok) throw new Error('operation failed')
  return reply.value
}

export function ReleaseNoticeFactory(React, ui = {}) {
  const h = React.createElement
  const Button = ui.Button || 'button'
  function useRelease(api) {
    const [info, set] = React.useState(null)
    const [busy, doing] = React.useState(false)
    const [error, warn] = React.useState(false)
    const seq = React.useRef(0)
    const run = React.useCallback(async (action, enabled) => {
      const desktop = globalThis.dshDesktop
      if (!api?.post || typeof desktop?.productMetadata !== 'function') return
      const n = ++seq.current
      doing(true)
      warn(false)
      try {
        const meta = await desktop.productMetadata()
        if (meta?.kind !== 'roost' || !version.test(meta.productRelease)) return
        const result = await request(api, action, { enabled })
        if (seq.current === n) set({ ...result, local: meta.productRelease })
      } catch { if (seq.current === n) warn(true) }
      finally { if (seq.current === n) doing(false) }
    }, [api])
    React.useEffect(() => {
      void run('recent')
      return () => { seq.current++ }
    }, [run])
    return { info, run, busy, error }
  }
  return function ReleaseNotice({ api, full = false }) {
    const { info, run, busy, error } = useRelease(api)
    const available = info && !info.failed && isAhead(info.tag, info.local)
    if (!full && (!available || !info.automatic)) return null
    const url = available ? releases + '/tag/' + info.tag : releases
    return h('section', { className: 'rpp-surface rpp-card rpp-stack' },
      h('div', { className: 'rpp-row-between' },
        h('strong', { role: 'status' }, busy ? '正在检查版本…' : error || info?.failed ? '未能检查版本，请稍后重试' :
          available ? '发现新版 ' + info.tag : info?.checked ? '当前版本已是最新' : '桌面版更新'),
        h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, '更新说明与安装包 ↗')),
      full && h('div', { className: 'rpp-note' }, (info?.local ? '已安装 ' + info.local + ' · ' : '') +
        '从 GitHub 检查完整安装包，不会自动安装。'),
      full && h('div', { className: 'rpp-row' },
        h(Button, { 'data-testid': 'roost-check-update', disabled: busy, onClick: () => run('check') }, '检查新版'),
        info && h('label', null, h('input', { type: 'checkbox', checked: info.automatic, disabled: busy,
          onChange: e => run('automatic', e.target.checked) }), ' 每天自动检查')))
  }
}

const space = bytes => bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KB' :
  (bytes / 1048576).toFixed(1) + ' MB'

export function createMaintenancePanel(React, ui) {
  const h = React.createElement
  const Release = ReleaseNoticeFactory(React, ui)
  return function Maintenance({ api }) {
    const [stats, set] = React.useState(null)
    const [msg, message] = React.useState('')
    const [busy, doing] = React.useState(false)
    const [confirm, ask] = React.useState(false)
    if (!api?.post || !globalThis.dshDesktop?.productMetadata) return null
    async function operate(clear) {
      doing(true)
      ask(false)
      message('')
      try {
        const value = await request(api, clear ? 'clear' : 'inspect', clear ? { confirm: 'cache-only' } : {})
        set(value)
        if (clear) message(value.skipped ? '部分缓存无法安全清理，已跳过。' : '已清理可移除的缓存。')
      } catch { message('操作未完成，请检查本机存储。') }
      finally { doing(false) }
    }
    return h(React.Fragment, null,
      h(Release, { api, full: true }),
      h('section', { className: 'rpp-surface rpp-card rpp-stack' },
        h('div', { className: 'rpp-row-between' }, h('strong', null, '存储空间'),
          h(ui.Button, { disabled: busy, onClick: () => operate(false) }, busy ? '处理中…' : stats ? '刷新占用' : '统计占用')),
        stats && h('div', { className: 'rpp-grid-3' }, ...[['工作区', stats.work], ['会话与日记', stats.chats], ['媒体与头像缓存', stats.cache]]
          .map(([name, value]) => h('div', { key: name }, name + '　' + space(value)))),
        stats?.partial && h('div', { className: 'rpp-note' }, '部分目录无法访问或文件过多，仅显示已统计的大小。'),
        stats && !confirm && h('div', { className: 'rpp-row' },
          h(ui.Button, { disabled: busy || !stats.cache, onClick: () => ask(true) }, '清理缓存')),
        confirm && h('div', { className: 'rpp-stack' },
          '仅删除已缓存的头像和媒体。旧媒体链接失效后可能无法重新下载。工作区和聊天文字都会保留。',
          h('div', { className: 'rpp-row' },
            h(ui.Button, { onClick: () => ask(false) }, '取消'),
            h(ui.Button, { onClick: () => operate(true) }, '确认清理缓存'))),
        msg && h('div', { role: 'status' }, msg)))
  }
}
