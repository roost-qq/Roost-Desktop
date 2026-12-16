import { modelCredentialIssue } from '../../../src/desktop-status.js'
import { payloadOf } from './ui.js'

// Older hosts reported "ready" as soon as settings were saved, even when
// another client was the only one receiving events. Keep that state neutral.
export function directLinkState(pair) {
  const enabled = pair?.self?.enabled === true
  const configured = pair?.self?.tokenSet === true
  const canTest = enabled && configured && ['ready', 'not-subscribed'].includes(pair?.step)
  const subscribed = !canTest || pair.step === 'not-subscribed' ? false
    : typeof pair.self.subscribed === 'boolean' ? pair.self.subscribed : null
  return { enabled, configured, canTest, subscribed }
}

export async function testDirectLink(api, options) {
  const result = payloadOf(await api.post('/roost/pair/test', {}, { ...options, write: false }))
  if (result?.ok !== true || result.stale || result.stream?.ok !== true) {
    return {
      passed: false,
      message: '直连自测未通过。无法确认本机正在接收 QQ 消息，请检查 Roost 服务，必要时点「重新配对」再试。',
    }
  }
  return { passed: true }
}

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
      const issue = modelCredentialIssue(value, selection)
      return {
        target,
        passed: Boolean(target.provider && target.model) && !issue,
        message: issue || '请先设置模型供应商，选好模型后再继续。',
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
      const pair = await read('/roost/pair')
      const { enabled, configured, canTest, subscribed } = directLinkState(pair)
      const target = { step: pair.step, enabled, configured, subscribed }
      if (!canTest) {
        return { target, passed: false, message: '请先建立并启用直连配对。' }
      }
      if (!verify) return { target, passed: subscribed === true }
      // The local subscriber may have completed its handshake since the GET.
      const check = await testDirectLink(api, options('pair-test'))
      if (check.passed && subscribed === false) return { target: { ...target, step: 'ready', subscribed: true }, ...check }
      return { target, ...check }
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
