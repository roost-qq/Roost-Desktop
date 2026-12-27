// The sidebar and dashboard share the same stroke geometry at 16–20 CSS pixels.
const paths = Object.freeze({
  home: 'M3 4h7v9H3z M14 4h7v5h-7z M3 17h7v3H3z M14 13h7v7h-7z',
  sessions: 'M8 18l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4z M8 9h8 M8 13h5',
  connections: 'M9 15l6-6 M13 6l1.4-1.4a4.25 4.25 0 1 1 6 6L17 14a4.25 4.25 0 0 1-6 0 M11 18l-1.4 1.4a4.25 4.25 0 1 1-6-6L7 10a4.25 4.25 0 0 1 6 0',
  models: 'M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5',
  plugins: 'M3 4h6a3 3 0 1 1 6 0h5v6a3 3 0 1 0 0 6v5h-5a3 3 0 1 0-6 0H3v-6a3 3 0 1 0 0-6z',
  'persona-memory': 'M4 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1 M15 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M20 9v5 M17.5 11.5h5',
  permissions: 'M12 2a20 20 0 0 0 8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5a20 20 0 0 0 8-3z M8.5 12l2.3 2.3L16 9',
  settings: 'M3 6h3m5 0h10 M3 12h10m5 0h3 M3 18h3m5 0h10 M11 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M18 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M11 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  diagnostics: 'M2 12h5l3-9 4 18 3-9h5',
  service: 'M5 3h14a2 2 0 0 1 2 2v5H3V5a2 2 0 0 1 2-2z M3 14h18v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M7 6.5h1 M7 17.5h1',
  account: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  refresh: 'M20 4v6h-6 M4 20v-6h6 M20 10a8.2 8.2 0 0 0-15-2 M4 14a8.2 8.2 0 0 0 15 2',
  arrow: 'M4 12h15 M13 6l6 6-6 6',
  next: 'M9 5l7 7-7 7',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z M10 5h4 M11 19h2',
  wizard: 'M4 6h3m4 0h9 M4 12h3m4 0h9 M4 18h3m4 0h4 M16 18l2 2 4-5',
  external: 'M13 4h7v7 M20 4 10 14 M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
  back: 'M20 12H5m7-7-7 7 7 7',
})

export function glyph(h, name, size = 16) {
  if (!Object.hasOwn(paths, name)) return null
  return h('svg', {
    'aria-hidden': true, focusable: false, width: size, height: size,
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeLinecap: 'round', strokeLinejoin: 'round', strokeWidth: 1.8,
    className: 'rpp-glyph', 'data-glyph': name,
  }, h('path', { d: paths[name] }))
}

// Quiet lakeside scene for the dashboard. Drawn in currentColor so the same
// artwork adapts to both themes, without external images or per-render IDs.
export function horizon(h) {
  return h('svg', {
    viewBox: '0 0 380 104', fill: 'currentColor', 'aria-hidden': true,
    preserveAspectRatio: 'xMidYMax meet', className: 'rpp-horizon', focusable: false,
  },
    h('g', { fill: 'var(--rpp-sun)' },
      h('circle', { cx: 198, cy: 57, r: 46, opacity: .08 }),
      h('circle', { cx: 198, cy: 57, r: 35, opacity: .16 }),
      h('path', { d: 'M173 57a25 25 0 0 1 50 0z', opacity: .88 })),
    h('path', { d: 'M0 31l49 7 31-9 25 10 21-2 39 17 19 4H0zM219 58l47-20 17 1 22-15 21 6 54-22v50z', opacity: .16 }),
    h('path', { d: 'M0 21q35 7 82 27l34 3 39 12H0zM380 27l-32 4-23 14-53 7-31 11h139z', opacity: .25 }),
    h('path', { d: 'M0 47l67 17 46 6 24 6H0zM380 49l-42 3-19 12-36 3-14 8h111z', opacity: .36 }),
    h('g', { opacity: .56 }, ...[[93, 66, .78], [104, 68, 1], [114, 70, .54], [275, 70, .7], [288, 65, 1.15], [297, 63, .56]].map(([x,y,s]) =>
      h('path', { key: x, transform: 'translate(' + x + ' ' + y + ') scale(' + s + ')',
        d: 'M0-27l-5 11h2l-4 9h3l-5 7H9L4-7h3l-4-9h2z' }))),
    h('path', {
      d: 'M116 60h149 M166 64h54 M185 68h34 M178 72h24 M193 76h17 M190 80h8 M195 85h5',
      stroke: 'currentColor', strokeLinecap: 'round', opacity: .52,
    }),
    h('path', {
      d: 'M123 28q9-2 14 5 2-9 13-11 M151 17q5 0 8 4 2-5 8-6 M240 31q5-1 8 3 1-5 7-6',
      fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', opacity: .9,
    }))
}
