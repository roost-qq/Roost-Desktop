// Only the managed local panel may resume the one configured QQ connection.
// Never accept an ID, credentials, or a panel address from the renderer.
export function createDesktopReconnect({ setup, botOf }) {
  let pending;
  const fail = message => ({ ok: false, message });
  async function run() {
    const appId = botOf();
    if (!appId) return fail('请先在“管理账号”中确认要连接的机器人。');
    if (!await setup.isRunning()) {
      const started = await setup.start();
      if (started?.ok !== true && !await setup.isRunning()) return fail('服务未能启动，请检查服务状态。');
      // Starting the framework already requests a login. Never submit a second
      // one, even if another device took over while startup was in progress.
      return { ok: true, started: true };
    }
    const { bots } = await setup.api('/api/bots');
    const matches = Array.isArray(bots) && bots.filter(bot => bot?.enabled !== false && String(bot.appId) === appId);
    if (matches?.length !== 1 || !matches[0].id || botOf() !== appId) {
      return fail('账号已更改，请在“管理账号”中确认后重试。');
    }
    const bot = matches[0];
    if (bot.online || bot.quotaWaiting || (bot.state === 'starting' && !bot.retrying)) return { ok: true };
    const result = await setup.api(`/api/bots/${encodeURIComponent(bot.id)}/reconnect`, { method: 'POST', body: '{}' });
    return result?.ok === true ? { ok: true } : fail('暂时无法连接 QQ，请稍后重试。');
  }
  return function reconnect() {
    pending ??= run().catch(() => fail('连接失败，请检查网络或服务状态。'))
      .finally(() => { pending = null; });
    return pending;
  };
}
