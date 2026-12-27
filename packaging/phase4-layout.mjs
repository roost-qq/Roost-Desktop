// Run against a local Chrome executable and the repository's pinned browser tooling.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { roostStartupHtml } from '../upstream/deepseek-harness/apps/desktop/src/roost-artwork.ts'
const pnpm = createRequire(new URL('../upstream/deepseek-harness/package.json', import.meta.url))
const { chromium } = pnpm('./node_modules/.pnpm/playwright@1.61.1/node_modules/playwright')
const esbuild = pnpm('./node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild')
const [executablePath, reportPath, axePath] = process.argv.slice(2)
assert.ok(executablePath && reportPath)
const built = await readFile(new URL('../upstream/dsh-roost/client/client.js', import.meta.url), 'utf8')
const harness = await esbuild.build({
  bundle: true, write: false, platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' },
  stdin: { resolveDir: resolve('upstream'), contents: `
    import React from './deepseek-harness/node_modules/.pnpm/react@19.3.1/node_modules/react/index.js'
    import {createRoot} from './deepseek-harness/node_modules/.pnpm/react-dom@19.3.1_react@19.3.1/node_modules/react-dom/client.js'
    import {createHomePages} from './dsh-roost/client/src/product/home-pages.js'
    const {HomePanel} = createHomePages(React)
    import {createCoreViews} from './dsh-roost/client/src/product/core-views.js'
    const {ModelsPanel} = createCoreViews(React)
    const official = {provider:'deepseek-official',model:'deepseek-flash'}
    import {createPermissionPanel} from './dsh-roost/client/src/product/permission-panel.js'
    import {createContentPanels} from './dsh-roost/client/src/product/content-panels.js'
    const {PermissionPanel} = createPermissionPanel(React)
    const {PersonaMemoryPanel} = createContentPanels(React)
    const root = createRoot(document.getElementById('app'))
    const legacy = window.registration.factory(() => React)
    const chats = ['A','B'].map(chatId => ({chatId, kind:'group', title:'同名群'}))
    const config = {enabled:true, group:{responseDefault:'chat', responseModes:{B:'observe'}, overrides:{B:{windowMin:17}}}}
    const list = () => ({current:'c',byChat:{B:'a'},bindingRevision:'1', personas:[{id:'a',name:'项目助手'},{id:'c',name:'日常助手'}]})
    function get(path) {
      if(path === '/chats') return {chats}
      if(path === '/config') return {config, revision:'1'}
      if(path === '/personas') return list()
      if(path.startsWith('/group/response-mode')) return {chatId:'B',enabled:true,mode:'observe',source:'group'}
      if(path.startsWith('/group/decisions')) return {chatId:'B',items:[{at:1,go:false,observe:true,reason:'只旁听'}]}
      if(path.startsWith('/memory')) return {chatId:'B', chats, scene:chats[1], global:[],chat:['项目约定'],graph:{}}
      if(path === '/quick:features.preview') return {ok:true, facts:{enabled:false}, journal:{enabled:false}, total:0}
      return {ok:true}
    }
    const services = {desktopStatus: {read:async()=>({
      checkedAt:1797242400000, service:{state:'ready',installed:true,listening:true,port:1188,version:'1.2.8'},
      qq:{state:'online',owners:0,bots:1},directLink:{state:'ready',transport:'WebSocket',lastAt:1797242260000},
      model:{...official,state:'unconfigured',credentials:'missing',selection:'inherited'},
      response:{state:'enabled',enabled:true,permissionTiers:['a','b','c'],ownerAliases:0}
    })},api:{get, quick:() => ({features:[],results:[]}),
      models:{
        get:async()=>({ok:true,revision:'1',effective:official,global:official,defaultSel:{},byChat:{},byKindAll:{},
          routeCredentials:{'deepseek-official':'missing','deepseek-account':'configured'}}),
        list:async()=>({ok:true,list:[{provider:'deepseek-account',model:'deepseek-flash',name:'DeepSeek Flash'}]}),
      },
      personas:{list, read:id=>({id,raw:'项目助手的正文',revision:'1'})},
      memory:{browse:()=>({items:[{kind:'fact',id:'one',text:'每周项目讨论',scope:'chat'}],total:1})}}}
    window.fetch = async (path, init) => Response.json({ok:true,...get(path.replace('/roost/api','') +
      (init?.body ? ':' + JSON.parse(init.body).op : ''))})
    window.showPanel = (page,theme) => {
      document.documentElement.dataset.theme = theme
      const route = {page,scope:{kind:'group',id:'B'}}
      if (page === 'dashboard') localStorage.setItem('roost.ownerTip.v1', 'pending')
      root.render(React.createElement(page === 'models' ? ModelsPanel : page === 'dashboard' ? HomePanel : ['group','tools'].includes(page) ? PermissionPanel : PersonaMemoryPanel,
        {key:page+theme,route,services,legacy}))
    }
  ` },
})
const browser = await chromium.launch({ headless: true, executablePath })
const errors = []
const cases = []
try {
  const page = await browser.newPage()
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url() === 'http://127.0.0.1/' ?
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><style>html,body,#app{margin:0;height:100%}</style><div id="app"></div>' }) : route.abort())
  await page.goto('http://127.0.0.1/')
  await page.evaluate(() => { window.__ModuleLoader__ = { load: mod => { window.registration = mod } } })
  if (axePath) await page.addScriptTag({ path: resolve(axePath) })
  await page.addScriptTag({ content: built })
  await page.addScriptTag({ content: harness.outputFiles[0].text })
  for (const width of [1270, 690, 380]) for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width, height: 790 })
    for (const panel of ['group', 'tools', 'persona', 'memory', 'dashboard', 'models']) {
      await page.evaluate(([panel, theme]) => window.showPanel(panel, theme), [panel, theme])
      await page.waitForFunction(name => document.querySelector(name), ({
        group: '.rpp-group-overview', tools: '.rpp-permission-columns', memory: '.rpp-content-options .rpp-list-row',
        persona: '.rpp-binding', dashboard: '.rpp-owner-reminder', models: '.rpp-main .rpp-select',
      })[panel], { timeout: 5000 }).catch(async error => {
        console.error(panel, errors, (await page.locator('body').innerText()).slice(0,800))
        throw error
      })
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
      if (panel === 'group' || panel === 'memory') {
        await page.locator('details > summary').first().click({ timeout: 4000 })
        await page.locator(panel === 'group' ? '.roost-g-modes' : '.roost-banner').filter({ hasText: panel === 'group' ? '只旁听' : '同名群' }).first()
          .waitFor({ state: 'attached', timeout: 4000 }).catch(async error => {
            console.error(panel, errors, (await page.locator('body').innerText()).slice(0,1200))
            throw error
          })
      }
      if (panel === 'models') {
        await page.getByText(/官方 API 缺少 API Key/).first().waitFor({ timeout: 4000 })
        assert.ok(await page.getByRole('button', { name: /连通测试当前模型/ }).isDisabled())
        await page.screenshot({ path: reportPath.replace(/\.json$/, '-model-' + width + '-' + theme + '.png') })
        await page.getByLabel(/^默认模型/).selectOption('deepseek-account::deepseek-flash')
        await page.getByText(/官方 API 缺少 API Key/).first().waitFor({ state: 'detached', timeout: 4000 })
        assert.ok(await page.getByRole('button', { name: /连通测试当前模型/ }).isEnabled())
      }
      if (panel === 'dashboard') {
        assert.ok((await page.locator('body').innerText()).includes('DeepSeek 官方 API 缺少密钥'))
        assert.equal(await page.locator('.rpp-report-card').count(), 5)
        await page.screenshot({ path: reportPath.replace(/\.json$/, '-' + width + '-' + theme + '.png') })
        await page.locator('.rpp-report-grid summary').first().click()
      }
      const metrics = await page.evaluate(() => {
        const main = document.querySelector('.rpp-main')
        const shell = document.querySelector('.rpp-shell')
        return { title: document.querySelector('h1').textContent, width: main.clientWidth,
          scrollWidth: main.scrollWidth, shellOverflow: shell.scrollWidth - shell.clientWidth }
      })
      const accessibility = axePath ? await page.evaluate(async () => {
        const { violations } = await window.axe.run(document.querySelector('#app'), {
          resultTypes: ['violations'],
        })
        return violations.map(({ id, impact, nodes }) => ({
          id, impact, targets: nodes.map(node => node.target),
        }))
      }) : undefined
      cases.push({ panel, theme, expanded: ['group','memory','dashboard'].includes(panel), ...metrics, accessibility })
    }
  }
  const startup = []
  for (const dark of [false, true]) {
    const splash = await browser.newPage({ viewport: { width: 520, height: 286 }, reducedMotion: 'reduce' })
    await splash.goto('data:text/html;charset=utf-8,' + encodeURIComponent(roostStartupHtml(dark)))
    const metrics = await splash.evaluate(() => ({
      width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight,
      trackBottom: document.querySelector('.track').getBoundingClientRect().bottom,
      animated: getComputedStyle(document.querySelector('.track'), ':after').animationName !== 'none',
      external: performance.getEntriesByType('resource').length,
    }))
    assert.equal(metrics.width, 520)
    assert.equal(metrics.height, 286)
    assert.ok(metrics.trackBottom < 286)
    assert.ok(!metrics.animated && !metrics.external)
    await splash.screenshot({ path: reportPath.replace(/\.json$/, '-startup-' + (dark ? 'dark' : 'light') + '.png') })
    startup.push({ dark, ...metrics })
    await splash.close()
  }
  const report = { startup, source: 'offline fixture and Chromium', browser: browser.version(),
    clientSha256: createHash('sha256').update(built).digest('hex'), cases, errors }
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n')
  assert.deepEqual(errors, [])
  if (axePath) {
    const severe = cases.flatMap(c => c.accessibility.filter(v => ['serious', 'critical'].includes(v.impact)))
    assert.deepEqual([...new Set(severe.map(v => v.id))], [], 'Serious accessibility violations. Check the layout report.')
  }
  assert.deepEqual(cases.filter(c => c.scrollWidth > c.width || c.shellOverflow > 0), [])
  console.log('Layout passed', cases.length)
} finally {
  await browser.close()
}
