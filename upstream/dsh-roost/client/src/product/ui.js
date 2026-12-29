import { glyph, horizon } from './artwork.js'

const THEME_STYLE_ID = 'roost-product-theme-v1'

// Light: #f6f6f2 / #ffffff / #19332d / #116958. Dark: #121e1c / #1a2926 / #e9f3ef / #76d5bc.
const LIGHT_THEME = `
  --rpp-bg: #f6f6f2;
  --rpp-surface: #ffffff;
  --rpp-surface-raised: #edf3ef;
  --rpp-surface-muted: #f6f9f7;
  --rpp-text: #19332d;
  --rpp-text-muted: #49645e;
  --rpp-text-faint: #5c706a;
  --rpp-line: #dae3de;
  --rpp-line-strong: #afc3bc;
  --rpp-accent: #116958;
  --rpp-accent-ink: #ffffff;
  --rpp-good: #126c50;
  --rpp-warn: #905408;
  --rpp-danger: #ae3932;
  --rpp-info: #26657a;
  --rpp-focus: #087561;
  --rpp-sun: #e8a652;
  --rpp-shadow: 0 1px 2px rgb(31 63 53 / 4%), 0 5px 16px rgb(38 65 59 / 3%);
  color-scheme: light;
`

const PRODUCT_CSS = `
.rpp-root, .roost-footer-status-link, button[aria-current="page"]:has(.rpp-glyph) {
  --rpp-bg: #121e1c;
  --rpp-surface: #1a2926;
  --rpp-surface-raised: #293e39;
  --rpp-surface-muted: #202f2c;
  --rpp-text: #e9f3ef;
  --rpp-text-muted: #b0c8bf;
  --rpp-text-faint: #98b5ab;
  --rpp-line: #314943;
  --rpp-line-strong: #54766b;
  --rpp-accent: #76d5bc;
  --rpp-accent-ink: #0a3028;
  --rpp-good: #87d9a9;
  --rpp-warn: #f4c16d;
  --rpp-danger: #ff9e91;
  --rpp-info: #8bcfe5;
  --rpp-focus: #9ae4d2;
  --rpp-sun: #e9b766;
  --rpp-shadow: 0 2px 9px rgb(0 0 0 / 10%);
}
.rpp-root {
  --rpp-gutter: clamp(14px, 3cqi, 36px);
  --rpp-max: 1220px;
  container: roost / inline-size;
  accent-color: var(--rpp-accent);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
  color: var(--rpp-text);
  background: var(--rpp-bg);
  color-scheme: dark;
  display: flex;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  font-family: "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", sans-serif;
  font-size: 14px;
  line-height: 1.55;
}
.rpp-root *, .rpp-root *::before, .rpp-root *::after { box-sizing: border-box; }
.rpp-root :is(strong, h3, h4) { font-weight: 500; }
.rpp-root :is(button, input, select, textarea, pre, fieldset, .rpp-grid > *, .rpp-grid-3 > *, .rpp-stack > *) { min-width: 0; max-width: 100%; }
.rpp-root :is(.rpp-main, .rpp-tabs, .rpp-pre, .rpp-textarea) { scrollbar-width: thin; scrollbar-color: var(--rpp-line-strong) transparent; }
.rpp-glyph { display: block; flex: none; }
.rpp-root button, .rpp-root input, .rpp-root select, .rpp-root textarea { font: inherit; }
.rpp-root button:focus-visible, .rpp-root input:focus-visible, .rpp-root select:focus-visible,
.rpp-root textarea:focus-visible, .rpp-root a:focus-visible, .rpp-root summary:focus-visible {
  outline: 2px solid var(--rpp-focus);
  outline-offset: 2px;
}
.rpp-shell { display: flex; flex: 1; min-width: 0; min-height: 0; flex-direction: column; }
.rpp-header {
  flex: 0 0 auto;
  display: flex;
  position: relative;
  isolation: isolate;
  align-items: center;
  gap: 12px 20px;
  padding: 20px max(var(--rpp-gutter), (100% - var(--rpp-max)) / 2);
  border-bottom: 1px solid var(--rpp-line);
  background: var(--rpp-surface);
}
.rpp-home .rpp-header { background: linear-gradient(108deg, var(--rpp-surface), color-mix(in srgb, var(--rpp-surface) 93%, var(--rpp-accent)) 53%, var(--rpp-surface)); }
.rpp-horizon {
  position: absolute; z-index: -1; pointer-events: none;
  left: 48%; bottom: 0; transform: translateX(-50%);
  height: 100%; width: min(42%, 425px); color: var(--rpp-accent);
  mask-image: linear-gradient(to right, transparent 12%, black 34% 68%, transparent 88%);
}
.rpp-header-copy { flex: 1; min-width: 0; }
.rpp-title { margin: 0; font-size: clamp(21px, 2.55cqi, 27px); line-height: 1.3; font-weight: 500; letter-spacing: .015em; }
.rpp-header-mark { flex: none; align-self: center; color: var(--rpp-accent); margin-right: -6px; }
.rpp-header-mark .rpp-glyph { width: 42px; height: 42px; padding: 10px; border-radius: 13px; background: color-mix(in srgb, var(--rpp-accent) 9%, transparent); }
.rpp-description { max-width: 64em; margin: 5px 0 0; color: var(--rpp-text-muted); font-size: 13px; text-wrap: pretty; }
.rpp-actions { display: flex; flex: 0 1 auto; min-width: 0; max-width: 100%; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.rpp-header > .rpp-actions { max-width: 56%; }
.rpp-main {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  padding: 24px var(--rpp-gutter) 34px;
  scroll-padding-block: 20px 30px;
}
.rpp-content { width: min(var(--rpp-max), 100%); margin: 0 auto; }
.rpp-content > :is(.rpp-surface, .rpp-notice) + :is(.rpp-surface, .rpp-notice, .rpp-dashboard-layout, .rpp-owner-reminder, .rpp-tabs, .rpp-stack) { margin-top: 14px; }
.rpp-content > .rpp-tabs + .rpp-surface { margin-top: 16px; }
.rpp-root a:not(.roost-root a) { color: var(--rpp-accent); text-underline-offset: 3px; }
/* In Settings the product main owns the scroll. A second viewport here
   would trap the wheel inside Roost even when its content fits. */
.rpp-settings-legacy { margin-top: 12px; }
.rpp-appearance { min-width: 0; scroll-margin-top: 12px; }
.rpp-appearance > .rpp-row-between { margin-bottom: 8px; }
.rpp-appearance h3 { margin: 0; font-size: 16px; }
.rpp-appearance .roost-root > .roost-head { display: none; }
.rpp-appearance .roost-root, .rpp-appearance .roost-scroll-body { background: var(--rpp-bg); }
.rpp-appearance .roost-body-inner { max-width: none; margin: 0; padding: 0; }
/* The panel has already opened in place. Don't fade its contents in a second time. */
.rpp-appearance .roost-fade, .rpp-appearance .roost-sec:not(.roost-plain) { animation: none; }
.rpp-appearance .roost-root { --radius-card: 8px; --shadow-card: var(--rpp-shadow); }
.rpp-appearance .roost-sec:not(.roost-plain) { margin-top: 12px; }
.rpp-appearance .roost-sec:first-child { margin-top: 0; }
.rpp-appearance .roost-note, .rpp-appearance .roost-g-label small {
  color: var(--rpp-text-muted); opacity: 1; font-size: 13px;
}
.rpp-appearance .roost-pf-grp { margin-block: 10px 12px; }
.rpp-appearance .roost-pf-grp button { min-height: 32px; }
.rpp-appearance .roost-pf-order button { width: 30px; height: 30px; }
.rpp-settings-legacy > .roost-root { height: auto; max-height: none; overflow: clip; }
.rpp-settings-legacy .roost-scroll-body { overflow: visible; overscroll-behavior-y: auto; }
.rpp-main:has(.rpp-settings-legacy :is(.cap-modal, .roost-scroll-body.is-locked)) { overflow-y: hidden; }
.rpp-section { margin-top: 24px; }
.rpp-section:first-child { margin-top: 0; }
.rpp-section-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px 10px; margin-bottom: 12px; }
.rpp-section-index { color: var(--rpp-accent); font: 500 12px/1.45 "Cascadia Mono", Consolas, monospace; letter-spacing: .04em; }
.rpp-section-copy { flex: 1; min-width: 0; }
.rpp-section-title { margin: 0; font-size: 17px; line-height: 1.4; font-weight: 500; }
.rpp-section-description { margin: 3px 0 0; color: var(--rpp-text-muted); font-size: 13px; }
.rpp-surface {
  border: 1px solid var(--rpp-line);
  border-radius: 13px;
  background: var(--rpp-surface);
  box-shadow: var(--rpp-shadow);
}
.rpp-surface-flat { border: 1px solid var(--rpp-line); border-radius: 5px; background: var(--rpp-surface-muted); }
.rpp-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.rpp-grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.rpp-stack { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 12px; }
.rpp-row { display: flex; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.rpp-row-between { display: flex; align-items: center; gap: 12px; justify-content: space-between; flex-wrap: wrap; }
.rpp-card { min-width: 0; padding: clamp(15px, 1.9cqi, 21px); }
.rpp-card h3, .rpp-card h4 { margin: 0; font-size: 15px; }
.rpp-login-item { display: flex; gap: 12px; align-items: center; justify-content: space-between; margin-top: 12px; }
.rpp-login-item .rpp-note { margin-top: 3px; }
.rpp-login-item > button { flex: none; }
.rpp-memory-link { margin-top: 12px; }
.rpp-memory-link .rpp-select { width: auto; max-width: min(320px, 100%); }
.rpp-link-invite { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; padding-top: 16px; border-top: 1px solid var(--rpp-line); }
.rpp-link-invite > svg { display: block; background: white; border-radius: 10px; }
.rpp-link-invite > div { flex: 1 1 285px; min-width: 0; }
.rpp-link-code { font: 600 15px/1.7 "Cascadia Mono", Consolas, monospace; letter-spacing: .025em; user-select: text; }
.rpp-link-history { display: grid; gap: 8px; max-height: min(42vh, 440px); overflow: auto; padding-right: 4px; }
.rpp-link-history article { gap: 6px; padding: 12px 14px; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.rpp-link-history strong { font-weight: 500; color: var(--rpp-accent); }
.rpp-root .rpp-login-toggle {
  display: inline-flex; align-items: center; gap: 8px; min-height: 36px; padding: 2px;
  border: 0; border-radius: 6px; background: transparent; cursor: pointer;
  color: var(--rpp-text-muted); font-size: 13px;
}
.rpp-login-toggle > span {
  display: flex; width: 38px; height: 22px; padding: 3px; border-radius: 12px;
  background: var(--rpp-surface-raised); box-shadow: inset 0 0 0 1px var(--rpp-line-strong);
}
.rpp-login-toggle > span::before { content: ""; width: 16px; border-radius: 50%; background: currentColor; }
.rpp-login-toggle[aria-checked="true"] > span {
  justify-content: flex-end; background: var(--rpp-accent); color: var(--rpp-accent-ink); box-shadow: none;
}
.rpp-root .rpp-login-toggle:hover { color: var(--rpp-text); }
.rpp-root .rpp-login-toggle[aria-disabled="true"] { opacity: .7; cursor: progress; }
.rpp-card-title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; justify-content: space-between; }
.rpp-card-title strong { font-size: 15px; display: inline-flex; align-items: center; gap: 8px; }
.rpp-card-title .rpp-glyph { color: var(--rpp-accent); }
.rpp-card-body { margin-top: 12px; color: var(--rpp-text-muted); }
.rpp-report-card { display: flex; flex-direction: column; }
.rpp-report-card .rpp-card-body { flex: 1; }
.rpp-card-end { display: flex; gap: 6px 10px; flex-wrap: wrap; align-items: center; margin-top: 12px; }
.rpp-card-end .rpp-status-meta { margin: 0; flex: 1 1 130px; min-width: 0; }
.rpp-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 24px;
  padding: 2px 8px;
  max-width: 100%;
  border: 1px solid transparent;
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 9%, transparent);
  color: var(--rpp-text-muted);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.45;
}
.rpp-status-mark {
  width: 6px;
  height: 6px;
  flex: 0 0 6px;
  border-radius: 999px;
  background: currentColor;
}
.rpp-status-good { color: var(--rpp-good); }
.rpp-status-warn, .rpp-status-stale { color: var(--rpp-warn); }
.rpp-status-bad { color: var(--rpp-danger); }
.rpp-status-info { color: var(--rpp-info); }
.rpp-status-meta { margin-top: 8px; color: var(--rpp-text-faint); font-size: 12px; }
.rpp-button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 36px;
  padding: 7px 14px;
  border: 1px solid var(--rpp-line-strong);
  border-radius: 5px;
  background: var(--rpp-surface);
  color: var(--rpp-text);
  cursor: pointer;
}
.rpp-root .rpp-button { font-size: 13px; border-radius: 9px; line-height: 1.45; }
.rpp-button:hover:not(:disabled) { border-color: var(--rpp-accent); background: color-mix(in srgb, var(--rpp-surface-raised) 88%, var(--rpp-accent)); }
.rpp-button:disabled { cursor: not-allowed; opacity: .58; }
.rpp-button[aria-busy="true"] { cursor: progress; opacity: .86; }
.rpp-root .rpp-button:active:not(:disabled) { box-shadow: inset 0 2px 4px rgb(0 0 0 / 12%); }
.rpp-root :is(.rpp-tab, .rpp-button, .rpp-step, .rpp-registration-choice, .rpp-shortcuts button, button.rpp-list-row) {
  transition: background-color .15s, border-color .15s, color .15s, box-shadow .15s;
}
.rpp-button-primary { border-color: var(--rpp-accent); background: var(--rpp-accent); color: var(--rpp-accent-ink); font-weight: 500; }
.rpp-button-primary:hover:not(:disabled) { background: color-mix(in srgb, var(--rpp-accent) 91%, var(--rpp-accent-ink)); }
.rpp-button-danger { color: var(--rpp-danger); border-color: color-mix(in srgb, var(--rpp-danger) 42%, var(--rpp-line)); }
.rpp-button-danger:hover:not(:disabled) { border-color: var(--rpp-danger); background: color-mix(in srgb, var(--rpp-danger) 8%, var(--rpp-surface)); }
.rpp-button-quiet { min-height: 30px; padding: 3px 8px; background: transparent; border-color: transparent; color: var(--rpp-text-muted); }
.rpp-link-button { padding: 0; border: 0; background: transparent; color: var(--rpp-accent); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.rpp-note { color: var(--rpp-text-muted); font-size: 12px; }
.rpp-error { color: var(--rpp-danger); }
.rpp-faint { color: var(--rpp-text-faint); }
.rpp-code { font-family: Consolas, "Cascadia Mono", monospace; }
.rpp-divider { height: 1px; margin: 13px 0; background: var(--rpp-line); }
.rpp-notice { --notice: var(--rpp-info); padding: 12px 16px; border: 1px solid color-mix(in srgb, var(--notice) 24%, var(--rpp-line)); border-left: 3px solid var(--notice); border-radius: 10px; background: color-mix(in srgb, var(--notice) 5%, var(--rpp-surface)); color: var(--rpp-text-muted); }
.rpp-notice-warn, .rpp-notice-stale { --notice: var(--rpp-warn); }
.rpp-notice-bad { --notice: var(--rpp-danger); }
.rpp-notice-good { --notice: var(--rpp-good); }
.rpp-label { display: grid; min-width: 0; grid-template-columns: minmax(0, 1fr); gap: 6px; color: var(--rpp-text-muted); font-size: 13px; }
.rpp-label > span:first-child { color: var(--rpp-text); font-weight: 500; }
.rpp-input, .rpp-select, .rpp-textarea {
  width: 100%;
  min-height: 40px;
  padding: 8px 11px;
  border: 1px solid var(--rpp-line-strong);
  border-radius: 9px;
  background: var(--rpp-surface-muted);
  color: var(--rpp-text);
}
.rpp-textarea { min-height: 110px; resize: vertical; }
.rpp-input::placeholder, .rpp-textarea::placeholder { color: var(--rpp-text-faint); }
.rpp-tabs { display: flex; flex-wrap: wrap; gap: 4px; padding: 5px; border: 1px solid var(--rpp-line); border-radius: 12px; background: var(--rpp-surface); }
.rpp-root .rpp-tab { flex: 0 0 auto; min-height: 34px; padding: 6px 12px; border: 0; border-radius: 8px; background: transparent; color: var(--rpp-text-muted); cursor: pointer; font-size: 13px; }
.rpp-tab:hover:not(:disabled) { background: var(--rpp-surface-raised); color: var(--rpp-text); }
.rpp-root .rpp-tab[aria-selected="true"] { background: color-mix(in srgb, var(--rpp-accent) 11%, var(--rpp-surface)); color: var(--rpp-accent); font-weight: 500; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--rpp-accent) 18%, transparent); }
.rpp-list { border-top: 1px solid var(--rpp-line); }
.rpp-list-row { display: flex; align-items: flex-start; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--rpp-line); }
.rpp-list-row-main { flex: 1; min-width: 0; }
.rpp-list-row-title { overflow-wrap: anywhere; }
.rpp-list-row-meta { color: var(--rpp-text-faint); font-size: 11px; }
.rpp-empty { padding: 24px 14px; border: 1px dashed var(--rpp-line-strong); border-radius: 6px; color: var(--rpp-text-muted); text-align: center; }
.rpp-kv { display: grid; grid-template-columns: minmax(min(95px, 35%), .35fr) minmax(0, 1fr); gap: 6px 12px; margin: 0; }
.rpp-kv dt { color: var(--rpp-text-muted); }
.rpp-kv dd { min-width: 0; margin: 0; color: var(--rpp-text); overflow-wrap: anywhere; }
.rpp-permissions, .rpp-content-workspace { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.rpp-permissions > .rpp-tabs { width: fit-content; max-width: 100%; }
.rpp-permissions > .rpp-tabs .rpp-tab:disabled { cursor: default; opacity: .6; }
.rpp-persona-picker, .rpp-binding { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
.rpp-content-workspace .rpp-row { align-items: center; gap: 8px; }
.rpp-content-workspace .rpp-persona-text { font-size: 14px; line-height: 1.75; min-height: clamp(180px, 28vh, 340px); padding: 12px; }
.rpp-content-workspace input[type="checkbox"] { width: 18px; height: 18px; accent-color: var(--rpp-accent); }
.rpp-content-options { max-height: 52vh; overflow: auto; scrollbar-width: thin; }
.rpp-content-options .rpp-list-row {
  width: 100%; padding: 9px 10px; border: 1px solid transparent; border-radius: 6px;
  text-align: left; background: transparent; color: var(--rpp-text); cursor: pointer;
}
.rpp-content-options .rpp-list-row-title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.rpp-content-options .rpp-list-row-meta { display: block; margin-top: 2px; color: var(--rpp-text-muted); font-size: 12px; }
.rpp-content-options .rpp-list-row[aria-current] .rpp-list-row-title { color: var(--rpp-accent); font-weight: 500; }
.rpp-group-overview { display: grid; grid-template-columns: clamp(220px, 26%, 306px) minmax(0, 1fr); }
.rpp-chat-picker {
  display: flex; flex-direction: column; gap: 10px; padding: 14px; min-width: 0;
  background: var(--rpp-surface-muted); border-radius: 8px 0 0 8px; border-right: 1px solid var(--rpp-line);
}
.rpp-chat-options { flex: 1 0 200px; max-height: 420px; overflow: auto; scrollbar-width: thin; }
.rpp-chat-options p { margin: 12px 4px; font-size: 13px; }
.rpp-chat-option {
  display: flex; align-items: center; gap: 10px; width: 100%; min-height: 40px;
  padding: 8px 10px; border: 1px solid transparent; background: transparent;
  border-radius: 6px; color: var(--rpp-text-muted); cursor: pointer; text-align: left;
}
.rpp-chat-option:disabled { cursor: default; }
.rpp-root button.rpp-chat-option:focus-visible, .rpp-content-options button.rpp-list-row:focus-visible { outline-offset: -2px; }
.rpp-chat-option:hover:not(:disabled):not([aria-pressed="true"]), .rpp-content-options .rpp-list-row:hover { background: var(--rpp-surface-raised); }
.rpp-chat-option[aria-pressed="true"], .rpp-content-options .rpp-list-row[aria-current] {
  color: var(--rpp-accent);
  background: color-mix(in srgb, var(--rpp-accent) 11%, var(--rpp-surface));
  border-color: color-mix(in srgb, var(--rpp-accent) 40%, var(--rpp-surface));
}
.rpp-chat-option-copy { flex: 1; min-width: 0; }
.rpp-chat-option-copy strong, .rpp-chat-option-copy small, .rpp-chat-heading small {
  display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.rpp-chat-option-copy strong { color: var(--rpp-text); }
.rpp-group-overview small, .rpp-permission-list small { color: var(--rpp-text-muted); font-size: 12px; }
.rpp-chat-overview { display: grid; align-content: start; padding: clamp(16px, 2cqi, 26px); gap: 16px; min-width: 0; }
.rpp-chat-heading { min-width: 0; flex: 1 1 160px; }
.rpp-chat-heading h2 { font-weight: 500; margin: 0; font-size: 20px; line-height: 1.4; }
.rpp-group-facts {
  display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px;
  padding: 12px 16px; background: var(--rpp-surface-muted); border-radius: 6px;
}
.rpp-group-facts > div + div { border-left: 1px solid var(--rpp-line); padding-left: 18px; }
.rpp-group-facts small:first-child { display: block; margin-bottom: 3px; }
.rpp-group-facts strong { margin-right: 10px; font-size: 16px; }
.rpp-chat-overview p { margin: 0; }
.rpp-decision-row { display: grid; grid-template-columns: 108px 90px minmax(0,1fr); gap: 6px; padding: 6px 0; font-size: 13px; }
.rpp-decision-row + .rpp-decision-row { border-top: 1px solid var(--rpp-line); }
.rpp-decision-row time, .rpp-decision-row > span:last-child { color: var(--rpp-text-muted); }
.rpp-decision-reply { color: var(--rpp-good); }
.rpp-permission-columns { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); align-items: start; gap: 16px; }
.rpp-permission-list { padding: 0 18px; min-width: 0; }
.rpp-permission-list:only-child { grid-column: 1 / -1; }
.rpp-permission-list h2, :is(.rpp-advanced, .rpp-tool-row) > summary {
  display: flex; align-items: center; gap: 9px; min-height: 46px; margin: 0;
}
.rpp-permission-list h2 { min-height: 54px; font-size: 16px; font-weight: 500; }
.rpp-permission-list h2 > svg, .rpp-advanced > summary > svg:first-child { color: var(--rpp-accent); }
:is(.rpp-advanced, .rpp-tool-row) > summary { list-style: none; cursor: pointer; }
:is(.rpp-advanced, .rpp-tool-row) > summary:focus-visible { outline: 2px solid var(--rpp-focus); outline-offset: -2px; }
:is(.rpp-advanced, .rpp-tool-row) > summary:hover { color: var(--rpp-accent); }
.rpp-advanced > summary { min-height: 50px; padding: 10px 18px; }
.rpp-advanced > summary strong { display: block; }
.rpp-advanced[open] > summary { border-bottom: 1px solid var(--rpp-line); }
.rpp-content-workspace + .rpp-advanced { margin-top: 16px; }
.rpp-advanced[open] > summary > svg:last-child,
.rpp-tool-row[open] > summary > svg { transform: rotate(90deg); }
.rpp-advanced > summary > svg:last-child, .rpp-tool-row summary > span { margin-left: auto; color: var(--rpp-text-muted); }
/* Keep embedded controls readable when the host supplies no theme tokens. */
.rpp-advanced > .roost-root {
  --dsw-alias-bg-base: var(--rpp-surface);
  --dsw-alias-bg-l1: var(--rpp-surface-muted);
  --dsw-alias-label-primary: var(--rpp-text);
  --dsw-alias-label-secondary: var(--rpp-text-muted);
  --dsw-alias-label-tertiary: var(--rpp-text-muted);
  --dsw-alias-brand-primary: var(--rpp-accent);
  --dsw-alias-button-primary-fill: var(--rpp-accent);
  --dsw-alias-label-primary-foreground: var(--rpp-accent-ink);
  --line: var(--rpp-line-strong); --line-soft: var(--rpp-line);
  --field: var(--rpp-bg); --radius-card: 8px; --shadow-card: none;
  max-height: 80vh; border-radius: 0 0 8px 8px;
}
.rpp-advanced .roost-head-inner, .rpp-advanced .roost-body-inner { padding: 14px 18px; max-width: none; }
.rpp-advanced .roost-head-inner { padding-bottom: 0; }
.rpp-advanced .roost-head-q span { display: inline; }
.rpp-advanced .roost-title-lg { font-size: 15px; font-weight: 500; }
.rpp-advanced .roost-subtabs { margin-top: 0; }
.rpp-advanced .roost-g-label small, .rpp-advanced .roost-g-desc { opacity: 1; font-size: 12px; }
.rpp-advanced .roost-g-label b { font-size: 13px; font-weight: 500; }
.rpp-advanced .roost-g-save-bar { position: sticky; bottom: 0; background: var(--rpp-surface); padding: 10px; z-index: 1; }
.rpp-tool-row, .rpp-feature { border-top: 1px solid var(--rpp-line); }
.rpp-tool-row .rpp-kv { padding: 4px 0 16px 24px; font-size: 13px; }
.rpp-tool-row summary > small { color: var(--rpp-warn); }
.rpp-feature { display: flex; align-items: flex-start; gap: 12px; padding: 13px 0; }
.rpp-feature > div { flex: 1; min-width: 0; }
.rpp-feature p { margin: 3px 0 0; font-size: 13px; color: var(--rpp-text-muted); }
.rpp-feature .rpp-status { flex-shrink: 0; max-width: 45%; }
@container roost (max-width: 760px) {
  .rpp-advanced .roost-head-inner, .rpp-advanced .roost-body-inner { padding-inline: 12px; }
  .rpp-advanced .roost-scroll-body { padding: 0; }
  .rpp-advanced .roost-g-row:has(.roost-g-modes) { flex-direction: column; align-items: flex-start; }
  .rpp-advanced .roost-g-row:has(.roost-g-modes) .roost-g-ctl { max-width: 100%; }
  .rpp-advanced .roost-g-modes { justify-content: flex-start; }
  .rpp-group-overview, .rpp-permission-columns { grid-template-columns: minmax(0, 1fr); }
  .rpp-chat-picker { border: 0; border-bottom: 1px solid var(--rpp-line); border-radius: 8px 8px 0 0; }
  .rpp-chat-options { flex-basis: auto; display: grid; grid-auto-rows: max-content; grid-template-columns: repeat(2,minmax(0,1fr)); max-height: 126px; }
  .rpp-permissions > .rpp-tabs { width: 100%; }
  .rpp-permissions > .rpp-tabs .rpp-tab { flex: 1 1 auto; }
}
@container roost (max-width: 440px) {
  .rpp-chat-options, .rpp-group-facts { grid-template-columns: minmax(0, 1fr); }
  .rpp-chat-options { max-height: 158px; }
  .rpp-group-facts > div + div { border: 0; padding-left: 0; }
  .rpp-decision-row { grid-template-columns: 108px minmax(0, 1fr); }
  .rpp-decision-row > span:last-child { grid-column: 2; }
}
.rpp-steps { display: grid; gap: 5px; }
.rpp-step {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) auto;
  gap: 6px 10px;
  align-items: center;
  padding: 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  color: var(--rpp-text);
  cursor: pointer;
}
.rpp-step:hover { background: var(--rpp-surface-raised); }
.rpp-step[aria-current="step"] { border-color: color-mix(in srgb, var(--rpp-accent) 48%, var(--rpp-line)); background: color-mix(in srgb, var(--rpp-surface) 92%, var(--rpp-accent) 8%); }
.rpp-step[aria-current="step"] .rpp-step-index { background: var(--rpp-accent); color: var(--rpp-accent-ink); }
.rpp-step .rpp-status { font-size: 12px; min-height: 22px; padding: 1px 6px; }
.rpp-step-index { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 999px; background: var(--rpp-surface-raised); color: var(--rpp-text-muted); font-weight: 500; }
.rpp-step-title { font-weight: 500; }
.rpp-step-description { grid-column: 2 / -1; color: var(--rpp-text-muted); font-size: 12px; }
.rpp-meter { display: flex; gap: 3px; width: 100%; margin-top: 12px; }
.rpp-meter span { height: 3px; flex: 1; border-radius: 2px; background: var(--rpp-line); }
.rpp-meter span[data-done="true"] { background: var(--rpp-accent); }
.rpp-split { display: grid; grid-template-columns: clamp(250px, 29%, 316px) minmax(0, 1fr); gap: 22px; align-items: start; }
.rpp-split > .rpp-sticky { padding: 8px; border-radius: 8px; border: 1px solid var(--rpp-line); background: var(--rpp-surface); }
.rpp-split .rpp-meter { margin: 0; }
.rpp-split .rpp-sticky > .rpp-note { padding: 0 6px 4px; }
.rpp-wizard { grid-template-columns: clamp(246px, 28%, 292px) minmax(0, 1fr); gap: 18px; }
.rpp-wizard > * { min-width: 0; }
.rpp-wizard-progress { padding: 8px 10px 3px; font-size: 13px; }
.rpp-wizard-progress .rpp-row-between span { color: var(--rpp-text-muted); font-size: 12px; }
.rpp-wizard .rpp-meter { margin-top: 10px; gap: 5px; }
.rpp-wizard .rpp-meter span { border-radius: 4px; height: 4px; }
.rpp-wizard .rpp-step { row-gap: 1px; padding: 8px; }
.rpp-wizard .rpp-step-index { grid-row: span 2; }
.rpp-wizard .rpp-step[aria-current="step"] .rpp-step-title { color: var(--rpp-accent); }
.rpp-wizard .rpp-step-description { font-size: 12px; }
.rpp-wizard-content {
  padding: clamp(15px, 2.3cqi, 26px); gap: 16px;
  background: linear-gradient(125deg, color-mix(in srgb, var(--rpp-accent) 5%, transparent), transparent 52%) var(--rpp-surface);
}
.rpp-wizard-content .rpp-section-head { margin-bottom: 18px; }
.rpp-wizard-content .rpp-section-title { font-size: 21px; line-height: 1.35; }
.rpp-wizard-content .rpp-section-description { margin: 6px 0 0; line-height: 1.65; }
.rpp-wizard-content .rpp-row { gap: 7px 10px; align-items: center; }
.rpp-wizard-content summary { cursor: pointer; font-size: 13px; color: var(--rpp-text-muted); }
.rpp-wizard-content summary:hover { color: var(--rpp-accent); }
.rpp-wizard-content summary:focus-visible { outline: 2px solid var(--rpp-focus); outline-offset: 3px; }
.rpp-wizard-content details[open] > summary { margin-bottom: 10px; }
.rpp-wizard-actions { border-top: 1px solid var(--rpp-line); padding-top: 16px; margin-top: 4px; gap: 8px; }
.rpp-wizard-actions .rpp-button { min-height: 38px; }
.rpp-wizard-actions .rpp-button-primary { padding-inline: 18px; }
.rpp-provider-row { display: flex; align-items: center; gap: 10px 16px; flex-wrap: wrap;
  padding: 13px 15px; border-radius: 7px; border: 1px solid var(--rpp-line); background: var(--rpp-surface-muted); }
.rpp-provider-row > div { min-width: 0; flex: 1 1 240px; }
.rpp-provider-row .rpp-note { margin-top: 4px; }
.rpp-model-refresh { gap: 0 8px; }
.rpp-model-refresh .rpp-button { font-size: 12px; padding: 4px 6px; min-height: 30px; }
.rpp-test-cost { flex: 1 1 168px; }
.rpp-model-feedback .rpp-note { display: block; margin-top: 5px; overflow-wrap: anywhere; }
.rpp-model-page > .rpp-section { margin-top: 10px; }
.rpp-model-page > .rpp-section:first-child { margin-top: 0; }
.rpp-model-summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
.rpp-model-summary > div { min-width: 0; }
.rpp-model-summary > div + div { border-inline-start: 1px solid var(--rpp-line); padding-inline-start: 14px; }
.rpp-model-list { margin-top: 12px; padding: 0 16px; }
.rpp-model-list .rpp-list-row { align-items: center; padding: 14px 0; }
.rpp-model-list .rpp-list-row:last-child { border-bottom: 0; }
.rpp-model-list .rpp-list-row-main { flex: 1 1 240px; }
.rpp-model-list .rpp-list-row-meta { font-size: 12px; margin-top: 4px; }
.rpp-search { display: flex; align-items: center; gap: 10px; min-width: 0; max-width: 100%; }
.rpp-search .rpp-glyph { color: var(--rpp-text-faint); }
.rpp-search .rpp-input { flex: 1; width: min(32ch, 100%); padding-block: 6px; min-height: 36px; }
.rpp-model-page .rpp-search { margin-top: 18px; }
.rpp-search .rpp-note { flex-shrink: 0; }
.rpp-root .rpp-search .rpp-input:focus-visible { background: var(--rpp-surface); }
.rpp-provider-row, .rpp-registration-choice, .rpp-split > .rpp-sticky { border-radius: 12px; }
.rpp-split > .rpp-sticky { box-shadow: var(--rpp-shadow); }
.rpp-wizard-content { background: var(--rpp-surface); }
.rpp-wizard-content .rpp-surface { box-shadow: none; }
.rpp-wizard .rpp-step { border-radius: 9px; }
.rpp-wizard .rpp-step[data-verified="true"]:not([aria-current="step"]) .rpp-step-index {
  color: var(--rpp-good); background: color-mix(in srgb, var(--rpp-good) 10%, transparent);
}
.rpp-wizard-actions { background: var(--rpp-surface); }
.rpp-wizard .rpp-step-description { color: var(--rpp-text-faint); }
.rpp-root [data-wizard-step] :is(button, input, select, textarea) { scroll-margin-block-end: 80px; }
@media (min-height: 680px) {
  @container roost (min-width: 701px) {
    .rpp-wizard-actions { position: sticky; bottom: -16px; z-index: 1; padding-block: 12px; }
    .rpp-wizard-actions::after { position: absolute; content: ""; inset: 100% 0 -20px; background: var(--rpp-surface); pointer-events: none; }
  }
}
.rpp-wizard-summary { display: grid; }
.rpp-wizard-summary button {
  display: grid; grid-template-columns: 1fr auto auto; gap: 8px; align-items: center; text-align: left;
  border: 0; border-bottom: 1px solid var(--rpp-line); padding: 11px 6px; color: var(--rpp-text); background: transparent; cursor: pointer;
}
.rpp-wizard-summary button:hover { background: var(--rpp-surface-raised); }
.rpp-wizard-summary .rpp-glyph { color: var(--rpp-text-muted); }
.rpp-sticky { position: sticky; top: 0; }
.rpp-frame { width: 100%; min-height: 360px; border: 1px solid var(--rpp-line); border-radius: 6px; background: var(--rpp-bg); }
.rpp-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
.rpp-footer-note { margin-top: 24px; padding-top: 12px; border-top: 1px solid var(--rpp-line); color: var(--rpp-text-faint); font-size: 11px; }
.rpp-pre { margin: 0; padding: 12px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; border: 1px solid var(--rpp-line); border-radius: 5px; background: var(--rpp-bg); color: var(--rpp-text); font: 11px/1.65 Consolas, "Cascadia Mono", monospace; }
.rpp-registration-options { margin: 0; padding: 0; border: 0; }
.rpp-registration-options legend { padding: 0; margin-bottom: 8px; color: var(--rpp-text-muted); font-size: 13px; }
.rpp-registration-choice {
  display: flex; gap: 12px; align-items: center; padding: 14px 16px;
  border: 1px solid var(--rpp-line); border-radius: 8px; background: var(--rpp-surface); cursor: pointer;
}
.rpp-registration-choice:has(input:checked) {
  border-color: var(--rpp-accent); background: color-mix(in srgb, var(--rpp-accent) 7%, var(--rpp-surface));
}
.rpp-registration-choice:hover:has(input:enabled) { border-color: var(--rpp-accent); }
.rpp-registration-choice:has(input:disabled) { cursor: default; }
.rpp-registration-choice input { margin: 0; width: 16px; height: 16px; flex: none; }
.rpp-registration-choice .rpp-note { display: block; margin-top: 3px; }
.rpp-registration-copy { max-width: 54em; font-size: 14px; line-height: 1.7; color: var(--rpp-text-muted); }
.rpp-registration-scan { display: flex; align-items: center; flex-wrap: wrap; gap: 16px 24px; }
.rpp-registration-scan > .rpp-stack { flex: 1 1 220px; min-width: 0; max-width: 30em; }
.rpp-qr { display: grid; place-items: center; width: min(234px, 100%); padding: 10px; border-radius: 6px; background: #fff; }
.rpp-qr svg { display: block; width: 100%; height: auto; }
.rpp-spinner { display: inline-block; width: 12px; height: 12px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 999px; animation: rpp-spin .8s linear infinite; }
@keyframes rpp-spin { to { transform: rotate(360deg); } }
.rpp-owner-options { border-top: 1px solid var(--rpp-line); padding-top: 12px; }
.rpp-owner-options > summary, .rpp-status-meta summary { cursor: pointer; color: var(--rpp-text-muted); }
.rpp-owner-options > summary:hover, .rpp-status-meta summary:hover { color: var(--rpp-accent); }
details.rpp-status-meta > span { display: block; padding-top: 4px; }
.rpp-owner-options[open] > summary { margin-bottom: 14px; }
.rpp-owner-reminder {
  background: color-mix(in srgb, var(--rpp-surface) 92%, var(--rpp-accent)); padding: 10px 16px;
  border: 1px solid color-mix(in srgb, var(--rpp-line), var(--rpp-accent) 35%);
  border-radius: 12px; margin-bottom: 16px;
}
.rpp-owner-reminder > div:first-child { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; }
.rpp-owner-reminder > div:first-child span { font-size: 13px; color: var(--rpp-text-muted); }
.rpp-dashboard-layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(290px, 31%); gap: 24px; }
.rpp-dashboard-layout > * { min-width: 0; }
.rpp-home .rpp-surface { border-radius: 13px; }
.rpp-home .rpp-section-title { font-size: 17px; letter-spacing: .02em; }
.rpp-home .rpp-section-head { min-height: 34px; align-items: center; margin-bottom: 10px; }
.rpp-report-grid { display: grid; gap: 12px; grid-template-columns: repeat(6, minmax(0,1fr)); }
.rpp-report-grid > * { grid-column: span 3; }
.rpp-report-grid > :nth-child(-n+3) { grid-column: span 2; }
.rpp-report-grid .rpp-kv { grid-template-columns: fit-content(38%) minmax(0,1fr); gap: 7px 10px; font-size: 13px; }
.rpp-report-grid .rpp-kv dd { text-align: end; }
.rpp-report-grid .rpp-card-end { border-top: 1px solid var(--rpp-line); padding-top: 7px; margin-top: 16px; }
.rpp-report-grid .rpp-report-card { padding: 16px 16px 9px; }
.rpp-report-grid .rpp-card-body { margin-top: 16px; }
.rpp-report-grid .rpp-status-meta { flex-basis: 74px; font-size: 12px; }
.rpp-report-grid .rpp-status-meta[open] { flex-basis: 100%; }
.rpp-report-grid .rpp-card-title .rpp-glyph, .rpp-chat-glyph, .rpp-shortcuts button > .rpp-glyph:first-child {
  flex-shrink: 0; display: inline-grid; place-items: center; border-radius: 9px;
  width: 32px; height: 32px; padding: 7px;
  color: var(--rpp-accent); background: color-mix(in srgb, var(--rpp-accent) 10%, transparent);
}
.rpp-home .rpp-list-row-main { flex: 1; min-width: 0; }
.rpp-home .rpp-list-row-title { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.rpp-home .rpp-list-row > .rpp-glyph { flex: none; color: var(--rpp-text-faint); }
.rpp-home .rpp-list-row:first-child, .rpp-shortcuts button:first-child { border-radius: 12px 12px 0 0; }
.rpp-home .rpp-list-row:last-child, .rpp-shortcuts button:last-child { border-radius: 0 0 12px 12px; }
.rpp-report-grid .rpp-button { background: transparent; color: var(--rpp-accent); padding: 4px; border-color: transparent; min-height: 32px; }
.rpp-report-grid .rpp-button:hover:not(:disabled) { border-color: transparent; background: color-mix(in srgb, var(--rpp-accent) 9%, transparent); }
.rpp-home .rpp-section-copy { display: flex; align-items: baseline; gap: 4px 14px; flex-wrap: wrap; }
.rpp-home .rpp-section-description { font-size: 12px; margin: 0; }
.rpp-home .rpp-list-row, .rpp-shortcuts button {
  background: none; border: 0; text-align: start; color: var(--rpp-text); width: 100%;
  display: flex; gap: 12px; cursor: pointer; padding: 12px 14px; align-items: center;
}
.rpp-home .rpp-list-row + .rpp-list-row, .rpp-shortcuts button + button { border-top: 1px solid var(--rpp-line); }
.rpp-home .rpp-list-row:hover, .rpp-shortcuts button:hover { background: var(--rpp-surface-raised); }
.rpp-home .rpp-list-row-meta { color: var(--rpp-text-muted); font-size: 12px; }
.rpp-shortcuts button > span { flex: 1; }
.rpp-shortcuts button > .rpp-glyph { color: var(--rpp-text-muted); }
.rpp-shortcuts button:hover > .rpp-glyph { color: var(--rpp-accent); }
.rpp-shortcuts .rpp-note { display: block; margin-top: 2px; }
.rpp-bottom { display: flex; flex-direction: column; gap: 20px; }
@container roost (max-width: 1140px) {
  .rpp-dashboard-layout { grid-template-columns: minmax(0,1fr); gap: 16px; }
  .rpp-bottom { display: grid; grid-template-columns: 1.3fr 1fr; }
}
.rpp-bottom > .rpp-section { margin: 0; min-width: 0; }
.rpp-bottom .rpp-section-head { min-height: 34px; align-items: center; }
.rpp-home .rpp-empty { display: grid; justify-items: center; align-content: center; gap: 8px; padding: 28px 12px; }
.rpp-home .rpp-empty > .rpp-glyph { color: var(--rpp-text-faint); }
.rpp-step:disabled { cursor: wait; }
.rpp-header:has(+ .rpp-main [data-roost-native-frame]) { padding-block: 10px; flex-wrap: wrap; }
.rpp-header:has(+ .rpp-main [data-roost-native-frame]) > .rpp-header-copy { flex: 1 0 max-content; }
.rpp-header:has(+ .rpp-main [data-roost-native-frame]) > .rpp-actions { max-width: 100%; gap: 6px; }
.rpp-main:has([data-roost-native-frame]) { padding: 0; scrollbar-gutter: auto; }
.rpp-content:has(> [data-roost-native-frame]) { height: 100%; width: 100%; }
.rpp-content > [data-roost-native-frame] { position: relative; height: 100%; min-height: 350px; min-width: 0; background: var(--rpp-surface); }
.rpp-mcp-secret { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) auto; align-items: center; gap: 8px; }
@container roost (max-width: 520px) {
  .rpp-mcp-secret { grid-template-columns: minmax(0, 1fr) auto; }
  .rpp-mcp-secret > input[type=password] { grid-row: 2; grid-column: 1 / -1; }
}
.rpp-plugin-tools { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.rpp-plugin-tools + .rpp-plugin-tools { border-inline-start: 1px solid var(--rpp-line); padding-inline-start: 10px; }
.rpp-session-frame .roost-root { min-height: min(380px, 55vh); }
.rpp-content > .rpp-settings-quick { margin-top: 18px; }
.rpp-settings-quick > .rpp-login-item, .rpp-settings-quick > .rpp-memory-link { margin-block: 0; }
.rpp-settings-quick { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 14px; align-items: start; }
.rpp-settings-quick > :is(.rpp-memory-link, :only-child) { grid-column: 1 / -1; }
.rpp-settings-quick > .rpp-memory-link { grid-row: 1; }
.rpp-settings-quick > .rpp-surface:last-child:nth-child(even) { grid-column: 1 / -1; }
.rpp-settings-lookup { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; margin-bottom: 16px; }
.rpp-settings-searchbar { display: flex; align-items: center; gap: 12px; }
.rpp-settings-searchbar .rpp-search { flex: 1; position: relative; }
.rpp-settings-searchbar .rpp-glyph { color: var(--rpp-accent); }
.rpp-settings-searchbar .rpp-search > .rpp-glyph { position: absolute; left: 15px; pointer-events: none; }
.rpp-settings-searchbar .rpp-input {
  min-height: 44px; padding-inline: 43px 14px; border-radius: 11px;
  border-color: color-mix(in srgb, var(--rpp-accent) 45%, var(--rpp-line));
  background: var(--rpp-surface); box-shadow: var(--rpp-shadow); font-size: 15px;
}
.rpp-settings-searchbar .rpp-input:focus { border-color: var(--rpp-accent); }
.rpp-settings-searchbar .rpp-input:placeholder-shown { padding-right: 84px; }
.rpp-settings-searchbar .rpp-note:empty { position: absolute; }
.rpp-settings-searchbar kbd {
  position: absolute; right: 12px; pointer-events: none; border-radius: 5px; border: 1px solid var(--rpp-line);
  padding: 1px 7px; background: var(--rpp-surface-muted); color: var(--rpp-text-muted); font: 12px/1.6 "Segoe UI", sans-serif;
}
.rpp-settings-lookup .rpp-row { gap: 7px; }
.rpp-settings-lookup .rpp-button { min-height: 34px; }
.rpp-settings-lookup .rpp-card { box-shadow: none; }
.rpp-settings-searchbar > .rpp-button { min-height: 44px; flex: none; border-radius: 11px; }
@container roost (max-width: 640px) {
  .rpp-settings-searchbar kbd { display: none; }
  .rpp-settings-searchbar .rpp-input:placeholder-shown { padding-right: 12px; }
}
@container roost (max-width: 480px) {
  .rpp-settings-searchbar { flex-direction: column; align-items: stretch; gap: 6px; }
  .rpp-settings-searchbar > .rpp-button { align-self: flex-start; min-height: 34px; }
}
.rpp-catalog .rpp-card { position: relative; }
.rpp-catalog .rpp-card:hover { border-color: var(--rpp-accent); }
.rpp-catalog .rpp-card > .rpp-button::after { content: ""; position: absolute; inset: 0; border-radius: 13px; }
.rpp-catalog .rpp-card:has(:focus-visible) { outline: 2px solid var(--rpp-focus); outline-offset: 3px; }
.rpp-catalog { grid-template-columns: repeat(auto-fit, minmax(min(216px, 100%), 1fr)); }
.rpp-catalog .rpp-card { display: flex; flex-direction: column; gap: 10px; }
.rpp-catalog .rpp-card > .rpp-button { align-self: start; margin-top: auto; color: var(--rpp-accent); }
button[aria-current="page"]:has(.rpp-glyph) {
  color: var(--rpp-accent); box-shadow: inset 3px 0 var(--rpp-accent);
  background-color: color-mix(in srgb, var(--rpp-accent) 7%, transparent);
}
button.roost-footer-status-link {
  display: grid; min-width: 0; max-width: 100%; width: 100%; gap: 2px 8px;
  grid-template-columns: 7px minmax(0,1fr); align-items: center; justify-items: start;
  text-align: left; border-radius: 6px; padding: 5px 9px; color: inherit; cursor: pointer;
}
button.roost-footer-status-link::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--rpp-text-faint); }
button.roost-footer-status-link[data-tone="ready"]::before { background: var(--rpp-good); }
button.roost-footer-status-link[data-tone="attention"]::before { background: var(--rpp-warn); }
button.roost-footer-status-link[data-tone="error"]::before { background: var(--rpp-danger); }
button.roost-footer-status-link [data-part] { display: block; max-width: 100%; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button.roost-footer-status-link [data-part="meta"] { grid-column: 2; color: var(--rpp-text-faint); }
button.roost-footer-status-link:hover { background: var(--rpp-surface-raised); }
button.roost-footer-status-link:focus-visible { outline: 2px solid var(--rpp-focus); outline-offset: -2px; }
button.roost-footer-status-link[data-wide="false"] { display: flex; justify-content: center; padding: 9px 0; }
button.roost-footer-status-link[data-wide="false"] [data-part] { display: none; }
html[data-ds-theme-source="light"] :is(.rpp-root, .roost-footer-status-link, button[aria-current="page"]:has(.rpp-glyph)),
html[data-theme="light"] :is(.rpp-root, .roost-footer-status-link, button[aria-current="page"]:has(.rpp-glyph)) {
  ${LIGHT_THEME}
}
@media (prefers-color-scheme: light) {
  html:not([data-ds-theme-source="dark"]):not([data-ds-dark-theme="true"]):not([data-theme="dark"]) :is(.rpp-root, .roost-footer-status-link, button[aria-current="page"]:has(.rpp-glyph)) {
    ${LIGHT_THEME}
  }
}
@media (max-width: 900px) {
  .rpp-header { flex-wrap: wrap; }
}
@container roost (max-width: 900px) {
  .rpp-horizon { display: none; }
  .rpp-model-summary { grid-template-columns: repeat(2, minmax(0,1fr)); }
  .rpp-model-summary > div:nth-child(odd) { padding: 0; border: 0; }
  .rpp-report-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpp-report-grid > *, .rpp-report-grid > :nth-child(-n+3) { grid-column: auto; }
  .rpp-report-grid > :last-child { grid-column: 1 / -1; }
  .rpp-grid-3:not(.rpp-catalog) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpp-split { grid-template-columns: minmax(0, 1fr); gap: 18px; }
  .rpp-persona-picker .rpp-content-options { display: grid; grid-auto-rows: max-content; grid-template-columns: repeat(2, minmax(0,1fr)); max-height: 136px; }
  .rpp-sticky { position: static; }
  .rpp-steps { grid-template-columns: repeat(3, minmax(0,1fr)); }
  .rpp-step { grid-template-columns: 26px minmax(0,1fr); padding: 6px; gap: 4px 8px; }
  .rpp-step-index { width: 24px; height: 24px; }
  .rpp-step .rpp-status { grid-column: 2; justify-self: start; }
  .rpp-step-description { display: none; }
}
@container roost (max-width: 700px) {
  .rpp-header { flex-wrap: wrap; gap: 10px; padding-block: 14px; }
  .rpp-header-mark { margin: 0; }
  .rpp-header-mark .rpp-glyph { width: 36px; height: 36px; padding: 8px; }
  .rpp-settings-quick { grid-template-columns: minmax(0,1fr); }
  .rpp-section-head:has(.rpp-actions) > .rpp-section-copy { flex-basis: 200px; }
  .rpp-plugin-tools + .rpp-plugin-tools { border: 0; padding: 0; }
  .rpp-header > .rpp-actions { flex: 1 0 100%; max-width: 100%; justify-content: flex-start; }
  .rpp-shell:has(.rpp-permissions) > .rpp-header > .rpp-actions { flex: 0 1 auto; }
  .rpp-section-head > .rpp-actions { justify-content: flex-start; }
  .rpp-main { padding-block: 14px 24px; }
  .rpp-grid, .rpp-grid-3:not(.rpp-catalog), .rpp-bottom { grid-template-columns: minmax(0, 1fr); }
  .rpp-card { padding: 13px; }
}
@container roost (max-width: 580px) {
  .rpp-root .rpp-tab { flex: 1 1 auto; padding-inline: 8px; }
  .rpp-search { width: 100%; }
  .rpp-model-list { padding: 0 12px; }
  .rpp-model-row-actions { width: 100%; }
  .rpp-header:has(+ .rpp-main [data-roost-native-frame]) > .rpp-header-copy { flex: 1; }
  .rpp-header:has(+ .rpp-main [data-roost-native-frame]) > .rpp-actions { flex-basis: 100%; }
  .rpp-registration-scan { justify-content: center; }
  .rpp-registration-choice { padding: 10px 12px; }
  .rpp-registration:has(.rpp-qr) .rpp-registration-options .rpp-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .rpp-registration:has(.rpp-qr) .rpp-registration-choice { gap: 8px; padding: 9px; }
  .rpp-registration:has(.rpp-qr) .rpp-registration-choice .rpp-note { display: none; }
  .rpp-persona-picker .rpp-content-options { grid-template-columns: minmax(0,1fr); }
  .rpp-report-grid { grid-template-columns: minmax(0, 1fr); }
  .rpp-report-grid .rpp-report-card { padding: 12px 14px 6px; }
  .rpp-report-grid .rpp-card-body { margin-top: 10px; }
  .rpp-report-grid .rpp-card-end { margin-top: 10px; padding-top: 4px; }
  .rpp-home .rpp-section-head > .rpp-actions { width: auto; }
  .rpp-steps { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpp-section-head > .rpp-actions { width: 100%; }
  .rpp-shell { overflow: auto; }
  .rpp-main { overflow: visible; flex: none; }
  .rpp-content:has(> [data-roost-native-frame]) { height: 70vh; }
}
@container roost (max-width: 380px) {
  .rpp-header-mark { display: none; }
  .rpp-model-summary { grid-template-columns: minmax(0, 1fr); }
  .rpp-model-summary > div + div { padding: 0; border: 0; }
  .rpp-kv { grid-template-columns: minmax(0, 1fr); }
  .rpp-steps { grid-template-columns: minmax(0, 1fr); }
  .rpp-step { grid-template-columns: 26px minmax(0, 1fr) auto; }
  .rpp-step .rpp-status { grid-column: 3; }
}
@container roost (max-width: 900px) {
  .rpp-wizard { grid-template-columns: minmax(0,1fr); gap: 12px; }
  .rpp-wizard > .rpp-sticky { gap: 6px; padding: 8px; }
  .rpp-wizard-progress { display: flex; align-items: center; gap: 10px; padding: 0 5px; }
  .rpp-wizard-progress strong { display: none; }
  .rpp-wizard-progress .rpp-row-between { flex: none; }
  .rpp-wizard .rpp-meter { margin-top: 0; }
  .rpp-wizard .rpp-steps { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 3px; }
  .rpp-wizard .rpp-step { grid-template-columns: 22px minmax(0,1fr) auto; gap: 5px; padding: 6px; }
  .rpp-wizard .rpp-step-index { grid-row: 1; width: 22px; height: 22px; font-size: 12px; }
  .rpp-wizard .rpp-step-title { font-size: 13px; }
  .rpp-wizard .rpp-step .rpp-status { grid-column: 3; padding: 0; min-height: 0; background: transparent; }
  .rpp-wizard .rpp-step .rpp-status > span:last-child { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0,0,0,0); }
}
@container roost (max-width: 580px) {
  .rpp-header:has(+ .rpp-main .rpp-wizard) { flex-wrap: nowrap; }
  .rpp-header:has(+ .rpp-main .rpp-wizard) .rpp-description { display: none; }
  .rpp-header:has(+ .rpp-main .rpp-wizard) > .rpp-actions { flex: none; width: auto; }
  .rpp-wizard .rpp-step { padding: 5px 2px; gap: 4px; grid-template-columns: 19px minmax(0,1fr); }
  .rpp-wizard .rpp-step-index { width: 19px; height: 19px; }
  .rpp-wizard .rpp-step-title { font-size: 12px; }
  .rpp-wizard .rpp-step .rpp-status { grid-column: 3; }
  .rpp-wizard-content { padding: 13px; gap: 10px; }
  .rpp-wizard-content .rpp-section-head { margin-bottom: 12px; }
  .rpp-wizard-content .rpp-section-title { font-size: 18px; }
  .rpp-wizard-actions { padding-top: 12px; }
  .rpp-wizard-actions .rpp-button { padding-inline: 8px; }
  .rpp-wizard-actions .rpp-actions { gap: 4px; }
  .rpp-provider-row { padding: 10px; }
}
@container roost (max-width: 480px) {
  .rpp-wizard .rpp-steps { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpp-wizard .rpp-step { min-height: 36px; grid-template-columns: 19px minmax(0,1fr) 8px; }
  .rpp-login-item { flex-wrap: wrap; }
}
@media (max-height: 640px) {
  .rpp-sticky { position: static; }
  .rpp-header { padding-block: 12px; }
}
@media (forced-colors: active) {
  .rpp-horizon { display: none; }
  .rpp-step[aria-current], .rpp-tab[aria-selected="true"], button[aria-current="page"]:has(.rpp-glyph) { outline: 2px solid Highlight; outline-offset: -2px; }
  .rpp-status { border-color: currentColor; }
}
@media (prefers-reduced-motion: reduce) {
  .rpp-spinner { animation: none; }
  .rpp-root :is(.rpp-tab, .rpp-button, .rpp-step, .rpp-registration-choice, .rpp-shortcuts button, button.rpp-list-row) { transition: none; }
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
    icon,
    description,
    dashboard = false,
    actions = null,
    children,
    footer = null,
  }) {
    useStyles()
    return h('div', { className: dashboard ? 'rpp-root rpp-home' : 'rpp-root', 'data-roost-product': 'true' },
      h('div', { className: 'rpp-shell' },
        h('header', { className: 'rpp-header' },
          dashboard ? horizon(h) : null,
          icon ? h('div', { className: 'rpp-header-mark', 'aria-hidden': true }, glyph(h, icon, 22)) : null,
          h('div', { className: 'rpp-header-copy' },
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
      'aria-label': title ? `${labels[tone]}：${title}` : undefined,
    },
      h('span', { className: 'rpp-status-mark', 'aria-hidden': 'true' }),
      h('span', null, children || labels[tone]))
  }

  function StatusCard({ title, icon, status, children, source, checkedAt, action = null, compact = false }) {
    const tone = status?.tone || 'unknown'
    const label = status?.label || '暂未读取'
    return h('article', { className: 'rpp-surface rpp-card rpp-report-card' },
      h('div', { className: 'rpp-card-title' },
        h('strong', null, icon ? glyph(h, icon, 18) : null, title),
        h(Status, { tone, title: label }, label)),
      h('div', { className: 'rpp-card-body' }, children),
      source || checkedAt || action
        ? h('div', { className: 'rpp-card-end' },
            source || checkedAt
              ? h(compact ? 'details' : 'div', { className: 'rpp-status-meta' },
                  compact ? h('summary', null, '检查详情') : null,
                  source ? h('span', null, `来源：${source}`) : null,
                  source && checkedAt ? ' ' : null,
                  checkedAt ? h('span', null, `检查：${formatterDate(checkedAt)}`) : null)
              : null,
            action)
        : null)
  }

  function Button({
    children,
    icon,
    trailingIcon,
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
      busy ? h('span', { className: 'rpp-spinner', 'aria-hidden': 'true' }) : icon ? glyph(h, icon) : null,
      children,
      trailingIcon ? glyph(h, trailingIcon) : null)
  }

  function Field({ label, hint = '', children }) {
    return h('label', { className: 'rpp-label' },
      h('span', null, label),
      children,
      hint ? h('span', { className: 'rpp-note' }, hint) : null)
  }

  function Search({ label, placeholder, value, onChange, count, inputRef, shortcut }) {
    return h('div', { className: 'rpp-search' },
      glyph(h, 'search', 18),
      h('input', {
        type: 'search', className: 'rpp-input', 'aria-label': label, placeholder,
        ref: inputRef, 'aria-keyshortcuts': shortcut,
        value, autoComplete: 'off', maxLength: 120,
        onChange: event => onChange(event.target.value),
        onKeyDown: event => {
          if (event.key !== 'Escape' || event.nativeEvent?.isComposing || !value) return
          event.preventDefault()
          event.stopPropagation()
          onChange('')
        },
      }),
      shortcut && !value && h('kbd', { 'aria-hidden': true }, 'Ctrl + K'),
      h('span', { className: 'rpp-note', role: 'status' }, value.trim() ? count + ' 项匹配' : ''))
  }

  function Notice({ tone = 'info', title = '', children }) {
    return h('div', { className: `rpp-notice rpp-notice-${tone}`, role: tone === 'bad' ? 'alert' : 'status' },
      title ? h('strong', { style: { display: 'block', color: 'var(--rpp-text)', marginBottom: 3 } }, title) : null,
      children)
  }

  function Tabs({ items, value, onChange, label = '页内导航' }) {
    const selected = items.find(item => item.id === value && !item.disabled) || items.find(item => !item.disabled)
    // Move focus without navigating away from a draft. Enter and Space use the
    // native button action, preserving dirty-form checks in the caller.
    function onKeyDown(event) {
      if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      const tabs = [...event.currentTarget.querySelectorAll('[role=tab]:not(:disabled)')]
      const current = tabs.indexOf(event.target)
      if (current < 0) return
      event.preventDefault()
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
        : (current + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length
      tabs[next].focus()
    }
    return h('div', { className: 'rpp-tabs', role: 'tablist', 'aria-label': label, onKeyDown },
      items.map((item) => h('button', {
        key: item.id,
        type: 'button',
        role: 'tab',
        tabIndex: item === selected ? 0 : -1,
        className: 'rpp-tab',
        'data-testid': `roost-tab-${item.id}`,
        disabled: item.disabled === true,
        'aria-selected': item.id === value ? 'true' : 'false',
        onClick: () => onChange(item.id),
      }, item.label)))
  }

  // Defer loading large editors, then keep drafts mounted when collapsed.
  function AdvancedSettings({ title, description, className = '', expanded = false, children }) {
    const [loaded, setLoaded] = React.useState(expanded)
    return h('details', {
      className: ('rpp-surface rpp-advanced ' + className).trim(),
      open: expanded || undefined,
      onToggle: (event) => { if (event.currentTarget.open) setLoaded(true) },
    },
      h('summary', null, glyph(h, 'settings', 18),
        h('span', null, h('strong', null, title),
          description ? h('span', { className: 'rpp-note' }, description) : null),
        glyph(h, 'next', 16)),
      loaded ? children : null)
  }

  function Empty({ title = '暂无可显示的数据', icon, children = null }) {
    return h('div', { className: 'rpp-empty' },
      icon ? glyph(h, icon, 26) : null,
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

  function StepList({ steps, current, onSelect, disabled = false }) {
    return h('nav', { className: 'rpp-steps', 'aria-label': '配置步骤' },
      steps.map((step, index) => h('button', {
        key: step.id,
        type: 'button',
        className: 'rpp-step',
        'data-testid': `roost-step-${step.id}`,
        'data-verified': step.verified ? 'true' : undefined,
        disabled,
        title: [step.summary, step.status].filter(Boolean).join(' · '),
        'aria-current': index === current ? 'step' : undefined,
        onClick: () => onSelect(index),
      },
        h('span', { className: 'rpp-step-index' }, String(index + 1)),
        h('span', { className: 'rpp-step-title' }, step.label),
        h(Status, { tone: step.tone || 'unknown' }, step.status || '未检查'),
        h('span', { className: 'rpp-step-description' }, step.summary || ''))))
  }

  function Meter({ current, total }) {
    return h('div', { className: 'rpp-meter', role: 'progressbar', 'aria-label': '向导进度',
      'aria-valuemin': 1, 'aria-valuenow': current + 1, 'aria-valuemax': total },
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
    Search,
    Notice,
    Tabs,
    AdvancedSettings,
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

