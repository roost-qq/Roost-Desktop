export const TINTS = [
  ['默认绿', '#116958', '#76d5bc'],
  ['海蓝', '#245aa4', '#90bdfb'],
  ['鸢尾紫', '#7047a8', '#c4a3fa'],
  ['玫瑰', '#9e365e', '#f8aac7'],
  ['琥珀', '#884807', '#efb56d'],
]

const VERSION = 1
const MAX_BYTES = 8 * 1024
const isHex = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

export function defaults(reduced = false) {
  return {
    tint: 0, customTint: '', strength: 48, blur: 0, fit: 'cover',
    paused: reduced === true, pauseOnBlur: false, parallax: false, rotation: 0,
    glass: true, surface: 87, frost: 8, border: 30, shade: 0,
    font: 'system', fontSize: 14,
  }
}

const ranges = {
  tint: [0, TINTS.length - 1], strength: [10, 90], blur: [0, 20],
  surface: [60, 100], frost: [0, 24], border: [0, 100], shade: [0, 70], fontSize: [13, 18],
}
const choices = {
  fit: ['cover', 'contain'], rotation: [0, 15, 60, 300, 900, 3600],
  font: ['system', 'sans', 'serif', 'mono'],
}

// Local preferences from older versions can be incomplete. Copy only portable appearance fields.
export function normalizeTheme(value, reduced = false) {
  const prefs = defaults(reduced)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return prefs
  for (const key of Object.keys(prefs)) {
    if (!Object.hasOwn(value, key)) continue
    const item = value[key]
    if (ranges[key]) {
      const [min, max] = ranges[key]
      if (Number.isFinite(item)) prefs[key] = Math.max(min, Math.min(max, Math.round(item)))
    } else if (choices[key]) {
      if (choices[key].includes(item)) prefs[key] = item
    } else if (key === 'customTint') {
      if (isHex(item)) prefs[key] = item
    } else if (typeof item === 'boolean') prefs[key] = item
  }
  return prefs
}

export function exportPreset(prefs) {
  return JSON.stringify({ version: VERSION, ...normalizeTheme(prefs) }, null, 2)
}

// A shared file must be a complete preset. Never silently clamp or replace imported values.
export function importPreset(text) {
  if (typeof text !== 'string') throw new Error('请选择 JSON 格式的外观预设。')
  if (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) {
    throw new Error('外观预设不能超过 8 KB。')
  }
  let data
  try { data = JSON.parse(text) } catch { throw new Error('无法读取预设，请检查 JSON 格式。') }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('外观预设格式不正确。')
  if (data.version !== VERSION) throw new Error('不支持此预设版本，请使用版本 1 的外观预设。')
  const prefs = normalizeTheme(data)
  if (Object.keys(data).some(key => key !== 'version' && !Object.hasOwn(prefs, key))) {
    throw new Error('预设含有未知设置，请使用桌面版导出的外观预设。')
  }
  for (const key of Object.keys(prefs)) {
    if (!Object.hasOwn(data, key)) throw new Error(`预设缺少设置“${key}”。`)
    if (prefs[key] !== data[key]) throw new Error(`预设中的“${key}”取值无效。`)
  }
  return prefs
}

function rgb(hex) {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
}

function luminance(color) {
  const [r, g, b] = color.map(channel => {
    const v = channel / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// Raised surfaces are the least contrasting backgrounds in each palette, including button ink.
const lightLimit = (luminance(rgb('#edf3ef')) + 0.05) / 4.5 - 0.05
const darkLimit = (luminance(rgb('#293e39')) + 0.05) * 4.5 - 0.05

export function accentPair(hex) {
  if (!isHex(hex)) return TINTS[0].slice(1)
  const color = rgb(hex)
  // Find the smallest mix with black or white that passes WCAG AA after 8-bit rounding.
  function adjusted(target, passes) {
    const mix = amount => color.map(c => Math.round(c + (target - c) * amount / 255))
    let lo = 0, hi = 255
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (passes(luminance(mix(mid)))) hi = mid
      else lo = mid + 1
    }
    return '#' + mix(lo).map(c => c.toString(16).padStart(2, '0')).join('')
  }
  return [adjusted(0, l => l <= lightLimit), adjusted(255, l => l >= darkLimit)]
}
