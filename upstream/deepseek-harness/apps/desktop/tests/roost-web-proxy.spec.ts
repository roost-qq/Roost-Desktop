import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  RoostWebProxy,
  type RoostProtocolRequest,
  type RoostProxyHost,
} from '../src/roost-web-proxy.ts'

const PRIVATE_SID = 'a'.repeat(64)
const ROTATED_SID = 'b'.repeat(64)
const BOOTSTRAP_KEY = ['fixture', 'bootstrap', 'key'].join('-')
const BOOTSTRAP_URL = `http://127.0.0.1:4567/?key=${BOOTSTRAP_KEY}`
const HOST: RoostProxyHost = {
  url: 'http://127.0.0.1:3080/',
  cookie: 'dsh-desktop-session=host-private',
  generation: 1,
}

function setupResponse(url = BOOTSTRAP_URL): Response {
  return Response.json({ ok: true, desktopManaged: true, url, desktopUrl: 'dsh-app://roost/' })
}

function bootstrapResponse(sid = PRIVATE_SID): Response {
  return new Response(null, {
    status: 302,
    headers: {
      location: '/',
      'set-cookie': `roost_sid=${sid}; HttpOnly; SameSite=Strict; Path=/`,
    },
  })
}

function protocolRequest(
  url: string,
  initiatorOrigin: string | undefined,
  init: RequestInit = {},
): RoostProtocolRequest {
  const request = new Request(url, init)
  return initiatorOrigin === undefined ? request : Object.assign(request, { initiatorOrigin })
}

function requestWithUrl(url: string, initiatorOrigin?: string): RoostProtocolRequest {
  const request = new Request('dsh-app://roost/')
  Object.defineProperty(request, 'url', { value: url })
  return initiatorOrigin === undefined ? request : Object.assign(request, { initiatorOrigin })
}

function proxyWith(fetchImplementation: typeof fetch, resolveHost: () => RoostProxyHost | undefined = () => HOST): RoostWebProxy {
  return new RoostWebProxy({ fetch: fetchImplementation, resolveHost })
}

function fetchTarget(input: URL | RequestInfo): string {
  if (typeof input === 'string') return input
  return input instanceof URL ? input.href : input.url
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('managed Roost bootstrap and forwarding', () => {
  it('keeps the Host credential, bootstrap key, and Roost cookie out of the renderer response', async () => {
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse())
      .mockResolvedValueOnce(new Response('{"ok":true}', {
        headers: {
          'content-encoding': 'gzip',
          'content-length': '999',
          'content-security-policy': "default-src 'self'",
          'content-type': 'application/json',
          connection: 'keep-alive',
          'set-cookie': `roost_sid=${ROTATED_SID}; Path=/`,
          'x-frame-options': 'SAMEORIGIN',
        },
      }))
    const proxy = proxyWith(fetchImplementation)
    const response = await proxy.handle(protocolRequest(
      'dsh-app://roost/api/state?bot=main',
      'dsh-app://roost',
      { headers: { accept: 'application/json', cookie: 'renderer-secret=must-not-forward' } },
    ))

    const [setupTarget, setupInit] = fetchImplementation.mock.calls[0] as [URL, RequestInit]
    expect(setupTarget.href).toBe('http://127.0.0.1:3080/roost/api/setup/embed')
    expect(new Headers(setupInit.headers).get('cookie')).toBe(HOST.cookie)
    expect(setupInit.redirect).toBe('manual')

    const [bootstrapTarget, bootstrapInit] = fetchImplementation.mock.calls[1] as [URL, RequestInit]
    expect(bootstrapTarget.href).toBe(BOOTSTRAP_URL)
    expect(new Headers(bootstrapInit.headers).get('cookie')).toBeNull()
    expect(bootstrapInit.redirect).toBe('manual')

    const [target, init] = fetchImplementation.mock.calls[2] as [URL, RequestInit]
    const headers = new Headers(init.headers)
    expect(target.href).toBe('http://127.0.0.1:4567/api/state?bot=main')
    expect(headers.get('cookie')).toBe(`roost_sid=${PRIVATE_SID}`)
    expect(headers.get('origin')).toBe('http://127.0.0.1:4567')
    expect(headers.get('referer')).toBe('http://127.0.0.1:4567/api/state?bot=main')
    expect(headers.get('renderer-secret')).toBeNull()
    for (const name of ['content-encoding', 'content-length', 'connection', 'set-cookie']) {
      expect(response.headers.get(name)).toBeNull()
    }
    expect(response.headers.get('content-security-policy')).toBe("default-src 'self'")
    expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN')
    const body = await response.text()
    expect(body).toBe('{"ok":true}')
    expect(body).not.toContain(BOOTSTRAP_KEY)
    expect(body).not.toContain(HOST.cookie)
  })

  it.each([
    ['external host', 'http://example.com:4567/?key=secret'],
    ['missing explicit port', 'http://127.0.0.1/?key=secret'],
    ['port zero', 'http://127.0.0.1:0/?key=secret'],
    ['non-root path', 'http://127.0.0.1:4567/panel?key=secret'],
    ['extra query', 'http://127.0.0.1:4567/?key=secret&next=external'],
    ['duplicate key', 'http://127.0.0.1:4567/?key=secret&key=other'],
    ['empty key', 'http://127.0.0.1:4567/?key='],
    ['username', 'http://user@127.0.0.1:4567/?key=secret'],
    ['userinfo', `http://user:${['fixture', 'value'].join('')}@127.0.0.1:4567/?key=secret`],
  ])('rejects an invalid backend URL: %s', async (_name, url) => {
    const fetchImplementation = vi.fn().mockResolvedValueOnce(setupResponse(url))
    const response = await proxyWith(fetchImplementation).handle(protocolRequest(
      'dsh-app://roost/',
      'dsh-app://app',
    ))
    expect(response.status).toBe(503)
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(await response.text()).not.toContain('secret')
    expect(fetchImplementation).toHaveBeenCalledTimes(1)
  })

  it('accepts the three loopback authorities with HTTP and HTTPS', async () => {
    for (const url of [
      'http://127.0.0.1:4567/?key=secret',
      'http://localhost:4567/?key=secret',
      'https://[::1]:4567/?key=secret',
    ]) {
      const fetchImplementation = vi.fn()
        .mockResolvedValueOnce(setupResponse(url))
        .mockResolvedValueOnce(bootstrapResponse())
        .mockResolvedValueOnce(new Response('ok'))
      const response = await proxyWith(fetchImplementation).handle(protocolRequest(
        'dsh-app://roost/',
        'dsh-app://app',
      ))
      expect(response.status).toBe(200)
    }
  })

  it('uses a keyless loopback origin without inventing a key or session cookie', async () => {
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse('http://127.0.0.1:15257/'))
      .mockResolvedValueOnce(new Response('default page'))
    const response = await proxyWith(fetchImplementation).handle(protocolRequest(
      'dsh-app://roost/',
      'dsh-app://app',
    ))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('default page')
    expect(fetchImplementation).toHaveBeenCalledTimes(2)
    const [target, init] = fetchImplementation.mock.calls[1] as [URL, RequestInit]
    expect(target.href).toBe('http://127.0.0.1:15257/')
    expect(new Headers(init.headers).get('cookie')).toBeNull()
  })

  it('does not follow a bootstrap redirect off the backend-owned origin', async () => {
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(new Response(null, {
        status: 302,
        headers: {
          location: 'http://external.example/login',
          'set-cookie': `roost_sid=${PRIVATE_SID}; Path=/`,
        },
      }))
    const response = await proxyWith(fetchImplementation).handle(protocolRequest(
      'dsh-app://roost/',
      'dsh-app://app',
    ))
    expect(response.status).toBe(503)
    expect(fetchImplementation).toHaveBeenCalledTimes(2)
  })
})

describe('managed Roost origin policy', () => {
  it.each([
    ['root', 'dsh-app://roost/#plugins', 'http://127.0.0.1:4567/'],
    ['explicit index', 'dsh-app://roost/index.html#plugins', 'http://127.0.0.1:4567/index.html'],
  ])('forwards the fixed plugins fragment on the %s page without sending it upstream', async (
    _name,
    url,
    expectedTarget,
  ) => {
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse())
      .mockResolvedValueOnce(new Response('plugins'))
    const response = await proxyWith(fetchImplementation).handle(
      requestWithUrl(url, 'dsh-app://app'),
    )

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('plugins')
    expect(fetchImplementation).toHaveBeenCalledTimes(3)
    for (const [input] of fetchImplementation.mock.calls) {
      expect(fetchTarget(input as URL | RequestInfo)).not.toContain('#')
    }
    const [target, init] = fetchImplementation.mock.calls[2] as [URL, RequestInit]
    const headers = new Headers(init.headers)
    expect(target.href).toBe(expectedTarget)
    expect(target.hash).toBe('')
    expect(headers.get('cookie')).toBe(`roost_sid=${PRIVATE_SID}`)
    expect(headers.get('origin')).toBe('http://127.0.0.1:4567')
    expect(headers.get('referer')).toBe(expectedTarget)
  })

  it.each([
    ['port', 'dsh-app://roost:4567/'],
    ['userinfo', 'dsh-app://user@roost/'],
    ['fragment', 'dsh-app://roost/#panel'],
    ['near-match plugins fragment', 'dsh-app://roost/#plugins?next=external'],
    ['foreign host plugins fragment', 'dsh-app://evil/#plugins'],
    ['port plugins fragment', 'dsh-app://roost:4567/#plugins'],
    ['userinfo plugins fragment', 'dsh-app://user@roost/#plugins'],
    ['dashboard plugins fragment', 'dsh-app://roost/dashboard#plugins'],
    ['api plugins fragment', 'dsh-app://roost/api/state#plugins'],
    ['index unsupported fragment', 'dsh-app://roost/index.html#panel'],
  ])('rejects an invalid managed-page %s authority', async (_name, url) => {
    const fetchImplementation = vi.fn()
    const response = await proxyWith(fetchImplementation).handle(requestWithUrl(url))
    expect(response.status).toBe(404)
    expect(fetchImplementation).not.toHaveBeenCalled()
  })

  it('does not accept the fixed fragment in a trusted-looking referer', async () => {
    const fetchImplementation = vi.fn()
    const response = await proxyWith(fetchImplementation).handle(new Request(
      'dsh-app://roost/api/state',
      { headers: { referer: 'dsh-app://roost/#plugins' } },
    ))
    expect(response.status).toBe(403)
    expect(fetchImplementation).not.toHaveBeenCalled()
  })

  it('rejects an external browser-owned initiator without contacting the Host', async () => {
    const fetchImplementation = vi.fn()
    const response = await proxyWith(fetchImplementation).handle(protocolRequest(
      'dsh-app://roost/api/state',
      'https://external.example',
    ))
    expect(response.status).toBe(403)
    expect(fetchImplementation).not.toHaveBeenCalled()
  })

  it('allows only the top application iframe navigation, then trusts Roost requests', async () => {
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse())
      .mockResolvedValueOnce(new Response('frame'))
      .mockResolvedValueOnce(new Response('updated'))
    const proxy = proxyWith(fetchImplementation)

    const navigation = await proxy.handle(protocolRequest('dsh-app://roost/', 'dsh-app://app'))
    expect(navigation.status).toBe(200)
    const rejected = await proxy.handle(protocolRequest('dsh-app://roost/api/state', 'dsh-app://app'))
    expect(rejected.status).toBe(403)
    const update = await proxy.handle(protocolRequest(
      'dsh-app://roost/api/update',
      'dsh-app://roost',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
    ))
    expect(update.status).toBe(200)
    const forwarded = fetchImplementation.mock.calls[3] as [URL, RequestInit]
    expect(new Headers(forwarded[1].headers).get('cookie')).toBe(`roost_sid=${PRIVATE_SID}`)
    expect(new Headers(forwarded[1].headers).get('origin')).toBe('http://127.0.0.1:4567')
  })

  it('keeps opaque sandbox requests at Origin null with no private cookie or trusted rewrite', async () => {
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse())
      .mockResolvedValueOnce(new Response('{"ok":true}', {
        headers: { 'access-control-allow-origin': 'null' },
      }))
    const response = await proxyWith(fetchImplementation).handle(protocolRequest(
      'dsh-app://roost/api/plugins/example/r/state?pt=page-token',
      'null',
      {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          cookie: 'renderer-secret=must-not-forward',
          origin: 'null',
          referer: 'null',
          'x-token': 'page-token',
        },
        body: '{}',
      },
    ))

    const [target, init] = fetchImplementation.mock.calls[2] as [URL, RequestInit]
    const headers = new Headers(init.headers)
    expect(target.href).toBe('http://127.0.0.1:4567/api/plugins/example/r/state?pt=page-token')
    expect(headers.get('cookie')).toBeNull()
    expect(headers.get('origin')).toBe('null')
    expect(headers.get('referer')).toBe('null')
    expect(headers.get('x-token')).toBe('page-token')
    expect(response.headers.get('access-control-allow-origin')).toBe('null')
  })

  it('never rotates the private cookie from an opaque sandbox response or 401', async () => {
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse(PRIVATE_SID))
      .mockResolvedValueOnce(new Response('denied', {
        status: 401,
        headers: { 'set-cookie': `roost_sid=${ROTATED_SID}; Path=/` },
      }))
      .mockResolvedValueOnce(new Response('private'))
    const proxy = proxyWith(fetchImplementation)

    const opaque = await proxy.handle(protocolRequest(
      'dsh-app://roost/api/plugins/example/r/state?pt=page-token',
      'null',
      { headers: { origin: 'null' } },
    ))
    expect(opaque.status).toBe(401)
    const trusted = await proxy.handle(protocolRequest('dsh-app://roost/api/state', 'dsh-app://roost'))
    expect(trusted.status).toBe(200)
    expect(fetchImplementation).toHaveBeenCalledTimes(4)
    const privateRequest = fetchImplementation.mock.calls[3] as [URL, RequestInit]
    expect(new Headers(privateRequest[1].headers).get('cookie')).toBe(`roost_sid=${PRIVATE_SID}`)
  })

  it('forwards the keyless login page and takes over a successful manual-login cookie', async () => {
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse('http://127.0.0.1:15257/'))
      .mockResolvedValueOnce(new Response('login required', { status: 401 }))
      .mockResolvedValueOnce(new Response('signed in', {
        headers: { 'set-cookie': `roost_sid=${PRIVATE_SID}; HttpOnly; SameSite=Strict; Path=/` },
      }))
      .mockResolvedValueOnce(new Response('dashboard'))
    const proxy = proxyWith(fetchImplementation)

    const login = await proxy.handle(protocolRequest('dsh-app://roost/', 'dsh-app://roost'))
    expect(login.status).toBe(401)
    expect(await login.text()).toBe('login required')
    expect(fetchImplementation).toHaveBeenCalledTimes(2)

    const submitted = await proxy.handle(protocolRequest(
      'dsh-app://roost/api/login',
      'dsh-app://roost',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"credential":"fixture"}',
      },
    ))
    expect(submitted.status).toBe(200)
    expect(submitted.headers.get('set-cookie')).toBeNull()
    const dashboard = await proxy.handle(protocolRequest('dsh-app://roost/', 'dsh-app://roost'))
    expect(await dashboard.text()).toBe('dashboard')

    expect(fetchImplementation).toHaveBeenCalledTimes(4)
    const authenticatedRequest = fetchImplementation.mock.calls[3] as [URL, RequestInit]
    expect(new Headers(authenticatedRequest[1].headers).get('cookie')).toBe(`roost_sid=${PRIVATE_SID}`)
  })

  it('accepts a browser-started no-Origin navigation with a trusted Roost referer', async () => {
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse())
      .mockResolvedValueOnce(new Response('page'))
    const response = await proxyWith(fetchImplementation).handle(new Request('dsh-app://roost/dashboard', {
      headers: { referer: 'dsh-app://roost/' },
    }))
    expect(response.status).toBe(200)
    const [target, init] = fetchImplementation.mock.calls[2] as [URL, RequestInit]
    expect(target.href).toBe('http://127.0.0.1:4567/dashboard')
    expect(new Headers(init.headers).get('cookie')).toBe(`roost_sid=${PRIVATE_SID}`)
  })

  it('rejects an unsafe request with no browser-owned initiator', async () => {
    const fetchImplementation = vi.fn()
    const response = await proxyWith(fetchImplementation).handle(new Request('dsh-app://roost/api/update', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }))
    expect(response.status).toBe(403)
    expect(fetchImplementation).not.toHaveBeenCalled()
  })

  it('maps same-origin redirects to the managed page and rejects external redirects', async () => {
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse())
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: '/login?next=state' } }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://external.example/' } }))
    const proxy = proxyWith(fetchImplementation)

    const owned = await proxy.handle(protocolRequest('dsh-app://roost/dashboard', 'dsh-app://roost'))
    expect(owned.status).toBe(302)
    expect(owned.headers.get('location')).toBe('dsh-app://roost/login?next=state')
    const external = await proxy.handle(protocolRequest('dsh-app://roost/dashboard', 'dsh-app://roost'))
    expect(external.status).toBe(503)
    expect(external.headers.get('location')).toBeNull()
  })
})

describe('managed Roost streaming and recovery', () => {
  it('shares initialization without letting one cancelled renderer abort another request', async () => {
    const setup = Promise.withResolvers<Response>()
    const fetchImplementation = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const target = fetchTarget(input)
      if (target.endsWith('/roost/api/setup/embed')) return setup.promise
      if (target === BOOTSTRAP_URL) return bootstrapResponse()
      if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError')
      return new Response('ok')
    })
    const proxy = proxyWith(fetchImplementation)
    const firstController = new AbortController()
    const first = proxy.handle(protocolRequest(
      'dsh-app://roost/',
      'dsh-app://roost',
      { signal: firstController.signal },
    ))
    const second = proxy.handle(protocolRequest('dsh-app://roost/', 'dsh-app://roost'))
    firstController.abort()
    setup.resolve(setupResponse())

    const [firstResponse, secondResponse] = await Promise.all([first, second])
    expect(firstResponse.status).toBe(503)
    expect(secondResponse.status).toBe(200)
    const thirdResponse = await proxy.handle(protocolRequest('dsh-app://roost/', 'dsh-app://roost'))
    expect(thirdResponse.status).toBe(200)
    expect(fetchImplementation.mock.calls.filter(([input]) => fetchTarget(input).endsWith('/roost/api/setup/embed'))).toHaveLength(1)
    expect(fetchImplementation.mock.calls.filter(([input]) => fetchTarget(input) === BOOTSTRAP_URL)).toHaveLength(1)
  })

  it('streams SSE chunks and propagates the renderer abort signal', async () => {
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: status\ndata: ready\n\n'))
        controller.close()
      },
    })
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse())
      .mockResolvedValueOnce(new Response(body, {
        headers: { 'cache-control': 'no-cache', 'content-type': 'text/event-stream' },
      }))
    const controller = new AbortController()
    const request = protocolRequest(
      'dsh-app://roost/api/stream?bot=main',
      'dsh-app://roost',
      { signal: controller.signal },
    )
    const response = await proxyWith(fetchImplementation).handle(request)
    const [, init] = fetchImplementation.mock.calls[2] as [URL, RequestInit]
    expect(init.signal).toBe(request.signal)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(await response.text()).toContain('data: ready')
    controller.abort()
    expect(controller.signal.aborted).toBe(true)
  })

  it('returns a credential-free 503, never replays POST, and reparses the origin next time', async () => {
    const movedUrl = 'http://localhost:4568/?key=moved'
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse())
      .mockRejectedValueOnce(new Error(`connect ECONNREFUSED ${BOOTSTRAP_URL}`))
      .mockResolvedValueOnce(setupResponse(movedUrl))
      .mockResolvedValueOnce(bootstrapResponse(ROTATED_SID))
      .mockResolvedValueOnce(new Response('recovered'))
    const proxy = proxyWith(fetchImplementation)
    const response = await proxy.handle(protocolRequest(
      'dsh-app://roost/api/update',
      'dsh-app://roost',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"once":true}' },
    ))
    expect(response.status).toBe(503)
    expect(response.headers.get('content-type')).toContain('text/html')
    const body = await response.text()
    expect(body).toContain('Roost is temporarily unavailable')
    expect(body).not.toContain(BOOTSTRAP_KEY)
    expect(body).not.toContain(HOST.cookie)
    expect(fetchImplementation).toHaveBeenCalledTimes(3)

    const next = await proxy.handle(protocolRequest('dsh-app://roost/api/state', 'dsh-app://roost'))
    expect(next.status).toBe(200)
    expect(await next.text()).toBe('recovered')
    expect(fetchImplementation).toHaveBeenCalledTimes(6)
    const [retriedTarget, retriedInit] = fetchImplementation.mock.calls[5] as [URL, RequestInit]
    expect(retriedTarget.href).toBe('http://localhost:4568/api/state')
    expect(new Headers(retriedInit.headers).get('cookie')).toBe(`roost_sid=${ROTATED_SID}`)
  })

  it('retries one GET after 401 with a fresh private session', async () => {
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse(PRIVATE_SID))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(setupResponse('http://localhost:4567/?key=rotated'))
      .mockResolvedValueOnce(bootstrapResponse(ROTATED_SID))
      .mockResolvedValueOnce(new Response('recovered'))
    const response = await proxyWith(fetchImplementation).handle(protocolRequest(
      'dsh-app://roost/api/state',
      'dsh-app://roost',
    ))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('recovered')
    expect(fetchImplementation).toHaveBeenCalledTimes(6)
    const firstRequest = fetchImplementation.mock.calls[2] as [URL, RequestInit]
    const retriedRequest = fetchImplementation.mock.calls[5] as [URL, RequestInit]
    expect(new Headers(firstRequest[1].headers).get('cookie')).toBe(`roost_sid=${PRIVATE_SID}`)
    expect(new Headers(retriedRequest[1].headers).get('cookie')).toBe(`roost_sid=${ROTATED_SID}`)
  })

  it('does not replay a POST after 401 and rebuilds only on the next request', async () => {
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse())
      .mockResolvedValueOnce(new Response('unauthorized', { status: 401 }))
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse(ROTATED_SID))
      .mockResolvedValueOnce(new Response('next'))
    const proxy = proxyWith(fetchImplementation)

    const rejected = await proxy.handle(protocolRequest(
      'dsh-app://roost/api/update',
      'dsh-app://roost',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"once":true}' },
    ))
    expect(rejected.status).toBe(401)
    expect(fetchImplementation).toHaveBeenCalledTimes(3)

    const next = await proxy.handle(protocolRequest('dsh-app://roost/api/state', 'dsh-app://roost'))
    expect(next.status).toBe(200)
    expect(await next.text()).toBe('next')
    expect(fetchImplementation).toHaveBeenCalledTimes(6)
  })

  it('rebuilds after a Host lifecycle change without reusing the old cookie', async () => {
    let currentHost = HOST
    const fetchImplementation = vi.fn()
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse(PRIVATE_SID))
      .mockResolvedValueOnce(new Response('old'))
      .mockResolvedValueOnce(setupResponse())
      .mockResolvedValueOnce(bootstrapResponse(ROTATED_SID))
      .mockResolvedValueOnce(new Response('new'))
    const proxy = proxyWith(fetchImplementation, () => currentHost)
    await proxy.handle(protocolRequest('dsh-app://roost/', 'dsh-app://roost'))

    currentHost = { ...HOST, generation: 2 }
    const response = await proxy.handle(protocolRequest('dsh-app://roost/', 'dsh-app://roost'))
    expect(await response.text()).toBe('new')
    const secondHostRequest = fetchImplementation.mock.calls[5] as [URL, RequestInit]
    expect(new Headers(secondHostRequest[1].headers).get('cookie')).toBe(`roost_sid=${ROTATED_SID}`)
  })
})
