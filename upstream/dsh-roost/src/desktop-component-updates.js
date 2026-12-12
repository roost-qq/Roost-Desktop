// Only forward public version metadata across the managed panel boundary.
// Raw errors can contain mirror URLs, API credentials or local file names.
const version = value => typeof value === 'string' && value.length <= 128
  && /^v?\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/i.test(value) ? value : '';
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;

function frameworkStatus(data, localVersion, unavailable) {
  const current = version(data?.current) || version(localVersion);
  const latest = version(data?.latest);
  const state = current && latest && ['update', 'current', 'ahead'].includes(data?.state)
    ? data.state : 'unavailable';
  const message = {
    update: '上游框架有新版。请以桌面兼容内核的可用版本为准。',
    current: 'Roost 框架与所选渠道的最新版本一致。',
    ahead: '本机 Roost 框架版本高于所选渠道。',
    unavailable: unavailable || (data?.disabled
      ? '框架自动检查已关闭，可手动检查。'
      : '暂时无法确认 Roost 框架版本，请检查网络或版本来源。'),
  }[state];
  return { state, current, latest: state === 'unavailable' ? '' : latest,
    hasUpdate: state === 'update', checkedAt: count(data?.checkedAt), message };
}

function pluginStatus(data, unavailable) {
  const installed = count(data?.installed);
  const compared = Math.min(installed, count(data?.compared));
  const unknown = installed - compared;
  const updates = [];
  if (data?.state === 'update' && Array.isArray(data.updates)) {
    for (const item of data.updates) {
      const id = item?.id;
      const current = version(item?.current);
      const latest = version(item?.latest);
      if (!current || !latest || typeof id !== 'string' || !/^[\w][\w.-]{0,127}$/.test(id)) continue;
      const name = typeof item.name === 'string' && /^[\p{L}\p{N} ._·()（）-]{1,80}$/u.test(item.name) ? item.name : id;
      updates.push({ id, name, current, latest });
    }
  }
  const state = data?.state === 'empty' && data.installed === 0 ? 'empty'
    : updates.length && compared >= updates.length ? 'update'
      : compared && ['partial', 'current'].includes(data?.state) ? (unknown ? 'partial' : 'current')
        : 'unavailable';
  const message = {
    update: `${updates.length} 个插件有新版本。${unknown ? `另有 ${unknown} 个无法确认。` : ''}`,
    current: '已安装插件均未发现更新。',
    empty: '尚未安装 Roost 插件。',
    partial: `已比对 ${compared} 个插件，另有 ${unknown} 个无法确认。`,
    unavailable: unavailable || '暂时无法比对插件版本，请检查插件市场连接与版本信息。',
  }[state];
  return { state, installed, compared, unknown, updates: state === 'update' ? updates : [],
    checkedAt: count(data?.checkedAt), message };
}

export async function readDesktopComponentUpdates(setup, { force = false } = {}) {
  let status;
  let result;
  let unavailable = '';
  try {
    status = await setup.componentStatus();
    if (!status.running) {
      unavailable = 'Roost 服务尚未运行，启动后可检查更新。';
    } else {
      result = await setup.api('/api/desktop/component-updates' + (force ? '?force=1' : ''), {
        method: 'GET', signal: AbortSignal.timeout(12_000),
      });
    }
  } catch {
    unavailable = '暂时无法读取 Roost 版本信息，请稍后重试。';
  }
  return {
    ok: true, managed: true, running: status?.running === true, checkedAt: Date.now(),
    framework: frameworkStatus(result?.framework, status?.version, unavailable),
    plugins: pluginStatus(result?.plugins, unavailable),
  };
}
