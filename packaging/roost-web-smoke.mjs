/** Offline Chromium check for the framework console. No server, user profile or real bot.
 * node packaging/roost-web-smoke.mjs [output directory] [web directory] [chrome.exe]
 */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const measureOnly = process.argv.includes('--measure-only')
const require = createRequire(join(root, 'upstream/deepseek-harness/package.json'))
const { chromium } = require('./node_modules/.pnpm/playwright@1.61.1/node_modules/playwright')
const output = resolve(process.argv[2] || join(root, '.test-tmp/web-qa'))
const web = resolve(process.argv[3] || join(root, 'upstream/qq-bot-roost/web'))
const executablePath = resolve(process.argv[4] || join(root, '.tools/playwright/chromium-1228/chrome-win64/chrome.exe'))
const pages = 'overview chat logs plugins stats ledger search media events reach delivery sandbox onebot config groups identity roles notify dev appearance about page:fixture'.split(' ')
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.ico': 'image/x-icon' }
const origin = 'https://console.invalid'
const bot = { id: 'main', appId: '123456789', name: '测试机器人', online: true, state: 'online', plugins: 1 }
const other = { ...bot, id: 'second', name: '备用机器人', appId: '987654321' }
const responses = {
  bots: { bots: [bot, other], current: bot.id },
  status: { botId: bot.id, botName: bot.name, state: 'online', mock: true, version: '1.2.8', uptimeMs: 1000,
    intents: 1 << 25, prefix: '/', reconnectCount: 0, memoryMB: 42, node: '24', platform: 'win32',
    counters: { recv: 5, sent: 3, errors: 0, commands: 1 }, chats: [], host: { state: 'disabled' } },
  pages: [{ key: 'fixture', pluginId: 'fixture', token: 'offline', label: '测试插件页' }],
  services: { services: [] }, doctor: { summary: '测试通过', items: [] }, logs: [], groups: [],
  config: { appId: bot.appId, appSecretSet: true, intents: 1 << 25 }, instances: { instances: [] },
  plugins: [{ id: 'fixture', name: '测试插件', version: '1.0.0', enabled: true }],
  'plugins/dashboard': {}, 'plugins/updates': { updates: [] }, market: { plugins: [], repo: 'offline' },
  stats: { available: true, total: 5, today: { messages: 5, users: 2, commands: 1 }, members: { total: 2, active: 2 },
    series: [], topCommands: [], topChats: [], retentionDays: 7 },
  events: { total: 0, groups: [], enabled: [], received: 0, intents: 1 << 25 }, roles: { owners: [], rows: [] },
  'roles/candidates': [], 'people/search': { items: [] }, 'dev/status': { loggedIn: false },
  'ledger/stats': { byChat: [], total: 0 }, 'ledger/search': { items: [] }, 'mock/sessions': { sessions: [] },
  'media-images': { items: [] }, 'sandbox/messages': { messages: [] }, 'faces/status': {},
  'deps/plugins': [], 'deps/overview': {}, notify: {}, identity: { users: [], groups: [] }, onebot: {}, host: {},
  reach: { users: [], groups: [] }, delivery: { items: [] }, mirror: {},
}
const report = { scope: 'Offline Chromium, mocked APIs and events, standalone and iframe. No live QQ, Electron protocol or network SSE.', runs: [] }
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ executablePath, headless: true })
try {
  for (const [width, height, embedded] of [[1360, 860, false], [1024, 720, true], [390, 844, false]]) {
    // A fresh offline context and CSP block workers. Playwright's serviceWorkers:'block'
    // injects a script that throws inside the intentionally opaque plugin iframe.
    const context = await browser.newContext({ viewport: { width, height }, offline: true })
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    const run = { width, height, embedded, pages: [], requests: {}, errors: [] }
    const assets = []
    const safeModes = new Map([[bot.id, false], [other.id, false]])
    const writes = []
    report.runs.push(run)
    page.on('pageerror', error => run.errors.push(error.message))
    page.on('console', msg => { if (msg.type() === 'error') run.errors.push(msg.text()) })
    await context.route('**/*', async route => {
      const url = new URL(route.request().url())
      const path = url.pathname
      const id = url.searchParams.get('bot')
      const current = id === other.id ? other : bot
      if (url.origin === origin && route.request().method() === 'PUT' && path === '/api/config') {
        const body = route.request().postDataJSON()
        writes.push({ id, body })
        safeModes.set(id, body.plugins?.safeMode)
        return route.fulfill({ json: { ok: true } })
      }
      if (url.origin === origin && route.request().method() === 'POST' && path === '/api/bots/qr/start') {
        return route.fulfill({ json: { taskId: 'fixture', qrUrl: 'https://console.invalid/offline' } })
      }
      if (url.origin === origin && route.request().method() === 'POST' && path === '/api/bots/qr/poll') {
        return route.fulfill({ json: { status: 'pending' } })
      }
      if (url.origin === origin && route.request().method() === 'GET') {
        if (path === '/shell') return route.fulfill({ contentType: 'text/html',
          body: '<style>body{margin:0}iframe{display:block;border:0;width:100%;height:100%}</style><iframe name="panel" src="/?nosse#overview"></iframe>' })
        if (path === '/api/pages/fixture/html') {
          run.frameLoads = (run.frameLoads || 0) + 1
          return route.fulfill({ contentType: 'text/html', body: '<p>Fixture loaded</p>' })
        }
        if (path.startsWith('/api/')) {
          const key = path.slice(5)
          run.requests[key] = (run.requests[key] || 0) + 1
          if (key === 'config') return route.fulfill({ json: { ...responses.config, appId: current.appId, plugins: { safeMode: safeModes.get(id) } } })
          if (key === 'status') return route.fulfill({ json: { ...responses.status, botId: current.id, botName: current.name } })
          if (key === 'logs') return route.fulfill({ json: [{ time: '12:00', level: 'info', msg: current.id + ' log' }] })
          if (Object.hasOwn(responses, key)) return route.fulfill({ json: responses[key] })
        }
        const file = path === '/' ? '/index.html' : path
        if (/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+$/i.test(file) && types[extname(file)]) {
          const body = await readFile(join(web, file)).catch(() => null)
          if (body) {
            assets.push({ file, bytes: body.length })
            return route.fulfill({ contentType: types[extname(file)], body,
              headers: { 'Content-Security-Policy': "script-src 'self'; worker-src 'none'" } })
          }
        }
      }
      run.errors.push('Unexpected request ' + route.request().method() + ' ' + path)
      return route.abort()
    })
    await page.goto(origin + (embedded ? '/shell' : '/?nosse#overview'))
    const panel = embedded ? page.frame('panel') : page.mainFrame()
    await panel.waitForFunction(() => document.querySelector('#connText')?.textContent === '在线')
    const save = async name => {
      await panel.evaluate(() => Promise.all(document.getAnimations()
        .filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished.catch(() => {}))))
      await page.screenshot({ path: join(output, width + '-' + name + '.png') })
    }
    await save('overview')
    run.startupRequests = { ...run.requests }
    run.startupBytes = assets.reduce((sum, a) => sum + a.bytes, 0)
    run.startupAssets = assets.map(a => a.file)
    if (measureOnly) {
      await context.close()
      console.log(width, run.startupBytes, Object.values(run.startupRequests).reduce((sum, n) => sum + n, 0))
      continue
    }
    assert.deepEqual(run.startupRequests, { bots: 1, status: 1, pages: 1, config: 1, doctor: 1 })
    assert.ok(!assets.some(a => ['/pages-dev.js', '/vendor/qrcode.js', '/qq-group.jpg'].includes(a.file)))
    assert.equal(await panel.locator('#statusStrip').count(), 0)
    await panel.locator('#runtimeDetails summary').click()
    await panel.locator('#serviceList [data-empty-act="refresh-services"]').waitFor()
    await panel.locator('#runtimeDetails summary').click()
    await panel.locator('#chatBody [data-empty-act="go-send"]').click()
    assert.equal(await panel.locator('#sendTarget').evaluate(el => el === document.activeElement), true)
    await panel.locator('#sendTools summary').click()
    const changeBot = async id => {
      await panel.locator('#botTrigger').click()
      await panel.locator('.bot-item[data-id="' + id + '"] .bot-item-main').click()
      await panel.waitForFunction(name => document.querySelector('#botName')?.textContent === name,
        id === bot.id ? bot.name : other.name)
    }
    for (const name of pages) {
      if (name === 'chat' || name === 'logs') await panel.locator('nav [data-tab="' + name + '"]').click()
      else if (name === 'config') {
        const entry = panel.locator('nav [data-tab="config"]')
        const group = panel.locator('.tab-group:has([data-tab="config"]) .tab-parent[aria-expanded="false"]')
        if (width <= 720) await panel.locator('#navMore').click()
        else if (await group.isVisible()) await group.click()
        await entry.click()
      }
      else await panel.evaluate(tab => { location.hash = tab }, name)
      const active = panel.locator('[id="tab-' + name + '"].active')
      await active.waitFor()
      if (name === 'logs') {
        await active.getByText('main log', { exact: false }).first().waitFor()
        if (width === 1360) {
          await changeBot(other.id)
          await active.getByText('second log', { exact: false }).first().waitFor()
          assert.doesNotMatch(await active.innerText(), /main log/)
          await changeBot(bot.id)
          await active.getByText('main log', { exact: false }).first().waitFor()
          run.logsIsolated = true
        }
      } else if (name === 'page:fixture') {
        await active.frameLocator('iframe').getByText('Fixture loaded').waitFor()
        assert.equal(run.frameLoads, 1)
      } else if (name === 'config') {
        await panel.waitForFunction(id => document.querySelector('#cfgForm [name="appId"]')?.value === id, bot.appId)
      } else if (name === 'plugins') {
        await active.locator('#pluginList .plugin').first().waitFor()
        assert.equal(run.requests.market, undefined)
        assert.equal(run.frameLoads, undefined)
        if (width === 1360) {
          const safe = active.locator('#pluginSafeMode')
          await safe.check()
          await active.locator('#pluginSafeMode:enabled:checked').waitFor()
          await changeBot(other.id)
          await active.locator('#pluginSafeMode:enabled:not(:checked)').waitFor()
          await changeBot(bot.id)
          await active.locator('#pluginSafeMode:enabled:checked').waitFor()
          await safe.uncheck()
          await active.locator('#pluginSafeMode:enabled:not(:checked)').waitFor()
          assert.deepEqual(writes, [true, false].map(safeMode => ({ id: bot.id, body: { plugins: { safeMode } } })))
          run.safeModeIsolated = true
        }
        await active.locator('[data-plugin-subtab="market"]').click()
        await active.getByText('市场里还没有插件').waitFor()
        await active.locator('[data-plugin-subtab="installed"]').click()
      }
      await panel.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
      const state = await active.evaluate(el => ({
        content: el.innerText.trim().length > 0 || Boolean(el.querySelector('iframe')),
        panels: document.querySelectorAll('.panel.active').length,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        failure: el.querySelector('.page-error')?.textContent || el.innerText.match(/(?:加载|读取|初始化)失败[：:].*/)?.[0],
      }))
      run.pages.push({ name, ...state })
      if (!state.content || state.panels !== 1 || state.overflow > 1 || state.failure) run.errors.push({ name, ...state })
      if (['plugins', 'config'].includes(name)) await save(name)
    }
    await panel.locator('#botTrigger').click()
    await panel.locator('#botAddBtn').click()
    await panel.locator('#nbQrStart').click()
    await panel.locator('#nbQrCode svg').waitFor()
    await panel.locator('#nbCancel').click()
    assert.equal(assets.filter(a => a.file === '/vendor/qrcode.js').length, 1)
    assert.equal(assets.filter(a => a.file === '/pages-dev.js').length, 1)
    run.lazyQrAndDeveloper = true
    if (width === 1360) {
      run.deepLinks = []
      for (const name of ['plugins','config','groups','media','page:fixture']) {
        run.requests = {}
        await page.goto(origin + '/?nosse&launch=' + encodeURIComponent(name) + '#' + name)
        await page.locator('[id="tab-' + name + '"].active').waitFor()
        await page.waitForFunction(() => document.querySelector('#connText')?.textContent === '在线')
        if (name === 'page:fixture') await page.frameLocator('.panel.active iframe').getByText('Fixture loaded').waitFor()
        else await page.waitForLoadState('networkidle')
        for (const key of ['bots', 'pages', 'status', 'config']) assert.equal(run.requests[key], 1, name + ' ' + key)
        const key = { plugins: 'plugins', config: 'instances', groups: 'groups', media: 'media-images' }[name]
        if (key) assert.equal(run.requests[key], 1, name + ' ' + key)
        assert.equal(run.requests.market, undefined)
        run.deepLinks.push({ name, requests: run.requests })
      }
      // Delay the initial snapshot and deliver two events while it is in flight.
      // The first also occurs at the end of the snapshot and must not appear twice.
      await page.addInitScript(() => {
        window.EventSource = class extends EventTarget {
          static CLOSED = 2
          constructor(url) { super(); this.url = url; this.readyState = 1; window.fixtureStream = this }
          close() { this.readyState = 2 }
        }
      })
      const first = { time: '12:01', level: 'info', msg: 'overlap entry' }
      const next = { time: '12:02', level: 'info', msg: 'fresh entry' }
      let release
      const gate = new Promise(resolve => { release = resolve })
      await page.route('**/api/logs?*', async route => {
        await gate
        await route.fulfill({ json: [first] })
      })
      await page.goto(origin + '/?stream-test#overview')
      await page.waitForFunction(() => window.fixtureStream?.url.includes('bot=main'))
      const snapshot = page.waitForRequest('**/api/logs?*')
      await page.locator('nav [data-tab="logs"]').click()
      await snapshot
      await page.evaluate(events => {
        for (const event of events) {
          window.fixtureStream.dispatchEvent(new MessageEvent('log', { data: JSON.stringify(event) }))
        }
      }, [first, next])
      const received = page.waitForResponse('**/api/logs?*')
      release()
      await (await received).finished()
      await page.locator('nav [data-tab="overview"]').click()
      await page.locator('nav [data-tab="logs"]').click()
      assert.equal(await page.locator('#logView .log-line').count(), 2)
      assert.match(await page.locator('#logView').innerText(), /overlap entry[\s\S]+fresh entry/)
      run.streamAndHistoryMerged = true
    }
    await context.close()
    console.log(width, run.pages.length, run.errors)
  }
  assert.deepEqual(report.runs.flatMap(r => r.errors), [])
} finally {
  await browser.close()
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n')
}
