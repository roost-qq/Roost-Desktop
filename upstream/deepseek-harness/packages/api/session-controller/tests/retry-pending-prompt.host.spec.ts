/** Prompt admission across an exhausted model-request retry on the real AgentLoop. */
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, LlmError, resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { ResolvedRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import { describe, expect, it, onTestFinished } from 'vitest'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import type { SessionPromptRequest, SessionRequestId } from '../src/types.ts'
import { createSessionTestRemote } from './test-remote.ts'
import * as retry from '../../../llm/llm-retry/src/index.ts'

const retryPolicy = resolveRetryPolicy({
  mode: 'normal',
  maxRetries: 1,
  retryableCodes: ['RATE_LIMIT'],
  backoff: { initialDelayMs: 20, maxDelayMs: 20, jitterRatio: 0 },
}, 'retry-pending-prompt regression')

class RetryingMockAdapter extends MockAdapter {
  override providerRetryPolicy(): ResolvedRetryPolicy {
    return retryPolicy
  }
}

function rateLimited(): () => never {
  return () => { throw LlmError.fromFailure({ message: 'busy', code: 'RATE_LIMIT' }) }
}

async function setup() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(Object.assign(async (inner: Context) => {
    await retry.apply(inner)
  }, { inject: retry.inject }))
  const adapter = new RetryingMockAdapter([rateLimited(), rateLimited(), textResponse('second ok'), textResponse('third ok')])
  ctx.effect(() => ctx.llm.registerAdapter(['mock'], adapter))
  const remote = await createSessionTestRemote(ctx, {
    defaultModelSelection: () => ({ provider: 'mock', model: 'mock' }),
    cwd: '/workspace',
  })
  const agent = await ctx.agentLoop.create(brandString<SessionId>('retry-pending-prompt'), { provider: 'mock', model: 'mock' })
  const request = (id: string, text: string): SessionPromptRequest => ({
    sessionId: agent.id,
    requestId: id as SessionRequestId,
    content: [{ type: 'text', text }],
    mode: 'queue',
  })
  return { ctx, remote, agent, adapter, request }
}

function userTexts(adapter: MockAdapter, index: number): string[] {
  return adapter.requests[index]!.messages.flatMap(message => (
    message.role === 'user'
      ? message.content.flatMap(block => block.type === 'text' ? [block.text] : [])
      : []
  ))
}

describe('prompt admission after an exhausted retry', () => {
  it('runs a same-session prompt admitted during the retry once the failed turn ends', async () => {
    const { ctx, remote, agent, adapter, request } = await setup()
    let second: Promise<unknown> | undefined
    ctx.on('session/event', (session, event) => {
      if (session === agent.session && event.type === 'llm/retry' && second === undefined) {
        second = remote.prompt(request('queued-during-retry', 'second during retry'))
      }
    })

    expect((await remote.prompt(request('first', 'first prompt'))).ok).toBe(true)
    await agent.whenIdle()
    expect(second).toBeDefined()
    expect(await second).toMatchObject({ ok: true, value: { accepted: true } })
    await agent.whenIdle()

    expect(adapter.requests).toHaveLength(3)
    expect(userTexts(adapter, 2)).toContain('second during retry')
    expect(agent.session.snapshotEvents().map(event => (
      event.type === 'turn/end' ? event.data.reason.kind : undefined
    )).filter((kind): kind is string => kind !== undefined)).toEqual(['error', 'completed'])
    expect(agent.inbox.nextTurn).toEqual([])
    expect(agent.status).toBe('idle')
  })

  it('admits and runs the next same-session prompt submitted after the failed turn', async () => {
    const { remote, agent, adapter, request } = await setup()

    expect((await remote.prompt(request('first', 'first prompt'))).ok).toBe(true)
    await agent.whenIdle()
    expect(adapter.requests).toHaveLength(2)
    expect(agent.status).toBe('idle')

    expect((await remote.prompt(request('after-failure', 'next after failure'))).ok).toBe(true)
    await agent.whenIdle()

    expect(adapter.requests).toHaveLength(3)
    expect(userTexts(adapter, 2)).toContain('next after failure')
    expect(agent.inbox.nextTurn).toEqual([])
  })
})
