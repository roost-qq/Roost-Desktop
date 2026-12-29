export const BACKGROUND_CSS = `
/* Keep the title bar, input fields, modal surfaces and drawer opaque. */
[data-roost-tint] :is(.rpp-root, .roost-footer-status-link) {
  --rpp-accent: var(--roost-tint) !important;
  --rpp-focus: var(--roost-tint) !important;
}
[data-roost-type] :is(.rpp-root, [data-product-sidebar], [data-conversation-content]),
[data-roost-type] .rpp-root :is(.rpp-button, .rpp-tab, .rpp-list-row, .rpp-bg-card),
[data-roost-type] [data-conversation-content] :is(p, li) {
  font-family: var(--roost-font);
  font-size: var(--roost-size);
}
[data-roost-wallpaper] { isolation: isolate; }
.rpp-wallpaper-layer {
  position: absolute; inset: var(--dsh-windows-titlebar-height, 0px) 0 0; z-index: -1;
  pointer-events: none; overflow: hidden; opacity: 0; background: var(--dsw-alias-bg-base);
}
.rpp-wallpaper-layer.is-loaded { opacity: 1; }
.rpp-wallpaper-layer > :is(img, video) { width: 100%; height: 100%; display: block; }
.rpp-wallpaper-layer::after { content: ''; position: absolute; inset: 0; background: rgb(0 0 0 / var(--roost-shade)); }
/* Cordis wraps the sidebar in a plugin slot before the center column. */
[data-roost-wallpaper] > :has([data-product-sidebar]) + div { background: transparent !important; }
[data-roost-wallpaper] [data-slot="main.conversation"] > [data-phase],
[data-roost-wallpaper] .rpp-session-frame :is(.roost-root, .roost-scroll-body) { background-color: transparent; }
[data-roost-wallpaper] [data-conversation-content] {
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 26%, transparent);
}
[data-roost-wallpaper] .rpp-root[data-roost-product] { background: color-mix(in srgb, var(--rpp-bg) 21%, transparent); }
[data-roost-glass] [data-roost-wallpaper]:not([data-sidebar-drawer]) > :has([data-product-sidebar]) {
  background: color-mix(in srgb, var(--dsw-specific-sidebar-fill) var(--roost-surface), transparent);
  backdrop-filter: blur(var(--roost-frost));
}
[data-roost-glass] [data-roost-wallpaper]:not([data-sidebar-drawer]) [data-product-sidebar] { background: transparent; }
[data-roost-glass] [data-roost-wallpaper] .rpp-root :is(.rpp-surface, .rpp-header, .rpp-tabs) {
  background: color-mix(in srgb, var(--rpp-surface) var(--roost-surface), transparent);
  border-color: color-mix(in srgb, white var(--roost-border), var(--rpp-line));
  backdrop-filter: blur(var(--roost-frost));
}
[data-roost-wallpaper] .rpp-root .rpp-section-head,
[data-roost-wallpaper] .rpp-appearance > .rpp-row-between {
  padding: 6px 12px; border-radius: 10px; background: color-mix(in srgb, var(--rpp-surface) 90%, transparent);
}
.rpp-appearance .rpp-bg-more { margin: 0 0 16px; padding: 12px 18px; }
.rpp-bg-more summary { cursor: pointer; color: var(--rpp-text-muted); font-size: 13px; }
.rpp-bg-more[open] summary { margin-bottom: 12px; }
.rpp-root .rpp-bg-card { padding: 16px 20px 12px; margin: 0 0 12px; font-size: 13px; }
.rpp-bg-heading, .rpp-bg-row, .rpp-bg-select, .rpp-bg-modes, .rpp-bg-color {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
}
.rpp-bg-heading, .rpp-bg-split, .rpp-bg-select { justify-content: space-between; }
.rpp-bg-heading { margin-bottom: 18px; }
.rpp-bg-card :where(button:not(.rpp-button)) {
  cursor: pointer; background: transparent; color: var(--rpp-text-muted); border: 0; border-radius: 7px; padding: 5px 7px;
}
.rpp-bg-card button:disabled { cursor: wait; opacity: .6; }
.rpp-bg-card .rpp-bg-heading > .rpp-bg-row, .rpp-bg-card [role="status"] { font-size: 12px; gap: 2px; }
.rpp-bg-card .rpp-bg-heading > .rpp-bg-row button:hover,
.rpp-bg-card .rpp-bg-modes button:hover { color: var(--rpp-accent); background: var(--rpp-surface-raised); }
.rpp-bg-modes { padding: 3px; gap: 2px; border-radius: 10px; background: var(--rpp-surface-raised); }
.rpp-bg-card .rpp-bg-modes button { padding: 6px 11px; }
.rpp-bg-card .rpp-bg-modes button[aria-pressed="true"] {
  background: var(--rpp-surface); color: var(--rpp-accent); font-weight: 600; box-shadow: var(--rpp-shadow);
}
.rpp-bg-grid { display: grid; grid-template-columns: minmax(0, 37%) minmax(0, 1fr); gap: clamp(16px, 2.5cqi, 36px); }
.rpp-bg-preview { position: relative; isolation: isolate; min-height: 214px; overflow: hidden; background: #172b2f; border-radius: 13px; }
.rpp-bg-preview > :is(img,video), .rpp-bg-landscape { position: absolute; inset: 0; width: 100%; height: 100%; }
.rpp-bg-landscape {
  background: radial-gradient(ellipse 84% 48% at 94% 109%, #103c3c 99%, transparent 100%),
    radial-gradient(ellipse 90% 60% at 4% 112%, #236258 99%, transparent 100%),
    radial-gradient(ellipse 94% 60% at 89% 104%, #60a490 99%, transparent 100%),
    radial-gradient(ellipse 66% 50% at 16% 91%, #97c5aa 99%, transparent 100%),
    radial-gradient(circle at 65% 31%, #fff4cf 0 10%, transparent 10.5%),
    linear-gradient(170deg,#70b7bc,#f6dfb0 58%);
}
.rpp-bg-badge, .rpp-bg-card .rpp-bg-caption button {
  font-size: 12px; color: white; background: rgb(11 30 35 / 59%); border-radius: 8px; padding: 4px 9px;
  border: 1px solid rgb(255 255 255 / 23%); backdrop-filter: blur(9px);
}
.rpp-bg-badge { position: absolute; top: 12px; left: 12px; }
.rpp-bg-caption { position: absolute; inset: auto 0 0; color: white; padding: 54px 16px 16px;
  background: linear-gradient(transparent, rgb(9 24 32 / 86%)); }
.rpp-bg-caption strong { display: block; text-overflow: ellipsis; overflow: hidden; white-space: nowrap; font-size: 15px; }
.rpp-bg-caption .rpp-bg-row { margin-top: 9px; gap: 6px; }
.rpp-bg-card .rpp-bg-caption button:hover { background: rgb(0 0 0 / 75%); }
.rpp-bg-controls { display: grid; grid-template-columns: minmax(0,1fr); align-content: center; gap: 11px; }
.rpp-bg-controls svg { flex: none; }
.rpp-bg-card .rpp-bg-hint, .rpp-bg-foot, .rpp-bg-collection small {
  color: var(--rpp-text-muted); font-size: 12px; line-height: 1.6; font-weight: 400; margin: 0;
}
.rpp-bg-controls .rpp-bg-hint + .rpp-bg-hint { margin-top: -8px; }
.rpp-bg-foot { margin-top: 12px; text-align: end; }
.rpp-bg-card .rpp-bg-error, .rpp-bg-card .rpp-bg-confirm, .rpp-bg-card [role="status"] {
  padding: 8px 12px; background: var(--rpp-surface-raised); margin: 0 0 12px; border-radius: 10px;
}
.rpp-bg-card .rpp-bg-error, .rpp-bg-confirm button:last-child { color: var(--rpp-danger); }
.rpp-bg-rule { height: 1px; background: var(--rpp-line); margin: 2px 0; }
.rpp-bg-select select { padding: 4px 8px; border-radius: 8px; color: var(--rpp-text);
  border: 1px solid var(--rpp-line-strong); background: var(--rpp-surface); }
.rpp-bg-slider { display: flex; gap: 12px; align-items: center; min-width: 0; }
.rpp-bg-slider span { min-width: 6em; }
.rpp-bg-slider input { width: 0; flex: 1; padding: 0; cursor: pointer; }
.rpp-bg-slider:has(input:disabled) { opacity: .52; }
.rpp-bg-slider output { color: var(--rpp-text-muted); min-width: 44px; text-align: right; }
.rpp-bg-collection { border-top: 1px solid var(--rpp-line); margin-top: 18px; padding-top: 14px; }
.rpp-bg-collection small { margin-left: 10px; }
.rpp-bg-strip { display: grid; grid-template-columns: repeat(auto-fill,minmax(106px,1fr)); gap: 10px;
  padding: 4px; margin-top: 6px; max-height: 200px; overflow-y: auto; scrollbar-width: thin; }
.rpp-bg-tile { position: relative; min-width: 0; }
.rpp-bg-tile button:first-child { position: relative; display: block; width: 100%; height: 80px; overflow: hidden;
  background: linear-gradient(145deg, #264d59, #5b817b); border-radius: 9px; padding: 0; color: white; }
.rpp-bg-tile button:first-child[aria-pressed="true"] { outline: 2px solid var(--rpp-accent); outline-offset: 2px; }
.rpp-bg-tile button:first-child img { width: 100%; height: 100%; object-fit: cover; }
.rpp-bg-tile svg { position: absolute; top: 22px; left: calc(50% - 9px); }
.rpp-bg-tile span { position: absolute; inset: auto 0 0; padding: 13px 8px 6px; font-size: 12px;
  background: linear-gradient(transparent, rgb(8 24 30 / 86%)); text-align: left; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.rpp-bg-card .rpp-bg-tile button:last-child { position: absolute; top: 4px; right: 4px; border-radius: 50%;
  width: 22px; height: 22px; background: rgb(10 21 32 / 57%); font: 16px/22px sans-serif; color: white; padding: 0; }
.rpp-bg-tile button:last-child:hover { background: var(--rpp-danger); }
.rpp-bg-tints button { width: 27px; height: 27px; padding: 0; border-radius: 50%; border: 3px solid transparent;
  background: var(--swatch) padding-box; }
.rpp-bg-tints button:is(:hover, [aria-pressed="true"]) { box-shadow: 0 0 0 1.5px var(--swatch); }
.rpp-bg-color { border-radius: 7px; border: 1px solid var(--rpp-line-strong); padding: 3px 8px; cursor: pointer; font-size: 12px; }
.rpp-bg-color input { width: 20px; height: 23px; background: transparent; padding: 0; border: none; cursor: pointer; }
.rpp-bg-controls [role="switch"] { position: relative; width: 36px; height: 21px; border-radius: 11px; padding: 0; background: var(--rpp-text-faint); }
.rpp-bg-controls [role="switch"]::after { content: ''; position: absolute; inset: 3px auto auto 3px; background: var(--rpp-surface); width: 15px; height: 15px; border-radius: 50%; }
.rpp-bg-controls [aria-checked="true"] { background: var(--rpp-accent); }
.rpp-bg-controls [aria-checked="true"]::after { left: 18px; }
.rpp-bg-sample { padding: 18px; background: var(--rpp-surface-muted); color: var(--rpp-text);
  font: var(--roost-size)/1.7 var(--roost-font); border-radius: 11px; }
.rpp-bg-sample span { display: block; color: var(--rpp-accent); }
@container roost (max-width: 810px) {
  .rpp-bg-grid { grid-template-columns: 1fr; gap: 16px; }
  .rpp-bg-preview { min-height: 156px; }
  .rpp-root .rpp-bg-card { padding: 12px 14px; }
}
@container roost (max-width: 490px) {
  .rpp-bg-card .rpp-bg-heading .rpp-bg-modes { font-size: 12px; }
  .rpp-bg-card .rpp-bg-modes button { padding: 6px 7px; }
  .rpp-bg-slider { gap: 6px; }
  .rpp-bg-slider span { min-width: auto; }
  .rpp-bg-foot { text-align: start; }
}
`
