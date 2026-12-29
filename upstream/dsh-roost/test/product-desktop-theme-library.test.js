import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { createDesktopTheme } from '../client/src/product/desktop-theme.js'

const upstream = createRequire(new URL('../../deepseek-harness/package.json', import.meta.url))
const { JSDOM } = upstream('jsdom')
const base = 'dsh-app://app/_roost/background/'
const photo = { id: 'photo', title: 'a.png', kind: 'image', url: base + 'thumb-a' }
const movie = { id: 'movie', title: 'b.mp4', kind: 'video', url: base + 'thumb-b' }
const library = [photo, movie]
const local = (entry, items = library) => ({
  source: 'local', library: items, activeId: entry.id, kind: entry.kind, title: entry.title, url: base + entry.id,
})

async function setup(t, bridge, reduced = false) {
  const { window: win } = new JSDOM('<main><div data-shell-overlay></div></main>', { url: 'https://test.invalid/' })
  const doc = win.document
  let hidden = false, focused = true, id = 0
  const timers = new Map(), frames = new Map(), playing = new WeakSet()
  win.setTimeout = (run, delay) => {
    timers.set(++id, { run, delay })
    return id
  }
  win.clearTimeout = key => timers.delete(key)
  win.requestAnimationFrame = run => {
    frames.set(++id, run)
    return id
  }
  win.cancelAnimationFrame = key => frames.delete(key)
  win.matchMedia = query => ({ matches: reduced && query === '(prefers-reduced-motion: reduce)' })
  doc.hasFocus = () => focused
  Object.defineProperty(doc, 'hidden', { get: () => hidden })
  Object.defineProperties(win.HTMLMediaElement.prototype, {
    paused: { get() { return !playing.has(this) } },
    play: { value() { playing.add(this); return Promise.resolve() } },
    pause: { value() { playing.delete(this) } },
    load: { value() {} },
  })
  const theme = createDesktopTheme(bridge, doc)
  t.after(() => { theme.dispose(); win.close() })
  theme.start()
  await Promise.resolve()
  return {
    doc, theme, timers, frames,
    tick(delay) {
      assert.equal(timers.size, 1)
      const [key, task] = timers.entries().next().value
      assert.equal(task.delay, delay)
      timers.delete(key)
      task.run()
    },
    focus(value) {
      focused = value
      win.dispatchEvent(new win.Event(value ? 'focus' : 'blur'))
    },
    hide(value) {
      hidden = value
      doc.dispatchEvent(new win.Event('visibilitychange'))
    },
    move(pointerType = 'mouse') {
      const event = new win.MouseEvent('pointermove', { clientX: win.innerWidth, clientY: 0 })
      Object.defineProperty(event, 'pointerType', { value: pointerType })
      win.dispatchEvent(event)
    },
  }
}

test('rotation has one timer, waits for the native switch and stops for a single favorite', async t => {
  const pending = Promise.withResolvers()
  const calls = []
  const { theme, doc, timers, tick } = await setup(t, {
    get: async () => local(photo),
    next: () => { calls.push('next'); return pending.promise },
    select: async id => { calls.push(['select', id]); return local(photo) },
    remove: async id => { calls.push(['remove', id]); return local(photo, [photo]) },
  })
  assert.equal(timers.size, 0)
  theme.adjust({ rotation: 60 })
  const initial = [...timers.keys()]
  theme.adjust({ strength: 32 })
  assert.deepEqual([...timers.keys()], initial)
  theme.adjust({ rotation: 15 })
  tick(15000)
  assert.equal(theme.getSnapshot().busy, 'next')
  assert.equal(timers.size, 0)
  await theme.update('next')
  assert.deepEqual(calls, ['next'])
  pending.resolve(local(movie))
  await pending.promise
  assert.equal(theme.getSnapshot().busy, '')
  assert.equal(doc.querySelector('video').src, base + 'movie')
  assert.equal(timers.size, 1)
  await theme.update('select', photo.id)
  assert.equal(doc.querySelector('video'), null)
  assert.equal(doc.querySelector('img').src, base + 'photo')
  await theme.update('remove', movie.id)
  assert.deepEqual(calls, ['next', ['select', photo.id], ['remove', movie.id]])
  assert.equal(timers.size, 0)
})

test('clear keeps favorites and appearance, and following Wallpaper Engine takes priority over rotation', async t => {
  let reads = 0
  const linked = { source: 'engine', following: true, library, url: base + 'engine', kind: 'image' }
  const { theme, doc, timers, tick } = await setup(t, {
    get: async () => ++reads === 1 ? local(photo) : linked,
    clear: async () => ({ source: 'none', library }),
    pick: async () => linked,
  })
  theme.adjust({ rotation: 300, fontSize: 17 })
  assert.equal(timers.size, 1)
  await theme.update('clear')
  assert.equal(doc.querySelector('.rpp-wallpaper-layer'), null)
  assert.equal(timers.size, 0)
  assert.deepEqual(theme.getSnapshot().background.library, library)
  assert.equal(theme.getSnapshot().prefs.rotation, 300)
  assert.equal(doc.documentElement.style.getPropertyValue('--roost-size'), '17px')
  await theme.update('engine')
  tick(15000)
  await Promise.resolve()
  assert.equal(reads, 2)
  assert.equal(doc.querySelector('img').src, linked.url)
  assert.equal(timers.size, 1)
})

test('hidden windows suspend video and rotation, blur only pauses when enabled, and manual pause survives focus', async t => {
  const { theme, doc, timers, hide, focus } = await setup(t, { get: async () => local(movie) })
  const player = doc.querySelector('video')
  theme.adjust({ rotation: 60 })
  focus(false)
  assert.equal(player.paused, false)
  assert.equal(timers.size, 1)
  theme.adjust({ pauseOnBlur: true })
  assert.equal(player.paused, true)
  assert.equal(timers.size, 0)
  hide(true)
  focus(true)
  assert.equal(player.paused, true)
  assert.equal(timers.size, 0)
  hide(false)
  assert.equal(player.paused, false)
  assert.equal(timers.size, 1)
  hide(true)
  assert.equal(player.paused, true)
  assert.equal(timers.size, 0)
  hide(false)
  theme.adjust({ paused: true, rotation: 0 })
  focus(false)
  focus(true)
  assert.equal(player.paused, true)
  assert.equal(timers.size, 0)
})

test('parallax is opt-in, ignores touch, coalesces moves and cancels pending frames when resting', async t => {
  const { theme, doc, frames, move, focus, hide } = await setup(t, { get: async () => local(photo) })
  const image = doc.querySelector('img')
  move()
  assert.equal(frames.size, 0)
  theme.adjust({ parallax: true, pauseOnBlur: true })
  move('touch')
  assert.equal(frames.size, 0)
  move()
  move()
  assert.equal(frames.size, 1)
  const draw = frames.values().next().value
  frames.clear()
  draw()
  assert.match(image.style.transform, /translate3d/)
  move()
  focus(false)
  assert.equal(frames.size, 0)
  assert.equal(image.style.transform, '')
  move()
  assert.equal(frames.size, 0)
  focus(true)
  move()
  assert.equal(frames.size, 1)
  hide(true)
  assert.equal(frames.size, 0)
  hide(false)
  move()
  assert.equal(frames.size, 1)
  theme.adjust({ parallax: false })
  move()
  assert.equal(frames.size, 0)
})

test('decorative media stays out of the accessibility tree and reset honors reduced motion', async t => {
  const { theme, doc, frames, move } = await setup(t, {
    get: async () => local(photo),
    select: async () => local(movie),
    reset: async () => ({ source: 'none', library: [] }),
  }, true)
  const image = doc.querySelector('img')
  assert.equal(image.getAttribute('alt'), '')
  assert.equal(image.parentElement.getAttribute('aria-hidden'), 'true')
  await theme.update('select', movie.id)
  const player = doc.querySelector('video')
  assert.equal(player.parentElement.getAttribute('aria-hidden'), 'true')
  assert.ok(player.muted && player.paused && player.playsInline && player.disablePictureInPicture)
  assert.equal(player.controls, false)
  move()
  assert.equal(frames.size, 0)
  theme.adjust({ paused: false, parallax: true, font: 'mono' })
  assert.equal(player.paused, false)
  await theme.update('reset')
  assert.equal(theme.getSnapshot().prefs.paused, true)
  assert.equal(theme.getSnapshot().prefs.parallax, false)
  assert.equal(doc.documentElement.hasAttribute('data-roost-type'), false)
  assert.equal(doc.defaultView.localStorage.length, 0)
})

test('dispose releases the active media, appearance overrides, timers and pending animation', async t => {
  const { theme, doc, frames, move, focus, hide, timers } = await setup(t, { get: async () => local(movie) })
  theme.adjust({ customTint: '#112233', font: 'serif', rotation: 60, pauseOnBlur: true, parallax: true })
  const player = doc.querySelector('video')
  player.onloadeddata()
  move()
  assert.equal(timers.size, 1)
  assert.equal(frames.size, 1)
  const root = doc.documentElement
  assert.ok(root.hasAttribute('data-roost-type') && root.hasAttribute('data-roost-tint'))
  theme.dispose()
  focus(false)
  focus(true)
  hide(true)
  hide(false)
  move()
  assert.ok(player.paused && !player.hasAttribute('src'))
  assert.equal(player.onloadeddata, null)
  assert.equal(player.onerror, null)
  assert.equal(timers.size, 0)
  assert.equal(frames.size, 0)
  assert.equal(doc.querySelector('[data-roost-wallpaper], .rpp-wallpaper-layer, style'), null)
  assert.equal(root.matches('[data-roost-type], [data-roost-tint], [data-roost-glass]'), false)
  assert.doesNotMatch(root.style.cssText, /--roost-/)
})

test('a native switch finishing after disposal cannot recreate the background or restart rotation', async t => {
  const pending = Promise.withResolvers()
  const { theme, doc, timers, tick } = await setup(t, { get: async () => local(photo), next: () => pending.promise })
  theme.adjust({ rotation: 60 })
  tick(60000)
  theme.dispose()
  pending.resolve(local(movie))
  await pending.promise
  assert.equal(doc.querySelector('.rpp-wallpaper-layer'), null)
  assert.equal(timers.size, 0)
  assert.equal(theme.getSnapshot().background.activeId, photo.id)
})
