import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterEach, test } from 'node:test'
import { createLegacyClient } from '../client/src/legacy-client.js'
import { createSettingsPanel } from '../client/src/product/settings-panel.js'
import { createProductLegacyRoute, PRODUCT_LEGACY_TAB_MAP, PRODUCT_PAGES } from '../client/src/app/product-routes.js'

const upstream = createRequire(new URL('../../deepseek-harness/package.json', import.meta.url))
const React = upstream('./node_modules/.pnpm/react@19.3.1/node_modules/react/index.js')
const { JSDOM } = upstream('jsdom')
const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
Object.assign(globalThis, {
  window, document: window.document, HTMLElement: window.HTMLElement, Node: window.Node,
  localStorage: window.localStorage, getComputedStyle: window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true,
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: window.navigator })
const { act, cleanup, fireEvent, render, screen } = upstream('@testing-library/react')
const h = React.createElement
const { SettingsPanel } = createSettingsPanel(React)
const legacy = createLegacyClient(() => React)
const originalFetch = globalThis.fetch

afterEach(() => {
  cleanup()
  globalThis.fetch = originalFetch
  delete globalThis.dshDesktop
})

test('the built client has no standalone core updater, polling path or installation controls', () => {
  assert.equal(PRODUCT_PAGES.settings.includes('upgrade'), false)
  assert.equal('update' in PRODUCT_LEGACY_TAB_MAP, false)
  const bundle = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  for (const text of ['/desktop/kernel', '/desktop/component-updates', '/update/check',
    '/update/self', '/update/deps', '/setup/framework-update', '/setup/install',
    '/setup/uninstall', '/setup/reinstall', '/setup/dir', '内核更新', '下载内核', '桌面外壳']) {
    assert.equal(bundle.includes(text), false, text)
  }
  for (const route of ['/personas/sync', '/desktop/qq-reconnect', '/desktop/memory-sync']) {
    assert.ok(bundle.includes(route), route)
  }
})

test('About reads the desktop version locally and links to official desktop releases', async () => {
  const reads = []
  globalThis.fetch = async url => {
    reads.push(String(url))
    return Response.json({ ok: true })
  }
  globalThis.dshDesktop = { productMetadata: async () => ({ kind: 'roost', productRelease: '0.4.0-beta.10' }) }
  render(h(SettingsPanel, { legacy, route: createProductLegacyRoute('about') }))
  assert.ok(await screen.findByText('0.4.0-beta.10'))
  const link = screen.getByRole('link', { name: /查看新版与安装包/ })
  assert.equal(link.href, 'https://github.com/roost-qq/Roost-Desktop/releases')
  assert.match(link.rel, /noopener/)
  assert.ok(reads.every(path => !/update|kernel|github\.com/.test(path)))
})

test('settings expose review, commands, plugin filters, subscriptions and the journal browser', async () => {
  globalThis.fetch = async () => Response.json({ ok: true })
  const routes = []
  const renderSettings = tab => h(SettingsPanel, {
    legacy, route: createProductLegacyRoute(tab), navigate: route => routes.push(route),
  })
  const view = render(renderSettings('review'))
  const items = [
    ['review', '发送前审核'], ['commands', '指令管理'], ['plugin-filters', '插件过滤'],
    ['subscriptions', '订阅中心'], ['db', '日记数据库'],
  ]
  for (const [tab, name] of items) {
    const selected = createProductLegacyRoute(tab)
    await act(async () => { view.rerender(renderSettings(tab)) })
    assert.equal(selected.section, 'settings')
    assert.equal(selected.page, tab === 'db' ? 'backup' : 'automation')
    const tabs = screen.getAllByRole('tab')
    const active = tabs.find(el => el.textContent.trim() === name)
    assert.equal(active?.getAttribute('aria-selected'), 'true', name)
    const next = tabs.find(el => el.getAttribute('aria-selected') === 'false')
    await act(async () => { fireEvent.click(next) })
    assert.equal(routes.at(-1).page, selected.page)
    assert.notEqual(routes.at(-1).tab, tab)
  }
})
