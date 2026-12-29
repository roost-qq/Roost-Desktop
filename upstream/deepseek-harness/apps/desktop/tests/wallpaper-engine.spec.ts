import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findWallpaperEngineConfig, resolveWallpaperEngine, WallpaperEngineError } from '../src/roost/wallpaper-engine.ts'

const video = Buffer.from('000000186674797069736f6d', 'hex')
const image = Buffer.from('89504e470d0a1a0a', 'hex')
let root: string
let engine: string
let config: string
let workshop: string
let project: string

beforeEach(() => {
  root = mkdtempSync(join(realpathSync.native(tmpdir()), 'roost-wallpaper-'))
  engine = join(root, 'steamapps/common/wallpaper_engine')
  config = join(engine, 'config.json')
  workshop = join(root, 'steamapps/workshop/content/431960/1234')
  project = join(engine, 'projects/myprojects/测试')
  mkdirSync(workshop, { recursive: true })
  mkdirSync(project, { recursive: true })
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

function manifest(directory: string, data: object): string {
  const file = join(directory, 'project.json')
  writeFileSync(file, JSON.stringify(data))
  return file
}

function select(file: string) {
  writeFileSync(config, JSON.stringify({ selectedwallpapers: { Monitor0: { file } } }))
  return resolveWallpaperEngine(config)
}

describe('Wallpaper Engine desktop selection', () => {
  it('uses the active profile and Monitor0 media path instead of a screensaver or previous wallpaper', async () => {
    const path = join(workshop, 'video.mp4')
    writeFileSync(path, video)
    writeFileSync(join(workshop, 'preview.png'), image)
    const file = manifest(workshop, { title: '海岸', type: 'video', file: 'video.mp4', preview: 'preview.png' })
    const inactive = { selectedwallpapers: { Monitor0: { file: 'missing' } } }
    const desktop = { selectedwallpapers: { Monitor1: { file: 'missing' }, Monitor0: { file: path.replaceAll('\\', '/') } } }
    writeFileSync(config, '\uFEFF' + JSON.stringify({
      currentuser: 'active', previous: { general: { wallpaperconfig: inactive } },
      active: { general: { wallpaperconfigscreensaver: inactive, wallpaperconfig: desktop } },
    }))
    const expected = { path, title: '海岸', preview: false }
    expect(await resolveWallpaperEngine(config)).toEqual(expected)
    expect(await resolveWallpaperEngine(file)).toEqual(expected)
  })

  it('handles a directory, a relative project file and array selections', async () => {
    const path = join(project, 'image.png')
    writeFileSync(path, image)
    manifest(project, { type: 'wallpaper', file: './image.png', title: '  本地  ' })
    const expected = { path, title: '本地', preview: false }
    for (const pick of [project, 'projects\\myprojects\\测试\\project.json', 'myprojects/测试']) {
      expect(await select(pick)).toEqual(expected)
    }
    writeFileSync(config, JSON.stringify({ general: { wallpaperconfig: { selectedwallpapers: [{ path: project }] } } }))
    expect(await resolveWallpaperEngine(config)).toEqual(expected)
  })

  it.each(['scene', 'web', 'application', 'video'])('uses an animated preview for %s without opening scripts', async (type) => {
    const path = join(workshop, 'preview.gif')
    writeFileSync(path, 'GIF89a')
    manifest(workshop, { type, file: 'index.html', preview: 'preview.gif' })
    expect(await select('workshop/content/431960/1234')).toMatchObject({ path, preview: true })
  })

  it('rejects unsupported content and malformed inputs without revealing the selected path', async () => {
    const file = manifest(project, { type: 'image', file: 'wrong.png' })
    writeFileSync(join(project, 'wrong.png'), '<html>not an image</html>')
    writeFileSync(config, '{')
    for (const path of [config, file, '', 'project.json', join(root, 'private', 'config.json')]) {
      const result = resolveWallpaperEngine(path)
      await expect(result).rejects.toThrow(WallpaperEngineError)
      await expect(result).rejects.not.toThrow(root)
    }
  })

  it('ignores screen saver and history entries when the desktop has no selection', async () => {
    const inactive = { selectedwallpapers: { Monitor0: { file: project } } }
    writeFileSync(join(project, 'pic.png'), image)
    manifest(project, { type: 'image', file: 'pic.png' })
    writeFileSync(config, JSON.stringify({ general: { wallpaperconfigscreensaver: inactive }, history: [{ config: inactive }] }))
    await expect(resolveWallpaperEngine(config)).rejects.toThrow(WallpaperEngineError)
  })

  it('refuses UNC, device names, traversal and another Steam library', async () => {
    const other = join(root, 'elsewhere/steamapps/workshop/content/431960/6789')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'test.png'), image)
    manifest(other, { type: 'image', file: 'test.png' })
    for (const path of [other, '../outside', 'C:project.json', '\\\\host\\share\\project.json', '//host/pic',
      'file:///test', 'projects/NUL.png', 'projects/picture.png:other', 'projects/../projects/myprojects/测试']) {
      await expect(select(path)).rejects.toThrow(WallpaperEngineError)
    }
    const outside = manifest(root, { type: 'image', file: 'test.png' })
    writeFileSync(join(root, 'test.png'), image)
    await expect(resolveWallpaperEngine(outside)).rejects.toThrow(WallpaperEngineError)
    const file = manifest(workshop, { type: 'image', file: join(root, 'test.png') })
    await expect(resolveWallpaperEngine(file)).rejects.toThrow(WallpaperEngineError)
  })

  it('rejects redirects at both project and media directories', async () => {
    const external = join(root, 'other')
    mkdirSync(external)
    writeFileSync(join(external, 'pic.png'), image)
    manifest(external, { type: 'image', file: 'pic.png' })
    const redirected = join(project, 'redirected')
    symlinkSync(external, redirected, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(select(redirected)).rejects.toThrow(WallpaperEngineError)
    const file = manifest(project, { type: 'image', file: 'redirected/pic.png' })
    await expect(resolveWallpaperEngine(file)).rejects.toThrow(WallpaperEngineError)
  })

  it.runIf(process.platform === 'win32')('locates an installed config without opening it', async () => {
    vi.stubEnv('SteamPath', root)
    writeFileSync(config, 'not valid JSON')
    expect(await findWallpaperEngineConfig()).toBe(config)
  })
})
