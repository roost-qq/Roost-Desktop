import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accentPair, defaults, exportPreset, importPreset, normalizeTheme, TINTS } from '../client/src/product/theme-presets.js'

test('older device preferences keep their values and pick up defaults for new settings', () => {
  const old = { tint: 3, strength: 50, blur: 4, fit: 'contain', paused: false }
  assert.deepEqual(normalizeTheme(old, true), { ...defaults(), ...old })
  assert.deepEqual(defaults(true), {
    tint: 0, customTint: '', strength: 48, blur: 0, fit: 'cover',
    paused: true, pauseOnBlur: false, parallax: false, rotation: 0,
    glass: true, surface: 87, frost: 8, border: 30, shade: 0,
    font: 'system', fontSize: 14,
  })
  assert.equal(defaults().paused, false)
  for (const input of [null, undefined, [], 'invalid', { paused: 0, rotation: '15', glass: 0, blur: Infinity }]) {
    assert.deepEqual(normalizeTheme(input, true), defaults(true))
  }
  assert.deepEqual(normalizeTheme({ tint: 99, strength: -1, blur: 3.8, fontSize: '16', font: 'url(x)', customTint: '#123' }),
    { ...defaults(), tint: 4, strength: 10, blur: 4 })
})

test('version 1 round-trips only appearance settings, without paths, URLs or media lists', () => {
  const prefs = {
    tint: 2, customTint: '#112AbC', strength: 72, blur: 5, fit: 'contain',
    paused: true, pauseOnBlur: true, parallax: true, rotation: 900,
    glass: false, surface: 85, frost: 7, border: 12, shade: 40, font: 'mono', fontSize: 17,
  }
  const text = exportPreset({ ...prefs, path: 'C:/private/bg.png', url: 'file:///private', playlist: ['a.mp4'] })
  assert.deepEqual(JSON.parse(text), { version: 1, ...prefs })
  assert.deepEqual(importPreset(text), prefs)
  assert.deepEqual(importPreset(exportPreset({ customTint: 'url(file:///private)', font: 'file:///a' })), defaults())
})

test('import checks the complete schema, version and UTF-8 size before applying any preferences', () => {
  const valid = exportPreset(defaults())
  for (const input of [null, {}, '', '{', '[]', 'null', 'false', '"text"']) {
    assert.throws(() => importPreset(input), /格式/)
  }
  for (const version of [null, undefined, '1', 0, 2]) {
    assert.throws(() => importPreset(JSON.stringify({ ...defaults(), version })), /版本/)
  }
  for (const key of ['path', 'url', '__proto__', 'constructor', 'toString', 'playlist', 'script']) {
    const text = JSON.stringify({ version: 1, ...defaults(), [key]: 'file:///secret' })
    assert.throws(() => importPreset(text), /未知/)
  }
  for (const key of Object.keys(defaults())) {
    assert.throws(() => importPreset(JSON.stringify({ version: 1, ...defaults(), [key]: undefined })), /缺少/)
  }
  assert.deepEqual(importPreset(valid.padEnd(8192)), defaults())
  assert.throws(() => importPreset(valid.padEnd(8193)), /8 KB/)
  assert.throws(() => importPreset(JSON.stringify({ font: '字'.repeat(2800) })), /8 KB/)
})

test('import accepts inclusive bounds and exact types, rejecting values local storage would repair', () => {
  const read = patch => importPreset(JSON.stringify({ version: 1, ...defaults(), ...patch }))
  const ranges = {
    tint: [0, 4], strength: [10, 90], blur: [0, 20], surface: [60, 100],
    frost: [0, 24], border: [0, 100], shade: [0, 70], fontSize: [13, 18],
  }
  for (const [key, [min, max]] of Object.entries(ranges)) {
    for (const n of [min, max]) assert.equal(read({ [key]: n })[key], n)
    for (const value of [min - 1, max + 1, min + 0.5, String(min), null, false]) {
      assert.throws(() => read({ [key]: value }), /无效/)
    }
  }
  for (const rotation of [0, 15, 60, 300, 900, 3600]) assert.equal(read({ rotation }).rotation, rotation)
  for (const font of ['system', 'sans', 'serif', 'mono']) assert.equal(read({ font }).font, font)
  for (const patch of [
    { paused: 1 }, { pauseOnBlur: 'false' }, { parallax: null }, { glass: [] },
    { rotation: 45 }, { rotation: '60' }, { fit: 'fill' }, { font: 'url(file:///a)' },
    { customTint: '#abc' }, { customTint: ['#112233'] }, { customTint: '#112233; color:red' },
  ]) assert.throws(() => read(patch), /无效/)
})

function contrast(a, b) {
  function brightness(hex) {
    const channels = hex.slice(1).match(/../g).map(x => parseInt(x, 16) / 255)
    const [r, g, blue] = channels.map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    return 0.05 + 0.2126 * r + 0.7152 * g + 0.0722 * blue
  }
  const ratio = brightness(a) / brightness(b)
  return Math.max(ratio, 1 / ratio)
}

test('custom accents stay readable on light and dark panels and as primary button backgrounds', () => {
  assert.deepEqual(accentPair('url(x)'), TINTS[0].slice(1))
  assert.equal(accentPair('#116958')[0], '#116958')
  assert.equal(accentPair('#76D5BC')[1], '#76d5bc')
  const steps = ['00', '33', '66', '80', '99', 'cc', 'ff']
  for (const r of steps) for (const g of steps) for (const b of steps) {
    const [light, dark] = accentPair('#' + r + g + b)
    assert.match(light, /^#[0-9a-f]{6}$/)
    assert.match(dark, /^#[0-9a-f]{6}$/)
    for (const bg of ['#ffffff', '#edf3ef']) assert.ok(contrast(light, bg) >= 4.5, light)
    for (const bg of ['#1a2926', '#293e39', '#0a3028']) assert.ok(contrast(dark, bg) >= 4.5, dark)
  }
})
