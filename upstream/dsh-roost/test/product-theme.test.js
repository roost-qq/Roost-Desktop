import assert from 'node:assert/strict'
import test from 'node:test'

import { PRODUCT_CSS } from '../client/src/product/ui.js'

test('feature CSS keeps every explicit font weight at or below 500', () => {
  const weights = [...PRODUCT_CSS.matchAll(/font-weight\s*:\s*(\d+)/g)].map((match) => Number(match[1]))
  assert.ok(weights.length > 0)
  assert.deepEqual(weights.filter((weight) => weight > 500), [])
})

test('light mode follows DSH theme markers and the system preference', () => {
  assert.match(PRODUCT_CSS, /data-ds-theme-source="light"[\s\S]*color-scheme:\s*light/)
  assert.match(PRODUCT_CSS, /data-theme="light"[\s\S]*color-scheme:\s*light/)
  assert.match(PRODUCT_CSS, /@media \(prefers-color-scheme: light\)/)
  assert.match(PRODUCT_CSS, /html:not\(\[data-ds-theme-source="dark"\]\)/)
})

test('1024x720 and zoomed layouts retain scrolling and wrapping', () => {
  assert.match(PRODUCT_CSS, /\.rpp-main[\s\S]*overflow:\s*auto/)
  assert.match(PRODUCT_CSS, /\.rpp-actions[^}]*flex-wrap:\s*wrap/)
  assert.match(PRODUCT_CSS, /@media \(max-width: 900px\)[\s\S]*\.rpp-header\s*\{\s*flex-wrap:\s*wrap;/)
  assert.match(PRODUCT_CSS, /\.rpp-actions\s*\{[^}]*flex:\s*1 0 100%/)
})

test('small panels, keyboard focus, and reduced motion keep controls usable in both color schemes', () => {
  assert.match(PRODUCT_CSS, /--rpp-accent: #116958/)
  assert.match(PRODUCT_CSS, /--rpp-accent: #76d5bc/)
  assert.match(PRODUCT_CSS, /@container roost \(max-width: 700px\)[\s\S]*\.rpp-settings-quick \{ grid-template-columns: minmax\(0,1fr\)/)
  assert.match(PRODUCT_CSS, /\.rpp-root summary:focus-visible/)
  assert.match(PRODUCT_CSS, /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition: none/)
  assert.match(PRODUCT_CSS, /\.rpp-button\[aria-busy="true"\].*cursor: progress/)
})

