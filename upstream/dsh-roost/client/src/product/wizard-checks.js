import { payloadOf } from './ui.js'

// Only these projections are fingerprinted. Never keep raw account/config
// responses, error bodies, endpoint URLs or credentials in onboarding data.
export async function inspectWizardStep(api, step, { verify = false, signal } = {}) {
  const options = (name) => ({
    key: 'wizard:' + (verify ? 'verify:' : 'inspect:') + name, timeoutMs: 12000, signal,
  })
  const read = async (route) => {
    const value = payloadOf(await api.get(route, options(route)))
    if (!value || value.ok === false || value.stale) throw new Error('unavailable')
    return value
  }
  switch (step) {
    case 'environment': {
      const setup = await read('/setup')
      const target = { installed: setup.installed, version: setup.version, desktopManaged: setup.desktopManaged }
      return {
        target,
        passed: target.installed === true,
        message: target.installed ? '已找到本机 Roost 服务。' : '尚未找到 Roost 内核，请在连接页确认安装状态。',
      }
    }
    case 'model': {
      const value = payloadOf(await api.models.get({}, options('model')))
      if (!value || value.ok === false || value.stale) throw new Error('unavailable')
      const selection = value.effective || value.defaultSel || value.global
      const target = {
        provider: selection?.provider, model: selection?.model,
        effort: selection?.reasoningEffort || value.effort || '',
        selection: value.defaultSel?.model ? 'explicit' : 'inherited',
      }
      return {
        target,
        passed: Boolean(target.provider && target.model),
        message: '请先设置模型供应商，选好模型后再继续。',
      }
    }
    case 'qq': {
      const { bots, current } = await read('/account/bots')
      if (!Array.isArray(bots)) throw new Error('unavailable')
      const currentId = typeof current === 'string' ? current : current?.id
      const bot = bots.find(item => item?.id === 'main')
        || bots.find(item => currentId && item?.id === currentId)
        || (bots.length === 1 && !currentId ? bots[0] : null)
      const online = bot?.online === true || (bot?.online == null && bot?.state === 'online')
      return {
        target: { id: bot?.id, appId: bot?.appId, online },
        passed: online,
        message: bot ? '账号尚未在线。稍候点下一步重查，不必重新提交凭证。' : '没有找到当前机器人，请先接入 QQ 账号。',
      }
    }
    case 'directLink': {
      const [pair, setup] = await Promise.all([read('/roost/pair'), read('/setup')])
      const main = Array.isArray(setup.bots) ? setup.bots.find(bot => bot?.id === 'main') : null
      const target = {
        step: pair.step, enabled: pair.self?.enabled === true, configured: pair.self?.tokenSet === true,
        owners: Number(main?.ownerCount ?? setup.ownerCount ?? 0),
      }
      if (pair.step !== 'ready' || !target.enabled || !target.configured) {
        return { target, passed: false, message: '请先建立并启用直连配对。' }
      }
      if (!Number.isSafeInteger(target.owners) || target.owners <= 0) {
        return { target, passed: false, message: '尚未绑定主人。请先绑定，或暂时跳过本步。' }
      }
      if (verify) {
        const result = payloadOf(await api.post('/roost/pair/test', {}, { ...options('pair-test'), write: false }))
        if (result?.ok !== true || result.stream?.ok === false) {
          return { target, passed: false, message: '直连自测未通过，请确认服务和事件连接后重试。' }
        }
      }
      return { target, passed: true }
    }
    case 'permissions': {
      const { config } = await read('/config')
      const permissions = config?.permissions
      if (typeof config?.enabled !== 'boolean' || !permissions || typeof permissions !== 'object' || Array.isArray(permissions)) {
        throw new Error('unavailable')
      }
      return {
        target: { enabled: config.enabled, permissions },
        passed: Object.keys(permissions).length > 0,
        message: '请在响应与权限页核对并保存规则，或暂时跳过。',
      }
    }
    default: throw new Error('unknown wizard step')
  }
}
