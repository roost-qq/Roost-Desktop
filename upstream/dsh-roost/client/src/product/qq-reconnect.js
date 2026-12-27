import { payloadOf } from './ui.js'

export function createRetryCountdown(React) {
  return function RetryCountdown({ nextRetryAt }) {
    const [now, setNow] = React.useState(() => Date.now())
    const valid = Number.isSafeInteger(nextRetryAt) && nextRetryAt > 0 && nextRetryAt <= 8.64e15
    React.useEffect(() => {
      if (!valid) return
      let timer
      const tick = () => {
        window.clearTimeout(timer)
        if (document.hidden) return
        const current = Date.now()
        setNow(current)
        if (current < nextRetryAt) timer = window.setTimeout(tick, Math.min(1000, nextRetryAt - current))
      }
      document.addEventListener('visibilitychange', tick)
      tick()
      return () => {
        window.clearTimeout(timer)
        document.removeEventListener('visibilitychange', tick)
      }
    }, [nextRetryAt, valid])
    if (!valid) return null
    const remaining = Math.ceil((nextRetryAt - now) / 1000)
    const minutes = Math.floor(remaining / 60)
    const duration = minutes > 0 ? `${minutes} 分 ${remaining % 60} 秒` : `${remaining} 秒`
    const time = new Date(nextRetryAt).toLocaleTimeString('zh-CN', { hour12: false })
    return React.createElement('span', { role: 'timer', 'data-testid': 'qq-retry-countdown' },
      remaining > 0 ? `${duration}后自动重试（${time}）` : '正在重连，等待确认')
  }
}

export function createReconnectButton(React, Button) {
  const h = React.createElement
  return function ReconnectButton({ api, refresh, retrying = false }) {
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const pending = React.useRef(false)
    const connect = async () => {
      if (pending.current) return
      pending.current = true
      setError('')
      setBusy(true)
      try {
        const result = payloadOf(await api.post('/desktop/qq-reconnect', {}, {
          headers: { 'x-roost-reconnect': '1' }, timeoutMs: 35000, key: 'qq:reconnect',
        }))
        if (!result?.ok) setError(result?.message || '连接失败，请稍后重试。')
        else await refresh()
      } catch {
        setError('暂时无法确认连接，请检查网络。')
      } finally { pending.current = false; setBusy(false) }
    }
    return h(React.Fragment, null,
      h(Button, { icon: 'refresh', variant: 'primary', busy, onClick: connect, 'data-testid': 'qq-reconnect',
        title: '在本机接收 QQ 消息，其他设备会下线' }, busy ? '连接中' : retrying ? '立即重连' : '重新连接'),
      error && h('span', { role: 'alert', className: 'rpp-note' }, error))
  }
}
