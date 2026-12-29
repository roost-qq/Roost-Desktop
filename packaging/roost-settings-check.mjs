/** Exercise the packaged settings in a disposable, hidden profile.
 * Requires one private IPv4 adapter. The temporary invitation is cancelled
 * before testing settings. No QQ or model credentials are used.
 * Usage: node packaging/roost-settings-check.mjs [new output directory]
 */
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { checkLinkUI } from './memory-link-smoke.mjs'
import { waitForRoostReady } from './roost-readiness.mjs'

const output = process.argv[2] && resolve(process.argv[2])
if (output) await mkdir(output)
const result = await checkLinkUI(async ({ tap, page, panel, desktop, button }) => {
  await assert.rejects(waitForRoostReady(page, { phase: 'receive', timeoutMs: 850 }),
    /Roost readiness timed out: receive/)
  await tap('取消配对')
  await button('配对手机').waitFor()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Page.setWebLifecycleState', { state: 'active' })
  const resize = async dimensions => {
    const size = await desktop.evaluate(({ BrowserWindow }, [width, height]) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('dsh-app://app/'))
      win.webContents.setBackgroundThrottling(false)
      win.setSize(width, height)
      return win.getSize()
    }, dimensions)
    await delay(500)
    return size
  }
  async function screenshot(name) {
    if (!output) return
    // The first frame of a hidden Electron window can predate the last layout.
    const data = await desktop.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('dsh-app://app/'))
      const capture = () => win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
      for (let i = 0; i < 3; i++) {
        await capture()
        await new Promise(r => setTimeout(r, 450))
      }
      return (await capture()).toPNG().toString('base64')
    })
    await writeFile(join(output, name), Buffer.from(data, 'base64'), { flag: 'wx' })
  }

  const tab = page.getByRole('tab', { name: '外观与个性化', exact: true })
  const inline = page.getByRole('tabpanel', { name: '外观与个性化', exact: true })
  const lookup = page.getByRole('searchbox', { name: '搜索功能入口', exact: true })
  const tabs = page.getByRole('tablist', { name: '设置页内导航', exact: true })
  const main = page.locator('.rpp-main').first()
  const y = () => main.evaluate(e => e.scrollTop)
  const reset = () => main.evaluate(e => { e.scrollTop = 0 })
  const click = target => target.evaluate(e => e.click())
  const collapse = async () => {
    await click(inline.getByRole('button', { name: '收起', exact: true }))
    await inline.waitFor({ state: 'detached' })
    assert.equal(await panel.count(), 1)
    assert.equal(await tab.getAttribute('aria-selected'), 'false')
    assert.equal(await tab.evaluate(e => e === document.activeElement), true)
  }
  const checks = []
  const base = page.url()
  async function checkSearch(width) {
    await lookup.waitFor()
    assert.equal(await lookup.count(), 1)
    const [input, navigation, sync, viewport] = await Promise.all(
      [lookup, tabs, panel, main].map(el => el.boundingBox()))
    assert.ok(input && navigation && sync && viewport)
    const gap = input.y - viewport.y
    const bottom = input.y + input.height
    assert.ok(gap >= -1 && gap < 65, 'Search should be at the top of the settings overview')
    assert.ok(bottom <= viewport.y + viewport.height && bottom <= Math.min(navigation.y, sync.y),
      'Search must be visible above both tabs and phone pairing without scrolling')
    assert.ok(input.x >= viewport.x - 1 && input.x + input.width <= viewport.x + viewport.width + 1)
    const overflow = () => lookup.evaluate(el => Math.max(...[el.closest('.rpp-search'), el.closest('.rpp-main')]
      .map(box => box.scrollWidth - box.clientWidth)))
    const initialOverflow = await overflow()
    assert.ok(initialOverflow <= 1)
    await screenshot('settings-' + width + '.png')

    // Start away from the search box so a browser's normal focus behaviour
    // cannot make a missing shortcut look successful.
    await main.evaluate(el => { el.focus(); el.scrollTop = el.scrollHeight })
    const scrolled = await y()
    assert.ok(scrolled > 25)
    await page.keyboard.press('Control+k')
    await page.waitForFunction(() => {
      const field = document.activeElement
      if (!field?.matches('input[type=search][aria-label="搜索功能入口"]')) return false
      const box = field.getBoundingClientRect()
      const viewport = field.closest('.rpp-main').getBoundingClientRect()
      return box.top >= viewport.top - 1 && box.bottom <= viewport.bottom + 1
    })
    await lookup.fill('MCP')
    const result = page.getByRole('button', { name: 'MCP 服务', exact: true })
    await result.waitFor()
    const resultsOverflow = await overflow()
    assert.ok(resultsOverflow <= 1, 'Search results must fit the settings viewport')
    await screenshot('settings-search-' + width + '.png')
    await lookup.press('Escape')
    assert.equal(await lookup.inputValue(), '')
    await result.waitFor({ state: 'hidden' })
    assert.equal(page.url(), base)
    return { gap, initialOverflow, resultsOverflow, scrolled, shortcut: true, cleared: true }
  }
  for (const request of [[1360, 880], [1024, 720]]) {
    const size = await resize(request)
    assert.deepEqual(size, request)
    await reset()
    const settingsSearch = await checkSearch(size[0])
    await reset()
    const before = await y()
    await click(tab)
    await inline.waitFor()
    const title = inline.getByText('菜单顺序与显示', { exact: true }).first()
    await title.waitFor()
    const layout = await inline.evaluate(e => {
      const main = e.closest('.rpp-main')
      const tabs = e.previousElementSibling
      const body = e.querySelector('.roost-scroll-body')
      const section = body.querySelector('.roost-sec')
      const bounds = e.getBoundingClientRect()
      const box = main.getBoundingClientRect()
      return {
        gap: Math.round(bounds.top - tabs.getBoundingClientRect().bottom),
        opacity: getComputedStyle(body).opacity,
        sectionOpacity: getComputedStyle(section).opacity,
        overflow: Math.max(...[e, main, body, section].map(el => el.scrollWidth - el.clientWidth)),
        visible: Math.round(box.bottom - bounds.top),
        belowTabs: tabs.getAttribute('aria-label') === '设置页内导航',
      }
    })
    layout.shift = (await y()) - before
    assert.equal(page.url(), base)
    assert.ok(layout.belowTabs && layout.visible > 110)
    assert.equal(layout.opacity, '1')
    assert.equal(layout.sectionOpacity, '1')
    assert.ok(layout.overflow <= 1 && Math.abs(layout.shift) < 5)
    assert.ok(layout.gap >= 0 && layout.gap < 50)
    assert.equal(await panel.count(), 1)
    assert.equal(await tab.getAttribute('aria-selected'), 'true')
    await screenshot('appearance-' + size[0] + '.png')
    const b = await title.boundingBox()
    assert.ok(b?.width > 10 && b?.height > 10)
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel', x: b.x + 8, y: b.y + b.height / 2, deltaX: 0, deltaY: 260,
    })
    await page.waitForFunction(top => document.querySelector('.rpp-main').scrollTop > top + 25, before)
    layout.wheel = (await y()) - before
    await reset()
    await collapse()
    checks.push({ size, layout, settingsSearch })
  }
  const choice = inline.locator('.roost-swatch:not(.host)').first()
  const preview = inline.locator('.roost-appearance-bar')
  const accept = preview.getByRole('button', { name: '应用', exact: true })
  const cancel = preview.getByRole('button', { name: '取消', exact: true })
  for (const name of ['打开外观与个性化', '个性化']) {
    if (name === '个性化') {
      await lookup.fill('不存在的入口')
      await page.getByText('没有匹配的入口', { exact: true }).waitFor()
      await lookup.press('Escape')
      assert.equal(await lookup.inputValue(), '')
      await lookup.fill(name)
    }
    const entry = page.getByRole('button', { name, exact: true })
    await entry.evaluate(el => { el.scrollIntoView({ block: 'center' }); el.click() })
    await inline.waitFor()
    await page.waitForFunction(() => document.activeElement?.classList.contains('rpp-appearance'))
    assert.equal(page.url(), base)
    assert.ok(await inline.evaluate(el =>
      Math.abs(el.getBoundingClientRect().top - el.closest('.rpp-main').getBoundingClientRect().top) < 55))
    if (name === '打开外观与个性化') {
      await click(choice)
      await preview.getByText('预览中（未应用）', { exact: true }).waitFor()
      assert.equal(await choice.getAttribute('aria-pressed'), 'true')
      await click(accept)
      await preview.getByText('当前外观已生效', { exact: true }).waitFor()
    } else {
      assert.equal(await choice.getAttribute('aria-pressed'), 'true')
      await click(inline.locator('.roost-swatch.host'))
      await preview.getByText('预览中（未应用）', { exact: true }).waitFor()
      await click(cancel)
      await preview.getByText('当前外观已生效', { exact: true }).waitFor()
      assert.equal(await choice.getAttribute('aria-pressed'), 'true')
    }
    await collapse()
  }
  await resize([1360, 880])
  const nav = page.locator('nav:has(button[data-product-panel])')
  assert.equal(await nav.locator('button[data-product-panel]').count(), 9)
  const first = nav.locator('button[data-product-panel]').first()
  if (!await first.isVisible()) {
    await click(page.getByRole('button', { name: '打开侧边栏', exact: true }).first())
    await first.waitFor()
    await delay(400)
  }
  await first.focus()
  assert.equal(await first.evaluate(button => button === document.activeElement), true)
  await first.press('End')
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.productPanel), 'roost-product-diagnostics')
  assert.equal(await panel.count(), 1)
  const brand = page.locator('button[aria-label^="Roost · "]')
  await brand.evaluate(button => { button.focus(); button.click(); button.blur() })
  await panel.waitFor({ state: 'detached' })
  const card = page.locator('article').filter({ hasText: 'QQ 账号' }).first()
  await card.waitFor()
  await delay(1100)
  await screenshot('home.png')
  const footer = page.locator('button.roost-footer-status-link')
  assert.equal(await footer.count(), 2)
  for (const title of await footer.evaluateAll(buttons => buttons.map(button => button.title))) {
    assert.doesNotMatch(title, /\/setup|\/config|\/quick/)
    assert.match(title, /查看连接|查看模型/)
  }
  const home = await card.innerText()
  assert.equal(await card.getByTestId('qq-reception').getAttribute('data-reception-ready'), 'false')
  assert.match(home, /重新连接/)
  assert.doesNotMatch(home, /需用真实账号验证|已配置但离线/)
  await click(nav.locator('[data-product-panel="roost-product-diagnostics"]'))
  await page.getByTestId('diagnostics-next-step').waitFor()
  await page.waitForFunction(() => document.querySelector('[data-testid="diagnostics-copy-summary"]')?.disabled === false)
  // Capture only in this disposable renderer. Never touch the system clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      async writeText(text) { window.summaryForTest = text },
    } })
  })
  await click(page.getByTestId('diagnostics-copy-summary'))
  await page.waitForFunction(() => !!window.summaryForTest)
  await screenshot('diagnostics.png')
  assert.ok(await page.getByTestId('diagnostics-export').isDisabled())
  await click(page.getByTestId('diagnostics-preview'))
  const diagnosticPreview = await page.locator('pre[aria-label="脱敏诊断导出预览"]').innerText()
  assert.ok(JSON.parse(diagnosticPreview))
  assert.ok(await page.getByTestId('diagnostics-export').isEnabled())
  const summary = await page.evaluate(() => window.summaryForTest)
  assert.doesNotMatch(summary + diagnosticPreview, /123456789|桌面测试事实|ROOST1:|link-view-|[A-Z]:[\\/]/i)
  checks.push({ diagnostics: true, sanitizedSummary: true, previewBeforeExport: true })
  await click(nav.locator('[data-product-panel="roost-product-models"]'))
  const search = page.getByRole('searchbox', { name: '搜索模型' })
  const empty = page.getByText('模型目录为空', { exact: true })
  await search.or(empty).first().waitFor()
  if (await empty.isVisible()) {
    await screenshot('models-empty.png')
    assert.equal(await search.count(), 0)
    return { checks, catalog: true, index: true, preferenceRetained: true, previewCancelled: true,
      keyboardNavigation: true, modelSearch: 'no configured models', settingsSearch: true, home }
  }
  await search.fill('no-such-roost-model-1323')
  await page.getByText('没有匹配的模型', { exact: true }).waitFor()
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
  await search.fill('deepseek')
  await delay(300)
  await screenshot('models.png')
  return { checks, catalog: true, index: true, preferenceRetained: true, previewCancelled: true,
    keyboardNavigation: true, modelSearch: true, settingsSearch: true, home }
})
if (output) await writeFile(join(output, 'report.json'), JSON.stringify(result, null, 2), { flag: 'wx' })
console.log(JSON.stringify(result))
