import { payloadOf } from './ui.js'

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
      h(Button, { icon: 'refresh', variant: 'primary', busy, onClick: connect,
        title: '在本机接收 QQ 消息，其他设备会下线' }, busy ? '连接中' : retrying ? '立即重连' : '重新连接'),
      error && h('span', { role: 'alert', className: 'rpp-note' }, error))
  }
}
