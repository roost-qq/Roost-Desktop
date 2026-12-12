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
    connected: directLink.connected,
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
      message: '产品版本与 DSH 内核版本暂未读取',
      field: 'desktopMetadata',
    }
  }
  const operation = async () => {
    const value = projectDesktopMetadata(await read())
    return value
      ? { kind: 'ok', value, checkedAt: Date.now() }
      : {
          kind: 'refused',
          message: '产品版本与 DSH 内核版本暂未读取',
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

function toneFor(state) {
  if (['ready', 'online', 'configured', 'enabled'].includes(state)) return 'good'
  if (['checking', 'loading'].includes(state)) return 'info'
  if (['error', 'unconfigured'].includes(state)) return 'bad'
  if (['offline', 'stopped', 'disabled', 'partial'].includes(state)) return 'warn'
  return 'unknown'
}

function cardOf(title, part, detail = null) {
  const stateLabels = {
    ready: '可用',
    online: '在线',
    configured: '已配置',
    enabled: '已开启',
    partial: '部分配置',
    checking: '检查中',
    offline: '离线',
    stopped: '已停止',
    disabled: '已暂停',
    unconfigured: '未配置',
    error: '读取失败',
  }
  return {
    title,
    status: {
      tone: part?.stale ? 'stale' : toneFor(part?.state),
      label: part?.stale
        ? `已过期 · ${stateLabels[part.state] || '状态需要重新读取'}`
        : stateLabels[part?.state] || '状态暂未读取',
    },
    source: part?.source || '来源暂未读取',
    checkedAt: part?.checkedAt,
    detail,
  }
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
        const [statusRead, supportRead, metadataRead] = await Promise.allSettled([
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
        if (statusResult) setSnapshot(statusResult)
        setSupport(supportValue)
        if (metadataValue) setDesktopMetadata(metadataValue)
        const statusError = statusRead.status === 'rejected'
          ? String(statusRead.reason?.message || statusRead.reason || '桌面状态读取失败')
          : ''
        const supportError = supportResult && outcomeOf(supportResult).kind !== 'ok'
          ? messageOf(supportResult, '版本与健康摘要读取失败')
          : ''
        const metadataError = outcomeOf(metadataResult).kind !== 'ok'
          ? messageOf(metadataResult, '产品版本与 DSH 内核版本暂未读取')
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

    const cards = snapshot
      ? [
          cardOf('桌面服务', snapshot.service),
          cardOf('QQ 账号', snapshot.qq),
          cardOf('Roost 直连', snapshot.directLink),
          cardOf('模型配置', snapshot.model),
          cardOf('响应配置', snapshot.response),
        ]
      : []
    const versionRows = [
      ['产品版本', versions.product || '暂未读取'],
      ['DSH 内核', versions.dsh || '暂未读取'],
      ['dsh-roost 组件', versions.roost || '暂未读取'],
      ['QQ Bot Roost', versions.qqBot || '暂未读取'],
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
      description: '按桌面服务、QQ 账号、直连、模型和响应分别查看原因、时间与操作。导出前可完整预览，默认不包含日志、聊天、人设或记忆正文。',
      actions: h(React.Fragment, null,
        h(Button, { busy: loadState.status.includes('loading'), onClick: readSources }, '重新检查各来源'),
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
        title: '链路状态',
        description: loadState.checkedAt
          ? `本次有限读取：${formatDate(loadState.checkedAt)}。每个卡片保留自己的来源与时间。`
          : '尚未完成只读检查。',
      },
        cards.length
          ? h('div', { className: 'rpp-grid' },
              cards.map((card) => h(StatusCard, {
                key: card.title,
                title: card.title,
                status: card.status,
                source: card.source,
                checkedAt: card.checkedAt,
                action: h(Button, {
                  onClick: () => navigate?.({
                    section: card.title === '桌面服务' || card.title === 'QQ 账号' || card.title === 'Roost 直连'
                      ? 'connections'
                      : card.title === '模型配置' ? 'models' : 'permissions',
                    page: card.title === '模型配置'
                      ? 'selection'
                      : card.title === '响应配置' ? 'response' : 'overview',
                  }),
                }, '打开相关页面'),
              },
                h(KeyValue, {
                  rows: [
                    ['状态文字', card.status.label],
                    ['来源', card.source],
                    ['检查时间', card.checkedAt ? formatDate(card.checkedAt) : '暂未读取'],
                  ],
                }))))
          : h(Empty, { title: loadState.status === 'loading' ? '正在读取有限状态源' : '暂无可显示状态' })),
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
        title: '组件版本',
        description: '版本来自当前桌面应用和正在读取的 Roost 组件；未读到的项目不会用其他版本代替。',
      },
        h('div', { className: 'rpp-surface rpp-card rpp-stack' },
          metadataState.status === 'loading' || metadataState.status === 'stale-loading'
            ? h(Status, { tone: 'info' }, '正在读取产品版本与 DSH 内核版本')
            : metadataState.status === 'unavailable' || metadataState.status === 'stale'
              ? h(Status, { tone: metadataState.status === 'stale' ? 'stale' : 'warn' },
                  metadataState.error || '产品版本与 DSH 内核版本暂未读取')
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

