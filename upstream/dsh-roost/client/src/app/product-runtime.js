import {
  PANEL_BY_SECTION,
  PRODUCT_PANEL_ITEMS,
  mergeProductRoute,
  normalizeProductRoute,
  readInitialProductRoute,
  readInitialProductRouteIntent,
  routeForPanel,
  isProductPanelId,
} from './product-routes.js'
import { installProductPanels } from './desktop-navigation.js'
import { createDesktopReadiness } from './desktop-readiness.js'

const appliedContexts = new WeakMap()
const navigationBridgeKey = '__ROOST_PRODUCT_NAVIGATION_BRIDGE__'
export const FOOTER_STATUS_STALE_AFTER_MS = 5 * 60_000

export function createObservableDesktopStatus(desktopStatus) {
  if (!desktopStatus || typeof desktopStatus.read !== 'function') return desktopStatus
  if (typeof desktopStatus.subscribe === 'function'
    && typeof desktopStatus.getSnapshot === 'function') {
    return desktopStatus
  }

  let snapshot = null
  const listeners = new Set()
  const publish = (next) => {
    if (!next || typeof next !== 'object') return next
    const currentAt = Number(snapshot?.checkedAt) || 0
    const nextAt = Number(next.checkedAt) || 0
    if (snapshot && nextAt < currentAt) return next
    snapshot = next
    for (const listener of listeners) listener(next)
    return next
  }
  const read = async (options = {}) => publish(await desktopStatus.read(options))

  return Object.freeze({
    ...desktopStatus,
    read,
    refresh: read,
    getSnapshot: () => snapshot,
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('listener must be a function')
      listeners.add(listener)
      if (snapshot) listener(snapshot)
      return () => listeners.delete(listener)
    },
    dispose() {
      listeners.clear()
      desktopStatus.dispose?.()
    },
  })
}

export function setupValueOf(result) {
  if (!result || typeof result !== 'object') return null
  if (result.kind === 'ok') return result.value
  if (['conflict', 'unavailable', 'cancelled', 'refused'].includes(result.kind)) return null
  return result
}

function activePanelIdOf(layout) {
  try {
    return layout?.panelInfo?.getSnapshot?.()?.activePanelId ?? null
  } catch {
    return null
  }
}

function subscribeActivePanelId(layout, listener) {
  const panelInfo = layout?.panelInfo
  if (typeof panelInfo?.subscribe !== 'function') return null
  try {
    return panelInfo.subscribe(() => listener(activePanelIdOf(layout)))
  } catch {
    return null
  }
}

function subscribePendingSessionIntent(documentLike, listener) {
  if (!documentLike
    || typeof documentLike.addEventListener !== 'function'
    || typeof documentLike.removeEventListener !== 'function') {
    return null
  }
  const isSessionRow = (event) => {
    const target = event?.target
    return Boolean(
      target
      && typeof target.closest === 'function'
      && target.closest('[data-row-key^="session:"]'),
    )
  }
  const onPointerDown = (event) => {
    if (isSessionRow(event)) listener('pointerdown')
  }
  const onKeyDown = (event) => {
    if ((event?.key === 'Enter' || event?.key === ' ') && isSessionRow(event)) {
      listener('keydown')
    }
  }
  documentLike.addEventListener('pointerdown', onPointerDown, true)
  documentLike.addEventListener('keydown', onKeyDown, true)
  return () => {
    documentLike.removeEventListener('pointerdown', onPointerDown, true)
    documentLike.removeEventListener('keydown', onKeyDown, true)
  }
}

export function createProductRouteStore(initial = readInitialProductRoute()) {
  let current = normalizeProductRoute(initial)
  const listeners = new Set()
  return Object.freeze({
    get: () => current,
    set(next) {
      current = normalizeProductRoute(next)
      for (const listener of listeners) listener(current)
      return current
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
}

function createPanelBoundary(React) {
  if (!React?.Component) return ({ children }) => children
  return class ProductPanelBoundary extends React.Component {
    state = { error: null }

    static getDerivedStateFromError(error) {
      return { error }
    }

    componentDidCatch(error) {
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('dsh-roost product panel failed', error)
      }
    }

    render() {
      if (!this.state.error) return this.props.children
      return React.createElement('div', { role: 'alert', className: 'roost-empty' },
        '这个产品页加载失败，可从诊断页查看原因。')
    }
  }
}

const defaultReadSetup = (services) => {
  if (typeof services?.api?.get === 'function') return services.api.get('/setup')
  if (typeof globalThis.fetch === 'function') {
    return globalThis.fetch('/roost/api/setup', {
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    }).then((response) => response.json())
  }
  return Promise.resolve(null)
}

function createFooterStatuses(React, services) {
  let snapshot = null
  let loading = null
  const listeners = new Set()
  const desktopStatus = services?.desktopStatus

  const publish = (next) => {
    snapshot = next
    for (const listener of listeners) listener(next)
  }
  const load = () => {
    if (loading) return loading
    loading = Promise.resolve()
      .then(() => desktopStatus?.read?.({ key: 'sidebar-footer:status' }))
      .then((next) => {
        if (next) publish(next)
        return next
      })
      .catch(() => null)
      .finally(() => {
        loading = null
      })
    return loading
  }

  function useStatus() {
    const [value, setValue] = React.useState(
      () => desktopStatus?.getSnapshot?.() || snapshot,
    )
    React.useEffect(() => {
      listeners.add(setValue)
      const unsubscribe = desktopStatus?.subscribe?.((next) => {
        if (next) setValue(next)
      })
      void load()
      return () => {
        listeners.delete(setValue)
        unsubscribe?.()
      }
    }, [])
    return value
  }

  function FooterStatusLink({ kind, wide }) {
    const value = useStatus()
    const now = useStatusClock(React, value)
    const presentation = footerPresentation(kind, value, now)
    const route = kind === 'service'
      ? { section: 'connections', page: 'overview', tab: 'connect' }
      : { section: 'models', page: 'selection', tab: 'model' }
    const action = kind === 'service' ? '查看连接' : '查看模型'
    const title = [presentation.label, presentation.detail, action].filter(Boolean).join(' · ')
    return React.createElement('button', {
      type: 'button',
      className: 'roost-footer-status-link',
      'data-tone': presentation.tone,
      'data-wide': wide ? 'true' : 'false',
      title,
      'aria-label': title,
      onClick: () => {
        void services?.navigationAdapters?.route?.(route)
      },
    },
      React.createElement('span', { 'data-part': 'label' }, presentation.label),
      wide
        ? React.createElement('span', { 'data-part': 'meta' }, presentation.detail)
        : null)
  }

  return Object.freeze([
    Object.freeze({
      id: 'service',
      order: 10,
      component: (props) => React.createElement(FooterStatusLink, { ...props, kind: 'service' }),
    }),
    Object.freeze({
      id: 'models',
      order: 20,
      component: (props) => React.createElement(FooterStatusLink, { ...props, kind: 'models' }),
    }),
  ])
}

function useStatusClock(React, snapshot) {
  const [now, setNow] = React.useState(Date.now)
  React.useEffect(() => {
    if (!snapshot) return undefined
    const doc = globalThis.document
    let timer
    const syncClock = () => {
      globalThis.clearInterval(timer)
      if (doc?.hidden) return
      setNow(Date.now())
      timer = globalThis.setInterval(() => setNow(Date.now()), 30_000)
      timer?.unref?.()
    }
    syncClock()
    doc?.addEventListener?.('visibilitychange', syncClock)
    return () => {
      doc?.removeEventListener?.('visibilitychange', syncClock)
      globalThis.clearInterval(timer)
    }
  }, [snapshot])
  return now
}

function statusIsStale(value, now = Date.now()) {
  if (!value?.checkedAt) return Boolean(value?.stale || value?.state === 'stale')
  return value.stale === true
    || value.state === 'stale'
    || Number(now) - Number(value.checkedAt) > FOOTER_STATUS_STALE_AFTER_MS
}

export function footerPresentation(kind, snapshot, now = Date.now()) {
  if (kind === 'service') {
    const service = snapshot?.service
    const { qq, directLink, response } = snapshot || {}
    const stale = statusIsStale(service, now) || (service?.state === 'ready'
      && [qq, directLink, response].some(part => statusIsStale(part, now)))
    const labels = {
      ready: '服务正常',
      stopped: '服务已停',
      unavailable: '服务不可用',
      stale: '服务状态过期',
      unknown: '服务状态未知',
    }
    if (stale) return Object.freeze({ label: labels.stale, detail: '状态已过期 · 查看连接', tone: 'attention' })
    const result = (label, tone = 'attention') => Object.freeze({
      label, detail: statusDetail(service, now), tone,
    })
    if (service?.state === 'ready') {
      if (qq?.takenOver) return result('已由其他设备接管')
      if (qq?.state === 'unconfigured') return result('QQ 待配置')
      if (qq?.retrying || qq?.state === 'checking') return result('QQ 正在连接')
      if (qq?.state === 'offline') return result('QQ 已离线', 'error')
      if (directLink?.state === 'error' || directLink?.state === 'offline') return result('直连已断开', 'error')
      if (directLink?.subscribed === false || directLink?.state === 'checking') return result('消息订阅未就绪')
      if (response?.enabled === false) return result('自动回复已暂停', 'neutral')
      if (qq?.online && directLink?.subscribed === true) return result('QQ 在线 · 已订阅', 'ready')
      if (qq || directLink) return result('QQ 状态待确认')
    }
    return result(labels[service?.state] || labels.unknown, statusTone(service, false))
  }
  const model = snapshot?.model
  const stale = statusIsStale(model, now)
  const selection = model?.provider && model?.model
    ? `${model.provider}/${model.model}`
    : ''
  const issue = model?.credentials === 'missing' ? '模型缺少凭据'
    : model?.tested === 'failed' ? '模型测试失败' : ''
  if (!stale && issue) return Object.freeze({ label: issue, detail: selection || '请检查模型设置', tone: 'error' })
  const untested = model?.tested === 'untested' && Boolean(selection)
  return Object.freeze({
    label: stale
      ? `模型状态过期${selection ? ` · ${selection}` : ''}`
      : selection ? `模型 ${selection}` : model?.state === 'partial' ? '仅配置了部分会话' : '模型未配置',
    detail: !stale && untested ? '已选择 · 尚未测试' : statusDetail(model, now),
    tone: !stale && untested ? 'neutral' : statusTone(model, stale),
  })
}

function statusTone(value, stale = false) {
  if (!value || stale || value.stale || value.state === 'stale') return 'attention'
  if (['ready', 'configured', 'online'].includes(value.state)) return 'ready'
  if (['error', 'unavailable', 'offline'].includes(value.state)) return 'error'
  return 'neutral'
}

function statusDetail(value, now) {
  if (!value) return '暂未读取'
  const checkedAt = Number(value.checkedAt) > 0
    ? new Date(Number(value.checkedAt)).toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : ''
  return [checkedAt && `${checkedAt} 检查`, statusIsStale(value, now) && '已过期'].filter(Boolean).join(' · ') || '尚未检查'
}

export function createProductIntegration({
  React,
  legacy,
  services,
  views,
  readSetup = defaultReadSetup,
  applyLegacy = null,
  initialLocation,
} = {}) {
  const h = React.createElement
  const initialIntent = readInitialProductRouteIntent(initialLocation)
  const routes = createProductRouteStore(initialIntent.route)
  const PanelBoundary = createPanelBoundary(React)
  const navigationListeners = new Set()
  let navigationIntentGeneration = 0
  let pendingNavigation = null
  let installedBridge = null
  let readiness = null
  let previousBridge
  let bridgeInstalled = false
  let bridgeOwner = null
  let disposeRendererLeave = null
  const footerStatuses = createFooterStatuses(React, services)

  const notifyNavigation = () => {
    for (const listener of navigationListeners) listener(pendingNavigation)
  }

  const commitNavigation = (route) => {
    const panelId = PANEL_BY_SECTION[route.section]
    const selected = !panelId
      || typeof legacy?.selectRoostPanel !== 'function'
      || legacy.selectRoostPanel(panelId) !== false
    if (selected) routes.set(route)
    return selected
  }

  const requestDirtyLeave = async (next, options = {}) => {
    const dirtyForms = services?.dirtyForms
    const action = options.leaveAction || 'continue'
    const hasDirty = typeof dirtyForms?.hasDirty === 'function'
      ? dirtyForms.hasDirty()
      : typeof dirtyForms?.requestLeave === 'function'
    if (!hasDirty || typeof dirtyForms?.requestLeave !== 'function') {
      return Object.freeze({ kind: 'ok', value: Object.freeze({ dirty: false }) })
    }
    try {
      return await dirtyForms.requestLeave({
        action,
        target: next,
        timeoutMs: options.timeoutMs,
      })
    } catch {
      return Object.freeze({ kind: 'unavailable', message: '操作未完成，请检查连接后重试。' })
    }
  }

  const leaveIsBlocked = (leaveOutcome) => (
    leaveOutcome !== undefined
    && leaveOutcome !== null
    && (leaveOutcome.kind !== 'ok' || leaveOutcome.value?.dirty === true)
  )

  const requestTarget = async ({
    route,
    panelId = null,
    updateRoute = true,
  }, options = {}, approval = null) => {
    if (pendingNavigation?.busy && pendingNavigation !== approval) {
      return Object.freeze({ committed: false, route: routes.get() })
    }
    const generation = ++navigationIntentGeneration
    if (pendingNavigation?.exitRequestId) {
      const exitRequestId = pendingNavigation.exitRequestId
      pendingNavigation = null
      void respondExit(exitRequestId, false)
    }
    const next = normalizeProductRoute(route)
    const leaveOutcome = await requestDirtyLeave(next, options)
    if (generation !== navigationIntentGeneration) {
      return Object.freeze({ committed: false, route: routes.get() })
    }
    if (leaveIsBlocked(leaveOutcome)) {
      pendingNavigation = Object.freeze({
        route: next,
        panelId,
        updateRoute,
        outcome: leaveOutcome,
        requestedAction: options.leaveAction || 'continue',
      })
      notifyNavigation()
      return Object.freeze({ committed: false, route: next, outcome: leaveOutcome })
    }

    const selected = panelId
      ? (typeof legacy?.selectRoostPanel !== 'function'
          || legacy.selectRoostPanel(panelId) !== false)
      : commitNavigation(next)
    if (selected && updateRoute) routes.set(next)
    pendingNavigation = null
    notifyNavigation()
    return Object.freeze({ committed: selected, route: next, outcome: leaveOutcome })
  }

  const respondExit = async (requestId, proceed) => {
    const rendererLeave = globalThis.dshDesktop?.rendererLeave
    if (typeof rendererLeave?.respond !== 'function') return false
    try {
      return (await rendererLeave.respond(String(requestId), proceed === true)) === true
    } catch {
      return false
    }
  }

  const requestExit = async (request = {}) => {
    const requestId = String(request.requestId || '')
    if (!requestId || request.reason !== 'quit') return false
    if (pendingNavigation) {
      await respondExit(requestId, false)
      return false
    }

    const generation = ++navigationIntentGeneration
    const target = Object.freeze({ reason: 'quit' })
    const leaveOutcome = await requestDirtyLeave(target)
    if (generation !== navigationIntentGeneration) {
      await respondExit(requestId, false)
      return false
    }
    if (leaveIsBlocked(leaveOutcome)) {
      pendingNavigation = Object.freeze({
        route: routes.get(),
        panelId: null,
        updateRoute: false,
        outcome: leaveOutcome,
        requestedAction: 'continue',
        exitRequestId: requestId,
      })
      notifyNavigation()
      return false
    }

    await respondExit(requestId, true)
    return true
  }

  const navigation = Object.freeze({
    getCurrent: () => routes.get(),
    getPending: () => pendingNavigation,
    subscribe(listener) {
      navigationListeners.add(listener)
      return () => navigationListeners.delete(listener)
    },
    async request(patch, options = {}) {
      const next = mergeProductRoute(routes.get(), patch, options)
      return requestTarget({ route: next }, options)
    },
    async approve(action, options = {}) {
      const pending = pendingNavigation
      if (!pending || pending.busy) return Object.freeze({ committed: false, route: routes.get() })
      if (['save', 'discard'].includes(action)) {
        navigationIntentGeneration++
        pendingNavigation = Object.freeze({ ...pending, busy: action })
        notifyNavigation()
      }
      if (pending.exitRequestId) {
        if (!['save', 'discard'].includes(action)) {
          pendingNavigation = null
          notifyNavigation()
          await respondExit(pending.exitRequestId, false)
          return Object.freeze({
            committed: false,
            route: routes.get(),
            action: 'continue',
          })
        }
        const leaveOutcome = await requestDirtyLeave(
          Object.freeze({ reason: 'quit' }),
          {
            ...options,
            leaveAction: action,
            timeoutMs: options.timeoutMs ?? 5_000,
          },
        )
        const committed = !leaveIsBlocked(leaveOutcome)
        if (committed) {
          pendingNavigation = null
        } else {
          pendingNavigation = Object.freeze({
            ...pending,
            exitRequestId: null,
            exitIntent: true,
            requestedAction: action,
            outcome: leaveOutcome,
          })
        }
        notifyNavigation()
        await respondExit(pending.exitRequestId, committed)
        return Object.freeze({
          committed,
          route: routes.get(),
          outcome: leaveOutcome,
        })
      }
      if (!['save', 'discard'].includes(action)) {
        pendingNavigation = null
        notifyNavigation()
        return Object.freeze({ committed: false, route: routes.get(), action: 'continue' })
      }
      return requestTarget({
        route: pending.route,
        panelId: pending.panelId,
        updateRoute: pending.updateRoute,
      }, {
        ...options,
        leaveAction: action,
      }, pendingNavigation)
    },
    cancel() {
      const pending = pendingNavigation
      if (pending?.busy) return routes.get()
      navigationIntentGeneration++
      pendingNavigation = null
      notifyNavigation()
      if (pending?.exitRequestId) void respondExit(pending.exitRequestId, false)
      return routes.get()
    },
    async requestPanel(panelId) {
      if (!isProductPanelId(panelId)) {
        return requestTarget({
          route: routes.get(),
          panelId,
          updateRoute: false,
        })
      }
      const next = routeForPanel(panelId, routes.get())
      return navigation.request(next)
    },
  })

  const navigate = (patch, options = {}) => navigation.request(patch, options)

  function DirtyNavigationPrompt() {
    const [pending, setPending] = React.useState(() => navigation.getPending())
    const dialog = React.useRef(null)
    React.useEffect(() => navigation.subscribe(setPending), [])
    React.useEffect(() => {
      if (!pending) return
      const previous = globalThis.document?.activeElement
      dialog.current?.focus()
      return () => { if (previous?.isConnected) previous.focus?.() }
    }, [Boolean(pending)])
    if (!pending) return null
    const busy = Boolean(pending.busy)
    const saveFailed = ['conflict', 'unavailable', 'cancelled', 'refused']
      .includes(pending.outcome?.kind)
    const message = pending.outcome?.message
      || '当前表单有未保存修改。保存或放弃后再切换页面。'
    const exitAction = pending.exitRequestId ? '退出' : '切换'
    const title = busy ? (pending.busy === 'save' ? '正在保存…' : '正在放弃修改…')
      : saveFailed
      ? (pending.requestedAction === 'discard' ? '未能放弃修改' : '保存失败，修改仍保留')
      : pending.exitRequestId ? '有未保存的修改，确定退出？' : '有未保存的修改'
    const detail = busy ? '完成后将自动' + exitAction + '。'
      : saveFailed ? '可以重试、放弃修改或继续编辑。'
      : '按 Esc 继续编辑，草稿会留在当前页面。'
    const actionStyle = {
      boxSizing: 'border-box',
      flex: '1 1 144px',
      width: 'min(100%, 144px)',
      minWidth: 'min(100%, 144px)',
      maxWidth: 144,
    }
    return h('div', {
      role: 'alertdialog',
      ref: dialog,
      tabIndex: -1,
      'data-testid': 'roost-unsaved',
      'aria-busy': busy,
      onKeyDown: event => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        navigation.cancel()
      },
      'aria-labelledby': 'roost-product-dirty-title',
      'aria-describedby': 'roost-product-dirty-message roost-product-dirty-detail',
      'aria-live': 'assertive',
      'data-kind': saveFailed ? 'save-failed' : 'dirty',
      className: 'roost-product-dirty-barrier',
      style: {
        boxSizing: 'border-box',
        flex: 'none',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        minWidth: 0,
        margin: '10px 12px 8px',
        padding: '12px 14px',
        border: '1px solid var(--dsw-alias-state-warn-primary, #d28a12)',
        borderLeft: '4px solid var(--dsw-alias-state-warn-primary, #d28a12)',
        borderRadius: 'var(--dsw-radius-md, 12px)',
        color: 'var(--dsw-alias-label-primary, inherit)',
        background: 'color-mix(in srgb, var(--dsw-alias-state-warn-tertiary, #3b2d12) 72%, var(--dsw-alias-bg-layer-1, #22242a))',
        overflowWrap: 'anywhere',
      },
    },
      h('div', {
        style: {
          display: 'flex',
          alignItems: 'flex-start',
          gap: 10,
          minWidth: 0,
        },
      },
        h('span', {
          'aria-hidden': 'true',
          style: {
            boxSizing: 'border-box',
            display: 'inline-flex',
            flex: '0 0 auto',
            alignItems: 'center',
            justifyContent: 'center',
            width: 24,
            height: 24,
            border: '1px solid var(--dsw-alias-state-warn-primary, #d28a12)',
            borderRadius: '50%',
            color: 'var(--dsw-alias-label-primary, inherit)',
            background: 'var(--dsw-alias-state-warn-secondary, #e0a52b)',
            fontSize: 14,
            fontWeight: 500,
            lineHeight: 1,
          },
        }, '!'),
        h('div', { style: { minWidth: 0 } },
          h('div', {
            id: 'roost-product-dirty-title',
            style: { fontSize: 14, fontWeight: 500, lineHeight: 1.35 },
          }, title),
          h('p', {
            id: 'roost-product-dirty-message',
            style: { margin: '5px 0 0', fontSize: 13, lineHeight: 1.45 },
          }, busy ? '' : message),
          h('p', {
            id: 'roost-product-dirty-detail',
            style: {
              margin: '2px 0 0',
              color: 'var(--dsw-alias-label-secondary, inherit)',
              fontSize: 12,
              lineHeight: 1.45,
            },
          }, detail))),
      h('div', {
        role: 'group',
        'aria-label': '未保存修改处理方式',
        style: {
          display: 'flex',
          alignItems: 'stretch',
          justifyContent: 'flex-end',
          gap: 8,
          flexWrap: 'wrap',
          minWidth: 0,
        },
      },
        h('button', {
          type: 'button',
          className: 'roost-primary roost-product-dirty-save',
          'data-testid': 'roost-unsaved-save',
          disabled: busy,
          style: actionStyle,
          onClick: () => navigation.approve('save'),
        }, saveFailed ? '重试保存' : `保存并${exitAction}`),
        h('button', {
          type: 'button',
          className: 'roost-btn roost-danger roost-product-dirty-discard',
          'data-testid': 'roost-unsaved-discard',
          disabled: busy,
          style: {
            ...actionStyle,
            borderColor: 'var(--dsw-alias-state-error-primary, #d14b45)',
            color: 'var(--dsw-alias-label-primary, inherit)',
            background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary, #d14b45) 18%, var(--dsw-alias-bg-layer-1, #22242a))',
          },
          onClick: () => navigation.approve('discard'),
        }, saveFailed ? '放弃修改' : `放弃并${exitAction}`),
        h('button', {
          type: 'button',
          className: 'roost-btn roost-product-dirty-continue',
          'data-testid': 'roost-unsaved-continue',
          disabled: busy,
          style: {
            ...actionStyle,
            borderColor: 'var(--dsw-alias-border-l3, currentColor)',
            background: 'var(--dsw-alias-bg-layer-1, transparent)',
          },
          onClick: () => navigation.cancel(),
        }, '继续编辑')))
  }

  const createPanelView = (item) => {
    const View = views?.[item.id]
    return function ProductPanel() {
      const [route, setRoute] = React.useState(() => routes.get())
      React.useEffect(() => routes.subscribe(setRoute), [])
      const effectiveRoute = route.section === item.section
        ? route
        : routeForPanel(item.id, route)

      if (typeof View !== 'function') {
        return h('div', { role: 'alert', className: 'roost-empty' },
          `产品页 ${item.label} 尚未提供视图。`)
      }

      return h('div', {
        className: 'roost-product-panel-frame',
        style: {
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          minHeight: 0,
          minWidth: 0,
          overflow: 'hidden',
        },
      },
        h(DirtyNavigationPrompt, null),
        h('div', {
          className: 'roost-product-panel-body',
          style: {
            flex: '1 1 auto',
            minHeight: 0,
            minWidth: 0,
            overflow: 'hidden',
          },
        },
          h(PanelBoundary, null,
            h(View, {
              panelId: item.id,
              section: item.section,
              route: effectiveRoute,
              navigate,
              embedded: true,
              services,
              legacy,
            }))))
    }
  }

  const installBridge = () => {
    if (bridgeInstalled || typeof globalThis !== 'object') return
    bridgeInstalled = true
    previousBridge = globalThis[navigationBridgeKey]
    readiness = createDesktopReadiness(services?.desktopStatus, FOOTER_STATUS_STALE_AFTER_MS)
    installedBridge = Object.freeze({
      getReadiness: readiness.getReadiness,
      refreshReadiness: readiness.refreshReadiness,
      requestPanel: (panelId) => navigation.requestPanel(panelId),
      requestRoute: (route, options) => navigation.request(route, options),
      getPending: () => navigation.getPending(),
      resolvePending: (action, options) => navigation.approve(action, options),
      cancelPending: () => navigation.cancel(),
    })
    globalThis[navigationBridgeKey] = installedBridge
    bridgeOwner = installedBridge
  }

  const removeBridge = () => {
    if (!bridgeInstalled || typeof globalThis !== 'object') return
    if (globalThis[navigationBridgeKey] === installedBridge) {
      if (previousBridge === undefined) delete globalThis[navigationBridgeKey]
      else globalThis[navigationBridgeKey] = previousBridge
    }
    readiness?.dispose()
    readiness = null
    bridgeOwner = null
    installedBridge = null
    previousBridge = undefined
    bridgeInstalled = false
  }

  const apply = (ctx) => {
    if (!ctx || typeof ctx.get !== 'function') return undefined
    const previous = appliedContexts.get(ctx)
    if (previous) return previous

    if (typeof applyLegacy === 'function') applyLegacy(ctx)
    else legacy.apply(ctx)
    const slots = ctx.get('slots')
    if (!slots) return undefined
    const layout = ctx.get('layout')
    const productIntentAtApplyStart = navigationIntentGeneration
    const initialPanelId = activePanelIdOf(layout)
    let layoutIntentGeneration = 0
    let initialSelectionSettled = false
    const disposePanelWatch = subscribeActivePanelId(layout, (panelId) => {
      if (initialSelectionSettled) return
      if (panelId !== initialPanelId) layoutIntentGeneration += 1
    })
    let disposePendingInputWatch = subscribePendingSessionIntent(
      globalThis.document,
      () => {
        if (!initialSelectionSettled) layoutIntentGeneration += 1
      },
    )
    const settleInitialSelection = () => {
      initialSelectionSettled = true
      disposePendingInputWatch?.()
      disposePendingInputWatch = null
    }

    let disposed = false
    let panelInstallation = null

    const dispose = () => {
      if (disposed) return
      disposed = true
      disposeRendererLeave?.()
      disposeRendererLeave = null
      disposePanelWatch?.()
      disposePendingInputWatch?.()
      disposePendingInputWatch = null
      panelInstallation?.dispose()
      panelInstallation = null
      if (bridgeOwner === installedBridge) removeBridge()
      appliedContexts.delete(ctx)
    }

    const pendingSetup = Promise.resolve()
      .then(() => readSetup(services))
      .then((result) => {
        const setup = setupValueOf(result)
        if (disposed || setup?.desktopManaged !== true) return
        panelInstallation = installProductPanels({
          React,
          slots,
          legacy,
          createPanelView,
          footerStatuses,
          desktopManaged: true,
        })
        installBridge()
        services?.desktopTheme?.start()
        const userAlreadyMoved = navigationIntentGeneration !== productIntentAtApplyStart
          || layoutIntentGeneration > 0
          || activePanelIdOf(layout) !== initialPanelId
        if (layout && !userAlreadyMoved) {
          settleInitialSelection()
          const initialRoute = initialIntent.explicit
            ? initialIntent.route
            : normalizeProductRoute({
                section: 'home',
                page: 'dashboard',
                tab: 'overview',
              })
          const selected = commitNavigation(initialRoute)
          if (selected) routes.set(initialRoute)
          notifyNavigation()
        } else {
          settleInitialSelection()
        }
      })
      .catch(() => {
        settleInitialSelection()
      })

    const handle = Object.freeze({ dispose, pendingSetup, routes })
    appliedContexts.set(ctx, handle)
    const rendererLeave = globalThis.dshDesktop?.rendererLeave
    if (typeof rendererLeave?.onRequest === 'function') {
      disposeRendererLeave = rendererLeave.onRequest((request) => {
        void requestExit(request)
      })
    }
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => dispose, 'dsh-roost: product panels')
    }
    return handle
  }

  return Object.freeze({
    apply,
    navigate,
    navigation,
    routes,
    installBridge,
    requestExit,
    panelIds: Object.freeze(PRODUCT_PANEL_ITEMS.map(({ id }) => id)),
  })
}
