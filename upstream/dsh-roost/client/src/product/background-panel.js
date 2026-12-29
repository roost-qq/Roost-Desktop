import { TINTS, exportPreset, importPreset } from './theme-presets.js'

const SURFACES = [
  ['通透', { surface: 70, frost: 4, border: 42, shade: 4 }],
  ['柔雾', { surface: 84, frost: 16, border: 30, shade: 8 }],
  ['专注', { surface: 96, frost: 8, border: 12, shade: 24 }],
]
const ROTATION = [[0, '关闭'], [15, '15 秒'], [60, '1 分钟'], [300, '5 分钟'], [900, '15 分钟'], [3600, '1 小时']]
const FONTS = [['system', '跟随系统'], ['sans', '无衬线'], ['serif', '宋体 / 衬线'], ['mono', '等宽']]

export function createBackgroundPanel(React, { Button }) {
  const h = React.createElement
  const row = (...items) => h('div', { className: 'rpp-bg-row' }, ...items)
  const split = (...items) => h('div', { className: 'rpp-bg-row rpp-bg-split' }, ...items)
  const hint = text => h('p', { className: 'rpp-bg-hint' }, text)
  function icon(video) {
    return h('svg', { viewBox: '0 0 24 24', width: 17, height: 17, fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round', strokeLinecap: 'round', 'aria-hidden': true },
      h('rect', { x: 2, y: 4, width: 20, height: 15, rx: 3 }),
      video
        ? h('path', { d: 'M10 8.5 15 11.5 10 14.5zM8 22h8' })
        : h('path', { d: 'm3 16 5-5 4 4 3-3 6 6M16 8a1 1 0 1 0 0 .01' }))
  }
  return function BackgroundPanel({ theme }) {
    const { background: bg, prefs, error, busy } = React.useSyncExternalStore(theme.subscribe, theme.getSnapshot)
    const [page, setPage] = React.useState(0)
    const [confirm, setConfirm] = React.useState(false)
    const [notice, setNotice] = React.useState('')
    const fileInput = React.useRef(null)
    const library = bg.library || []
    const video = bg.kind === 'video'
    const status = bg.preview ? '仅预览' : bg.following ? '自动跟随' : video ? '静音视频' : bg.url ? '图片' : '默认'
    const active = bg.source === 'local'
    const disabled = Boolean(busy)

    function update(action, id) {
      setConfirm(false)
      setNotice('')
      void theme.update(action, id)
    }
    function change(key, value) {
      theme.adjust({ [key]: value })
    }
    async function readPreset(event) {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (!file) return
      try {
        if (file.size > 8192) throw new Error('外观预设不能超过 8 KB。')
        const next = importPreset(await file.text())
        if (theme.getSnapshot().busy) return setNotice('请等待壁纸切换完成后重新导入。')
        theme.adjust(next)
        setNotice('已应用外观预设，当前壁纸和壁纸库保持不变。')
      } catch (e) {
        setNotice(e instanceof DOMException ? '无法读取该文件，请重新选择。' : e.message)
      }
    }
    function savePreset() {
      const link = document.createElement('a')
      const url = URL.createObjectURL(new Blob([exportPreset(prefs)], { type: 'application/json' }))
      link.download = 'Roost-theme.json'
      link.href = url
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
      setNotice('预设只包含外观与播放设置，不包含壁纸或文件路径。')
    }
    function btn(text, onClick, attrs = {}) {
      return h('button', { type: 'button', disabled, onClick, ...attrs }, text)
    }
    function slider(label, key, min, max, unit, off = false) {
      const value = prefs[key]
      return h('label', { className: 'rpp-bg-slider' },
        h('span', null, label),
        h('input', { type: 'range', 'aria-label': label, min, max, value, disabled: disabled || off,
          'aria-valuetext': value + unit, onChange: e => change(key, Number(e.target.value)) }),
        h('output', null, value + unit))
    }
    function toggle(label, key, detail) {
      return split(h('div', null, label, detail && hint(detail)),
        btn(null, () => change(key, !prefs[key]), { role: 'switch', 'aria-label': label, 'aria-checked': prefs[key] }))
    }
    function select(label, key, choices) {
      return h('label', { className: 'rpp-bg-select' }, label,
        h('select', { value: prefs[key], 'aria-label': label, disabled, onChange: e =>
          change(key, typeof prefs[key] === 'number' ? Number(e.target.value) : e.target.value) },
        choices.map(([value, text]) => h('option', { key: value, value }, text))))
    }
    function modes(label, choices, choose) {
      return h('div', { className: 'rpp-bg-modes', role: 'group', 'aria-label': label },
        choices.map(([name, current], i) => btn(name, () => choose(i), { key: name, 'aria-pressed': current })))
    }
    function wallpaper() {
      return h('div', { className: 'rpp-bg-controls' },
        row(h(Button, { variant: 'primary', disabled, busy: busy === 'local', onClick: () => update('local') },
          icon(false), '选择图片或视频'),
        h(Button, { disabled, busy: busy === 'engine', onClick: () => update('engine') },
          icon(true), '连接 Wallpaper Engine')),
        hint('可多选 PNG、JPG、WebP、GIF、MP4、M4V 或 WebM，视频静音循环。'),
        hint(bg.following ? '已连接 Wallpaper Engine，每 15 秒跟随主屏壁纸。'
          : '选择 config.json 跟随主屏，或选 project.json 固定一张壁纸。'),
        bg.preview && hint('场景与网页项目仅显示预览图。'),
        h('div', { className: 'rpp-bg-rule' }),
        split(modes('背景显示方式', [['铺满', prefs.fit === 'cover'], ['完整显示', prefs.fit === 'contain']],
          i => change('fit', i ? 'contain' : 'cover')), select('自动轮播', 'rotation', ROTATION)),
        prefs.rotation !== 0 && (!active || library.length < 2) && hint('在壁纸库中添加至少两张，并选中其中一张即可轮播。'),
        slider('背景不透明度', 'strength', 10, 90, '%'),
        slider('背景模糊', 'blur', 0, 20, ' px'))
    }
    function surfaces() {
      const tint = prefs.customTint || TINTS[prefs.tint][1]
      return h('div', { className: 'rpp-bg-controls' },
        h('div', { className: 'rpp-bg-tints rpp-bg-row', role: 'group', 'aria-label': '主题色' },
          '主题色',
          TINTS.map(([name, light, dark], index) => btn(null, () => theme.adjust({ tint: index, customTint: '' }),
            { key: name, title: name, 'aria-label': name, 'aria-pressed': !prefs.customTint && prefs.tint === index,
              style: { '--swatch': `light-dark(${light}, ${dark})` } })),
          h('label', { className: 'rpp-bg-color' },
            h('input', { type: 'color', value: tint, disabled, 'aria-label': '自定义主题色',
              onChange: e => change('customTint', e.target.value) }), prefs.customTint || '自定义')),
        h('div', { className: 'rpp-bg-rule' }),
        split(toggle('玻璃效果', 'glass'),
          modes('玻璃预设', SURFACES.map(([label, values]) => [label,
            prefs.glass && Object.entries(values).every(([k, v]) => prefs[k] === v)]),
          i => theme.adjust({ ...SURFACES[i][1], glass: true }))),
        slider('面板不透明度', 'surface', 60, 100, '%', !prefs.glass),
        slider('玻璃模糊', 'frost', 0, 24, ' px', !prefs.glass),
        slider('边框亮度', 'border', 0, 100, '%', !prefs.glass),
        slider('壁纸遮罩', 'shade', 0, 70, '%'),
        !bg.url && hint('选好壁纸后即可看到玻璃与遮罩效果。'))
    }
    function typography() {
      return h('div', { className: 'rpp-bg-controls' },
        select('界面字体', 'font', FONTS),
        slider('字号', 'fontSize', 13, 18, ' px'),
        h('div', { className: 'rpp-bg-sample' }, '晚风吹过山野，灯火渐明。', h('span', null, 'Roost  0123456789')),
        toggle('鼠标视差', 'parallax', '移动鼠标时，壁纸轻微跟随。'),
        toggle('失焦暂停', 'pauseOnBlur', '切到其他窗口时暂停视频、轮播和壁纸跟随。'))
    }
    function collection() {
      return h('div', { className: 'rpp-bg-collection' },
        split(h('strong', null, '本地壁纸', h('small', null, library.length + ' / 24')),
          hint('保留最近添加的 24 项，移出不会删除原文件。')),
        h('div', { className: 'rpp-bg-strip' }, library.map(item => {
          const movie = item.kind === 'video'
          return h('div', { className: 'rpp-bg-tile', key: item.id },
            btn(h(React.Fragment, null,
              item.url && !movie && h('img', { src: item.url, alt: '', loading: 'lazy' }),
              movie && icon(true), h('span', null, item.title)), () => update('select', item.id),
            { 'aria-label': '使用壁纸 ' + item.title, title: item.title, 'aria-pressed': item.id === bg.activeId }),
            btn('×', () => update('remove', item.id), { 'aria-label': '移出壁纸库 ' + item.title, title: '移出壁纸库' }))
        })))
    }
    return h('section', { className: 'rpp-bg-card rpp-surface', 'aria-label': '桌面背景' },
      h('div', { className: 'rpp-bg-heading' },
        modes('个性化设置', ['壁纸库', '质感与配色', '字体与动效'].map((name, i) => [name, page === i]), setPage),
        row(h('input', { hidden: true, type: 'file', ref: fileInput, accept: '.json,application/json', onChange: readPreset }),
          btn('导入预设', () => fileInput.current.click()), btn('导出预设', savePreset),
          btn('恢复默认', () => library.length ? setConfirm(true) : update('reset')))),
      confirm && h('div', { className: 'rpp-bg-confirm' },
        split('恢复全部外观设置并清空壁纸库？原文件会保留。', row(btn('取消', () => setConfirm(false)),
          btn('确认恢复', () => update('reset'))))),
      notice && h('div', { role: 'status' }, split(notice, btn('关闭提示', () => setNotice('')))),
      error && h('p', { className: 'rpp-bg-error', role: 'alert' }, error),
      h('div', { className: 'rpp-bg-grid' },
        h('div', { className: 'rpp-bg-preview' },
          bg.url ? h(video ? 'video' : 'img', { src: bg.url, alt: '', muted: true, preload: 'metadata',
            'aria-hidden': true, style: { objectFit: prefs.fit, filter: `blur(${prefs.blur / 4}px)` } })
            : h('div', { className: 'rpp-bg-landscape' }),
          h('span', { className: 'rpp-bg-badge' }, status),
          h('div', { className: 'rpp-bg-caption' },
            h('strong', { title: bg.title }, bg.title || (bg.problem ? '背景暂不可用' : '使用默认主题')),
            bg.source !== 'none' && row(
              video && btn(prefs.paused ? '播放视频' : '暂停视频', () => change('paused', !prefs.paused)),
              active && library.length > 1 && btn('下一张', () => update('next')),
              btn('清除当前', () => update('clear'))))),
        [wallpaper, surfaces, typography][page]()),
      page === 0 && library.length > 0 && collection(),
      h('div', { className: 'rpp-bg-foot' }, '更改自动保存在本机 · 导出预设不含壁纸文件或路径'))
  }
}
