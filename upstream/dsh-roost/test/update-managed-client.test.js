// 更新页的受管核心渲染：保留当前版本，只显示桌面安装包提示。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

function renderUpdates(info) {
  let module = null
  let hook = 0
  const initial = [info, null, '', '', null, null, 'latest']
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
    useState: (value) => [hook < initial.length ? initial[hook++] : value, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useRef: (value) => ({ current: value }),
    Fragment: 'fragment',
  }
  const win = {
    __ModuleLoader__: {
      load: (cfg) => { module = cfg.factory((name) => (name === 'react' ? React : {})) },
    },
  }
  const src = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  new Function('window', src)(win)
  return textOf(module.UpdatesBlock({ toast: () => {} }))
}

function textOf(node) {
  if (node == null || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  const props = node.props || {}
  return Object.values(props).map(textOf).join('')
}

test('更新页：受管核心显示当前版本和内核更新入口提示', () => {
  const text = renderUpdates({
    ok: true,
    kind: 'desktop-managed',
    managed: true,
    own: '1.4.12',
    latest: '9.9.9',
    hasUpdate: true,
    canSelf: true,
    cooling: true,
    registry: 'https://registry.example.test',
    command: 'dsh plugin --profile desktop add dsh-roost@9.9.9',
    message: '请在 Roost Desktop 的“设置 → 更新”中下载兼容内核。',
  })

  assert.match(text, /当前 v1\.4\.12/)
  assert.match(text, /请在 Roost Desktop 的“设置 → 更新”中下载兼容内核。/)
  assert.doesNotMatch(text, /稳定版|测试版 beta/)
  assert.doesNotMatch(text, /更新到 v9\.9\.9|查询源|dsh plugin/)
})

test('更新页：受管状态缺 message 时仍有明确兜底提示', () => {
  const text = renderUpdates({ ok: true, managed: true, own: '1.4.12' })

  assert.match(text, /当前 v1\.4\.12/)
  assert.match(text, /请在 Roost Desktop 的“设置 → 更新”中下载兼容内核。/)
})

test('更新页：非受管核心保留原有自更新入口', () => {
  const text = renderUpdates({
    ok: true,
    kind: 'real',
    own: '1.4.12',
    latest: '1.4.13',
    hasUpdate: true,
    canSelf: true,
    shell: 'PowerShell',
    profile: 'desktop',
    command: 'dsh plugin --profile desktop add dsh-roost@1.4.13',
  })

  assert.match(text, /当前 v1\.4\.12 · 最新 v1\.4\.13/)
  assert.match(text, /稳定版.*测试版 beta/)
  assert.match(text, /更新到 v1\.4\.13/)
  assert.match(text, /dsh plugin --profile desktop add dsh-roost@1\.4\.13/)
})
