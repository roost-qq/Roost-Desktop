import { setTimeout as delay } from 'node:timers/promises'

/** Wait against one deadline, including renderer startup and any in-flight reads. */
export async function waitForRoostReady(page, { phase = 'settings', timeoutMs = 30_000 } = {}) {
  if (!['panel', 'host', 'settings', 'receive'].includes(phase)) throw new TypeError('Invalid Roost phase')
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw new TypeError('Invalid readiness timeout')
  }
  const deadline = performance.now() + timeoutMs
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Roost readiness timed out: ' + phase)), timeoutMs)
  })
  try {
    while (performance.now() < deadline) {
      if (page.isClosed()) throw new Error('Roost page closed before readiness: ' + phase)
      const state = await Promise.race([timeout, page.evaluate(async phase => {
        const bridge = globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__
        if (!bridge?.getReadiness) return null
        const state = phase === 'panel' ? bridge.getReadiness() : await bridge.refreshReadiness()
        return bridge === globalThis.__ROOST_PRODUCT_NAVIGATION_BRIDGE__ ? state : null
      }, phase).catch(() => null)])
      if (state?.version === 1 && state.panelReady === true && state[phase + 'Ready'] === true
        && performance.now() < deadline) return state
      await Promise.race([timeout, delay(Math.min(300, Math.max(1, deadline - performance.now())))])
    }
    throw new Error('Roost readiness timed out: ' + phase)
  } finally {
    clearTimeout(timer)
  }
}
