/** Per-user backgrounds. Only a native picker result may add local paths to the library. */
import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, normalize } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { SCHEME, type DesktopBackgroundState } from '../ipc.ts'
import { inspectBackgroundMedia, openBackgroundMedia } from './background-media.ts'
import { resolveWallpaperEngine, WallpaperEngineError } from './wallpaper-engine.ts'

type Source = 'local' | 'engine'
type Selection = { source: Source; path: string }
type Preferences = { selection: Selection | null; paths: string[] }
type Media = { path: string; stamp: string; title: string; kind: 'image' | 'video'; preview: boolean }
type Grant = Media & { url: string; controller: AbortController }
type Entry = Grant & { id: string }
const LIMIT = 24

/** Reserved on the local app origin, ahead of any Host proxy. */
export const BACKGROUND_PREFIX = '/_roost/background/'

function following(selection: Selection): boolean {
  return selection.source === 'engine' && basename(selection.path).toLowerCase() === 'config.json'
}

function localPath(path: unknown): path is string {
  return typeof path === 'string' && isAbsolute(path) && !/^[/\\]{2}/u.test(path) && !path.includes('\0')
}

function key(path: string): string {
  const normalized = normalize(path)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function uniquePaths(paths: readonly unknown[]): string[] {
  const unique = new Map<string, string>()
  for (const path of paths) {
    if (localPath(path) && !unique.has(key(path))) unique.set(key(path), path)
    if (unique.size === LIMIT) break
  }
  return [...unique.values()]
}

async function readPreferences(file: string): Promise<Preferences> {
  try {
    const saved: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (typeof saved === 'object' && saved !== null) {
      const selection = 'source' in saved && 'path' in saved && (saved.source === 'local' || saved.source === 'engine')
        && localPath(saved.path) ? { source: saved.source, path: saved.path } satisfies Selection : null
      const paths = uniquePaths('library' in saved && Array.isArray(saved.library) ? saved.library : [])
      // The original single-file format had only source and path.
      if (selection?.source === 'local' && !paths.some(path => key(path) === key(selection.path))) {
        return { selection, paths: uniquePaths([selection.path, ...paths]) }
      }
      return { selection, paths }
    }
  } catch { /* Missing or damaged preferences must never block boot. */ }
  return { selection: null, paths: [] }
}

function grant(media: Media, previous?: Grant): Grant {
  if (previous?.path === media.path && previous.stamp === media.stamp) {
    return { ...media, url: previous.url, controller: previous.controller }
  }
  return { ...media, url: SCHEME + '://app' + BACKGROUND_PREFIX + randomUUID(), controller: new AbortController() }
}

async function inspect(input: Selection): Promise<Media> {
  if (!localPath(input.path)) throw new Error('Invalid background location')
  const media = input.source === 'engine'
    ? await resolveWallpaperEngine(input.path)
    : { path: input.path, title: basename(input.path), preview: false }
  const { kind } = await inspectBackgroundMedia(media.path)
  const info = await stat(media.path, { bigint: true })
  const stamp = [info.dev, info.ino, info.size, info.mtimeNs].join(':')
  return { path: media.path, stamp, kind, preview: media.preview, title: media.title.slice(0, 150) }
}

function problem(error: unknown): string {
  return error instanceof WallpaperEngineError ? error.message : '无法读取背景，请重新选择本机图片或视频。'
}

/** Manage local favorites and a separate, optionally linked Wallpaper Engine selection. */
export function createDesktopBackground(userData: string) {
  const file = join(userData, 'roost-background.json')
  let selection: Selection | null = null
  let paths: string[] = []
  let entries: Entry[] = []
  let active: Grant | undefined
  let loaded = false
  let pending: Promise<unknown> = Promise.resolve()

  function state(issue?: string): DesktopBackgroundState {
    const library = entries.map(({ id, title, kind, url }) => ({ id, title, kind, url }))
    const current = selection?.source === 'local' && active ? entries.find(entry => entry.path === active?.path) : undefined
    return {
      source: selection?.source ?? 'none', library,
      ...(selection ? { following: following(selection) } : {}),
      ...(current ? { activeId: current.id } : {}),
      ...(active ? { url: active.url, title: active.title, kind: active.kind, preview: active.preview } : {}),
      ...(issue ? { problem: issue } : {}),
    }
  }

  async function libraryFor(list: string[]): Promise<Entry[]> {
    const results = await Promise.all(list.map(async (path) => {
      const previous = entries.find(item => key(item.path) === key(path))
      try {
        const media = await inspect({ source: 'local', path })
        return { ...grant(media, previous), id: previous?.id ?? randomUUID() }
      } catch {
        // Unavailable files cannot keep a grant or prevent the remaining collection from loading.
        return undefined
      }
    }))
    return results.filter(item => item !== undefined)
  }

  function publish(next: Preferences, library: Entry[], media?: Media): void {
    const current = media ? grant(media, selection?.source === next.selection?.source ? active : undefined) : undefined
    const keep = new Set(library.map(item => item.controller))
    if (current) keep.add(current.controller)
    const retired = active ? [...entries, active] : entries
    selection = next.selection
    paths = next.paths
    entries = library
    active = current
    loaded = true
    for (const item of retired) if (!keep.has(item.controller)) item.controller.abort()
  }

  async function refresh(): Promise<DesktopBackgroundState> {
    const prefs = loaded ? { selection, paths } : await readPreferences(file)
    const library = await libraryFor(prefs.paths)
    const selected = prefs.selection
    try {
      const media = selected?.source === 'engine' ? await inspect(selected)
        : selected ? library.find(item => key(item.path) === key(selected.path)) : undefined
      publish(prefs, library, media)
      return state(selected && !media ? problem(undefined) : undefined)
    } catch (error) {
      publish(prefs, library)
      return state(problem(error))
    }
  }

  const serialize = (action: () => Promise<DesktopBackgroundState>) => {
    const result = pending.then(async () => {
      try {
        if (!loaded && action !== refresh) await refresh()
        return await action()
      } catch (error) {
        return state(problem(error))
      }
    })
    pending = result
    return result
  }

  async function save(next: Selection | null, library: Entry[], media?: Media): Promise<DesktopBackgroundState> {
    const list = library.map(item => item.path)
    const json = JSON.stringify({ ...next, ...(list.length ? { library: list } : {}) })
    await writeFileAtomic(file, json, { mode: 0o600 })
    publish({ selection: next, paths: list }, library, media)
    return state()
  }

  function activate(item: Entry, library: Entry[]): Promise<DesktopBackgroundState> {
    return save({ source: 'local', path: item.path }, library, item)
  }

  function successor(library: Entry[]): Entry | undefined {
    if (selection?.source !== 'local') return undefined
    const current = key(selection.path)
    const index = paths.findIndex(path => key(path) === current)
    for (let step = 1; step < paths.length; step++) {
      const path = paths[(index + step) % paths.length]
      if (!path) continue
      const candidate = library.find(item => key(item.path) === key(path))
      if (candidate) return candidate
    }
    return undefined
  }

  return {
    get: () => serialize(refresh),
    pick: (source: Source, picked: readonly string[]) => serialize(async () => {
      const first = picked[0]
      if (!first || !localPath(first)) return state(problem(undefined))
      if (source === 'engine') {
        const next: Selection = { source, path: first }
        return save(next, entries, await inspect(next))
      }
      const additions = await libraryFor(uniquePaths(picked))
      const selected = additions[0]
      if (!selected) return state(problem(undefined))
      const incoming = new Set(additions.map(item => key(item.path)))
      const library = [...additions, ...entries.filter(item => !incoming.has(key(item.path)))].slice(0, LIMIT)
      return activate(selected, library)
    }),
    select: (id: string) => serialize(async () => {
      if (!entries.some(item => item.id === id)) return state('找不到这张壁纸，请刷新收藏。')
      const library = await libraryFor(paths)
      const item = library.find(entry => entry.id === id)
      if (!item) return { ...await refresh(), problem: '这张壁纸已不可用，请重新选择文件。' }
      return activate(item, library)
    }),
    remove: (id: string) => serialize(async () => {
      const item = entries.find(entry => entry.id === id)
      if (!item) return state('找不到这张壁纸，请刷新收藏。')
      const library = entries.filter(entry => entry.id !== id)
      if (selection?.source !== 'local' || key(selection.path) !== key(item.path)) return save(selection, library, active)
      const remaining = await libraryFor(library.map(entry => entry.path))
      const next = successor(remaining)
      return next ? activate(next, remaining) : save(null, remaining)
    }),
    next: () => serialize(async () => {
      if (selection?.source !== 'local') return state()
      const library = await libraryFor(paths)
      const next = successor(library)
      return next ? activate(next, library) : refresh()
    }),
    clear: () => serialize(() => save(null, entries)),
    reset: () => serialize(() => save(null, [])),
    async serve(request: Request): Promise<Response> {
      const current = active?.url === request.url ? active : entries.find(entry => entry.url === request.url)
      if (!current) return new Response(null, { status: 404 })
      const signal = AbortSignal.any([request.signal, current.controller.signal])
      return openBackgroundMedia(current.path, new Request(request, { signal }))
    },
  }
}
