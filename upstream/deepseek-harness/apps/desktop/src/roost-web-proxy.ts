/** Main-process HTTP and SSE proxy for the managed Roost Web panel. */

const ROOST_PAGE_ORIGIN = 'dsh-app://roost'
const ROOST_PAGE_URL = `${ROOST_PAGE_ORIGIN}/`
const SETUP_PATH = '/roost/api/setup/embed'
const BOOTSTRAP_TIMEOUT_MS = 15_000

const WITHHELD_REQUEST_HEADERS = [
  'connection', 'content-length', 'host', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
]

const WITHHELD_RESPONSE_HEADERS = [
  'set-cookie', 'content-encoding', 'content-length', 'transfer-encoding', 'connection',
  'keep-alive', 'te', 'trailer', 'upgrade', 'proxy-authenticate', 'proxy-authorization',
]

/** Host state supplied by the Desktop process lifecycle. */
export interface RoostProxyHost {
  readonly url: string
  readonly cookie: string
  readonly generation: number
}

/** Dependencies for one managed Roost page proxy. */
export interface RoostWebProxyOptions {
  /** Read the current ready Host, or undefined while the Host is unavailable. */
  readonly resolveHost: () => RoostProxyHost | undefined
  /** Fetch implementation; production uses the main process fetch. */
  readonly fetch?: typeof fetch
}

/** Electron protocol request with the browser-owned source origin. */
export interface RoostProtocolRequest extends Request {
  /** Origin that issued the request; `null` denotes an opaque origin. */
  readonly initiatorOrigin?: string
}

interface RoostSession {
  readonly host: RoostProxyHost
  readonly origin: string
  readonly keyed: boolean
  cookie: string | undefined
}

interface BootstrapTask {
  readonly host: RoostProxyHost
  readonly controller: AbortController
  promise: Promise<RoostSession>
}

interface RequestAccess {
  readonly privateCookie: boolean
}

function unavailable(): Response {
  return new Response(
    '<!doctype html><html><head><meta charset="utf-8"><title>Roost unavailable</title></head>'
      + '<body><p>Roost is temporarily unavailable. Retry from the application.</p></body></html>',
    {
      status: 503,
      headers: {
        'cache-control': 'no-store',
        'content-type': 'text/html; charset=utf-8',
        'x-content-type-options': 'nosniff',
      },
    },
  )
}

function forbidden(): Response {
  return new Response(null, { status: 403 })
}

function hasOrigin(value: string, protocol: 'dsh-app:', hostname: 'app' | 'roost'): boolean {
  try {
    const url = new URL(value)
    const authority = url.href.slice(url.protocol.length + 2).split(/[/?#]/u, 1)[0]
    return url.protocol === protocol && url.hostname === hostname && url.port === ''
      && authority !== undefined && !authority.includes('@') && url.hash === ''
  } catch {
    return false
  }
}

function isRoostPageRequest(source: URL): boolean {
  return hasOrigin(source.href, 'dsh-app:', 'roost')
}

/**
 * The WebUI uses `#plugins` to restore its fixed initial tab. Electron may
 * preserve that fragment on the protocol navigation, while the managed origin
 * remains the same. Normalize only the exact fixed fragment on an HTML entry.
 */
function normalizeRoostPageSource(source: URL): URL {
  if (source.hash !== '#plugins'
    || (source.pathname !== '/' && source.pathname !== '/index.html')) return source
  const normalized = new URL(source.href)
  normalized.hash = ''
  return normalized
}

function isTrustedReferer(value: string): boolean {
  return hasOrigin(value, 'dsh-app:', 'roost')
}

function requestAccess(request: RoostProtocolRequest, source: URL): RequestAccess | undefined {
  const initiator = request.initiatorOrigin
  if (initiator !== undefined) {
    if (initiator === 'null') return { privateCookie: false }
    if (hasOrigin(initiator, 'dsh-app:', 'app')) {
      return (request.method === 'GET' || request.method === 'HEAD')
        && (source.pathname === '/' || source.pathname === '/index.html')
        ? { privateCookie: true }
        : undefined
    }
    if (hasOrigin(initiator, 'dsh-app:', 'roost')) return { privateCookie: true }
    return undefined
  }

  const origin = request.headers.get('origin')
  const referer = request.headers.get('referer')
  if (origin === null) {
    if (referer === 'null') {
      return request.method === 'GET' || request.method === 'HEAD' ? { privateCookie: false } : undefined
    }
    if (referer !== null && !isTrustedReferer(referer)) return undefined
    if (request.method === 'GET' || request.method === 'HEAD') return { privateCookie: true }
    return referer !== null && request.headers.get('sec-fetch-site') === 'same-origin'
      ? { privateCookie: true }
      : undefined
  }
  if (origin === 'null') return { privateCookie: false }
  if (origin !== ROOST_PAGE_ORIGIN) return undefined
  if (referer !== null && !isTrustedReferer(referer)) return undefined
  return { privateCookie: true }
}

function validateBootstrapUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string') return undefined
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return undefined
  if (url.port === '' || url.port === '0') return undefined
  if (url.username !== '' || url.password !== '') return undefined
  if (url.pathname !== '/' || url.hash !== '') return undefined
  const query = [...url.searchParams.entries()]
  if (query.length !== 0
    && (query.length !== 1 || query[0]?.[0] !== 'key' || query[0][1].length === 0)) return undefined
  return url
}

function responseCookies(headers: Headers): readonly string[] {
  return headers.getSetCookie()
}

function roostSessionCookie(headers: Headers): string | undefined {
  let found: string | undefined
  for (const header of responseCookies(headers)) {
    const value = /^roost_sid=([0-9a-f]{64})(?:;|$)/iu.exec(header.trim())?.[1]
    if (value === undefined) continue
    const cookie = `roost_sid=${value}`
    if (found !== undefined && found !== cookie) return undefined
    found = cookie
  }
  return found
}

function sameHost(left: RoostProxyHost, right: RoostProxyHost | undefined): boolean {
  return right !== undefined && left.generation === right.generation
    && left.url === right.url && left.cookie === right.cookie
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined)
}

/**
 * Proxy one managed Roost page through a private session cookie held only by the Desktop main process.
 * The renderer receives a fixed `dsh-app://roost` origin and never receives the Host cookie, bootstrap key, or
 * Roost session cookie.
 */
export class RoostWebProxy {
  readonly #fetch: typeof fetch
  readonly #resolveHost: () => RoostProxyHost | undefined
  #session: RoostSession | undefined
  #bootstrap: BootstrapTask | undefined
  #disposed = false

  /**
   * @param options - Ready-Host lookup and fetch implementation.
   */
  constructor(options: RoostWebProxyOptions) {
    this.#fetch = options.fetch ?? fetch
    this.#resolveHost = options.resolveHost
  }

  /**
   * Clear the private Roost session and abort an initialization started for the previous Host lifecycle.
   * @returns Nothing.
   */
  invalidate(): void {
    this.#session = undefined
    const bootstrap = this.#bootstrap
    this.#bootstrap = undefined
    bootstrap?.controller.abort()
  }

  /**
   * Stop accepting requests, abort initialization, and wait for the observable initialization task to settle.
   * @returns A promise for initialization quiescence.
   */
  async dispose(): Promise<void> {
    this.#disposed = true
    const bootstrap = this.#bootstrap?.promise.catch(() => undefined)
    this.invalidate()
    await bootstrap
  }

  /**
   * Forward a `dsh-app://roost` request through the managed Host and its private opaque session.
   * @param request - Renderer request for the fixed managed Roost origin.
   * @returns A streamed Host response, a cancellation-safe access rejection, or a generic unavailable page.
   */
  async handle(request: RoostProtocolRequest): Promise<Response> {
    const source = normalizeRoostPageSource(new URL(request.url))
    if (!isRoostPageRequest(source)) return new Response(null, { status: 404 })
    if (this.#disposed) return unavailable()
    const access = requestAccess(request, source)
    if (access === undefined) return forbidden()

    const host = this.#resolveHost()
    if (host === undefined) return unavailable()

    let activeSession: RoostSession | undefined
    try {
      let session = activeSession = await this.#ensureSession(host)
      let response = await this.#forward(request, session, access)
      if (response.status !== 401) return await this.#relay(response, session, access.privateCookie)
      if (!access.privateCookie) return await this.#relay(response, session, false)
      if (!session.keyed) {
        session.cookie = undefined
        return await this.#relay(response, session, true)
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        this.#invalidateSession(session)
        return await this.#relay(response, session, true)
      }

      await discard(response)
      this.#invalidateSession(session)

      session = activeSession = await this.#ensureSession(host)
      response = await this.#forward(request, session, access)
      return await this.#relay(response, session, access.privateCookie)
    } catch {
      if (!request.signal.aborted && activeSession !== undefined) this.#invalidateSession(activeSession)
      return unavailable()
    }
  }

  async #ensureSession(host: RoostProxyHost): Promise<RoostSession> {
    if (this.#session !== undefined && sameHost(host, this.#session.host)) return this.#session
    if (this.#session !== undefined) this.#invalidateSession(this.#session)
    if (this.#bootstrap !== undefined) {
      if (sameHost(host, this.#bootstrap.host)) return this.#bootstrap.promise
      this.#bootstrap.controller.abort()
      this.#bootstrap = undefined
    }

    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(BOOTSTRAP_TIMEOUT_MS)])
    const promise = this.#bootstrapSession(host, signal).then((session) => {
      if (controller.signal.aborted || this.#disposed || !sameHost(host, this.#resolveHost())) {
        throw new Error('Roost backing Host changed during bootstrap')
      }
      this.#session = session
      return session
    }).finally(() => {
      if (this.#bootstrap?.controller === controller) this.#bootstrap = undefined
    })
    const task: BootstrapTask = { host, controller, promise }
    this.#bootstrap = task
    return promise
  }

  async #bootstrapSession(host: RoostProxyHost, signal: AbortSignal): Promise<RoostSession> {
    const setupUrl = new URL(SETUP_PATH, host.url)
    const setupResponse = await this.#fetch(setupUrl, {
      headers: { accept: 'application/json', cookie: host.cookie },
      redirect: 'manual',
      signal,
    })
    if (!setupResponse.ok) {
      await discard(setupResponse)
      throw new Error('Roost embed setup failed')
    }
    const setup: unknown = await setupResponse.json()
    if (typeof setup !== 'object' || setup === null || !('ok' in setup) || setup.ok !== true
      || !('desktopUrl' in setup) || setup.desktopUrl !== ROOST_PAGE_URL || !('url' in setup)) {
      throw new Error('Roost embed setup response is invalid')
    }
    const bootstrapUrl = validateBootstrapUrl(setup.url)
    if (bootstrapUrl === undefined) throw new Error('Roost embed URL is invalid')
    if (bootstrapUrl.search === '') {
      return { host, origin: bootstrapUrl.origin, keyed: false, cookie: undefined }
    }

    const landing = await this.#fetch(bootstrapUrl, { method: 'GET', redirect: 'manual', signal })
    if (landing.status < 200 || landing.status >= 400) {
      await discard(landing)
      throw new Error('Roost embed bootstrap failed')
    }
    if (landing.status >= 300) {
      const location = landing.headers.get('location')
      if (location === null || new URL(location, bootstrapUrl).origin !== bootstrapUrl.origin) {
        await discard(landing)
        throw new Error('Roost embed bootstrap redirected off its owned origin')
      }
    }
    const cookie = roostSessionCookie(landing.headers)
    await discard(landing)
    if (cookie === undefined) throw new Error('Roost embed bootstrap did not establish a session')
    return {
      host,
      origin: bootstrapUrl.origin,
      keyed: true,
      cookie,
    }
  }

  async #forward(request: Request, session: RoostSession, access: RequestAccess): Promise<Response> {
    const source = new URL(request.url)
    const target = new URL(session.origin)
    target.pathname = source.pathname
    target.search = source.search
    const headers = new Headers(request.headers)
    for (const name of WITHHELD_REQUEST_HEADERS) headers.delete(name)
    headers.delete('cookie')
    headers.delete('origin')
    headers.delete('referer')
    if (access.privateCookie) {
      if (session.cookie !== undefined) headers.set('cookie', session.cookie)
      headers.set('origin', session.origin)
      headers.set('referer', `${session.origin}${source.pathname}${source.search}`)
      headers.set('sec-fetch-site', 'same-origin')
    } else {
      const origin = request.headers.get('origin')
      if (origin !== null) headers.set('origin', origin)
      const referer = request.headers.get('referer')
      if (referer !== null) headers.set('referer', referer)
    }
    const init = {
      method: request.method,
      headers,
      body: request.body,
      signal: request.signal,
      duplex: 'half',
      redirect: 'manual' as const,
    }
    return this.#fetch(target, init)
  }

  #invalidateSession(session: RoostSession): void {
    if (this.#session !== session) return
    this.#session = undefined
  }

  async #relay(response: Response, session: RoostSession, allowCookieRotation: boolean): Promise<Response> {
    const rotated = roostSessionCookie(response.headers)
    if (allowCookieRotation && rotated !== undefined && this.#session === session) session.cookie = rotated
    const headers = new Headers(response.headers)
    for (const name of WITHHELD_RESPONSE_HEADERS) headers.delete(name)
    if (response.status >= 300 && response.status < 400) {
      const location = headers.get('location')
      if (location === null) {
        await discard(response)
        return unavailable()
      }
      let target: URL
      try {
        target = new URL(location, session.origin)
      } catch {
        await discard(response)
        return unavailable()
      }
      if (target.origin !== session.origin) {
        await discard(response)
        return unavailable()
      }
      const mapped = new URL(ROOST_PAGE_URL)
      mapped.pathname = target.pathname
      mapped.search = target.search
      mapped.hash = target.hash
      headers.set('location', mapped.href)
    }
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  }
}
