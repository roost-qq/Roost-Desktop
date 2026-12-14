// Read the packaged Windows icon groups without launching either executable.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { unpackIco } from '../upstream/deepseek-harness/apps/desktop/scripts/render-tray-icon.ts'

const require = createRequire(new URL('../upstream/deepseek-harness/apps/desktop/package.json', import.meta.url))
const sharp = require('sharp')
const pe = require('../../node_modules/.pnpm/resedit@1.7.2/node_modules/pe-library')
const [folder, installer, ui, report] = process.argv.slice(2)
assert.ok(folder && installer && ui && report)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const ico = await readFile(join(ui, 'roost.ico'))
const png = await readFile(join(ui, 'roost-icon.png'))
const entries = unpackIco(ico)
const sizes = entries.map(entry => entry.size)
assert.deepEqual(sizes, [16, 20, 24, 32, 40, 48, 64, 128, 256])
assert.ok(ico.equals(await readFile(join(folder, 'resources', 'tray.ico'))))
assert.ok(png.equals(await readFile(join(folder, 'resources', 'icon.png'))))
const about = await sharp(png).metadata()
assert.equal(about.width, 1024)
assert.equal(about.height, 1024)
assert.ok(about.hasAlpha)
async function checkGroup(path) {
  const bytes = await readFile(path)
  const resources = pe.NtExecutableResource.from(pe.NtExecutable.from(bytes)).entries
  const groups = resources.filter(item => item.type === 14)
  assert.equal(groups.length, 1)
  const group = Buffer.from(groups[0].bin)
  assert.equal(group.readUInt16LE(2), 1)
  assert.equal(group.readUInt16LE(4), sizes.length)
  const found = []
  for (let index = 0; index < sizes.length; index++) {
    const offset = 6 + index * 14
    const size = group[offset] || 256
    assert.equal(size, group[offset + 1] || 256)
    const id = group.readUInt16LE(offset + 12)
    const icon = resources.find(item => item.type === 3 && item.id === id && item.lang === groups[0].lang)
    const expected = entries.find(entry => entry.size === size)
    assert.ok(icon && expected && Buffer.from(icon.bin).equals(expected.png), 'Embedded icon ' + size)
    found.push(size)
  }
  assert.deepEqual(found.sort((a, b) => a - b), sizes)
  return { fileSha256: sha(bytes), embeddedPngSizes: found }
}
const application = await checkGroup(join(folder, 'Roost Desktop.exe'))
const setup = await checkGroup(installer)
const preview = report.replace(/\.json$/u, '.png')
assert.notEqual(preview, report)
const input = size => entries.find(entry => entry.size === size).png
const columns = [64, 48, 32, 24, 20, 16]
const board = colour => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="390" height="316">
  <rect width="390" height="316" fill="${colour === 'light' ? '#f3f6f1' : '#161e20'}"/>
  <g fill="${colour === 'light' ? '#365347' : '#d5dfda'}" font-family="Segoe UI, sans-serif" text-anchor="middle">
    <text x="195" y="202" font-size="20" font-weight="600">Roost Desktop</text>
    ${columns.map((size, i) => '<text x="' + (53 + i * 60) + '" y="297" font-size="12">' + size + ' px</text>').join('')}
  </g></svg>`)
const layers = []
for (const left of [0, 390]) {
  layers.push({ input: board(left === 0 ? 'light' : 'dark'), left, top: 0 })
  layers.push({ input: input(128), left: left + 131, top: 38 })
  columns.forEach((size, i) => layers.push({ input: input(size), left: left + 53 + i * 60 - size / 2, top: 249 - size / 2 }))
}
await sharp({ create: { width: 780, height: 316, channels: 4, background: '#fff' } }).composite(layers).png().toFile(preview)
const result = { application, setup, tray: { sizes, sha256: sha(ico) },
  about: { width: about.width, height: about.height, sha256: sha(png) },
  previewSha256: sha(await readFile(preview)) }
await writeFile(report, JSON.stringify(result, null, 2) + '\n')
console.log('Embedded Windows icon groups, tray and About image matched', sizes)
