import { mkdir, mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createDesktopBackground } from '../src/roost/desktop-background.ts'

const roots: string[] = []
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'roost-desktop-bg-'))
  roots.push(root)
  const path = join(root, 'landscape.png')
  await writeFile(path, Buffer.from('89504e470d0a1a0a0001', 'hex'))
  return { root, path, store: createDesktopBackground(root) }
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

it('serves the current selection without exposing a path or accepting alternate URLs', async () => {
  const { root, path, store } = await fixture()
  expect(await store.get()).toEqual({ source: 'none', library: [] })
  const selected = await store.pick('local', [path])
  expect(selected).toMatchObject({ source: 'local', title: 'landscape.png', kind: 'image' })
  expect(JSON.stringify(selected)).not.toContain(root)
  expect(selected.url).toMatch(/^dsh-app:\/\/app\/_roost\/background\/[\da-f-]+$/u)
  const url = selected.url!
  expect((await store.serve(new Request(url + '?path=other.png'))).status).toBe(404)
  const part = await store.serve(new Request(url, { headers: { Range: 'bytes=8-9' } }))
  expect(part.status).toBe(206)
  expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([0, 1])
  expect((await store.pick('local', [join(root, 'missing.mp4')])).problem).toBeTruthy()
  expect(await store.get()).toEqual(selected)
  const restarted = createDesktopBackground(root)
  const restored = await restarted.get()
  expect(restored.title).toBe(selected.title)
  expect(restored.url).not.toBe(url)
  await restarted.reset()
  expect((await restarted.serve(new Request(restored.url!))).status).toBe(404)
  expect(await createDesktopBackground(root).get()).toEqual({ source: 'none', library: [] })
})

it('revokes a missing file on restart and permits a clean reset', async () => {
  const { root, path, store } = await fixture()
  await store.pick('local', [path])
  await rm(path)
  const restored = createDesktopBackground(root)
  const state = await restored.get()
  expect(state.problem).toBeTruthy()
  expect(state.url).toBeUndefined()
  expect(await restored.reset()).toEqual({ source: 'none', library: [] })
})

it('follows active desktop changes and revokes the old media URL', async () => {
  const { root, store } = await fixture()
  const engine = join(root, 'wallpaper_engine')
  const config = join(engine, 'config.json')
  const setProject = async (name: string) => {
    const directory = join(engine, 'projects', 'myprojects', name)
    await mkdir(directory, { recursive: true })
    const file = join(directory, 'project.json')
    await writeFile(join(directory, 'movie.mp4'), Buffer.from('000000186674797069736f6d0000', 'hex'))
    await writeFile(file, JSON.stringify({ type: 'video', file: 'movie.mp4', title: name }))
    await writeFile(config, JSON.stringify({ general: { wallpaperconfig: { selectedwallpapers: { Monitor0: { file } } } } }))
  }
  await setProject('first')
  const first = await store.pick('engine', [config])
  expect(first).toMatchObject({ kind: 'video', source: 'engine', following: true, title: 'first' })
  expect(await store.get()).toEqual(first)
  await setProject('second')
  const next = await store.get()
  expect(next.title).toBe('second')
  expect(next.url).not.toBe(first.url)
  expect((await store.serve(new Request(first.url!))).status).toBe(404)
})

async function images(root: string, count: number): Promise<string[]> {
  return Promise.all(Array.from({ length: count }, async (_, index) => {
    const path = join(root, 'photo-' + String(index) + '.jpg')
    await writeFile(path, Buffer.from([255, 216, 255, index]))
    return path
  }))
}

it('imports a legacy local choice and renews every ID and URL on restart', async () => {
  const { root, path, store } = await fixture()
  const file = join(root, 'roost-background.json')
  await writeFile(file, JSON.stringify({ source: 'local', path }))
  const first = await store.get()
  expect(first.library).toHaveLength(1)
  const item = first.library[0]!
  expect(item.id).toBe(first.activeId)
  expect(item.url).not.toBe(first.url)
  expect(Object.keys(item).sort()).toEqual(['id', 'kind', 'title', 'url'])
  const second = await store.pick('local', await images(root, 2))
  const saved = await readFile(file, 'utf8')
  for (const row of second.library) {
    expect(saved).not.toContain(row.id)
    expect(saved).not.toContain(row.url)
    expect(JSON.stringify(row)).not.toContain(root)
  }
  const next = createDesktopBackground(root)
  const restored = await next.get()
  expect(restored.library.map(row => row.title)).toEqual(['photo-0.jpg', 'photo-1.jpg', 'landscape.png'])
  expect(restored.activeId).not.toBe(second.activeId)
  expect(restored.url).not.toBe(second.url)
  expect((await next.serve(new Request(item.url))).status).toBe(404)
  expect((await next.select(item.id)).problem).toBeTruthy()
  expect((await next.remove(item.id)).problem).toBeTruthy()
  expect((await next.select(path)).problem).toBeTruthy()
  expect(await next.get()).toEqual(restored)
})

it('prioritizes the latest picker order, caps the collection at 24 and revokes evicted media', async () => {
  const { root, store } = await fixture()
  const paths = await images(root, 26)
  const first = await store.pick('local', [...paths, paths[0]!])
  expect(first.library).toHaveLength(24)
  expect(first.title).toBe('photo-0.jpg')
  const again = await store.pick('local', [paths[23]!, paths[23]!, paths[24]!, paths[25]!])
  expect(again.title).toBe('photo-23.jpg')
  expect(again.activeId).toBe(first.library[23]!.id)
  expect(again.library.slice(0, 4).map(item => item.title)).toEqual(['photo-23.jpg', 'photo-24.jpg', 'photo-25.jpg', 'photo-0.jpg'])
  expect(new Set(again.library.map(item => item.id)).size).toBe(24)
  expect((await store.serve(new Request(first.library[22]!.url))).status).toBe(404)
  expect((await readFile(paths[22]!)).length).toBe(4)
})

it('advances in order, skips missing entries and serializes two competing advance requests', async () => {
  const { root, store } = await fixture()
  const paths = await images(root, 4)
  const initial = await store.pick('local', paths)
  await rm(paths[1]!)
  const [second, third] = await Promise.all([store.next(), store.next()])
  expect(second.title).toBe('photo-2.jpg')
  expect(third.title).toBe('photo-3.jpg')
  expect(third.library).toHaveLength(3)
  expect((await store.serve(new Request(initial.library[1]!.url))).status).toBe(404)
  const wrapped = await store.next()
  expect(wrapped.activeId).toBe(initial.activeId)
  expect(wrapped.url).not.toBe(initial.url)
  const chosen = await store.select(wrapped.library[1]!.id)
  expect(chosen.title).toBe(second.title)
  await rm(paths[2]!)
  expect((await store.next()).title).toBe('photo-3.jpg')
})

it('keeps the active image and withdraws a missing favorite when the user selects it', async () => {
  const { root, store } = await fixture()
  const paths = await images(root, 2)
  const first = await store.pick('local', paths)
  const missing = first.library[1]!
  await rm(paths[1]!)
  const failed = await store.select(missing.id)
  expect(failed.problem).toBeTruthy()
  expect(failed.url).toBe(first.url)
  expect(failed.library).toEqual(first.library.slice(0, 1))
  expect((await store.serve(new Request(missing.url))).status).toBe(404)
})

it('removes and clears grants independently, without deleting the media', async () => {
  const { root, store } = await fixture()
  const paths = await images(root, 3)
  const first = await store.pick('local', paths)
  const current = first.library[0]!
  expect((await store.serve(new Request(current.url, { method: 'HEAD' }))).status).toBe(200)
  expect((await store.serve(new Request(current.url + '#other'))).status).toBe(404)
  const next = await store.remove(current.id)
  expect(next.activeId).toBe(first.library[1]!.id)
  expect((await store.serve(new Request(current.url))).status).toBe(404)
  expect((await store.serve(new Request(first.url!))).status).toBe(404)
  const unchanged = await store.remove(first.library[2]!.id)
  expect(unchanged.url).toBe(next.url)
  expect(unchanged.library).toHaveLength(1)
  const cleared = await store.clear()
  expect(cleared).toEqual({ source: 'none', library: unchanged.library })
  expect(await store.next()).toEqual(cleared)
  expect((await store.serve(new Request(next.url!))).status).toBe(404)
  expect((await store.serve(new Request(cleared.library[0]!.url, { method: 'HEAD' }))).status).toBe(200)
  expect((await createDesktopBackground(root).get()).source).toBe('none')
  await store.select(cleared.library[0]!.id)
  expect(await store.remove(cleared.library[0]!.id)).toEqual({ source: 'none', library: [] })
  const readded = await store.pick('local', paths)
  expect(await store.reset()).toEqual({ source: 'none', library: [] })
  for (const entry of readded.library) expect((await store.serve(new Request(entry.url))).status).toBe(404)
  for (const path of paths) expect((await readFile(path)).length).toBe(4)
})

it('keeps Engine projects outside the library and never rotates away from a linked project', async () => {
  const { root, store } = await fixture()
  const paths = await images(root, 2)
  const first = await store.pick('local', paths)
  const directory = join(root, 'wallpaper_engine', 'projects', 'myprojects', 'sample')
  await mkdir(directory, { recursive: true })
  const project = join(directory, 'project.json')
  await writeFile(project, JSON.stringify({ type: 'video', file: 'movie.mp4', title: 'Sample' }))
  await writeFile(join(directory, 'movie.mp4'), Buffer.from('000000186674797069736f6d0000', 'hex'))
  const engine = await store.pick('engine', [project])
  expect(engine.source).toBe('engine')
  expect(engine.activeId).toBeUndefined()
  expect(engine.library).toEqual(first.library)
  expect(await store.next()).toEqual(engine)
  expect((await store.serve(new Request(first.url!))).status).toBe(404)
  const back = await store.select(first.library[1]!.id)
  expect(back.source).toBe('local')
  expect((await store.serve(new Request(engine.url!))).status).toBe(404)
})

it('revokes in-flight media reads when their library entry is removed', async () => {
  const { path, store } = await fixture()
  await truncate(path, 8 * 1024 * 1024)
  const first = await store.pick('local', [path])
  const response = await store.serve(new Request(first.library[0]!.url))
  const reader = response.body!.getReader()
  await reader.read()
  const stopped = expect(reader.closed).rejects.toMatchObject({ name: 'AbortError' })
  await store.remove(first.activeId!)
  await stopped
})
