const HOUR = 60 * 60 * 1000
const RETRY = 3 * 60 * 1000

// Owned by the managed desktop runtime. Tabs share one request, timer and
// result; unmounting a view removes only its own subscription.
export function createComponentUpdates(api, desktopStatus, timers = globalThis) {
  let snapshot = { loading: false, data: null, error: '' }
  let live = false
  let request = null
  let timer
  let unsubscribe
  let running
  let installing
  const listeners = new Set()
  function publish(next) {
    snapshot = { ...next, installing: Boolean(installing) }
    for (const listener of listeners) listener(snapshot)
  }
  function schedule(delay) {
    timers.clearTimeout(timer)
    timer = timers.setTimeout(() => refresh(), delay)
    timer?.unref?.()
  }
  function refresh(force = false) {
    if (!live) return Promise.resolve()
    if (request) return request.promise
    const controller = new AbortController()
    const operation = { controller, serviceChanged: false }
    request = operation
    timers.clearTimeout(timer)
    operation.promise = Promise.resolve().then(async () => {
      if (controller.signal.aborted) return
      let data = null
      try {
        const result = await api.get('/desktop/component-updates' + (force ? '?force=1' : ''), {
          key: 'desktop:component-updates', timeoutMs: 18000, signal: controller.signal,
        })
        const value = result?.kind === 'ok' ? result.value : null
        if (value?.managed && value.framework && Array.isArray(value.plugins?.updates)) data = value
      } catch {
        // No raw upstream errors in the notification.
      }
      if (controller.signal.aborted || !live || request !== operation) return
      request = null
      // The service may have stopped or restarted during a slow remote lookup.
      // Do not publish the old state or wait an hour to notice the transition.
      if (operation.serviceChanged && running !== data?.running) return refresh()
      const unavailable = !data || data.framework.state === 'unavailable' || data.kernel?.state === 'unavailable'
        || ['unavailable', 'partial'].includes(data.plugins.state)
      schedule(data?.running === false ? (running === true ? 1500 : 60000) : unavailable ? RETRY : HOUR)
      if (typeof data?.running === 'boolean') running = data.running
      publish({ loading: false, data, error: data ? '' : '暂时无法读取版本信息，请稍后重试。' })
    })
    publish({ ...snapshot, loading: true, error: '' })
    return operation.promise
  }
  function install() {
    if (installing) return installing.promise
    const kernel = snapshot.data?.kernel
    if (!live || snapshot.loading || kernel?.state !== 'update') return
    const build = kernel.latest.build
    const controller = new AbortController()
    const job = { controller }
    installing = job
    job.promise = Promise.resolve().then(async () => {
      let saved = false
      try {
        const result = await api.post('/desktop/kernel', { build }, {
          write: true, key: 'desktop:install-kernel', signal: controller.signal, timeoutMs: 115000,
        })
        saved = result?.kind === 'ok' && result.value?.ok && result.value.build === build
      } catch { /* Only surface a local diagnostic. */ }
      if (!live || installing !== job) return
      installing = null
      publish({ ...snapshot, installError: saved ? '' : '未能确认下载结果，请重新检查更新。' })
      if (saved) {
        if (request) await request.promise
        await refresh()
      }
    })
    publish({ ...snapshot, installError: '' })
    return job.promise
  }
  function start() {
    if (live) return
    live = true
    unsubscribe = desktopStatus?.subscribe?.(value => {
      if (!live || value?.service?.stale || typeof value?.service?.running !== 'boolean') return
      const previous = running
      running = value.service.running
      if (previous === running) return
      if (request) request.serviceChanged = true
      else if (previous !== undefined || snapshot.error) void refresh()
    })
    void refresh()
  }
  function stop() {
    live = false
    timers.clearTimeout(timer)
    unsubscribe?.()
    unsubscribe = null
    request?.controller.abort()
    installing?.controller.abort()
    installing = null
    request = null
    listeners.clear()
  }
  return Object.freeze({
    start, stop, refresh, install,
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
}
