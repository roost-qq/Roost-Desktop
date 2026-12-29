import { mkdir, mkdtemp, rm, symlink, truncate, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { inspectBackgroundMedia, openBackgroundMedia } from '../src/roost/background-media.ts'

const url = 'dsh-app://app/background?file=ignored.html'
const png = Buffer.from('89504e470d0a1a0a', 'hex')
const mp4 = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432', 'hex')

async function directory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-background-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return root
}

async function fixture(name = '风景 1.mp4', data = mp4): Promise<string> {
  const path = join(await directory(), name)
  await writeFile(path, data)
  return path
}

it.each([
  ['file.PNG', png, 'image/png'],
  ['file.jpg', Buffer.from('ffd8ffdb', 'hex'), 'image/jpeg'],
  ['file.jpeg', Buffer.from('ffd8ffe0', 'hex'), 'image/jpeg'],
  ['file.gif', Buffer.from('GIF87a'), 'image/gif'],
  ['file.gif', Buffer.from('GIF89a'), 'image/gif'],
  ['file.webp', Buffer.from('RIFF0000WEBPVP8 '), 'image/webp'],
  ['file.mp4', mp4, 'video/mp4'],
  ['file.m4v', Buffer.from('00000010667479704d34562000000000', 'hex'), 'video/mp4'],
  ['file.webm', Buffer.from('1a45dfa3874282847765626d', 'hex'), 'video/webm'],
] as const)('recognizes %s and streams the selected file, ignoring the URL', async (name, bytes, mime) => {
  const path = await fixture(name, bytes)
  expect(await inspectBackgroundMedia(path)).toEqual({ kind: mime.split('/')[0], mime })
  const response = await openBackgroundMedia(path, new Request(url))
  expect(response.status).toBe(200)
  expect(response.headers.get('Content-Type')).toBe(mime)
  expect(response.headers.get('Content-Length')).toBe(String(bytes.length))
  expect(response.headers.get('Content-Range')).toBeNull()
  expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes)
})

it.each([
  ['inline.svg', Buffer.from('<svg/>')],
  ['inline.html', png],
  ['spoof.png', Buffer.from('<html>')],
  ['spoof.JPG', png],
  ['spoof.mp4', Buffer.from('00000010667479706176696600000000', 'hex')],
  ['spoof.webm', Buffer.from('1a45dfa38b4282886d6174726f736b61', 'hex')],
  ['spoof.webp', Buffer.from('RIFF0000WAVE')],
  ['empty.gif', Buffer.alloc(0)],
] as const)('refuses %s on selection and subsequent requests', async (name, bytes) => {
  const path = await fixture(name, bytes)
  await expect(inspectBackgroundMedia(path)).rejects.toThrow('Background media is unavailable or unsupported')
  const response = await openBackgroundMedia(path, new Request(url))
  expect(response.status).toBe(404)
  expect(response.body).toBeNull()
})

it('rejects attempts to use relative paths, shares, devices, directories or missing files without disclosing paths', async () => {
  const root = await directory()
  const folder = join(root, 'folder.gif')
  await mkdir(folder)
  for (const path of [
    folder, join(root, 'missing.jpg'), 'local.png', '//127.0.0.1/share/file.png', '\\\\127.0.0.1\\share\\file.png',
    '\\\\?\\C:\\test.png', '\\\\.\\pipe\\file.mp4', join(root, 'NUL.png'), join(root, 'COM1.jpg'),
  ]) {
    const response = await openBackgroundMedia(path, new Request(url))
    expect(response.status).toBe(404)
    expect(response.body).toBeNull()
    expect([...response.headers.values()].join(' ')).not.toContain(path)
    await expect(inspectBackgroundMedia(path)).rejects.toThrow(/^Background media is unavailable or unsupported$/u)
  }
})

it('rechecks the file header after a successful selection', async () => {
  const path = await fixture()
  await inspectBackgroundMedia(path)
  await writeFile(path, '<html>replaced</html>')
  expect((await openBackgroundMedia(path, new Request(url))).status).toBe(404)
})

it('rejects a junction as a media file and blocks Windows traversal through one', async () => {
  const path = join(await directory(), 'folder.png')
  const target = await directory()
  await writeFile(join(target, 'background.png'), png)
  await symlink(target, path, 'junction')
  try {
    await expect(inspectBackgroundMedia(path)).rejects.toThrow('Background media')
    if (process.platform === 'win32') {
      await expect(inspectBackgroundMedia(join(path, 'background.png'))).rejects.toThrow('Background media')
    }
  } finally {
    await unlink(path)
  }
})

it('returns metadata for HEAD and declines unsafe HTTP methods', async () => {
  const path = await fixture()
  const head = await openBackgroundMedia(path, new Request(url, { method: 'HEAD' }))
  expect(head.status).toBe(200)
  expect(head.headers.get('Accept-Ranges')).toBe('bytes')
  expect(head.headers.get('Content-Length')).toBe(String(mp4.length))
  expect(head.body).toBeNull()
  const post = await openBackgroundMedia(path, new Request(url, { method: 'POST' }))
  expect(post.status).toBe(405)
  expect(post.headers.get('Allow')).toBe('GET, HEAD')
  expect(post.body).toBeNull()
})

it.each([
  ['0-0', 0, 0],
  ['3-11', 3, 11],
  ['12-', 12, 23],
  ['-4', 20, 23],
  ['-100', 0, 23],
  ['22-100', 22, 23],
] as const)('serves a single range %s with inclusive offsets for HEAD and GET', async (range, start, end) => {
  const path = await fixture()
  for (const method of ['HEAD', 'GET']) {
    const response = await openBackgroundMedia(path, new Request(url, { method, headers: { Range: 'bytes=' + range } }))
    expect(response.status).toBe(206)
    expect(response.headers.get('Content-Range')).toBe('bytes ' + String(start) + '-' + String(end) + '/24')
    expect(response.headers.get('Content-Length')).toBe(String(end - start + 1))
    if (method === 'HEAD') expect(response.body).toBeNull()
    else expect(Buffer.from(await response.arrayBuffer())).toEqual(mp4.subarray(start, end + 1))
  }
})

it('returns 416 with the file size for malformed, multipart or unsatisfiable ranges', async () => {
  const path = await fixture()
  for (const Range of ['bytes=24-', 'bytes=-0', 'bytes=5-3', 'items=1-2', 'bytes=0-1,4-5', 'bytes=-', 'bytes=one-5']) {
    const response = await openBackgroundMedia(path, new Request(url, { headers: { Range } }))
    expect(response.status).toBe(416)
    expect(response.headers.get('Content-Range')).toBe('bytes */24')
    expect(response.body).toBeNull()
  }
})

it('reads bounded chunks, permits cancellation and accepts a new seek', async () => {
  const path = await fixture()
  const size = 8 * 1024 * 1024
  await truncate(path, size)
  const response = await openBackgroundMedia(path, new Request(url))
  const reader = response.body!.getReader()
  const { value } = await reader.read()
  expect(value!.byteLength).toBeGreaterThan(0)
  expect(value!.byteLength).toBeLessThan(size)
  await reader.cancel()
  expect((await reader.read()).done).toBe(true)
  const seek = await openBackgroundMedia(path, new Request(url, { headers: { Range: 'bytes=-3' } }))
  expect(seek.status).toBe(206)
  expect(Buffer.from(await seek.arrayBuffer())).toEqual(Buffer.alloc(3))
})

it('propagates request cancellation during playback and declines already aborted requests', async () => {
  const path = await fixture()
  await truncate(path, 8 * 1024 * 1024)
  const controller = new AbortController()
  const request = new Request(url, { signal: controller.signal })
  const response = await openBackgroundMedia(path, request)
  const reader = response.body!.getReader()
  await reader.read()
  controller.abort()
  await expect(reader.closed).rejects.toMatchObject({ name: 'AbortError' })
  expect((await openBackgroundMedia(path, request)).body).toBeNull()
})
