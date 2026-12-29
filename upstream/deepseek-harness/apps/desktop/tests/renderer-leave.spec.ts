import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DESKTOP_RENDERER_LEAVE_TIMEOUT_MS,
  DesktopRendererLeaveCoordinator,
  isDesktopRendererLeaveRequest,
  isDesktopRendererLeaveResponse,
} from '../src/roost/renderer-leave.ts'

type SendRequest = Parameters<DesktopRendererLeaveCoordinator['request']>[0]

afterEach(() => {
  vi.useRealTimers()
})

describe('DesktopRendererLeaveCoordinator', () => {
  it('sends one narrow request and proceeds only on its matching true response', async () => {
    const coordinator = new DesktopRendererLeaveCoordinator()
    const send = vi.fn<SendRequest>()
    const result = coordinator.request(send)
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: 'quit' }))
    const request = send.mock.calls[0]![0]
    expect(coordinator.getPending()).toBe(request)
    expect(coordinator.respond({ requestId: 'stale', proceed: true })).toBe(false)
    expect(coordinator.respond({ requestId: request.requestId, proceed: true })).toBe(true)
    await expect(result).resolves.toBe(true)
    expect(coordinator.getPending()).toBeUndefined()
  })

  it('joins repeated quit attempts and cancels them on a false response', async () => {
    const coordinator = new DesktopRendererLeaveCoordinator()
    const send = vi.fn<SendRequest>()
    const first = coordinator.request(send)
    const second = coordinator.request(send)
    expect(second).toBe(first)
    expect(send).toHaveBeenCalledOnce()
    const request = send.mock.calls[0]![0]
    coordinator.respond({ requestId: request.requestId, proceed: false })
    await expect(first).resolves.toBe(false)
  })

  it('times out as cancellation and ignores a late response', async () => {
    vi.useFakeTimers()
    const coordinator = new DesktopRendererLeaveCoordinator()
    const send = vi.fn<SendRequest>()
    const result = coordinator.request(send)
    const request = send.mock.calls[0]![0]
    await vi.advanceTimersByTimeAsync(DESKTOP_RENDERER_LEAVE_TIMEOUT_MS)
    await expect(result).resolves.toBe(false)
    expect(coordinator.respond({ requestId: request.requestId, proceed: true })).toBe(false)
  })

  it('cancels on renderer loss, send failure, or disposal', async () => {
    const loss = new DesktopRendererLeaveCoordinator()
    const lost = loss.request(() => {})
    loss.cancel()
    await expect(lost).resolves.toBe(false)

    const failed = new DesktopRendererLeaveCoordinator()
    await expect(failed.request(() => { throw new Error('gone') })).resolves.toBe(false)

    const disposed = new DesktopRendererLeaveCoordinator()
    const pending = disposed.request(() => {})
    disposed.dispose()
    await expect(pending).resolves.toBe(false)
    disposed.dispose()
  })

  it('validates the request and response IPC shapes', () => {
    expect(isDesktopRendererLeaveRequest({ requestId: 'r', reason: 'quit' })).toBe(true)
    expect(isDesktopRendererLeaveRequest({ requestId: 'r', reason: 'close' })).toBe(false)
    expect(isDesktopRendererLeaveRequest({ requestId: '', reason: 'quit' })).toBe(false)
    expect(isDesktopRendererLeaveResponse({ requestId: 'r', proceed: false })).toBe(true)
    expect(isDesktopRendererLeaveResponse({ requestId: 'r', proceed: 'yes' })).toBe(false)
    expect(isDesktopRendererLeaveResponse(null)).toBe(false)
  })
})
