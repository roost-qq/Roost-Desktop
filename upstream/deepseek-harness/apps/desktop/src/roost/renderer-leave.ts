/** Narrow main-to-renderer coordination for a user-requested true quit. */

import type {
  DesktopRendererLeaveRequest,
  DesktopRendererLeaveResponse,
} from '../ipc.ts'

export type {
  DesktopRendererLeaveRequest,
  DesktopRendererLeaveResponse,
} from '../ipc.ts'

export const DESKTOP_RENDERER_LEAVE_TIMEOUT_MS = 30_000

/** Validate an untrusted IPC response before it can affect quit state. */
export function isDesktopRendererLeaveResponse(value: unknown): value is DesktopRendererLeaveResponse {
  if (typeof value !== 'object' || value === null) return false
  const response = value as Partial<DesktopRendererLeaveResponse>
  return typeof response.requestId === 'string'
    && response.requestId.length > 0
    && typeof response.proceed === 'boolean'
}

/** Validate the main-process payload before exposing it to the product listener. */
export function isDesktopRendererLeaveRequest(value: unknown): value is DesktopRendererLeaveRequest {
  if (typeof value !== 'object' || value === null) return false
  const request = value as Partial<DesktopRendererLeaveRequest>
  return typeof request.requestId === 'string'
    && request.requestId.length > 0
    && request.reason === 'quit'
}

let nextRequestId = 0

/**
 * One bounded leave request at a time. The renderer must explicitly answer
 * `proceed: true`; renderer loss, malformed/stale answers, disposal, and timeout
 * all cancel the quit by resolving false.
 */
export class DesktopRendererLeaveCoordinator {
  private pendingRequest:
    | {
        readonly request: DesktopRendererLeaveRequest
        readonly promise: Promise<boolean>
        readonly resolve: (proceed: boolean) => void
        readonly timeout: ReturnType<typeof setTimeout>
      }
    | undefined

  getPending(): DesktopRendererLeaveRequest | undefined {
    return this.pendingRequest?.request
  }

  request(
    send: (request: DesktopRendererLeaveRequest) => void,
    timeoutMs = DESKTOP_RENDERER_LEAVE_TIMEOUT_MS,
  ): Promise<boolean> {
    if (this.pendingRequest !== undefined) return this.pendingRequest.promise
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1) return Promise.resolve(false)

    const request = Object.freeze({
      requestId: `renderer-leave-${Date.now()}-${++nextRequestId}`,
      reason: 'quit' as const,
    })
    let resolveRequest!: (proceed: boolean) => void
    const promise = new Promise<boolean>((resolve) => { resolveRequest = resolve })
    const timeout = setTimeout(() => {
      this.finish(request.requestId, false)
    }, timeoutMs)
    this.pendingRequest = {
      request,
      promise,
      resolve: resolveRequest,
      timeout,
    }
    try {
      send(request)
    } catch {
      this.finish(request.requestId, false)
    }
    return promise
  }

  respond(response: DesktopRendererLeaveResponse): boolean {
    if (this.pendingRequest?.request.requestId !== response.requestId) return false
    this.finish(response.requestId, response.proceed)
    return true
  }

  cancel(): void {
    if (this.pendingRequest !== undefined) this.finish(this.pendingRequest.request.requestId, false)
  }

  dispose(): void {
    this.cancel()
  }

  private finish(requestId: string, proceed: boolean): void {
    const pending = this.pendingRequest
    if (pending?.request.requestId !== requestId) return
    this.pendingRequest = undefined
    clearTimeout(pending.timeout)
    pending.resolve(proceed)
  }
}
