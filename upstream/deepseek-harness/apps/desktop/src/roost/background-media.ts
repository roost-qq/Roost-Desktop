/** Local media for the desktop background. The main process owns the selected path. */
import { constants } from 'node:fs'
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises'
import { extname, isAbsolute, join, parse } from 'node:path'
import { Readable } from 'node:stream'

interface MediaInfo {
  kind: 'image' | 'video'
  mime: string
}

const unavailable = 'Background media is unavailable or unsupported'
const responseHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
const extensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.m4v', '.webm'])
const device = /^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/iu

function isLocalPath(path: string): boolean {
  if (!isAbsolute(path) || path.includes('\0') || /^[\\/]{2}/u.test(path)) return false
  if (process.platform === 'win32' && (!/^[a-z]:[\\/]/iu.test(path) || path.slice(2).includes(':'))) return false
  return !path.split(/[\\/]/u).some(part =>
    part === '..' || part === '.' || device.test(part) || /\.asar$/iu.test(part) || /[. ]$/u.test(part))
}

function identify(extension: string, bytes: Buffer): MediaInfo {
  const matches = (hex: string) => bytes.subarray(0, hex.length / 2).equals(Buffer.from(hex, 'hex'))
  if (extension === '.png' && matches('89504e470d0a1a0a')) return { kind: 'image', mime: 'image/png' }
  if ((extension === '.jpeg' || extension === '.jpg') && matches('ffd8ff')) return { kind: 'image', mime: 'image/jpeg' }
  if (extension === '.gif' && /^GIF8[79]a$/u.test(bytes.toString('latin1', 0, 6))) return { kind: 'image', mime: 'image/gif' }
  if (extension === '.webp' && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
    return { kind: 'image', mime: 'image/webp' }
  }
  if (extension === '.mp4' || extension === '.m4v') {
    const brand = bytes.toString('latin1', 4, 12)
    if (/^ftyp(?:isom|iso[2-9]|mp4[12]|M4V |M4VH|M4VP|avc1|dash|MSNV)$/u.test(brand)) return { kind: 'video', mime: 'video/mp4' }
  }
  // Matroska shares the EBML signature. Require the WebM DocType element too.
  if (extension === '.webm' && matches('1a45dfa3') && bytes.includes(Buffer.from('4282847765626d', 'hex'))) {
    return { kind: 'video', mime: 'video/webm' }
  }
  throw new Error(unavailable)
}

async function checkedFile(path: string): Promise<{ file: FileHandle; size: number; info: MediaInfo }> {
  const extension = extname(path).toLowerCase()
  if (!extensions.has(extension) || !isLocalPath(path)) throw new Error(unavailable)
  // Stop at a junction before traversing it to a share or another drive.
  if (process.platform === 'win32') {
    let parent = parse(path).root
    if (!isLocalPath(await realpath(parent))) throw new Error(unavailable)
    for (const part of path.slice(parent.length).split(/[\\/]/u).slice(0, -1)) {
      parent = join(parent, part)
      if ((await lstat(parent)).isSymbolicLink()) throw new Error(unavailable)
    }
  }
  const selected = await lstat(path, { bigint: true })
  if (!selected.isFile() || !isLocalPath(await realpath(path))) throw new Error(unavailable)
  const file = await open(path, process.platform === 'win32' ? 'r' : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat({ bigint: true })
    const size = Number(stat.size)
    if (!stat.isFile() || stat.ino !== selected.ino || stat.dev !== selected.dev || !Number.isSafeInteger(size)) {
      throw new Error(unavailable)
    }
    const header = Buffer.alloc(Math.min(size, 4096))
    const { bytesRead } = await file.read(header, 0, header.length, 0)
    return { file, size, info: identify(extension, header.subarray(0, bytesRead)) }
  } catch (error) {
    await file.close()
    throw error
  }
}

/**
 * Check the selected file without reading the complete video or exposing a filesystem error.
 * @param path - Absolute path chosen through the desktop file picker.
 * @returns Kind and MIME type when the extension and media header agree.
 */
export async function inspectBackgroundMedia(path: string): Promise<MediaInfo> {
  try {
    const { file, info } = await checkedFile(path)
    await file.close()
    return info
  } catch {
    throw new Error(unavailable)
  }
}

function rangeOf(header: string, size: number): { start: number; end: number } | undefined {
  const parts = /^bytes=(\d*)-(\d*)$/iu.exec(header.trim())
  if (parts === null || (!parts[1] && !parts[2])) return undefined
  const suffix = !parts[1]
  const start = suffix ? Math.max(0, size - Number(parts[2])) : Number(parts[1])
  const end = suffix || !parts[2] ? size - 1 : Math.min(Number(parts[2]), size - 1)
  if (start > end || start >= size) return undefined
  return { start, end }
}

/**
 * Serve one already authorized background from its verified file handle. The URL never selects a file.
 * @param path - Absolute path held by the main process.
 * @param request - GET or HEAD request with an optional single byte range and cancellation signal.
 * @returns A streaming response, metadata only for HEAD, or an empty error response.
 */
export async function openBackgroundMedia(path: string, request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { ...responseHeaders, Allow: 'GET, HEAD' } })
  }
  let owned: FileHandle | undefined
  try {
    request.signal.throwIfAborted()
    const { file, size, info } = await checkedFile(path)
    owned = file
    request.signal.throwIfAborted()
    const header = request.headers.get('Range')
    const range = header === null ? { start: 0, end: size - 1 } : rangeOf(header, size)
    const headers = new Headers(responseHeaders)
    headers.set('Accept-Ranges', 'bytes')
    if (range === undefined) {
      headers.set('Content-Range', 'bytes */' + String(size))
      return new Response(null, { status: 416, headers })
    }
    const { start, end } = range
    const status = header === null ? 200 : 206
    headers.set('Content-Type', info.mime)
    headers.set('Content-Length', String(end - start + 1))
    if (status === 206) headers.set('Content-Range', 'bytes ' + String(start) + '-' + String(end) + '/' + String(size))
    if (request.method === 'HEAD') return new Response(null, { status, headers })

    const source = file.createReadStream({ start, end, autoClose: true, signal: request.signal })
    // Bound the web queue in chunks. The file stream owns the handle on EOF, cancellation and abort.
    const body = Readable.toWeb(source, { strategy: { highWaterMark: 1 } })
    if (!(body instanceof ReadableStream)) throw new Error(unavailable)
    const response = new Response(body, { status, headers })
    owned = undefined
    return response
  } catch {
    return new Response(null, { status: 404, headers: responseHeaders })
  } finally {
    await owned?.close()
  }
}
