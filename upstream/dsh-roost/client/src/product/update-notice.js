import { createUi, formatterDate } from './ui.js'

const frameworkLabels = {
  current: '已是最新', ahead: '高于发布版本', update: '有新版', unavailable: '未确认',
}
const pluginLabels = {
  current: '未发现更新', empty: '尚未安装', partial: '部分未确认', unavailable: '未确认',
}

export function createUpdateNotice(React) {
  const h = React.createElement
  const { Button, Status } = createUi(React)
  return function UpdateNotice({ updates, navigate, expanded = false, header = false }) {
    const [state, setState] = React.useState(() => updates?.getSnapshot())
    React.useEffect(() => {
      if (!updates) return undefined
      const off = updates.subscribe(setState)
      setState(updates.getSnapshot())
      return off
    }, [updates])
    if (!state) return null
    const { loading, data, error } = state
    const framework = data?.framework
    const plugins = data?.plugins
    const count = plugins?.updates.length || 0
    const kernel = data?.kernel
    const available = kernel?.state === 'update'
    const pending = kernel?.state === 'pending'
    const newer = count > 0 || framework?.state === 'update' || available || pending
    const prefix = pending ? '内核待重启　' : available ? '内核有新版　' : ''
    const label = prefix + (!data ? (error || '正在检查版本…')
      : !data.running ? 'Roost 服务未运行，启动后自动检查更新'
        : [
            '框架 ' + (framework.current || '') + (framework.state === 'update'
              ? ' → ' + framework.latest : ' · ' + (frameworkLabels[framework.state] || '未确认')),
            count ? count + ' 个插件有新版' : '插件 · ' + (pluginLabels[plugins.state] || '未确认'),
          ].join('　'))
    const checkButton = h(Button, {
      icon: 'refresh', variant: 'quiet', busy: loading,
      onClick: () => updates.refresh(true),
    }, '检查更新')
    if (header) {
      return h(Button, {
        variant: newer ? 'primary' : 'secondary',
        onClick: () => navigate?.({ section: 'settings', page: 'upgrade', tab: 'update' }),
        title: label,
      }, prefix.trim() || (newer ? (count ? count + ' 个插件有新版' : '框架有新版') : '版本与更新'))
    }
    return h('section', {
      className: 'rpp-update-notice rpp-surface rpp-stack', 'aria-label': 'Roost 框架与插件更新',
      'data-newer': newer ? 'true' : undefined,
    },
      h('div', { className: 'rpp-row-between' },
        h('div', { className: 'rpp-update-summary', role: 'status' },
          h(Status, { tone: newer ? 'warn' : 'info' }, newer ? '有可用更新' : '版本检查'),
          h('span', null, label)),
        h('div', { className: 'rpp-actions' },
          checkButton,
          expanded ? null : h(Button, {
            variant: 'quiet', trailingIcon: 'next',
            onClick: () => navigate?.({ section: 'settings', page: 'upgrade', tab: 'update' }),
          }, '查看详情'))),
      expanded && data ? h(React.Fragment, null,
        kernel && h('div', { className: 'rpp-stack rpp-card rpp-surface' },
          h('div', { className: 'rpp-row-between' },
            h('strong', null, 'Roost 桌面兼容内核'),
            available && h(Button, {
              variant: 'primary', busy: state.installing, disabled: loading || state.installing,
              onClick: () => updates.install(),
            }, state.installing ? '正在下载并校验…' : '下载内核更新')),
          h('div', { className: 'rpp-note' },
            '接入插件 ' + kernel.current.plugin + ' · 框架 ' + kernel.current.framework + ' · 构建 ' + kernel.current.build),
          h('div', { role: 'status' }, pending
            ? '内核 ' + kernel.pending.build + ' 已下载。请从托盘退出并联网重新启动，确认后生效。'
            : available ? '可更新至插件 ' + kernel.latest.plugin + '、框架 ' + kernel.latest.framework
              + '（构建 ' + kernel.latest.build + '）。下载后重启生效，保留用户配置。'
              : kernel.state === 'current' ? '已是最新兼容内核。' : '暂时无法确认兼容内核版本。'),
          kernel.rolledBack && h('div', { className: 'rpp-note' }, '上次内核更新未通过启动检查，已恢复可用版本。'),
          state.installError && h('div', { role: 'alert' }, state.installError)),
        h('div', { className: 'rpp-note' },
          '当前框架 ' + (framework.current || '未知') + ' · 最新 ' + (framework.latest || '未确认') + '。' + framework.message),
        data.running && h('div', { className: 'rpp-note' },
          '已安装 ' + plugins.installed + ' 个插件，已比对 ' + plugins.compared + ' 个。' + plugins.message),
        count > 0 && h('div', { className: 'rpp-list' },
          plugins.updates.map(plugin => h('div', { className: 'rpp-list-row', key: plugin.id },
            h('span', { className: 'rpp-list-row-main' }, plugin.name || plugin.id),
            h('span', { className: 'rpp-code' }, plugin.current + ' → ' + plugin.latest)))),
        h('div', { className: 'rpp-row-between' },
          h('span', { className: 'rpp-note' },
            data.checkedAt ? '最近读取 ' + formatterDate(data.checkedAt) + ' · ' : '',
            '自动检查只提示版本，不会安装。桌面外壳仍需单独更新。'),
          count > 0 && h(Button, {
            onClick: () => navigate?.({ section: 'plugins', page: 'management' }),
          }, '前往插件管理'))) : null)
  }
}
