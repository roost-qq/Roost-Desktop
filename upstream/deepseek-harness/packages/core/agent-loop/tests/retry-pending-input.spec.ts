import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { createUserMessage, LlmError, LlmRuntime, resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { ResolvedRetryPolicy, StreamChunk } from '@deepseek-ai/dsh-llm'
import SessionStore, { type SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { brandString } from '@deepseek-ai/dsh-brand'
import { MockAdapter, textResponse } from './mock-adapter.ts'
import * as retry from '../../../llm/llm-retry/src/index.ts'

const retryPolicy = resolveRetryPolicy({
  mode: 'normal',
  maxRetries: 1,
  retryableCodes: ['RATE_LIMIT'],
  backoff: { initialDelayMs: 1, maxDelayMs: 1, jitterRatio: 0 },
}, 'retry-pending-input regression')

class RetryingMockAdapter extends MockAdapter {
  override providerRetryPolicy(): ResolvedRetryPolicy {
    return retryPolicy
  }
}

function rateLimited(): () => never {
  return () => {
    throw LlmError.fromFailure({ message: 'busy', code: 'RATE_LIMIT' })
  }
}

async function harness(script: ConstructorParameters<typeof MockAdapter>[0]) {
  const adapter = new RetryingMockAdapter(script)
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.llm.registerAdapter(['mock'], adapter)
  await ctx.plugin(Object.assign(async (inner: Context) => {
    await retry.apply(inner)
  }, { inject: retry.inject }))
  const agent = await ctx.agentLoop.create(
    brandString<SessionId>('retry-pending-input'),
    { provider: 'mock', model: 'mock' },
  )
  return { ctx, agent, adapter }
}

function userMessage(text: string) {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

function turnEndKinds(agent: Agent): (string | undefined)[] {
  return agent.session.snapshotEvents().map(event => (
    event.type === 'turn/end' ? event.data.reason.kind : undefined
  )).filter((kind): kind is string => kind !== undefined)
}

describe('pending input after an exhausted model-request retry', () => {
  it('runs a queued followup admitted while the retry was in flight after the failed turn ends', async () => {
    let agent: Agent | undefined
    const queueDuringRetry = (): StreamChunk[] => {
      agent?.followup(userMessage('next queued during retry'))
      return rateLimited()()
    }
    const h = await harness([rateLimited(), queueDuringRetry, textResponse('next turn ok')])
    agent = h.agent

    agent.followup(userMessage('first prompt'))
    await agent.whenIdle()

    expect(h.adapter.requests).toHaveLength(3)
    expect(h.adapter.requests[2]!.messages.flatMap(message => (
      message.role === 'user'
        ? message.content.flatMap(block => block.type === 'text' ? [block.text] : [])
        : []
    ))).toContain('next queued during retry')
    expect(turnEndKinds(agent)).toEqual(['error', 'completed'])
    expect(agent.inbox.nextTurn).toEqual([])
    expect(agent.inbox.nextStep).toEqual([])
    expect(agent.status).toBe('idle')
  })

  it('runs a steering input admitted while the retry was in flight after the failed turn ends', async () => {
    let agent: Agent | undefined
    const steerDuringRetry = (): StreamChunk[] => {
      agent?.steer(userMessage('steered during retry'))
      return rateLimited()()
    }
    const h = await harness([rateLimited(), steerDuringRetry, textResponse('steered turn ok')])
    agent = h.agent

    agent.followup(userMessage('first prompt'))
    await agent.whenIdle()

    expect(h.adapter.requests).toHaveLength(3)
    expect(h.adapter.requests[2]!.messages.flatMap(message => (
      message.role === 'user'
        ? message.content.flatMap(block => block.type === 'text' ? [block.text] : [])
        : []
    ))).toContain('steered during retry')
    expect(turnEndKinds(agent)).toEqual(['error', 'completed'])
    expect(agent.inbox.nextStep).toEqual([])
    expect(agent.status).toBe('idle')
  })
})
