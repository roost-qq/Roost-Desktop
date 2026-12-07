const THEME_STYLE_ID = 'roost-product-theme-v1'

const PRODUCT_CSS = `
.rpp-root {
  --rpp-bg: #191a19;
  --rpp-surface: #202120;
  --rpp-surface-raised: #282927;
  --rpp-surface-muted: #232422;
  --rpp-text: #eeefea;
  --rpp-text-muted: #a7aba3;
  --rpp-text-faint: #777d74;
  --rpp-line: #3a3d38;
  --rpp-line-strong: #50554d;
  --rpp-accent: #d6e452;
  --rpp-accent-ink: #1b1d16;
  --rpp-good: #9fd77d;
  --rpp-warn: #e6c86e;
  --rpp-danger: #ef8d80;
  --rpp-info: #8cbee8;
  --rpp-focus: #f0ff7c;
  --rpp-shadow: 0 8px 28px rgba(0, 0, 0, .22);
  color: var(--rpp-text);
  background: var(--rpp-bg);
  color-scheme: dark;
  display: flex;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  font-family: "Segoe UI", "Microsoft YaHei UI", sans-serif;
  font-size: 13px;
  line-height: 1.55;
}
.rpp-root *, .rpp-root *::before, .rpp-root *::after { box-sizing: border-box; }
.rpp-root button, .rpp-root input, .rpp-root select, .rpp-root textarea { font: inherit; }
.rpp-root button:focus-visible, .rpp-root input:focus-visible, .rpp-root select:focus-visible,
.rpp-root textarea:focus-visible, .rpp-root a:focus-visible {
  outline: 2px solid var(--rpp-focus);
  outline-offset: 2px;
}
.rpp-shell { display: flex; flex: 1; min-width: 0; min-height: 0; flex-direction: column; }
.rpp-header {
  flex: 0 0 auto;
  display: flex;
  align-items: flex-start;
  gap: 16px;
  padding: 22px 24px 16px;
  border-bottom: 1px solid var(--rpp-line);
  background: color-mix(in srgb, var(--rpp-bg) 94%, var(--rpp-accent) 6%);
}
.rpp-header-copy { flex: 1; min-width: 0; }
.rpp-eyebrow {
  margin: 0 0 4px;
  color: var(--rpp-accent);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: .08em;
  text-transform: uppercase;
}
.rpp-title { margin: 0; font-size: clamp(20px, 2.4vw, 28px); line-height: 1.2; font-weight: 500; }
.rpp-description { max-width: 78ch; margin: 7px 0 0; color: var(--rpp-text-muted); }
.rpp-actions { display: flex; flex: 0 0 auto; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.rpp-main {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  padding: 20px 24px 34px;
}
.rpp-content { width: min(1180px, 100%); margin: 0 auto; }
.rpp-section { margin-top: 20px; }
.rpp-section:first-child { margin-top: 0; }
.rpp-section-head { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 10px; }
.rpp-section-index { color: var(--rpp-accent); font: 500 11px/1.7 Consolas, monospace; }
.rpp-section-copy { flex: 1; min-width: 0; }
.rpp-section-title { margin: 0; font-size: 15px; line-height: 1.4; font-weight: 500; }
.rpp-section-description { margin: 2px 0 0; color: var(--rpp-text-muted); font-size: 12px; }
.rpp-surface {
  border: 1px solid var(--rpp-line);
  border-radius: 6px;
  background: var(--rpp-surface);
  box-shadow: 0 1px 0 rgba(255, 255, 255, .02);
}
.rpp-surface-flat { border: 1px solid var(--rpp-line); border-radius: 5px; background: var(--rpp-surface-muted); }
.rpp-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.rpp-grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.rpp-stack { display: grid; gap: 10px; }
.rpp-row { display: flex; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.rpp-row-between { display: flex; align-items: center; gap: 12px; justify-content: space-between; flex-wrap: wrap; }
.rpp-card { padding: 15px; }
.rpp-card h3, .rpp-card h4 { margin: 0; }
.rpp-card-title { display: flex; align-items: flex-start; gap: 10px; justify-content: space-between; }
.rpp-card-title strong { font-size: 13px; }
.rpp-card-body { margin-top: 9px; color: var(--rpp-text-muted); }
.rpp-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 24px;
  padding: 2px 8px;
  border: 1px solid var(--rpp-line-strong);
  border-radius: 999px;
  background: var(--rpp-surface-raised);
  color: var(--rpp-text-muted);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}
.rpp-status-mark {
  width: 8px;
  height: 8px;
  flex: 0 0 8px;
  border-radius: 999px;
  background: currentColor;
}
.rpp-status-good { color: var(--rpp-good); border-color: color-mix(in srgb, var(--rpp-good) 45%, var(--rpp-line)); }
.rpp-status-warn, .rpp-status-stale { color: var(--rpp-warn); border-color: color-mix(in srgb, var(--rpp-warn) 45%, var(--rpp-line)); }
.rpp-status-bad { color: var(--rpp-danger); border-color: color-mix(in srgb, var(--rpp-danger) 45%, var(--rpp-line)); }
.rpp-status-info { color: var(--rpp-info); border-color: color-mix(in srgb, var(--rpp-info) 45%, var(--rpp-line)); }
.rpp-status-unknown { color: var(--rpp-text-faint); }
.rpp-status-meta { margin-top: 8px; color: var(--rpp-text-faint); font-size: 11px; }
.rpp-button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  padding: 6px 12px;
  border: 1px solid var(--rpp-line-strong);
  border-radius: 5px;
  background: var(--rpp-surface-raised);
  color: var(--rpp-text);
  cursor: pointer;
}
.rpp-button:hover:not(:disabled) { border-color: var(--rpp-accent); background: color-mix(in srgb, var(--rpp-surface-raised) 88%, var(--rpp-accent)); }
.rpp-button:disabled { cursor: not-allowed; opacity: .48; }
.rpp-button-primary { border-color: var(--rpp-accent); background: var(--rpp-accent); color: var(--rpp-accent-ink); font-weight: 500; }
.rpp-button-primary:hover:not(:disabled) { background: color-mix(in srgb, var(--rpp-accent) 88%, white); }
.rpp-button-danger { color: var(--rpp-danger); }
.rpp-button-quiet { min-height: 30px; padding: 3px 8px; background: transparent; border-color: transparent; color: var(--rpp-text-muted); }
.rpp-link-button { padding: 0; border: 0; background: transparent; color: var(--rpp-accent); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.rpp-note { color: var(--rpp-text-muted); font-size: 12px; }
.rpp-error { color: var(--rpp-danger); }
.rpp-faint { color: var(--rpp-text-faint); }
.rpp-code { font-family: Consolas, "Cascadia Mono", monospace; }
.rpp-divider { height: 1px; margin: 13px 0; background: var(--rpp-line); }
.rpp-notice { padding: 11px 12px; border: 1px solid var(--rpp-line-strong); border-left-width: 3px; border-radius: 4px; background: var(--rpp-surface-raised); color: var(--rpp-text-muted); }
.rpp-notice-warn { border-left-color: var(--rpp-warn); }
.rpp-notice-bad { border-left-color: var(--rpp-danger); }
.rpp-notice-good { border-left-color: var(--rpp-good); }
.rpp-notice-info { border-left-color: var(--rpp-info); }
.rpp-label { display: grid; gap: 5px; color: var(--rpp-text-muted); font-size: 12px; }
.rpp-label > span:first-child { color: var(--rpp-text); font-weight: 500; }
.rpp-input, .rpp-select, .rpp-textarea {
  width: 100%;
  min-height: 36px;
  padding: 7px 9px;
  border: 1px solid var(--rpp-line-strong);
  border-radius: 4px;
  background: var(--rpp-bg);
  color: var(--rpp-text);
}
.rpp-textarea { min-height: 110px; resize: vertical; }
.rpp-input::placeholder, .rpp-textarea::placeholder { color: var(--rpp-text-faint); }
.rpp-tabs { display: flex; gap: 4px; overflow-x: auto; padding: 4px; border: 1px solid var(--rpp-line); border-radius: 6px; background: var(--rpp-surface); }
.rpp-tab { flex: 0 0 auto; min-height: 32px; padding: 5px 10px; border: 0; border-radius: 4px; background: transparent; color: var(--rpp-text-muted); cursor: pointer; }
.rpp-tab[aria-selected="true"] { background: var(--rpp-surface-raised); color: var(--rpp-text); box-shadow: inset 0 -2px var(--rpp-accent); }
.rpp-list { border-top: 1px solid var(--rpp-line); }
.rpp-list-row { display: flex; align-items: flex-start; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--rpp-line); }
.rpp-list-row-main { flex: 1; min-width: 0; }
.rpp-list-row-title { overflow-wrap: anywhere; }
.rpp-list-row-meta { color: var(--rpp-text-faint); font-size: 11px; }
.rpp-empty { padding: 24px 14px; border: 1px dashed var(--rpp-line-strong); border-radius: 6px; color: var(--rpp-text-muted); text-align: center; }
.rpp-kv { display: grid; grid-template-columns: minmax(120px, .35fr) minmax(0, 1fr); gap: 5px 12px; }
.rpp-kv dt { color: var(--rpp-text-muted); }
.rpp-kv dd { min-width: 0; margin: 0; overflow-wrap: anywhere; }
.rpp-steps { display: grid; gap: 8px; }
.rpp-step {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
  padding: 10px 12px;
  border: 1px solid var(--rpp-line);
  border-radius: 5px;
  background: var(--rpp-surface);
  text-align: left;
  color: var(--rpp-text);
  cursor: pointer;
}
.rpp-step[aria-current="step"] { border-color: var(--rpp-accent); background: color-mix(in srgb, var(--rpp-surface) 92%, var(--rpp-accent) 8%); }
.rpp-step-index { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 999px; background: var(--rpp-surface-raised); color: var(--rpp-text-muted); font-weight: 500; }
.rpp-step-title { font-weight: 500; }
.rpp-step-description { color: var(--rpp-text-muted); font-size: 11px; }
.rpp-meter { display: flex; gap: 3px; width: 100%; margin-top: 12px; }
.rpp-meter span { height: 3px; flex: 1; border-radius: 2px; background: var(--rpp-line); }
.rpp-meter span[data-done="true"] { background: var(--rpp-accent); }
.rpp-split { display: grid; grid-template-columns: minmax(210px, 280px) minmax(0, 1fr); gap: 16px; align-items: start; }
.rpp-sticky { position: sticky; top: 0; }
.rpp-frame { width: 100%; min-height: 360px; border: 1px solid var(--rpp-line); border-radius: 6px; background: var(--rpp-bg); }
.rpp-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
.rpp-footer-note { margin-top: 24px; padding-top: 12px; border-top: 1px solid var(--rpp-line); color: var(--rpp-text-faint); font-size: 11px; }
.rpp-pre { margin: 0; padding: 12px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; border: 1px solid var(--rpp-line); border-radius: 5px; background: var(--rpp-bg); color: var(--rpp-text); font: 11px/1.65 Consolas, "Cascadia Mono", monospace; }
.rpp-qr { display: grid; place-items: center; width: min(260px, 100%); min-height: 220px; padding: 10px; border-radius: 5px; background: #fff; }
.rpp-qr svg { display: block; width: 100%; height: auto; }
.rpp-spinner { display: inline-block; width: 12px; height: 12px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 999px; animation: rpp-spin .8s linear infinite; }
@keyframes rpp-spin { to { transform: rotate(360deg); } }
html[data-ds-theme-source="light"] .rpp-root, html[data-theme="light"] .rpp-root {
  --rpp-bg: #f2f1eb;
  --rpp-surface: #fbfaf5;
  --rpp-surface-raised: #e8e7de;
  --rpp-surface-muted: #efeee7;
  --rpp-text: #20231e;
  --rpp-text-muted: #5d6459;
  --rpp-text-faint: #7b8277;
  --rpp-line: #d4d5cc;
  --rpp-line-strong: #b7bcaf;
  --rpp-accent: #657a00;
  --rpp-accent-ink: #fffef5;
  --rpp-good: #3f761f;
  --rpp-warn: #886600;
  --rpp-danger: #b43c32;
  --rpp-info: #27648f;
  --rpp-focus: #4d6500;
  --rpp-shadow: 0 8px 24px rgba(34, 40, 27, .09);
  color-scheme: light;
}
@media (prefers-color-scheme: light) {
  html:not([data-ds-theme-source="dark"]):not([data-ds-dark-theme="true"]):not([data-theme="dark"]) .rpp-root {
    --rpp-bg: #f2f1eb;
    --rpp-surface: #fbfaf5;
    --rpp-surface-raised: #e8e7de;
    --rpp-surface-muted: #efeee7;
    --rpp-text: #20231e;
    --rpp-text-muted: #5d6459;
    --rpp-text-faint: #7b8277;
    --rpp-line: #d4d5cc;
    --rpp-line-strong: #b7bcaf;
    --rpp-accent: #657a00;
    --rpp-accent-ink: #fffef5;
    --rpp-good: #3f761f;
    --rpp-warn: #886600;
    --rpp-danger: #b43c32;
    --rpp-info: #27648f;
    --rpp-focus: #4d6500;
    --rpp-shadow: 0 8px 24px rgba(34, 40, 27, .09);
    color-scheme: light;
  }
}
@media (max-width: 900px) {
  .rpp-header { padding: 18px 18px 14px; }
  .rpp-header { flex-wrap: wrap; }
  .rpp-actions { flex: 1 0 100%; justify-content: flex-start; }
  .rpp-main { padding: 16px 18px 28px; }
  .rpp-grid, .rpp-grid-3, .rpp-split { grid-template-columns: minmax(0, 1fr); }
  .rpp-sticky { position: static; }
}
@media (max-width: 560px) {
  .rpp-header { flex-direction: column; }
  .rpp-actions { width: 100%; justify-content: flex-start; }
  .rpp-kv { grid-template-columns: minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce) {
  .rpp-spinner { animation: none; }
}
`

function installStyles(documentObject) {
  if (!documentObject?.head || documentObject.getElementById?.(THEME_STYLE_ID)) return () => {}
  const style = documentObject.createElement('style')
  style.id = THEME_STYLE_ID
  style.textContent = PRODUCT_CSS
  documentObject.head.appendChild(style)
  return () => {
    if (style.parentNode) style.parentNode.removeChild(style)
  }
}

function outcomeOf(value) {
  if (!value || typeof value !== 'object') {
    return {
      kind: 'unavailable',
      message: '服务没有返回可用结果',
      retryable: true,
    }
  }
  if (typeof value.kind === 'string' && ['ok', 'conflict', 'unavailable', 'cancelled', 'refused'].includes(value.kind)) {
    return value
  }
  if (value.ok === false) {
    return {
      kind: value.httpStatus === 409 || value.status === 409 ? 'conflict' : 'refused',
      message: String(value.message || value.error || '操作未完成'),
      value,
      status: value.status,
    }
  }
  return {
    kind: 'ok',
    value,
    status: value.status,
    checkedAt: value.checkedAt,
  }
}

function payloadOf(value) {
  const outcome = outcomeOf(value)
  return outcome.kind === 'ok' ? (outcome.value ?? value) : null
}

function messageOf(value, fallback = '未知错误') {
  const outcome = outcomeOf(value)
  return String(outcome.message || outcome.value?.message || fallback)
}

function formatterDate(now = Date.now()) {
  const date = new Date(Number(now) || Date.now())
  if (Number.isNaN(date.getTime())) return '时间未知'
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function createUi(React) {
  const h = React.createElement

  function useStyles() {
    React.useEffect(() => installStyles(globalThis.document), [])
  }

  function Page({
    title,
    description,
    eyebrow = 'Roost Desktop',
    actions = null,
    children,
    footer = null,
  }) {
    useStyles()
    return h('div', { className: 'rpp-root', 'data-roost-product': 'true' },
      h('div', { className: 'rpp-shell' },
        h('header', { className: 'rpp-header' },
          h('div', { className: 'rpp-header-copy' },
            h('p', { className: 'rpp-eyebrow' }, eyebrow),
            h('h1', { className: 'rpp-title' }, title),
            description ? h('p', { className: 'rpp-description' }, description) : null),
          actions ? h('div', { className: 'rpp-actions' }, actions) : null),
        h('main', { className: 'rpp-main', tabIndex: -1 },
          h('div', { className: 'rpp-content' },
            children,
            footer ? h('div', { className: 'rpp-footer-note' }, footer) : null))))
  }

  function Section({ index, title, description, actions = null, children }) {
    return h('section', { className: 'rpp-section' },
      h('div', { className: 'rpp-section-head' },
        index ? h('span', { className: 'rpp-section-index', 'aria-hidden': 'true' }, index) : null,
        h('div', { className: 'rpp-section-copy' },
          h('h2', { className: 'rpp-section-title' }, title),
          description ? h('p', { className: 'rpp-section-description' }, description) : null),
        actions),
      children)
  }

  function Status({ tone = 'unknown', children, title = '' }) {
    const labels = {
      good: '正常',
      warn: '需处理',
      stale: '已过期',
      bad: '失败',
      info: '信息',
      unknown: '暂未读取',
    }
    return h('span', {
      className: `rpp-status rpp-status-${tone}`,
      title,
      'aria-label': title ? `${labels[tone]}：${title}` : labels[tone],
    },
      h('span', { className: 'rpp-status-mark', 'aria-hidden': 'true' }),
      h('span', null, children || labels[tone]))
  }

  function StatusCard({ title, status, children, source, checkedAt, action = null }) {
    const tone = status?.tone || 'unknown'
    const label = status?.label || '暂未读取'
    return h('article', { className: 'rpp-surface rpp-card' },
      h('div', { className: 'rpp-card-title' },
        h('strong', null, title),
        h(Status, { tone, title: label }, label)),
      h('div', { className: 'rpp-card-body' }, children),
      source || checkedAt
        ? h('div', { className: 'rpp-status-meta' },
            [source ? `来源：${source}` : '', checkedAt ? `检查：${formatterDate(checkedAt)}` : '']
              .filter(Boolean).join(' · '))
        : null,
      action ? h('div', { style: { marginTop: 11 } }, action) : null)
  }

  function Button({
    children,
    variant = 'secondary',
    busy = false,
    disabled = false,
    type = 'button',
    ...rest
  }) {
    const variantClass = variant === 'primary'
      ? 'rpp-button-primary'
      : variant === 'danger'
        ? 'rpp-button-danger'
        : variant === 'quiet'
          ? 'rpp-button-quiet'
          : ''
    return h('button', {
      ...rest,
      type,
      className: `rpp-button ${variantClass}`.trim(),
      disabled: disabled || busy,
      'aria-busy': busy ? 'true' : undefined,
    },
      busy ? h('span', { className: 'rpp-spinner', 'aria-hidden': 'true' }) : null,
      children)
  }

  function Field({ label, hint = '', children }) {
    return h('label', { className: 'rpp-label' },
      h('span', null, label),
      children,
      hint ? h('span', { className: 'rpp-note' }, hint) : null)
  }

  function Notice({ tone = 'info', title = '', children }) {
    return h('div', { className: `rpp-notice rpp-notice-${tone}`, role: tone === 'bad' ? 'alert' : 'status' },
      title ? h('strong', { style: { display: 'block', color: 'var(--rpp-text)', marginBottom: 3 } }, title) : null,
      children)
  }

  function Tabs({ items, value, onChange, label = '页内导航' }) {
    return h('div', { className: 'rpp-tabs', role: 'tablist', 'aria-label': label },
      items.map((item) => h('button', {
        key: item.id,
        type: 'button',
        role: 'tab',
        className: 'rpp-tab',
        'aria-selected': item.id === value ? 'true' : 'false',
        onClick: () => onChange(item.id),
      }, item.label)))
  }

  function Empty({ title = '暂无可显示的数据', children = null }) {
    return h('div', { className: 'rpp-empty' },
      h('strong', { style: { display: 'block', color: 'var(--rpp-text)' } }, title),
      children ? h('div', { style: { marginTop: 4 } }, children) : null)
  }

  function KeyValue({ rows }) {
    return h('dl', { className: 'rpp-kv' },
      rows.flatMap(([key, value], index) => [
        h('dt', { key: `${key}-k-${index}` }, key),
        h('dd', { key: `${key}-v-${index}` }, value === '' || value === null || value === undefined ? '未知' : value),
      ]))
  }

  function StepList({ steps, current, onSelect }) {
    return h('div', { className: 'rpp-steps', role: 'list' },
      steps.map((step, index) => h('button', {
        key: step.id,
        type: 'button',
        className: 'rpp-step',
        role: 'listitem',
        'aria-current': index === current ? 'step' : undefined,
        onClick: () => onSelect(index),
      },
        h('span', { className: 'rpp-step-index' }, String(index + 1)),
        h('span', null,
          h('span', { className: 'rpp-step-title', style: { display: 'block' } }, step.label),
          h('span', { className: 'rpp-step-description', style: { display: 'block' } }, step.summary || '')),
        h(Status, { tone: step.tone || 'unknown' }, step.status || '未检查'))))
  }

  function Meter({ current, total }) {
    return h('div', { className: 'rpp-meter', 'aria-label': `向导进度 ${current + 1}/${total}` },
      Array.from({ length: total }, (_, index) => h('span', {
        key: index,
        'data-done': index <= current ? 'true' : 'false',
      })))
  }

  function useRequest(services, key, loader, dependencies = []) {
    const requestScope = services?.requestScope
    const [state, setState] = React.useState({ status: 'loading', value: null, outcome: null, checkedAt: 0 })
    const reload = React.useCallback(async () => {
      const capture = requestScope?.capture?.(key)
      setState((previous) => ({ ...previous, status: 'loading' }))
      try {
        const result = await loader(capture?.signal)
        const outcome = outcomeOf(result)
        if (capture && !capture.isCurrent()) return
        const previousValue = state.value
        if (outcome.kind === 'ok') {
          setState({
            status: 'ready',
            value: outcome.value ?? previousValue,
            outcome,
            checkedAt: Number(outcome.checkedAt) || Date.now(),
          })
        } else {
          setState({
            status: previousValue ? 'stale' : 'error',
            value: previousValue,
            outcome,
            checkedAt: state.checkedAt,
          })
        }
      } catch (error) {
        if (capture && !capture.isCurrent()) return
        setState((previous) => ({
          ...previous,
          status: previous.value ? 'stale' : 'error',
          outcome: { kind: 'unavailable', message: String(error?.message || error), retryable: true },
        }))
      } finally {
        capture?.complete?.()
      }
    }, [key, loader, requestScope])

    React.useEffect(() => {
      void reload()
      return () => {
        requestScope?.cancel?.(key)
      }
    }, [reload, ...dependencies])

    return { ...state, reload, setState }
  }

  function useNavigation(navigate) {
    return React.useCallback((next, options) => {
      if (typeof navigate === 'function') navigate(next, options)
    }, [navigate])
  }

  return {
    h,
    useStyles,
    Page,
    Section,
    Status,
    StatusCard,
    Button,
    Field,
    Notice,
    Tabs,
    Empty,
    KeyValue,
    StepList,
    Meter,
    useRequest,
    useNavigation,
    outcomeOf,
    payloadOf,
    messageOf,
    formatterDate,
    PRODUCT_CSS,
  }
}

export {
  PRODUCT_CSS,
  createUi,
  formatterDate,
  installStyles,
  messageOf,
  outcomeOf,
  payloadOf,
}

