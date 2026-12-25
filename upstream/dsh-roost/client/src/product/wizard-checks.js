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
export async function inspectWizardStep(api, step, { verify = false, signal, sources } = {}) {
  const options = (name) => ({
    key: 'wizard:' + (verify ? 'verify:' : 'inspect:') + name, timeoutMs: 12000, signal,
  })
  const read = async (route) => {
    const value = payloadOf(sources && Object.hasOwn(sources, route)
      ? sources[route] : await api.get(route, options(route)))
    if (!value || value.ok === false || value.stale) throw new Error('unavailable')
    return value
  }
  switch (step) {
    case 'environment': {
      const setup = await read('/setup')
      const target = { installed: setup.installed, desktopManaged: setup.desktopManaged }
      return {
        target,
        passed: target.installed === true,
        message: target.installed ? '已找到本机 Roost 服务。' : '未找到内置服务，请重新安装 Roost Desktop。',
      }
    }
    case 'model': {
      const value = payloadOf(sources ? sources.model : await api.models.get({}, options('model')))
      if (!value || value.ok === false || value.stale) throw new Error('unavailable')
      const selection = value.effective || value.defaultSel || value.global
      const target = {
        provider: selection?.provider, model: selection?.model,
        effort: selection?.reasoningEffort || value.effort || '',
        selection: value.defaultSel?.model ? 'explicit' : 'inherited',
      }
      const receipt = value.wizardModel
      if (typeof receipt?.revision === 'string' && receipt.revision) target.profileRevision = receipt.revision
      const test = target.profileRevision && ['failed', 'passed'].includes(receipt.test) ? receipt.test : 'untested'
      const issue = modelCredentialIssue(value, selection)
        || (!target.provider || !target.model ? '请选择回复模型。' : '')
        || (test === 'failed' ? target.provider === 'deepseek-account'
          ? '上次连接测试未通过，请检查 DeepSeek 登录状态后重试。'
          : '上次连接测试未通过，请检查供应商、API Key 和模型后重试。' : '')
      return {
        target, test,
        // Valid local settings may be saved without making a paid request.
        passed: !issue,
        message: issue || (test === 'untested' ? '模型已设置，尚未测试连接。' : ''),
      }
    }
    case 'qq': {
      const setup = sources && payloadOf(sources['/setup'])
      const disk = setup?.bots?.find?.(item => item?.id === 'main' && item.appId)
      const { bots, current } = setup?.hasCreds === false ? { bots: [] }
        : disk && setup.running === false ? { bots: [disk] } : await read('/account/bots')
      if (!Array.isArray(bots)) throw new Error('unavailable')
      const currentId = typeof current === 'string' ? current : current?.id
      const bot = bots.find(item => item?.id === 'main')
        || bots.find(item => currentId && item?.id === currentId)
        || (bots.length === 1 && !currentId ? bots[0] : null)
      const online = bot?.online === true || (bot?.online == null && bot?.state === 'online')
      return {
        target: { id: bot?.id, appId: bot?.id === 'main' && disk ? disk.appId : bot?.appId, online },
        transient: Boolean(bot && !online),
        passed: online,
        message: bot ? '账号尚未在线。稍候点下一步重查，不必重新提交凭证。' : '没有找到当前机器人，请先接入 QQ 账号。',
      }
    }
    case 'directLink': {
      const pair = await read('/roost/pair')
      const { enabled, configured, canTest, subscribed } = directLinkState(pair)
      const target = { step: pair.step, enabled, configured, subscribed }
      if (!canTest) {
        return { target, passed: false, transient: ['no-run', 'no-panel'].includes(pair.step),
          message: '请先建立并启用直连配对。' }
      }
      if (!verify) return { target, passed: subscribed === true, transient: subscribed !== true,
        message: subscribed === true ? '' : '暂未接通消息，请确认直连状态。' }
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
