import { createUi, formatterDate, messageOf, outcomeOf, payloadOf } from './ui.js'

export function redactDiagnosticText(value) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(
      /("?(?:access[_-]?key|login[_-]?password|x-roost-desktop-auth|dsh-desktop-session|roost_sid|api[_-]?key|app[_-]?secret|access[_-]?token|refresh[_-]?token|client[_-]?secret|token|secret|password|passphrase|authorization|cookie|openid|key)"?\s*:\s*)(?:"(?:\\.|[^"])*"|[^,}\s]+)/gi,
      '$1"[redacted]"',
    )
    .replace(
      /\b(access[_-]?key|login[_-]?password|x-roost-desktop-auth|dsh-desktop-session|roost_sid|api[_-]?key|app[_-]?secret|access[_-]?token|refresh[_-]?token|client[_-]?secret|token|secret|password|passphrase|authorization|cookie|openid|key)=([^&#\s,;}]+)/gi,
      '$1=[redacted]',
    )
    .replace(/(\bC:\\+Users\\)[^\\\s"'<>]+/gi, '$1[redacted-user]')
    .replace(/(\bC:\/Users\/)[^/\s"'<>]+/gi, '$1[redacted-user]')
    .replace(/\b(?:sk|rk|pk)-[A-Za-z0-9_-]{8,}\b/g, '[redacted-key]')
    .replace(/\b[0-9a-f]{16,64}\b/gi, '[redacted-id]')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/gi, '[redacted-private-key]')
    .replace(/\b(bearer\s+)[^\s,;]+/gi, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600)
}

function safeVersionInfo(value) {
  if (!value || typeof value !== 'object') return {}
  const allowed = ['product', 'dsh', 'roost', 'qqBot', 'build']
  return Object.fromEntries(allowed.flatMap((key) => {
    const item = value[key]
    return ['string', 'number', 'boolean'].includes(typeof item)
      ? [[key, typeof item === 'string' ? redactDiagnosticText(item) : item]]
      : []
  }))
}

function safeHealthInfo(value) {
  if (!value || typeof value !== 'object') return {}
  const allowed = [
    'ok',
    'ready',
    'installed',
    'running',
    'listening',
    'configured',
    'connected',
    'state',
    'code',
    'checkedAt',
  ]
  return Object.fromEntries(allowed.flatMap((key) => {
    const item = value[key]
    return ['string', 'number', 'boolean'].includes(typeof item)
      ? [[key, typeof item === 'string' ? redactDiagnosticText(item) : item]]
      : []
  }))
}

export function buildDiagnosticVersions(support, desktopMetadata) {
  const declared = safeVersionInfo(support?.versions)
  return safeVersionInfo({
    product: desktopMetadata?.productRelease || declared.product,
    dsh: desktopMetadata?.dshCoreVersion || declared.dsh,
    roost: support?.version || declared.roost,
    qqBot: support?.frameworkVersion || declared.qqBot,
    ...(support?.build !== undefined || declared.build !== undefined
      ? { build: support?.build ?? declared.build }
      : {}),
  })
}

export function buildDiagnosticHealth(snapshot) {
  const service = snapshot?.service || {}
  const qq = snapshot?.qq || {}
  const directLink = snapshot?.directLink || {}
  return safeHealthInfo({
    installed: service.installed,
    running: service.running,
    listening: service.listening,
    configured: qq.configured,
    connected: directLink.stale || directLink.subscribed === null ? undefined : directLink.connected,
    state: service.state,
    checkedAt: Number(snapshot?.checkedAt) || Number(service.checkedAt) || undefined,
  })
}

function projectDesktopMetadata(value) {
  if (!value || typeof value !== 'object') return null
  const productRelease = typeof value.productRelease === 'string'
    ? value.productRelease.trim().slice(0, 120)
    : ''
  const dshCoreVersion = typeof value.dshCoreVersion === 'string'
    ? value.dshCoreVersion.trim().slice(0, 120)
    : ''
  return productRelease && dshCoreVersion
    ? Object.freeze({ productRelease, dshCoreVersion })
    : null
}

export async function readDesktopMetadataProjection(services) {
  const read = services?.desktopMetadata?.read
  if (typeof read !== 'function') {
    return {
      kind: 'refused',
      message: '版本信息暂未读取',
      field: 'desktopMetadata',
    }
  }
  const operation = async () => {
    const value = projectDesktopMetadata(await read())
    return value
      ? { kind: 'ok', value, checkedAt: Date.now() }
      : {
          kind: 'refused',
          message: '版本信息暂未读取',
          field: 'desktopMetadata',
        }
  }
  if (typeof services?.requestScope?.run === 'function') {
    return services.requestScope.run(
      'diagnostics:desktop-metadata',
      operation,
      { timeoutMs: 3000 },
    )
  }
  try {
    return await operation()
  } catch (error) {
    return {
      kind: 'unavailable',
      message: String(error?.message || error),
      retryable: true,
      code: 'desktop_metadata_unavailable',
    }
  }
}

export function buildDiagnosticsInput({
  snapshot,
  support,
  desktopMetadata,
  errors = [],
} = {}) {
  const service = snapshot?.service || {}
  const qq = snapshot?.qq || {}
  const directLink = snapshot?.directLink || {}
  const model = snapshot?.model || {}
  const response = snapshot?.response || {}
  return Object.freeze({
    versions: buildDiagnosticVersions(support, desktopMetadata),
    status: Object.freeze({
      listening: service.listening,
      actualPort: service.port,
      roost: Object.freeze({
        state: directLink.state,
        transport: directLink.transport,
        transportPref: directLink.transportPreference,
        lastAt: directLink.lastAt,
        lastError: redactDiagnosticText(directLink.lastError),
      }),
      statusErrors: Object.freeze(
        [...errors, ...(Array.isArray(snapshot?.errors) ? snapshot.errors : [])]
          .filter(Boolean)
          .slice(0, 20)
          .map(redactDiagnosticText),
      ),
    }),
    setup: Object.freeze({
      desktopManaged: service.desktopManaged,
      installed: service.installed,
      running: service.running,
      hasCreds: qq.configured,
      ownersConfigured: Number(qq.owners) > 0,
      ownerCount: Number(qq.owners) || 0,
      verifyIdentity: undefined,
      version: service.version,
    }),
    config: Object.freeze({
      model: Object.freeze({
        default: model.default,
        effort: model.effort,
      }),
      permissions: Object.freeze({
        enabled: response.enabled,
      }),
    }),
    safeHealth: buildDiagnosticHealth(snapshot),
    statusErrors: Object.freeze(
      [...errors, ...(Array.isArray(snapshot?.errors) ? snapshot.errors : [])]
        .filter(Boolean)
        .slice(0, 20)
        .map(redactDiagnosticText),
    ),
  })
}

// Only the decision and time from the latest review belong in diagnostics.
// Keep its text, chat identifiers and any failure details out of state/export.
export async function readLatestReview(api) {
  if (!api?.get) return null
  const value = payloadOf(await api.get('/review/log?limit=1', { key: 'diagnostics:review', timeoutMs: 5000 }))
  if (!Array.isArray(value?.items) || value.stale || value.ok === false) return null
  if (!value.items.length) return { decision: 'none' }
  const item = value.items[0]
  if (!['pass', 'fixed', 'skipped', 'blocked', 'released', 'releasing'].includes(item?.decision)) return null
  return { decision: item.decision, at: Number.isSafeInteger(item.at) && item.at > 0 ? item.at : 0 }
}

export function diagnosticCards(snapshot, latestReview) {
  if (!snapshot) return []
  const { service, qq, directLink, model, response } = snapshot
  const cards = []
  const add = (title, part, route, action, describe) => {
    const [tone, label, detail] = !part || part.stale || part.state === 'stale'
      ? ['stale', '待确认', '未读到最新状态，请稍后再诊断。'] : describe()
    cards.push({ title, status: { tone, label }, detail, checkedAt: part?.checkedAt, route, action })
  }
  add('桌面服务', service, { section: 'connections', page: 'overview' }, '管理服务', () => {
    if (service.installed === false) return ['bad', '未安装', '未找到内置服务，请检查桌面版安装。']
    if (service.running === false) return ['warn', '已停止', '要在这台电脑收消息，请先启动服务。']
    if (service.running) return ['good', '运行中', '接下来检查 QQ 账号和直连订阅。']
    return ['unknown', '待确认', '请检查本机服务。']
  })
  add('QQ 账号', qq, { section: 'connections', page: 'registration' }, '管理账号', () => {
    if (qq.state === 'unconfigured') return ['warn', '未配置', '请扫码或填写机器人凭证。']
    if (qq.takenOver) return ['warn', '其他设备已接管', '要在电脑上接收消息，请先确认手机已停止，再手动重连。']
    if (qq.quotaWaiting) return ['warn', '等待额度恢复', '暂时无法重新登录，请等待额度恢复。']
    if (qq.retrying || qq.state === 'checking') return ['info', '连接中', '正在连接 QQ，请稍后再诊断。']
    if (qq.online) return ['good', '在线', 'QQ 连接正常，桌面端还需要订阅消息。']
    return qq.online === false ? ['warn', '离线', '请确认服务已启动，再检查机器人连接。']
      : ['unknown', '待确认', '请查看当前账号的连接状态。']
  })
  add('Roost 直连', directLink, { section: 'connections', page: 'pairing' }, '检查直连', () => {
    if (service?.running === false && !service.stale) return ['warn', '服务已停', '先启动服务，再检查订阅。']
    if (directLink.subscribed === null) return ['unknown', '订阅待确认', '请在直连页检查本机订阅。']
    if (directLink.connected) return ['good', '已订阅', '当前电脑已接通消息订阅。']
    return ['warn', '未接通', 'QQ 在线时仍收不到消息，请检查配对和订阅状态。']
  })
  add('回复模型', model, { section: 'models', page: 'selection' }, '检查模型', () => {
    if (model.credentials === 'missing') return ['bad', '缺少凭据', '请检查当前供应商的登录状态或 API Key。']
    if (model.tested === 'failed') return ['bad', '测试未通过', '请查看模型页的测试结果，按提示处理后手动重试。']
    if (model.tested === 'passed') return ['good', '上次测试通过', '当前配置已通过连接测试。本次诊断没有调用模型。']
    if (model.state === 'configured') return ['info', '已配置，待验证', '可在模型页手动测试连接，供应商可能计费。']
    return ['warn', '未确认默认模型', '请选择默认模型，并检查会话单独使用的模型。']
  })
  add('自动回复', response, { section: 'permissions', page: 'response' }, '检查响应规则', () => {
    if (response.enabled === false) return ['warn', '已暂停', '可以收消息，但不会自动回复。请按需开启响应。']
    if (response.enabled === true) return ['good', '已开启', '只回复符合规则的消息。群聊可尝试 @ 机器人。']
    return ['unknown', '待确认', '请查看响应开关和权限规则。']
  })
  add('发送前审核', response, { section: 'settings', page: 'automation', tab: 'review' }, '查看审核记录', () => {
    const decision = latestReview?.decision
    const result = { pass: '通过', fixed: '已修改', skipped: '已跳过', blocked: '拦截', released: '已放行', releasing: '放行中' }[decision]
    const last = result ? '最近一条记录' + (latestReview.at ? '（' + formatterDate(latestReview.at) + '）' : '') + '为' + result + '。'
      : decision === 'none' ? '暂无审核记录。' : '暂时读不到审核记录。'
    const enabled = response.reviewEnabled
    const label = enabled === true ? '已开启' : enabled === false ? '已关闭' : '待确认'
    if (decision === 'blocked') return ['warn', label, last + '请核对是否为要排查的消息。']
    return ['info', label, last]
  })
  return cards
}

const SOURCE_TOOL_TITLES = Object.freeze({
  'ch-diag': '频道排障',
  sim: '模拟测试',
  context: '上下文',
})

export function diagnosticInputSignature(input) {
  return JSON.stringify(input)
}

export function diagnosticPreviewJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}

export function isDiagnosticPreviewCurrent(record, inputSignature) {
  return Boolean(record?.signature && record.signature === inputSignature)
}

export function createDiagnosticsPanel(React, uiDeps = {}) {
  const ui = uiDeps.Page ? uiDeps : createUi(React)
  const {
    Page,
    Section,
    Status,
    StatusCard,
    Button,
    Notice,
    Tabs,
    Empty,
    KeyValue,
    formatterDate: formatDate,
  } = ui
  const h = React.createElement

  function DiagnosticsPanel({ panelId, section, route, navigate, services, legacy }) {
    const page = route?.page === 'logs' ? 'logs' : 'sources'
    const [snapshot, setSnapshot] = React.useState(null)
    const [latestReview, setLatestReview] = React.useState(null)
    const [support, setSupport] = React.useState(null)
    const [desktopMetadata, setDesktopMetadata] = React.useState(null)
    const [metadataState, setMetadataState] = React.useState({
      status: 'idle',
      error: '',
      checkedAt: 0,
    })
    const [loadState, setLoadState] = React.useState({ status: 'idle', error: '', checkedAt: 0 })
    const [preview, setPreview] = React.useState('')
    const [previewRecord, setPreviewRecord] = React.useState(null)
    const [exportState, setExportState] = React.useState(null)
    const generation = React.useRef(0)

    const readSources = React.useCallback(async () => {
      const current = ++generation.current
      setLoadState((previous) => ({
        ...previous,
        status: previous.checkedAt ? 'stale-loading' : 'loading',
        error: '',
      }))
      setMetadataState((previous) => ({
        ...previous,
        status: previous.checkedAt ? 'stale-loading' : 'loading',
        error: '',
      }))
      try {
        const [statusRead, supportRead, metadataRead, reviewRead] = await Promise.allSettled([
          typeof services?.desktopStatus?.read === 'function'
            ? services.desktopStatus.read({ key: 'diagnostics:desktop-status' })
            : Promise.resolve(null),
          typeof services?.api?.get === 'function'
            ? services.api.get('/support/info', {
                key: 'diagnostics:support-info',
                timeoutMs: 10000,
              })
            : Promise.resolve(null),
          readDesktopMetadataProjection(services),
          readLatestReview(services?.api),
        ])
        if (current !== generation.current) return
        const statusResult = statusRead.status === 'fulfilled' ? statusRead.value : null
        const supportResult = supportRead.status === 'fulfilled' ? supportRead.value : null
        const metadataResult = metadataRead.status === 'fulfilled'
          ? metadataRead.value
          : {
              kind: 'unavailable',
              message: String(metadataRead.reason?.message || metadataRead.reason || '产品版本读取失败'),
              retryable: true,
            }
        const supportValue = payloadOf(supportResult)
        const metadataValue = payloadOf(metadataResult)
        setSnapshot(statusResult)
        setLatestReview(reviewRead.status === 'fulfilled' ? reviewRead.value : null)
        setSupport(supportValue)
        if (metadataValue) setDesktopMetadata(metadataValue)
        const statusError = statusRead.status === 'rejected'
          ? String(statusRead.reason?.message || statusRead.reason || '桌面状态读取失败')
          : ''
        const supportError = supportResult && outcomeOf(supportResult).kind !== 'ok'
          ? messageOf(supportResult, '版本与健康摘要读取失败')
          : ''
        const metadataError = outcomeOf(metadataResult).kind !== 'ok'
          ? messageOf(metadataResult, '版本信息暂未读取')
          : ''
        setMetadataState((previous) => metadataValue
          ? { status: 'ready', error: '', checkedAt: Date.now() }
          : {
              status: previous.checkedAt ? 'stale' : 'unavailable',
              error: metadataError,
              checkedAt: previous.checkedAt,
            })
        const sourceErrors = [statusError, supportError].filter(Boolean)
        setLoadState({
          status: sourceErrors.length ? 'stale' : 'ready',
          error: sourceErrors.join('；'),
          checkedAt: Number(statusResult?.checkedAt) || Date.now(),
        })
      } catch (error) {
        if (current !== generation.current) return
        setSnapshot(null)
        setLatestReview(null)
        setLoadState((previous) => ({
          status: previous.checkedAt ? 'stale' : 'error',
          error: String(error?.message || error),
          checkedAt: previous.checkedAt,
        }))
        setMetadataState((previous) => ({
          status: previous.checkedAt ? 'stale' : 'unavailable',
          error: String(error?.message || error),
          checkedAt: previous.checkedAt,
        }))
      }
    }, [services])

    React.useEffect(() => {
      if (page === 'sources') void readSources()
      return () => {
        generation.current += 1
        services?.requestScope?.cancel?.('diagnostics:desktop-metadata')
        services?.requestScope?.cancel?.('diagnostics:review')
      }
    }, [page, readSources, services])

    const input = buildDiagnosticsInput({
      snapshot,
      support,
      desktopMetadata,
      errors: loadState.error ? [loadState.error] : [],
    })
    const versions = input.versions
    const inputSignature = diagnosticInputSignature(input)
    const previewCurrent = isDiagnosticPreviewCurrent(previewRecord, inputSignature)
    const createPreview = () => {
      if (typeof services?.diagnostics?.createPreview !== 'function') {
        setExportState({ tone: 'bad', label: '本机暂不支持诊断预览' })
        return
      }
      const value = services.diagnostics.createPreview(input)
      const json = typeof services.diagnostics.toJson === 'function'
        ? services.diagnostics.toJson(value)
        : diagnosticPreviewJson(value)
      setPreview(json)
      setPreviewRecord({
        signature: inputSignature,
        input,
        value,
        json,
        checkedAt: Number(value?.generatedAt) || loadState.checkedAt || Date.now(),
      })
      setExportState({ tone: 'good', label: '预览已冻结，可以导出' })
    }
    const savePayload = (payload) => {
      const doc = globalThis.document
      if (!doc || !payload?.blob || !globalThis.URL?.createObjectURL) return false
      const href = globalThis.URL.createObjectURL(payload.blob)
      const anchor = doc.createElement('a')
      anchor.href = href
      anchor.download = payload.filename
      anchor.click()
      globalThis.URL.revokeObjectURL?.(href)
      return true
    }
    const download = async () => {
      if (typeof services?.diagnostics?.download !== 'function') {
        setExportState({ tone: 'bad', label: '本机暂不支持诊断导出' })
        return
      }
      if (!previewCurrent || !previewRecord) {
        setExportState({ tone: 'warn', label: '请先生成最新预览' })
        return
      }
      setExportState({ tone: 'info', label: '正在生成脱敏导出' })
      let downloaded = null
      try {
        const result = await services.diagnostics.download(previewRecord.value, {
          saveAs: (payload) => {
            downloaded = payload
          },
        })
        if (outcomeOf(result).kind !== 'ok') {
          setExportState({ tone: 'bad', label: '导出失败', message: messageOf(result, '导出失败') })
          return
        }
        const value = payloadOf(result) || downloaded
        if (!value?.text || value.text !== previewRecord.json) {
          setExportState({ tone: 'bad', label: '导出内容与预览不一致' })
          return
        }
        const saved = savePayload(value)
        setExportState({
          tone: saved ? 'good' : 'warn',
          label: saved ? '脱敏文件已保存' : '已生成预览，宿主未提供文件保存',
          message: saved ? value?.filename : '可从下方预览复制。',
        })
      } catch (error) {
        setExportState({ tone: 'bad', label: '导出失败', message: String(error?.message || error) })
      }
    }

    const switchPage = (next) => navigate?.({
      section: 'diagnostics',
      page: next,
      scope: route?.scope,
    })
    const sourceToolTab = String(route?.tab || '')
    const sourceToolTitle = SOURCE_TOOL_TITLES[sourceToolTab]
    if (sourceToolTitle) {
      return h(Page, {
        title: sourceToolTitle,
        description: '这项原有诊断功能在独立页面中运行；返回后仍可查看按来源汇总的诊断。',
        actions: h(Button, {
          onClick: () => navigate?.({
            section: 'diagnostics',
            page: 'sources',
            scope: route?.scope,
          }),
        }, '返回分源诊断'),
      },
        h(Tabs, {
          items: [
            { id: 'sources', label: '分源诊断' },
            { id: 'logs', label: '日志与排障工具' },
          ],
          value: 'sources',
          onChange: switchPage,
          label: '诊断页内导航',
        }),
        typeof legacy?.LegacyPage === 'function'
          ? h(legacy.LegacyPage, {
              tab: sourceToolTab,
              subHint: route?.subHint,
              embedded: true,
              navigate,
              title: sourceToolTitle,
            })
          : h(Empty, {
              title: `${sourceToolTitle}暂不可用`,
            },
              h(Button, {
                onClick: () => navigate?.({
                  section: 'diagnostics',
                  page: 'sources',
                  scope: route?.scope,
                }),
              }, '返回分源诊断')))
    }

    const cards = diagnosticCards(snapshot, latestReview)
    const versionRows = [
      ['产品版本', versions.product || '暂未读取'],
      ['会话引擎', versions.dsh || '暂未读取'],
      ['Roost 功能版本', versions.roost || '暂未读取'],
      ['QQ 连接版本', versions.qqBot || '暂未读取'],
    ]

    if (page === 'logs' && typeof legacy?.LegacyPage === 'function') {
      return h(Page, {
        title: '诊断',
        description: '日志、模拟和上下文工具只在当前页打开；这些内容不会进入默认诊断导出。',
        actions: h(Button, { onClick: () => switchPage('sources') }, '返回分源诊断'),
      },
        h(Tabs, {
          items: [
            { id: 'sources', label: '分源诊断' },
            { id: 'logs', label: '日志与排障工具' },
          ],
          value: page,
          onChange: switchPage,
          label: '诊断页内导航',
        }),
        h('div', { style: { marginTop: 12 } },
          h(legacy.LegacyPage, {
            tab: route?.tab || 'logs',
            subHint: route?.subHint,
            embedded: true,
            navigate,
            title: '日志与排障工具',
          })))
    }

    return h(Page, {
      title: '诊断',
      icon: 'diagnostics',
      description: '只读检查，不会重连 QQ、发送消息或调用模型。导出前可预览，报告不含聊天、审核、人设或记忆正文。',
      actions: h(React.Fragment, null,
        h(Button, { busy: loadState.status.includes('loading'), onClick: readSources }, '一键诊断'),
        h(Button, { onClick: createPreview }, '生成脱敏预览'),
        h(Button, {
          variant: 'primary',
          disabled: !previewCurrent,
          onClick: download,
        }, previewCurrent ? '导出预览中的诊断文件' : '先预览再导出')),
    },
      loadState.error
        ? h(Notice, { tone: loadState.status === 'stale' ? 'warn' : 'bad', title: '部分诊断来源不可用' },
            loadState.error)
        : null,
      h(Tabs, {
        items: [
          { id: 'sources', label: '分源诊断' },
        { id: 'logs', label: '日志与排障工具' },
        ],
        value: page,
        onChange: switchPage,
        label: '诊断页内导航',
      }),
      h(Section, {
        index: '01',
        title: '收发诊断',
        description: loadState.checkedAt
          ? `上次检查 · ${formatDate(loadState.checkedAt)}。实际收发请在 QQ 私聊或群里 @ 机器人确认。`
          : '尚未完成只读检查。',
      },
        cards.length
          ? h('div', { className: 'rpp-grid' },
              cards.map((card) => h(StatusCard, {
                key: card.title,
                title: card.title,
                status: card.status,
                checkedAt: card.checkedAt,
                action: h(Button, { onClick: () => navigate?.(card.route) }, card.action),
              }, h('div', { className: 'rpp-note' }, card.detail))))
          : h(Empty, { title: loadState.status === 'loading' ? '正在检查收发状态' : '暂无可显示状态' })),
      snapshot?.errors?.length
        ? h(Section, {
            index: '02',
          title: '读取提醒',
          description: '只展示本次只读检查返回的错误摘要，敏感值已经隐藏。',
          },
            h('div', { className: 'rpp-surface rpp-card rpp-stack' },
              snapshot.errors.map((item, index) => h('div', {
                className: 'rpp-error',
                key: index,
              }, redactDiagnosticText(item)))))
        : null,
      h(Section, {
        index: '03',
        title: '版本信息',
        description: '排查问题时，请一并提供桌面版本和以下运行信息。',
      },
        h('div', { className: 'rpp-surface rpp-card rpp-stack' },
          metadataState.status === 'loading' || metadataState.status === 'stale-loading'
            ? h(Status, { tone: 'info' }, '正在读取版本信息')
            : metadataState.status === 'unavailable' || metadataState.status === 'stale'
              ? h(Status, { tone: metadataState.status === 'stale' ? 'stale' : 'warn' },
                  metadataState.error || '版本信息暂未读取')
              : null,
          h(KeyValue, { rows: versionRows }))),
      h(Section, {
        index: '04',
        title: '脱敏导出预览',
        description: '白名单仅含版本、布尔/有限状态、时间与已脱敏错误。',
      },
        h('div', { className: 'rpp-stack' },
          h('div', { className: 'rpp-row' },
            h(Status, { tone: 'good' }, '包含：版本、运行状态、检查时间、已脱敏错误'),
            h(Status, { tone: 'stale' }, '不包含：原始日志、聊天、人设、记忆正文和凭据'),
            previewRecord && !previewCurrent
              ? h(Status, { tone: 'warn' }, '状态已变化，请重新生成预览')
              : null,
            exportState ? h(Status, { tone: exportState.tone }, exportState.label) : null),
          exportState?.message ? h('div', { className: 'rpp-note' }, exportState.message) : null,
          preview
            ? h('pre', { className: 'rpp-pre', tabIndex: 0, 'aria-label': '脱敏诊断导出预览' }, preview)
            : h(Empty, { title: '尚未生成预览' },
                '点击“生成脱敏预览”后再导出；预览与导出使用同一白名单输入。'))) ,
      h('div', { className: 'rpp-footer-note' },
        `${loadState.checkedAt ? `诊断信息检查于 ${formatDate(loadState.checkedAt)}。` : ''}`
        + ' 未确认或已过期的状态会直接写明，不只依靠颜色。'))
  }

  return {
    DiagnosticsPanel,
    buildDiagnosticsInput,
    buildDiagnosticHealth,
    buildDiagnosticVersions,
    readDesktopMetadataProjection,
    redactDiagnosticText,
  }
}

