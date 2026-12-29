/** Read Wallpaper Engine's active desktop project without launching its renderer. */
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, parse, relative, sep } from 'node:path'
import { inspectBackgroundMedia } from './background-media.ts'

type Dictionary = Record<string, unknown>

const unavailable = '无法读取壁纸，请在本机选择 Wallpaper Engine 的 config.json 或壁纸项目的 project.json。'
const noMedia = '这张壁纸没有可用的本地视频、图片或预览图，请换一个项目。'

/** Messages are safe to show in the settings panel and contain no paths or metadata. */
export class WallpaperEngineError extends Error {
  /** @param reason - File selection failure or missing renderable media. */
  constructor(reason: 'selection' | 'media') {
    super(reason === 'media' ? noMedia : unavailable)
    this.name = 'WallpaperEngineError'
  }
}

const engineFolder = /^wallpaper[ _]engine$/iu
const device = /^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/iu

function record(value: unknown): Dictionary | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Dictionary : undefined
}

function localPath(input: string, parent?: string): string {
  const path = input.replaceAll('\\', '/')
  const drive = process.platform === 'win32' && /^[a-z]:\//iu.test(path)
  const tail = drive ? path.slice(2) : path
  const unsafe = tail.split('/').some(part =>
    part === '..' || device.test(part) || /\.asar$/iu.test(part) || (part !== '.' && /[. ]$/u.test(part)))
  if (!path || path.startsWith('//') || (process.platform === 'win32' && path.startsWith('/'))
    || /[:<>"|?*\p{Cc}]/u.test(tail) || unsafe) {
    throw new Error(unavailable)
  }
  if (isAbsolute(path)) return normalize(path)
  if (!parent) throw new Error(unavailable)
  return join(parent, path)
}

function inside(directory: string, path: string): boolean {
  const rel = relative(directory, path)
  return !!rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

// Wallpaper Engine may store the physical location behind a local SUBST drive.
async function physicalPath(path: string): Promise<string> {
  if (process.platform !== 'win32') return path
  const root = parse(path).root
  return join(localPath(await realpath(root)), relative(root, path))
}

// Reject a junction before walking into its target, including links above the project.
async function checkedPath(path: string) {
  let parent = parse(path).root
  for (const part of path.slice(parent.length).split(sep).slice(0, -1)) {
    parent = join(parent, part)
    if (!(await lstat(parent)).isDirectory()) throw new Error(unavailable)
  }
  const info = await lstat(path, { bigint: true })
  if (info.isSymbolicLink() || relative(path, localPath(await realpath(path))) !== '') throw new Error(unavailable)
  return info
}

async function readMetadata(path: string): Promise<Dictionary> {
  const info = await checkedPath(path)
  if (!info.isFile() || info.size > 16n * 1024n * 1024n) throw new Error(unavailable)
  const file = await open(path, process.platform === 'win32' ? 'r' : constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = await file.stat({ bigint: true })
    if (!stat.isFile() || stat.dev !== info.dev || stat.ino !== info.ino || stat.size !== info.size) throw new Error(unavailable)
    const raw = Buffer.alloc(Number(stat.size))
    const { bytesRead } = await file.read(raw, 0, raw.length, 0)
    if (bytesRead !== raw.length) throw new Error(unavailable)
    const config = record(JSON.parse(raw.toString('utf8').replace(/^\uFEFF/u, '')))
    if (!config) throw new Error(unavailable)
    return config
  } finally {
    await file.close()
  }
}

function selectedFile(config: Dictionary): string {
  // Profiles also contain wallpaper history and screensavers with their own selections.
  // Only the active desktop's known keys are eligible.
  const active = typeof config.currentuser === 'string' ? record(config[config.currentuser]) : undefined
  const profiles = Object.values(config).map(record).filter(profile => profile?.general || profile?.wallpaperconfig)
  for (const profile of [active, config, ...profiles]) {
    if (!profile) continue
    const general = record(profile.general) ?? profile
    const wallpaper = record(general.wallpaperconfig) ?? general
    const selected = wallpaper.selectedwallpapers
    const displays = record(selected)
    const first: unknown = Array.isArray(selected) ? selected[0] : displays?.Monitor0 ?? displays?.['0'] ?? Object.values(displays ?? {})[0]
    const entry = record(first)
    const source = typeof first === 'string' ? first : entry?.file ?? entry?.path
    if (typeof source === 'string' && source.trim()) return source
  }
  throw new Error(unavailable)
}

function projectDirectory(path: string): boolean {
  const directory = path.replaceAll('\\', '/')
  return /\/wallpaper[ _]engine\/projects\/.+/iu.test(directory)
    || /\/steamapps\/workshop\/content\/431960\/[0-9]+(?:\/|$)/iu.test(directory)
}

async function selectedProject(config: string): Promise<string> {
  const engine = dirname(config)
  if (!engineFolder.test(basename(engine))) throw new Error(unavailable)
  const source = selectedFile(await readMetadata(config)).replaceAll('\\', '/').replace(/^(?:\.\/)+/u, '')
  const projects = join(engine, 'projects')
  const steamApps = dirname(dirname(engine))
  const workshop = basename(dirname(engine)).toLowerCase() === 'common' && basename(steamApps).toLowerCase() === 'steamapps'
    ? join(steamApps, 'workshop', 'content', '431960') : undefined
  const base = /^projects\//iu.test(source) ? engine
    : /^workshop\//iu.test(source) ? steamApps
      : /^steamapps\//iu.test(source) ? dirname(steamApps)
        : /^\d+(?:\/|$)/u.test(source) ? workshop : projects
  const path = await physicalPath(localPath(source, base))
  if (!inside(projects, path) && !(workshop && inside(workshop, path))) throw new Error(unavailable)
  const directory = (await checkedPath(path)).isDirectory() ? path : dirname(path)
  if (!projectDirectory(directory)) throw new Error(unavailable)
  return join(directory, 'project.json')
}

async function media(directory: string, source: unknown, kind: 'video' | 'image'): Promise<string | undefined> {
  if (typeof source !== 'string' || !source) return undefined
  try {
    const path = await physicalPath(localPath(source, directory))
    if (!inside(directory, path) || !(await checkedPath(path)).isFile()) return undefined
    return (await inspectBackgroundMedia(path)).kind === kind ? path : undefined
  } catch {
    // A missing or unsupported source may still have a usable local preview.
    return undefined
  }
}

/**
 * @param selection - Local config.json or project.json selected through the file picker.
 * @returns A verified media file. Scene and web projects expose only a preview image.
 */
export async function resolveWallpaperEngine(selection: string): Promise<{ path: string; title: string; preview: boolean }> {
  try {
    const file = await physicalPath(localPath(selection))
    const project = basename(file).toLowerCase() === 'config.json' ? await selectedProject(file) : file
    const directory = dirname(project)
    if (basename(project).toLowerCase() !== 'project.json' || !projectDirectory(directory)) throw new Error(unavailable)
    const data = await readMetadata(project)
    const title = typeof data.title === 'string' ? data.title.replace(/\p{Cc}/gu, ' ').trim().slice(0, 100) : ''
    const type = typeof data.type === 'string' ? data.type.toLowerCase() : ''
    if (type === 'video' || type === 'image' || type === 'wallpaper') {
      const path = await media(directory, data.file, type === 'video' ? 'video' : 'image')
      if (path) return { path, title: title || 'Wallpaper Engine', preview: false }
    }
    for (const source of new Set([data.preview, 'preview.gif', 'preview.webp', 'preview.png', 'preview.jpg', 'preview.jpeg'])) {
      const path = await media(directory, source, 'image')
      if (path) return { path, title: title || 'Wallpaper Engine', preview: true }
    }
  } catch {
    throw new WallpaperEngineError('selection')
  }
  throw new WallpaperEngineError('media')
}

/**
 * @returns A local default for the file picker, without loading the wallpaper configuration.
 */
export async function findWallpaperEngineConfig(): Promise<string | undefined> {
  if (process.platform !== 'win32') return undefined
  const steam = process.env['ProgramFiles(x86)']
  for (const folder of [process.env.SteamPath, steam && join(steam, 'Steam'), 'C:\\Steam', 'D:\\Steam', 'E:\\Steam']) {
    if (!folder) continue
    try {
      const path = join(await physicalPath(localPath(folder)), 'steamapps', 'common', 'wallpaper_engine', 'config.json')
      if ((await checkedPath(path)).isFile()) return path
    } catch {
      // A missing default must not prevent manual selection.
      continue
    }
  }
  return undefined
}
