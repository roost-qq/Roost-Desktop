import { BACKGROUND_CSS } from './background-style.js'
import { TINTS, accentPair, defaults, normalizeTheme } from './theme-presets.js'

// Retain the desktop preference key from beta.11. Paths only live in the main process.
const KEY = 'roost.desktop.appearance.v1'
const FONTS = {
  system: 'system-ui, "Microsoft YaHei UI", sans-serif',
  sans: '"Microsoft YaHei UI", "Noto Sans CJK SC", sans-serif',
  serif: '"Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", SimSun, serif',
  mono: 'Consolas, "Sarasa Mono SC", "Microsoft YaHei UI", monospace',
}

export function createDesktopTheme(bridge, doc = globalThis.document) {
  if (!bridge || !doc?.defaultView) return null
  const win = doc.defaultView
  const html = doc.documentElement
  const style = doc.createElement('style')
  style.textContent = BACKGROUND_CSS
  const reduced = win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true
  let saved
  try { saved = JSON.parse(win.localStorage.getItem(KEY)) } catch {}
  let state = { prefs: normalizeTheme(saved, reduced), background: { source: 'none' }, busy: '', error: '' }
  const listeners = new Set()
  let frame, layer, media, observer, timer, active = false, generation = 0
  let focused = doc.hasFocus(), moving = false, animation
  const notify = patch => {
    state = { ...state, ...patch }
    for (const callback of listeners) callback()
  }
  const resting = () => doc.hidden || (state.prefs.pauseOnBlur && !focused)
  const pointer = event => {
    if (!media || animation != null || event.pointerType === 'touch') return
    const x = (0.5 - event.clientX / Math.max(1, win.innerWidth)) * 18
    const y = (0.5 - event.clientY / Math.max(1, win.innerHeight)) * 14
    animation = win.requestAnimationFrame(() => {
      animation = null
      if (moving && media) media.style.transform = `translate3d(${x}px,${y}px,0) scale(1.05)`
    })
  }
  function setMotion(enabled) {
    if (enabled === moving) return
    moving = enabled
    if (enabled) {
      win.addEventListener('pointermove', pointer, { passive: true })
    } else {
      win.removeEventListener('pointermove', pointer)
      if (animation != null) win.cancelAnimationFrame(animation)
      animation = null
      if (media) media.style.transform = ''
    }
  }
  const clearLayer = () => {
    setMotion(false)
    if (media) {
      media.onload = media.onloadeddata = media.onerror = null
      if (media.tagName === 'VIDEO') media.pause()
      media.removeAttribute('src')
      if (media.tagName === 'VIDEO') media.load()
    }
    layer?.remove()
    frame?.removeAttribute('data-roost-wallpaper')
    layer = media = undefined
  }
  const playback = () => {
    setMotion(Boolean(media && state.prefs.parallax && !resting() && win.requestAnimationFrame))
    if (media?.tagName !== 'VIDEO') return
    if (resting() || state.prefs.paused) media.pause()
    else if (media.paused) {
      const player = media
      void player.play()?.catch(error => {
        if (player !== media || error.name === 'AbortError') return
        notify({ error: '视频无法自动播放，请检查格式或尝试其他视频。' })
      })
    }
  }
  function applyAppearance(prefs) {
    const [light, dark] = prefs.customTint ? accentPair(prefs.customTint) : TINTS[prefs.tint].slice(1)
    html.toggleAttribute('data-roost-tint', Boolean(prefs.tint || prefs.customTint))
    html.toggleAttribute('data-roost-glass', prefs.glass)
    html.toggleAttribute('data-roost-type', prefs.font !== 'system' || prefs.fontSize !== 14)
    html.style.setProperty('--roost-tint', `light-dark(${light}, ${dark})`)
    html.style.setProperty('--roost-font', FONTS[prefs.font])
    html.style.setProperty('--roost-size', prefs.fontSize + 'px')
    html.style.setProperty('--roost-surface', prefs.surface + '%')
    html.style.setProperty('--roost-frost', prefs.frost + 'px')
    html.style.setProperty('--roost-border', prefs.border + '%')
    html.style.setProperty('--roost-shade', prefs.shade + '%')
  }
  function paint() {
    if (!active) return
    const { background, prefs } = state
    applyAppearance(prefs)
    if (!background.url) {
      observer?.disconnect()
      clearLayer()
      return
    }
    // The overlay is the app frame's permanent child even while individual panels remount.
    const next = doc.querySelector('[data-shell-overlay]')?.parentElement
    if (!next) {
      observer ??= new win.MutationObserver(paint)
      observer.observe(doc.body, { childList: true, subtree: true })
      return
    }
    observer?.disconnect()
    if (next !== frame || !layer?.isConnected || media?.getAttribute('src') !== background.url) {
      clearLayer()
      frame = next
      layer = doc.createElement('div')
      layer.className = 'rpp-wallpaper-layer'
      layer.setAttribute('aria-hidden', 'true')
      const video = background.kind === 'video'
      media = doc.createElement(video ? 'video' : 'img')
      if (video) {
        media.muted = true
        media.loop = true
        media.playsInline = true
        media.disablePictureInPicture = true
        media.preload = 'auto'
      } else media.alt = ''
      media[video ? 'onloadeddata' : 'onload'] = () => {
        frame.setAttribute('data-roost-wallpaper', '')
        layer.classList.add('is-loaded')
      }
      media.onerror = () => {
        clearLayer()
        notify({ error: '背景加载失败，请检查文件是否已移动，或换用其他图片或视频。' })
      }
      layer.append(media)
      frame.prepend(layer)
      media.src = background.url
    }
    media.style.objectFit = prefs.fit
    media.style.filter = prefs.blur ? `blur(${prefs.blur}px)` : 'none'
    media.style.opacity = String(prefs.strength / 100)
    playback()
  }
  function schedule() {
    win.clearTimeout(timer)
    const { prefs, background } = state
    if (!active || resting() || state.busy) return
    if (background.following) timer = win.setTimeout(() => { void update('refresh') }, 15000)
    else if (background.source === 'local' && background.library?.length > 1 && prefs.rotation) {
      timer = win.setTimeout(() => { void update('next') }, prefs.rotation * 1000)
    }
  }
  async function update(action, id) {
    if (!active || state.busy) return
    const current = ++generation
    const refresh = action === 'refresh'
    win.clearTimeout(timer)
    if (!refresh) notify({ busy: action, error: '' })
    try {
      let result
      switch (action) {
        case 'refresh': result = await bridge.get(); break
        case 'local': case 'engine': result = await bridge.pick(action); break
        case 'select': result = await bridge.select(id); break
        case 'remove': result = await bridge.remove(id); break
        case 'next': result = await bridge.next(); break
        case 'clear': result = await bridge.clear(); break
        case 'reset': result = await bridge.reset(); break
        default: return
      }
      if (current !== generation || !result) return
      if (!refresh && result.problem && !result.library) {
        notify({ error: result.problem })
        return
      }
      if (action === 'reset' && !result.problem) {
        try { win.localStorage.removeItem(KEY) } catch {}
        notify({ prefs: defaults(reduced) })
      }
      if (refresh && result.url && media && JSON.stringify(result) === JSON.stringify(state.background)) return
      notify({ background: result, error: result.problem || '' })
      paint()
    } catch {
      if (current === generation) notify({ error: '暂时无法使用桌面背景，请稍后重试。' })
    } finally {
      if (current === generation) {
        if (!refresh) notify({ busy: '' })
        schedule()
      }
    }
  }
  const visibility = () => {
    playback()
    if (!resting() && state.background.following) void update('refresh')
    else schedule()
  }
  const focus = () => { focused = true; if (state.prefs.pauseOnBlur) visibility() }
  const blur = () => { focused = false; if (state.prefs.pauseOnBlur) visibility() }
  return {
    getSnapshot: () => state,
    subscribe(callback) { listeners.add(callback); return () => listeners.delete(callback) },
    start() {
      if (active) return
      active = true
      doc.head.append(style)
      doc.addEventListener('visibilitychange', visibility)
      win.addEventListener('focus', focus)
      win.addEventListener('blur', blur)
      paint()
      void update('refresh')
    },
    update,
    adjust(patch) {
      if (!active || state.busy) return
      const prefs = normalizeTheme({ ...state.prefs, ...patch }, reduced)
      const reschedule = prefs.rotation !== state.prefs.rotation || prefs.pauseOnBlur !== state.prefs.pauseOnBlur
      notify({ prefs })
      paint()
      if (reschedule) schedule()
      try { win.localStorage.setItem(KEY, JSON.stringify(prefs)) }
      catch { notify({ error: '外观已应用，但无法保存到下次启动。' }) }
    },
    dispose() {
      if (!active) return
      active = false
      generation++
      win.clearTimeout(timer)
      observer?.disconnect()
      doc.removeEventListener('visibilitychange', visibility)
      win.removeEventListener('focus', focus)
      win.removeEventListener('blur', blur)
      clearLayer()
      style.remove()
      for (const name of ['tint', 'type', 'glass']) html.removeAttribute('data-roost-' + name)
      for (const name of ['tint', 'font', 'size', 'surface', 'frost', 'border', 'shade']) html.style.removeProperty('--roost-' + name)
      listeners.clear()
    },
  }
}
