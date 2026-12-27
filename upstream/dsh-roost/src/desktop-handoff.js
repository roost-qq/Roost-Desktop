import { setTimeout as sleep } from 'node:timers/promises';

// The status is for display only. Recheck the actual QQ account before every action.
export function createDesktopHandoff({ setup, botOf, subscribed, active, reconnect, now = Date.now, delay = sleep }) {
  let account = '', state = 'unknown', at = 0, pending, transition;
  const status = () => active() ? 'busy' :
    (account === botOf() && at && now() - at < 15000 ? state : 'unknown');
  async function inspect(id) {
    if (!id) return 'unknown';
    const running = await setup.isRunning();
    if (running === false) return setup.desktopChildGeneration() == null ? 'offline' : 'busy';
    if (running !== true) return 'unknown';
    const response = await setup.api('/api/bots', { signal: AbortSignal.timeout(2000) });
    if (response?.ok === false) return 'unknown';
    const enabled = response?.bots?.filter(b => b.enabled !== false);
    const bot = enabled?.length === 1 && enabled[0];
    if (!bot || String(bot.appId) !== id) return 'unknown';
    if (bot.retrying || bot.quotaWaiting || bot.state === 'starting') return 'busy';
    if (typeof bot.online !== 'boolean' || (bot.state === 'online' && !bot.online)
        || (bot.state === 'offline' && bot.online)) return 'unknown';
    if (bot.online) return !bot.takenOver && subscribed() ? 'online' : 'busy';
    return 'offline';
  }
  async function refresh() {
    const id = botOf();
    pending ??= inspect(id).catch(() => 'unknown').then(value => {
      state = value;
      account = id;
      at = now();
    }).finally(() => { pending = null; });
    await pending;
    return status();
  }
  async function change(id, starting) {
    if (!id || await refresh() !== (starting ? 'offline' : 'online') || id !== botOf()) return false;
    if (!starting && setup.desktopChildGeneration() == null) return false;
    const result = starting ? await reconnect() : await setup.stop();
    if (!result?.ok) return false;
    for (let i = 0; i < 24 && id === botOf(); i++) {
      if (await refresh() === (starting ? 'online' : 'offline') && id === botOf()) return true;
      await delay(300);
    }
    return false;
  }
  // Share a duplicate request through confirmation. A conflicting action or
  // another account must not inherit the in-flight operation's result.
  function request(starting) {
    const id = botOf();
    if (transition) return transition.id === id && transition.starting === starting
      ? transition.result : Promise.resolve(false);
    const result = change(id, starting).finally(() => { transition = null; });
    transition = { id, starting, result };
    return result;
  }
  return { status, refresh, stop: () => request(false), start: () => request(true) };
}
