// Public snapshots contain only flags, timings and known status codes.
// In particular, never return the raw status, identifiers or error messages.
const receptionStates = new Set([
  'unconfigured', 'stopped', 'unknown', 'takenOver', 'quotaWaiting', 'retrying',
  'connecting', 'offline', 'subscriptionPending', 'disconnected', 'stale',
])

export function createDesktopReadiness(status, staleAfterMs) {
  let disposed = false
  let pending = null
  let snapshot = status?.getSnapshot?.()
  let generation = 0
  const elapsed = () => Math.round(globalThis.performance.now())
  const firstReadyMs = { panel: elapsed(), host: null, settings: null, receive: null }

  function getReadiness() {
    const checkedAt = Number.isFinite(snapshot?.checkedAt) ? snapshot.checkedAt : 0
    const age = Date.now() - checkedAt
    const fresh = !disposed && checkedAt > 0 && age >= 0 && age <= staleAfterMs
    const { service, response, reception } = snapshot || {}
    const hostReady = fresh && service?.desktopManaged === true && !service.stale
      && !['unknown', 'stale'].includes(service.state)
    const settingsReady = hostReady && !response?.stale && typeof response?.enabled === 'boolean'
    const receiveReady = settingsReady && reception?.ready === true && reception.state === 'ready'
    const reason = disposed ? 'disposed' : !checkedAt ? 'unavailable' : !fresh ? 'stale'
      : !hostReady ? 'hostPending' : !settingsReady ? 'settingsPending'
      : receiveReady ? 'ready' : receptionStates.has(reception?.state) ? reception.state : 'unknown'
    const now = elapsed()
    if (hostReady) firstReadyMs.host ??= now
    if (settingsReady) firstReadyMs.settings ??= now
    if (receiveReady) firstReadyMs.receive ??= now
    return Object.freeze({
      version: 1, panelReady: !disposed, hostReady, settingsReady, receiveReady, reason,
      checkedAt, firstReadyMs: Object.freeze({ ...firstReadyMs }),
    })
  }

  const unsubscribe = status?.subscribe?.(value => {
    generation++
    snapshot = value
    getReadiness()
  })
  getReadiness()

  function refreshReadiness() {
    if (disposed) return Promise.resolve(getReadiness())
    if (pending) return pending
    const before = generation
    pending = Promise.resolve()
      .then(() => disposed ? null : status?.read?.({ key: 'desktop:readiness' }))
      .then(value => {
        // Prefer a newer publication over a late, superseded request.
        if (!disposed && generation === before) snapshot = value
      }, () => { snapshot = null })
      .then(getReadiness)
      .finally(() => { pending = null })
    return pending
  }

  return {
    getReadiness, refreshReadiness,
    dispose() {
      disposed = true
      snapshot = null
      unsubscribe?.()
    },
  }
}
