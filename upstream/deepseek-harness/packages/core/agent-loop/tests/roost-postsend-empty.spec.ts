import {
  mkdirSync,
  mkdtempSync,
  rmSync,
} from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import {
  createUserMessage,
  EMPTY_RESPONSE_CODE,
  LlmRuntime,
  resolveRetryPolicy,
} from '@deepseek-ai/dsh-llm'
import type {
  ResolvedRetryPolicy,
  StreamChunk,
} from '@deepseek-ai/dsh-llm'
import SessionStore, { type SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import {
  describe,
  expect,
  it,
  onTestFinished,
} from 'vitest'
import * as retry from '../../../llm/llm-retry/src/index.ts'
import {
  MockAdapter,
  textResponse,
  toolCallResponse,
} from './mock-adapter.ts'

interface TurnRunner {
  run(
    agent: Agent,
    text: string,
    options?: {
      readonly flush?: boolean
      readonly retryEmptyThinking?: boolean
      readonly timeoutMs?: number
    },
  ): Promise<string>
  noteActivity(sessionId: SessionId): boolean
  dispose(): void
}

interface TurnRunnerOptions {
  readonly ctx: Context
  readonly timeoutSec: number
  readonly upstreamRetry: {
    readonly enabled: false
    readonly attempts: 0
    readonly delayMs: number
    readonly budgetSec: number
  }
}

interface TurnRunnerModule {
  createTurnRunner(options: TurnRunnerOptions): TurnRunner
}

const testTempRoot = fileURLToPath(new URL('../../../../../../.test-tmp/', import.meta.url))
const turnRunnerModuleUrl = new URL('../../../../../dsh-roost/src/turn.js', import.meta.url)
const retryPolicy = resolveRetryPolicy({
  mode: 'normal',
  maxRetries: 1,
  retryableCodes: [EMPTY_RESPONSE_CODE],
  backoff: {
    initialDelayMs: 1,
    maxDelayMs: 1,
    jitterRatio: 0,
  },
}, 'roost post-send offline regression')

class RetryingMockAdapter extends MockAdapter {
  override providerRetryPolicy(): ResolvedRetryPolicy {
    return retryPolicy
  }
}

function emptyResponse(): StreamChunk[] {
  return [
    { type: 'usage', usage: { inputTokens: 10, outputTokens: 0 } },
    {
      type: 'finish',
      reason: {
        kind: 'error',
        failure: {
          message: 'model returned a completed response with no content',
          code: EMPTY_RESPONSE_CODE,
        },
      },
    },
  ]
}

function useIsolatedRoostData(): void {
  mkdirSync(testTempRoot, { recursive: true })
  const dataDir = mkdtempSync(join(testTempRoot, 'roost-postsend-'))
  const previous = process.env.DSH_ROOST_DATA
  process.env.DSH_ROOST_DATA = dataDir
  onTestFinished(() => {
    if (previous === undefined) delete process.env.DSH_ROOST_DATA
    else process.env.DSH_ROOST_DATA = previous

    const root = resolve(testTempRoot)
    const target = resolve(dataDir)
    if (relative(root, target).startsWith(`..${sep}`) || relative(root, target) === '..') {
      throw new Error(`refusing to remove test data outside ${root}: ${target}`)
    }
    rmSync(target, { recursive: true, force: true })
  })
}

async function createTurnRunner(ctx: Context): Promise<TurnRunner> {
  const turnRunnerModule = await import(/* @vite-ignore */ turnRunnerModuleUrl.href) as TurnRunnerModule
  return turnRunnerModule.createTurnRunner({
    ctx,
    timeoutSec: 5,
    upstreamRetry: {
      enabled: false,
      attempts: 0,
      delayMs: 1,
      budgetSec: 10,
    },
  })
}

async function harness(adapter: RetryingMockAdapter) {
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
  const runner = await createTurnRunner(ctx)
  onTestFinished(() => { runner.dispose() })

  const agent = await ctx.agentLoop.create(
    brandString<SessionId>('roost-postsend-empty'),
    { provider: 'mock', model: 'mock' },
  )
  return { ctx, runner, agent }
}

function registerSendTool(
  ctx: Context,
  runner: TurnRunner,
  agent: Agent,
  sendSucceeds: boolean,
  onSuccessfulSend?: (call: number) => void,
): { noteActivityCalls: number; deliveredTexts: string[] } {
  const state = { noteActivityCalls: 0, deliveredTexts: [] as string[] }
  ctx.tools.register(defineContentToolFixture({
    name: 'qq_send',
    description: 'Record a successful outbound test message.',
    parameters: {
      text: { type: 'string', required: true },
    },
    async execute(args) {
      if (sendSucceeds) {
        runner.noteActivity(agent.session.id)
        state.noteActivityCalls += 1
        state.deliveredTexts.push(args.text)
        onSuccessfulSend?.(state.noteActivityCalls)
      }
      return [{ type: 'text', text: sendSucceeds ? 'sent' : 'send failed' }]
    },
  }))
  return state
}

describe('Roost post-send empty response integration', () => {
  it('completes once after a successful send without entering llm-retry, then runs the next turn', async () => {
    useIsolatedRoostData()
    const adapter = new RetryingMockAdapter([
      toolCallResponse('send-1', 'qq_send', { text: 'already delivered' }),
      emptyResponse(),
      textResponse('next turn'),
    ])
    const { ctx, runner, agent } = await harness(adapter)
    const sendState = registerSendTool(ctx, runner, agent, true)

    await expect(runner.run(agent, 'first')).resolves.toBe('')

    expect(sendState.noteActivityCalls).toBe(1)
    expect(adapter.requests).toHaveLength(2)
    expect(agent.session.snapshotEvents().some(event => event.type === 'llm/retry')).toBe(false)
    expect(agent.session.snapshotEvents().find(event => event.type === 'turn/end')).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'completed' } },
    })

    await expect(runner.run(agent, 'second')).resolves.toBe('next turn')

    expect(adapter.requests).toHaveLength(3)
    expect(agent.session.snapshotEvents().filter(event => event.type === 'turn/end').map(event => (
      event.type === 'turn/end' ? event.data.reason.kind : undefined
    ))).toEqual(['completed', 'completed'])
  })

  it('re-establishes post-send completion after steer input is handled by another send', async () => {
    useIsolatedRoostData()
    const adapter = new RetryingMockAdapter([
      toolCallResponse('send-before-steer', 'qq_send', { text: 'first delivery' }),
      toolCallResponse('send-after-steer', 'qq_send', { text: 'second delivery' }),
      emptyResponse(),
    ])
    const { ctx, runner, agent } = await harness(adapter)
    const steered = createUserMessage({
      content: [{ type: 'text', text: 'new message arriving during the first send' }],
      source: { kind: 'user' },
    })
    const sendState = registerSendTool(ctx, runner, agent, true, (call) => {
      if (call === 1) agent.steer(steered)
    })

    await expect(runner.run(agent, 'first')).resolves.toBe('')

    expect(sendState.noteActivityCalls).toBe(2)
    expect(sendState.deliveredTexts).toEqual(['first delivery', 'second delivery'])
    expect(adapter.requests).toHaveLength(3)
    expect(agent.session.snapshotEvents().some(event => event.type === 'llm/retry')).toBe(false)
    expect(agent.inbox.nextStep).toHaveLength(0)
    expect(agent.inbox.nextTurn).toHaveLength(0)
    expect(agent.session.snapshotEvents().flatMap(event => (
      event.type === 'user/message'
        ? event.data.content.flatMap(block => block.type === 'text' ? [block.text] : [])
        : []
    ))).toContain('new message arriving during the first send')
    expect(agent.session.snapshotEvents().filter(event => event.type === 'turn/start')).toHaveLength(1)
    expect(agent.session.snapshotEvents().find(event => event.type === 'turn/end')).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'completed' } },
    })
  })

  it('continues the same turn when steer arrives during the post-send empty request', async () => {
    useIsolatedRoostData()
    const steered = createUserMessage({
      content: [{ type: 'text', text: 'new message arriving during the empty request' }],
      source: { kind: 'user' },
    })
    const activeAgent: { current: Agent | undefined } = { current: undefined }
    const adapter = new RetryingMockAdapter([
      toolCallResponse('send-before-inflight-steer', 'qq_send', { text: 'first delivery' }),
      () => {
        if (activeAgent.current === undefined) throw new Error('agent was not initialized')
        activeAgent.current.steer(steered)
        return emptyResponse()
      },
      toolCallResponse('send-after-inflight-steer', 'qq_send', { text: 'second delivery' }),
      emptyResponse(),
    ])
    const { ctx, runner, agent } = await harness(adapter)
    activeAgent.current = agent
    const sendState = registerSendTool(ctx, runner, agent, true)

    await expect(runner.run(agent, 'first')).resolves.toBe('')

    expect(sendState.noteActivityCalls).toBe(2)
    expect(sendState.deliveredTexts).toEqual(['first delivery', 'second delivery'])
    expect(adapter.requests).toHaveLength(4)
    expect(agent.session.snapshotEvents().some(event => event.type === 'llm/retry')).toBe(false)
    expect(agent.inbox.nextStep).toHaveLength(0)
    expect(agent.inbox.nextTurn).toHaveLength(0)
    expect(agent.session.snapshotEvents().flatMap(event => (
      event.type === 'user/message'
        ? event.data.content.flatMap(block => block.type === 'text' ? [block.text] : [])
        : []
    ))).toContain('new message arriving during the empty request')
    expect(agent.session.snapshotEvents().filter(event => (
      event.type === 'step/start' && event.data.turn === 1
    )).map(event => event.type === 'step/start' ? event.data.step : undefined)).toEqual([1, 2, 3, 4])
    expect(agent.session.snapshotEvents().filter(event => event.type === 'turn/start')).toHaveLength(1)
    expect(agent.session.snapshotEvents().find(event => event.type === 'turn/end')).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'completed' } },
    })
  })

  it('keeps a queued next-turn followup after post-send completion', async () => {
    useIsolatedRoostData()
    const adapter = new RetryingMockAdapter([
      toolCallResponse('send-before-followup', 'qq_send', { text: 'delivered before followup' }),
      emptyResponse(),
      textResponse('queued reply'),
    ])
    const { ctx, runner, agent } = await harness(adapter)
    const queued = createUserMessage({
      content: [{ type: 'text', text: 'queued for the next turn' }],
      source: { kind: 'user' },
    })
    const sendState = registerSendTool(ctx, runner, agent, true, (call) => {
      if (call === 1) agent.followup(queued)
    })

    await expect(runner.run(agent, 'first')).resolves.toBe('')
    await agent.whenIdle()

    expect(sendState.noteActivityCalls).toBe(1)
    expect(adapter.requests).toHaveLength(3)
    expect(agent.session.snapshotEvents().some(event => event.type === 'llm/retry')).toBe(false)
    expect(agent.inbox.nextStep).toHaveLength(0)
    expect(agent.inbox.nextTurn).toHaveLength(0)
    expect(agent.session.snapshotEvents().flatMap(event => (
      event.type === 'user/message'
        ? event.data.content.flatMap(block => block.type === 'text' ? [block.text] : [])
        : []
    ))).toContain('queued for the next turn')
    expect(agent.session.snapshotEvents().filter(event => event.type === 'turn/end').map(event => (
      event.type === 'turn/end' ? event.data.reason.kind : undefined
    ))).toEqual(['completed', 'completed'])
    expect(agent.session.snapshotEvents().findLast(event => event.type === 'assistant/message')).toMatchObject({
      type: 'assistant/message',
      data: {
        turn: 2,
        message: { content: [{ type: 'text', text: 'queued reply' }] },
      },
    })
  })

  it('does not complete an empty response when the send did not report success', async () => {
    useIsolatedRoostData()
    const adapter = new RetryingMockAdapter([
      toolCallResponse('send-failed', 'qq_send', { text: 'not delivered' }),
      emptyResponse(),
      textResponse('retry recovered'),
    ])
    const { ctx, runner, agent } = await harness(adapter)
    const sendState = registerSendTool(ctx, runner, agent, false)

    await expect(runner.run(agent, 'first')).resolves.toBe('retry recovered')

    expect(sendState.noteActivityCalls).toBe(0)
    expect(adapter.requests).toHaveLength(3)
    expect(agent.session.snapshotEvents().filter(event =>
      event.type === 'llm/retry')).toHaveLength(1)
  })

  it('does not let a non-empty-request failure escape after a successful send', async () => {
    useIsolatedRoostData()
    const adapter = new RetryingMockAdapter([
      toolCallResponse('send-2', 'qq_send', { text: 'already delivered' }),
      [{
        type: 'finish',
        reason: {
          kind: 'error',
          failure: {
            message: 'server unavailable',
            code: 'SERVER',
          },
        },
      }],
    ])
    const { ctx, runner, agent } = await harness(adapter)
    const sendState = registerSendTool(ctx, runner, agent, true)

    await expect(runner.run(agent, 'first')).rejects.toMatchObject({
      kind: 'upstream',
      code: 'SERVER',
    })

    expect(sendState.noteActivityCalls).toBe(1)
    expect(adapter.requests).toHaveLength(2)
    expect(agent.session.snapshotEvents().some(event => event.type === 'llm/retry')).toBe(false)
    expect(agent.session.snapshotEvents().find(event => event.type === 'turn/end')).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'error' } },
    })
  })
})
