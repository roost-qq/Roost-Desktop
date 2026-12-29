import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { createDesktopTheme } from '../client/src/product/desktop-theme.js'

const upstream = createRequire(new URL('../../deepseek-harness/package.json', import.meta.url))
const { JSDOM } = upstream('jsdom')
const local = { source: 'local', url: 'dsh-app://app/_roost/background/a', title: 'a.png', kind: 'image' }
const linked = { source: 'engine', url: 'dsh-app://app/_roost/background/b', title: 'b.mp4', kind: 'video', following: true }

function setup(t, bridge, reduced = false) {
  const { window } = new JSDOM('<body><main><div data-shell-overlay></div></main></body>', { url: 'https://test.invalid/' })
  const doc = window.document
  const queue = new Map()
  let clock = 0
  window.setTimeout = (run, delay) => {
    queue.set(++clock, { run, delay })
    return clock
  }
  window.clearTimeout = id => queue.delete(id)
  window.matchMedia = () => ({ matches: reduced })
  let hidden = false
  Object.defineProperty(doc, 'hidden', { get: () => hidden })
  const playing = new WeakSet()
  Object.defineProperties(window.HTMLMediaElement.prototype, {
    paused: { get() { return !playing.has(this) } },
    play: { value() { playing.add(this); return Promise.resolve() } },
    pause: { value() { playing.delete(this) } },
    load: { value() {} },
  })
  const theme = createDesktopTheme(bridge, doc)
  t.after(() => { theme.dispose(); window.close() })
  theme.start()
  return { doc, theme, queue, hide(value) { hidden = value; doc.dispatchEvent(new window.Event('visibilitychange')) } }
}

test('no desktop bridge leaves ordinary clients unchanged', () => {
  assert.equal(createDesktopTheme(undefined), null)
})

test('background loads behind the panels, keeps preferences across restarts and resets together', async t => {
  const bridge = { get: async () => local, reset: async () => ({ source: 'none' }) }
  const { theme, doc } = setup(t, bridge)
  await Promise.resolve()
  const layer = doc.querySelector('.rpp-wallpaper-layer')
  assert.equal(layer.parentNode, doc.querySelector('main'))
  assert.equal(layer.getAttribute('aria-hidden'), 'true')
  layer.firstChild.onload()
  assert.equal(doc.querySelector('main').hasAttribute('data-roost-wallpaper'), true)
  theme.adjust({ strength: 70, fit: 'contain', blur: 4, tint: 2 })
  assert.equal(layer.firstChild.style.opacity, '0.7')
  assert.equal(layer.firstChild.style.objectFit, 'contain')
  assert.equal(layer.firstChild.style.filter, 'blur(4px)')
  assert.equal(doc.querySelectorAll('.rpp-wallpaper-layer').length, 1)
  theme.dispose()
  assert.equal(doc.querySelector('.rpp-wallpaper-layer'), null)
  assert.equal(doc.querySelector('style'), null)
  const next = createDesktopTheme(bridge, doc)
  next.start()
  await Promise.resolve()
  assert.equal(next.getSnapshot().prefs.tint, 2)
  assert.equal(next.getSnapshot().prefs.strength, 70)
  await next.update('reset')
  assert.equal(next.getSnapshot().prefs.tint, 0)
  assert.equal(doc.querySelector('.rpp-wallpaper-layer'), null)
  assert.equal(doc.documentElement.hasAttribute('data-roost-tint'), false)
  next.dispose()
})

test('the opaque Windows center column opens even when Cordis wraps the sidebar in a slot', async t => {
  const { doc } = setup(t, { get: async () => local })
  const frame = doc.querySelector('main')
  frame.insertAdjacentHTML('afterbegin', `
    <div><div data-plugin="sidebar" data-slot="sidebar"><aside data-product-sidebar></aside></div></div>
    <div id="center"><div data-global-panel></div></div>`)
  await Promise.resolve()
  doc.querySelector('.rpp-wallpaper-layer img').onload()
  const center = doc.querySelector('#center')
  const styles = [...doc.styleSheets[0].cssRules]
  assert.ok(styles.some(rule => rule.style?.background === 'transparent'
    && rule.style.getPropertyPriority('background') === 'important' && center.matches(rule.selectorText)))
})

test('cancel and unreadable files preserve the current background, and late results cannot undo a reset', async t => {
  let resolveRead
  const bridge = {
    get: () => new Promise(resolve => { resolveRead = resolve }),
    pick: async source => source === 'engine' ? { problem: '缺少视频' } : null,
    reset: async () => ({ source: 'none' }),
  }
  const { theme, doc } = setup(t, bridge)
  resolveRead(local)
  await Promise.resolve()
  const image = doc.querySelector('img')
  await theme.update('local')
  await theme.update('engine')
  assert.equal(theme.getSnapshot().error, '缺少视频')
  assert.equal(doc.querySelector('img'), image)
  const pending = theme.update('refresh')
  await theme.update('reset')
  resolveRead(linked)
  await pending
  assert.equal(theme.getSnapshot().background.source, 'none')
  assert.equal(doc.querySelector('video'), null)
})

test('linked video is muted, pauses when hidden, and follows switches without restarting unchanged playback', async t => {
  let current = linked
  const { theme, queue, doc, hide } = setup(t, { get: async () => current })
  await Promise.resolve()
  const player = doc.querySelector('video')
  assert.ok(player.loop && player.muted && !player.paused)
  assert.equal([...queue.values()][0].delay, 15000)
  await theme.update('refresh')
  assert.equal(doc.querySelector('video'), player)
  hide(true)
  assert.equal(player.paused, true)
  assert.equal(queue.size, 0)
  hide(false)
  await Promise.resolve()
  assert.equal(player.paused, false)
  theme.adjust({ paused: true })
  assert.equal(player.paused, true)
  current = { ...local, source: 'engine', following: true, preview: true }
  const tick = [...queue.values()][0].run
  tick()
  await Promise.resolve()
  assert.equal(doc.querySelector('video'), null)
  assert.equal(doc.querySelector('img').src, local.url)
  assert.equal(theme.getSnapshot().background.preview, true)
  theme.dispose()
  assert.equal(queue.size, 0)
})

test('reduced motion starts paused and a failed decode restores readable defaults', async t => {
  const { doc, theme } = setup(t, { get: async () => linked }, true)
  await Promise.resolve()
  const player = doc.querySelector('video')
  assert.equal(player.paused, true)
  theme.adjust({ paused: false })
  assert.equal(player.paused, false)
  player.onerror()
  assert.match(theme.getSnapshot().error, /加载失败/)
  assert.equal(doc.querySelector('.rpp-wallpaper-layer'), null)
  assert.equal(doc.querySelector('main').hasAttribute('data-roost-wallpaper'), false)
})
