import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { packIco } from './render-tray-icon.ts'
import { roostArtwork } from '../src/roost-artwork.ts'

/** A compact, left-facing songbird. The tray version keeps a solid eye and a wider beak. */
function roostIcon(small = false) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 128 128">
    <defs>
      <linearGradient id="tile" x1=".18" y1="0" x2=".8" y2="1">
        <stop stop-color="#296756"/><stop offset=".55" stop-color="#134b40"/><stop offset="1" stop-color="#092e2d"/>
      </linearGradient>
      <linearGradient id="chest" x1=".38" y1=".34" x2=".67" y2=".98">
        <stop stop-color="#fff9df"/><stop offset=".52" stop-color="#ffda72"/><stop offset="1" stop-color="#ffad3f"/>
      </linearGradient>
      <linearGradient id="wing" x1=".24" y1="0" x2=".64" y2=".94">
        <stop stop-color="#e3f080"/><stop offset=".46" stop-color="#a1d875"/><stop offset="1" stop-color="#4eaf83"/>
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="124" height="124" rx="31" fill="url(#tile)" stroke="#598873" stroke-width="1.5"/>
    ${small ? '' : `<path fill="#ffcf63" d="M92 17Q93 29 104 31Q93 33 92 45Q90 33 79 31Q90 29 92 17Z"/>`}
    <path fill="#ff993c" d="${small ? 'M32 38L8 52L33 58Z' : 'M31 40L13 51Q20 55 31 55Z'}"/>
    <path fill="#51b18c" d="M77 79Q91 85 113 98Q102 106 77 95L63 88Z"/>
    <path fill="url(#chest)" d="M26 51C26 34 36 22 52 22C67 22 76 32 80 47C84 62 95 77 106 83C90 104 59 112 39 95C25 83 25 65 26 51Z"/>
    <path fill="url(#wing)" d="M52 63C68 45 84 55 99 68Q107 75 117 76C105 96 65 99 52 63Z"/>
    ${small ? '' : `<path fill="#ecf794" d="M52 63C68 45 84 55 99 68Q107 75 117 76C85 81 77 57 52 63Z"/>`}
    <circle cx="44" cy="44" r="${small ? 8 : 6.7}" fill="#102e2a"/>
    ${small ? '' : '<circle cx="42" cy="42" r="2.2" fill="#fff"/>'}
  </svg>`
}

async function prepareRoostIcons(/** @type {string} */ directory) {
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
  const render = (/** @type {number} */ size) => sharp(Buffer.from(roostIcon(size <= 24)))
    .resize(size, size).png().toBuffer()
  const entries = await Promise.all(sizes.map(async size => ({ size, png: await render(size) })))
  await writeFile(join(directory, 'roost.ico'), packIco(entries))
  await writeFile(join(directory, 'roost-icon.png'), await render(1024))
}

/** Rasterize only at packaging time. Electron uses the same original vector artwork. */
export async function prepareRoostBrand(/** @type {string} */ directory) {
  await mkdir(directory, { recursive: true })
  await prepareRoostIcons(directory)
  for (const dark of [false, true]) {
    for (const scale of [1, 2]) {
      const name = 'brand' + (dark ? '-dark' : '') + (scale === 2 ? '-2x' : '')
      await sharp(Buffer.from(roostArtwork(dark)), { density: 144 * scale })
        .resize(600 * scale, 196 * scale).png().toFile(join(directory, name + '.png'))
    }
  }
  await sharp(Buffer.from(roostArtwork(false, true)), { density: 144 })
    .resize(164, 314).png().toFile(join(directory, 'uninstaller-sidebar.png'))
}
