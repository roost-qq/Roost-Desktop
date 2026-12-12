import { createUi } from './ui.js'
import { createUpdateNotice } from './update-notice.js'
import {
  PRODUCT_LEGACY_TAB_MAP,
  PRODUCT_PAGES,
} from './navigation.js'

const PAGE_LABELS = Object.freeze({
  overview: '设置概览',
  appearance: '外观与个性化',
  expression: '表达与媒体',
  advanced: '高级管理与接口',
  upgrade: '更新',
  'legacy-config': '完整配置',
  backup: '备份与恢复',
  about: '关于',
  extensions: '扩展',
})

const SECTION_LABELS = Object.freeze({
  home: '工作台',
  sessions: '会话',
  connections: '连接',
  models: '模型',
  'persona-memory': '人设与记忆',
  permissions: '响应与权限',
  settings: '设置',
  diagnostics: '诊断',
})

const LEGACY_ENTRY_LABELS = Object.freeze({
  overview: '概览',
  summary: '设置总览',
  personalize: '个性化',
  her: '人格',
  talk: '聊天',
  profile: '资料',
  mood: '心情',
  awake: '主动搭话',
  autotelic: '自驱引擎（实验）',
  memory: '记忆',
  people: '人物',
  express: '语音',
  stickers: '图库',
  memes: '用词',
  'ch-post': '发帖',
  groupchat: '群聊策略',
  groupadmin: '群管',
  'ch-home': '频道总览',
  'ch-policy': '频道策略',
  'ch-api': '频道接口',
  'ch-diag': '频道排障',
  'ch-channels': '频道',
  'ch-message': '消息',
  'ch-content': '内容',
  'ch-member': '成员',
  caps: '权限',
  security: '安全防护',
  model: '模型',
  deps: '功能包',
  ext: '已安装',
  'ext-market': '市场',
  'ext-api': '接口',
  account: '账号迁移',
  update: '更新',
  config: '设置',
  backup: '备份',
  about: '关于',
  connect: '接入',
  'bot-self': '自身设置',
  setup: '接入向导',
  chats: '会话',
  sim: '模拟测试',
  logs: '排障',
  context: '上下文',
})

function legacyEntryLabel(entry) {
  return LEGACY_ENTRY_LABELS[entry.id] || PAGE_LABELS[entry.page] || entry.page
}

export const SETTINGS_PAGES = Object.freeze(
  PRODUCT_PAGES.settings.map((id) => Object.freeze({
    id,
    label: PAGE_LABELS[id] || id,
  })),
)

export function legacyEntriesForPage(page) {
  return Object.entries(PRODUCT_LEGACY_TAB_MAP)
    .filter(([, target]) => target.section === 'settings' && target.page === page)
    .map(([id, target]) => Object.freeze({ id, ...target }))
}

export function createSettingsPanel(React, uiDeps = {}) {
  const ui = uiDeps.Page ? uiDeps : createUi(React)
  const UpdateNotice = createUpdateNotice(React)
  const {
    Page,
    Section,
    Status,
    Button,
    Notice,
    Tabs,
    Empty,
    KeyValue,
  } = ui
  const h = React.createElement

  function LegacyCapabilityIndex({ navigate }) {
    const groups = Object.entries(PRODUCT_LEGACY_TAB_MAP).reduce((result, [id, target]) => {
      const section = target.section || 'settings'
      if (!result[section]) result[section] = []
      result[section].push({ id, ...target })
      return result
    }, {})
    const cards = Object.entries(groups).map(([section, entries]) => {
      const buttons = entries.map((entry) => h(Button, {
        key: entry.id,
        onClick: () => navigate?.({
          section: entry.section,
          page: entry.page,
          tab: entry.tab,
          subHint: entry.subHint,
        }),
      }, legacyEntryLabel(entry)))
      return h('div', {
        className: 'rpp-surface rpp-card rpp-stack',
        key: section,
      },
        h('div', { className: 'rpp-row-between' },
          h('h3', null, SECTION_LABELS[section] || section),
          h(Status, { tone: 'info' }, `${entries.length} 个入口`)),
        h('div', { className: 'rpp-row' }, buttons))
    })
    return h('div', { className: 'rpp-stack' }, cards)
  }

  function SettingsPanel({ panelId, section, route, navigate, services, legacy }) {
    const page = PRODUCT_PAGES.settings.includes(route?.page)
      ? route.page
      : PRODUCT_PAGES.settings[0]
    const entries = legacyEntriesForPage(page)
    const requestedTab = String(route?.tab || '')
    const selectedEntry = entries.find((entry) => entry.tab === requestedTab) || entries[0] || null
    const openPage = (nextPage) => {
      const nextEntries = legacyEntriesForPage(nextPage)
      navigate?.({
        section: 'settings',
        page: nextPage,
        tab: nextEntries[0]?.tab || '',
        subHint: '',
        scope: route?.scope,
      })
    }
    const openModelSettings = async () => {
      const bridge = services?.navigation?.openModelSettings
      if (typeof bridge !== 'function') return
      await bridge(services?.navigationAdapters)
    }

    if (page !== 'overview' && (selectedEntry || page === 'extensions')) {
      if (typeof legacy?.LegacyPage !== 'function') {
        return h(Page, {
          title: PAGE_LABELS[page] || page,
          description: '此设置页暂时无法打开。',
          actions: h(Button, { onClick: () => openPage('overview') }, '返回设置概览'),
        },
          h(Empty, { title: '设置页未加载' },
            '请返回设置概览，或从诊断页查看桌面组件状态。'))
      }
      const legacyTab = selectedEntry?.tab || route?.tab || (page === 'extensions' ? 'ext' : '')
      return h(Page, {
        title: PAGE_LABELS[page] || page,
        description: '这里保留原有分类、保存行为和错误恢复方式，修改会写回 Roost 使用的同一份设置。',
        actions: h(React.Fragment, null,
          h(Button, { onClick: () => openPage('overview') }, '返回设置概览'),
          page === 'advanced'
            ? h(Button, { onClick: openModelSettings }, '打开 DSH 原始模型设置')
            : null),
      },
        page === 'upgrade' && h(UpdateNotice, { updates: services?.componentUpdates, navigate, expanded: true }),
        h('div', { className: 'rpp-row rpp-note' },
          h(Status, { tone: 'info' }, `分类：${selectedEntry ? legacyEntryLabel(selectedEntry) : '扩展'}`),
          h('span', null, '保存后会读回当前设置，失败时保留页面中的修改。')),
        h('div', { style: { marginTop: 12 } },
          h(legacy.LegacyPage, {
            tab: legacyTab,
            subHint: selectedEntry?.subHint || route?.subHint,
            embedded: true,
            navigate,
            title: PAGE_LABELS[page] || page,
          })))
    }

    return h(Page, {
      title: '设置',
      description: '管理外观、表达方式、扩展、更新与备份。',
      actions: h(React.Fragment, null,
        h(Button, { onClick: openModelSettings }, '打开 DSH 模型设置'),
        h(Button, {
          onClick: () => navigate?.({
            section: 'connections',
            page: 'management',
            tab: 'bot-self',
          }),
        }, '高级机器人管理')),
    },
      h(Tabs, {
        items: SETTINGS_PAGES,
        value: page,
        onChange: openPage,
        label: '设置页内导航',
      }),
      h(Section, {
        index: '01',
        title: '产品设置',
        description: `共 ${PRODUCT_PAGES.settings.length} 个设置分区。`,
      },
        h('div', { className: 'rpp-grid-3 rpp-catalog' },
          SETTINGS_PAGES.filter((item) => item.id !== 'overview').map((item) => {
            const itemEntries = legacyEntriesForPage(item.id)
            return h('article', { className: 'rpp-surface rpp-card rpp-stack', key: item.id },
              h('div', { className: 'rpp-row-between' },
                h('h3', null, item.label),
                h(Status, { tone: itemEntries.length ? 'info' : 'unknown' },
                  itemEntries.length ? `${itemEntries.length} 个入口` : '动态扩展入口')),
              h('div', { className: 'rpp-note' },
                itemEntries.map(legacyEntryLabel).join('、') || '安装扩展后可在此进入'),
              h(Button, { variant: 'quiet', trailingIcon: 'arrow', 'aria-label': `打开${item.label}`, onClick: () => openPage(item.id) }, '打开'))
          }))),
      h(Section, {
        index: '02',
        title: '能力入口总表',
        description: '按功能查找对应的设置页。',
      },
        h(LegacyCapabilityIndex, { navigate })),
      h(Section, {
        index: '03',
        title: '主题与桌面约定',
        description: '产品样式跟随 DSH 浅/深主题和系统偏好。',
      },
        h('div', { className: 'rpp-surface rpp-card' },
          h(KeyValue, {
            rows: [
              ['浅色', '跟随 DSH 主题；DSH 未指定时跟随系统'],
              ['深色', '跟随与浅色相同的主题来源'],
              ['文字层级', '通过字号、墨色和留白区分，不依赖粗体'],
              ['小窗口', '1024×720 下内容独立滚动，标题与操作自动换行'],
              ['模型供应商', '在 DSH 原始模型设置中管理供应商与凭据'],
            ],
          })),
        entries.length
          ? null
          : h(Notice, { tone: 'info', title: '这是设置概览' },
              '所有设置分区和原有功能入口都可从上方或能力总表进入。')),
      h('div', { className: 'rpp-footer-note' },
        '修改设置后会写回 Roost 使用的配置；需要重新测试时请从对应页面显式执行。'))
  }

  return {
    SettingsPanel,
    LegacyCapabilityIndex,
  }
}
