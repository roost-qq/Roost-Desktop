import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createTurnRunner } from '../src/turn.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeHarness(t, { longTask = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'roost-postsend-empty-'));
  process.env.DSH_ROOST_DATA = dir;

  let sessionHandler = null;
  const requestEntries = [];
  const ctx = {
    on(type, fn, options) {
      const entry = { type, fn, options, active: true };
      if (type === 'session/event') sessionHandler = fn;
      if (type === 'agent/request-error') requestEntries.push(entry);
      return () => {
        entry.active = false;
        if (type === 'session/event' && sessionHandler === fn) sessionHandler = null;
      };
    },
    sessions: { flush: async () => {} },
  };
  const runner = createTurnRunner({
    ctx,
    timeoutSec: 60,
    upstreamRetry: { enabled: false },
    longTask: () => ({
      enabled: longTask,
      idleSec: 300,
      remindSec: 240,
      hardCapSec: 1800,
    }),
  });
  const agent = {
    session: { id: 'S1' },
    inbox: { nextStep: [], nextTurn: [] },
    followup: async () => {},
  };

  t.after(() => {
    runner.dispose();
    rmSync(dir, { recursive: true, force: true });
  });

  const emit = (event, session = agent.session) => {
    assert.equal(typeof sessionHandler, 'function', 'session/event listener should be registered');
    sessionHandler(session, event);
  };
  const startRun = () => {
    const promise = runner.run(agent, 'test prompt');
    promise.catch(() => {});
    return { promise };
  };
  const requestError = async (overrides = {}) => {
    const entry = requestEntries.findLast((item) => item.active);
    assert.ok(entry, 'agent/request-error listener should be active');
    let nextCalls = 0;
    const payload = {
      agent,
      turn: 1,
      step: 2,
      provider: 'test',
      failure: { code: 'EMPTY_RESPONSE' },
      retryPolicy: undefined,
      signal: new AbortController().signal,
      ...overrides,
    };
    const action = await entry.fn(payload, async () => {
      nextCalls += 1;
      return undefined;
    });
    return { action, nextCalls, entry };
  };

  return {
    dir,
    runner,
    agent,
    ctx,
    emit,
    startRun,
    requestError,
    requestEntries,
  };
}

const turnStart = (turn) => ({ type: 'turn/start', data: { turn } });
const stepStart = (turn, step) => ({ type: 'step/start', data: { turn, step } });
const stepEnd = (turn, step) => ({ type: 'step/end', data: { turn, step } });
const turnEnd = (turn) => ({ type: 'turn/end', data: { turn, reason: { kind: 'completed' } } });

function userMessage(kind, text = 'context') {
  return {
    type: 'user/message',
    data: {
      id: `u-${kind}`,
      role: 'user',
      source: { kind },
      content: [{ type: 'text', text }],
    },
  };
}

function assistantTools(turn, step, calls) {
  return {
    type: 'assistant/message',
    data: {
      turn,
      step,
      message: {
        id: `a-${turn}-${step}`,
        role: 'assistant',
        source: { kind: 'model', provider: 'test', model: 'test' },
        content: calls.map(({ id, name }) => ({
          type: 'tool-call',
          id,
          name,
          arguments: '{}',
        })),
      },
      stream: [],
    },
  };
}

function toolCall(turn, step, { id, name }) {
  return {
    type: 'tool/call',
    data: { turn, step, callId: id, name, arguments: '{}' },
  };
}

function toolResult(turn, step, { id, isError = false, text = '{"ok":true}' }) {
  const message = {
    id: `r-${id}`,
    role: 'tool',
    source: { kind: 'tool', callId: id },
    toolCallId: id,
    content: [{ type: 'text', text }],
  };
  if (isError) message.isError = true;
  return { type: 'tool/result', data: { turn, step, message } };
}

function sendBatch(h, turn, step, calls) {
  h.emit(assistantTools(turn, step, calls));
  for (const call of calls) {
    h.emit(toolCall(turn, step, call));
    if (call.success !== false) h.runner.noteActivity('S1');
    h.emit(toolResult(turn, step, call));
  }
  h.emit(stepEnd(turn, step));
}

function beginInitialStep(h, turn = 1, step = 1) {
  h.emit(turnStart(turn));
  h.emit(stepStart(turn, step));
  h.emit(userMessage('roost', 'hello'));
}

function beginEmptyStep(h, turn = 1, step = 2, contexts = true) {
  h.emit(stepStart(turn, step));
  if (contexts) {
    h.emit(userMessage('runtime-context'));
    h.emit(userMessage('time-context'));
  }
  h.emit({
    type: 'assistant/attempt',
    data: { turn, step, stream: [] },
  });
}

async function finishCompleted(h, promise, turn = 1, step = 2) {
  h.emit(stepEnd(turn, step));
  h.emit(turnEnd(turn));
  await tick();
  assert.equal(await promise, '');
}

test('精确正例：纯 qq_send 完整成功后，紧邻 step 的 EMPTY_RESPONSE 返回 complete', async (t) => {
  const h = makeHarness(t);
  const { promise } = h.startRun();
  await tick();
  beginInitialStep(h);
  sendBatch(h, 1, 1, [{ id: 'q1', name: 'qq_send' }]);
  beginEmptyStep(h);

  const result = await h.requestError();
  assert.deepEqual(result.action, { kind: 'complete' });
  assert.equal(result.nextCalls, 0);
  assert.equal(result.entry.options?.prepend, true);
  await finishCompleted(h, promise);
});

test('多段 qq_send 全部成功后才允许空收尾', async (t) => {
  const h = makeHarness(t);
  const { promise } = h.startRun();
  await tick();
  beginInitialStep(h);
  sendBatch(h, 1, 1, [
    { id: 'q1', name: 'qq_send' },
    { id: 'q2', name: 'qq_send' },
    { id: 'q3', name: 'qq_send' },
  ]);
  beginEmptyStep(h);

  const result = await h.requestError();
  assert.deepEqual(result.action, { kind: 'complete' });
  assert.equal(result.nextCalls, 0);
  await finishCompleted(h, promise);
});

test('没有成功 noteActivity 时交回 next，包含正常返回的 {ok:false}', async (t) => {
  const h = makeHarness(t);
  h.startRun();
  await tick();
  beginInitialStep(h);
  sendBatch(h, 1, 1, [{
    id: 'q1',
    name: 'qq_send',
    success: false,
    text: '{"ok":false}',
  }]);
  beginEmptyStep(h);

  const result = await h.requestError();
  assert.equal(result.action, undefined);
  assert.equal(result.nextCalls, 1);
});

test('qq_send 的 tool/result.isError 为 true 时不收尾', async (t) => {
  const h = makeHarness(t);
  h.startRun();
  await tick();
  beginInitialStep(h);
  sendBatch(h, 1, 1, [{ id: 'q1', name: 'qq_send', isError: true }]);
  beginEmptyStep(h);

  const result = await h.requestError();
  assert.equal(result.action, undefined);
  assert.equal(result.nextCalls, 1);
});

test('非 EMPTY_RESPONSE 的真实错误、abort 和 longTask 都交回 next', async (t) => {
  for (const mode of ['network', 'aborted', 'long-task']) {
    const h = makeHarness(t, { longTask: mode === 'long-task' });
    h.startRun();
    await tick();
    beginInitialStep(h);
    sendBatch(h, 1, 1, [{ id: 'q1', name: 'qq_send' }]);
    beginEmptyStep(h);
    const overrides = {};
    if (mode === 'network') overrides.failure = { code: 'SERVER' };
    if (mode === 'aborted') {
      const controller = new AbortController();
      controller.abort();
      overrides.signal = controller.signal;
    }
    const result = await h.requestError(overrides);
    assert.equal(result.action, undefined, mode);
    assert.equal(result.nextCalls, 1, mode);
    h.runner.dispose();
  }
});

test('不同 agent、turn 或非相邻 step 都不会命中', async (t) => {
  const h = makeHarness(t);
  h.startRun();
  await tick();
  beginInitialStep(h);
  sendBatch(h, 1, 1, [{ id: 'q1', name: 'qq_send' }]);

  const otherAgent = { ...h.agent, session: { id: 'S1' } };
  let result = await h.requestError({ agent: otherAgent });
  assert.equal(result.nextCalls, 1, 'different agent');
  result = await h.requestError({ turn: 3 });
  assert.equal(result.nextCalls, 1, 'different turn');

  h.emit(stepStart(1, 3));
  h.emit(userMessage('runtime-context'));
  result = await h.requestError({ turn: 1, step: 3 });
  assert.equal(result.nextCalls, 1, 'non-adjacent step');
});

test('前一 step 混合其他工具或 qq_close 时都不视为纯发送批', async (t) => {
  for (const extra of ['chat_look', 'qq_close']) {
    const h = makeHarness(t);
    h.startRun();
    await tick();
    beginInitialStep(h);
    sendBatch(h, 1, 1, [
      { id: 'q1', name: 'qq_send' },
      { id: 'x1', name: extra },
    ]);
    beginEmptyStep(h);
    const result = await h.requestError();
    assert.equal(result.action, undefined, extra);
    assert.equal(result.nextCalls, 1, extra);
    h.runner.dispose();
  }
});

test('当前 failed step 已有其他工具工作时不截断后续真实多步', async (t) => {
  const h = makeHarness(t);
  h.startRun();
  await tick();
  beginInitialStep(h);
  sendBatch(h, 1, 1, [{ id: 'q1', name: 'qq_send' }]);
  beginEmptyStep(h);
  h.emit(toolCall(1, 2, { id: 'look', name: 'chat_look' }));

  const result = await h.requestError();
  assert.equal(result.action, undefined);
  assert.equal(result.nextCalls, 1);
});

test('旧候选遇到当前 step 实际消费的新 user 输入后不能吞掉空请求', async (t) => {
  const h = makeHarness(t);
  h.startRun();
  await tick();
  beginInitialStep(h);
  sendBatch(h, 1, 1, [{ id: 'q1', name: 'qq_send' }]);
  beginEmptyStep(h);
  h.emit(userMessage('roost', 'new input'));

  const result = await h.requestError();
  assert.equal(result.action, undefined);
  assert.equal(result.nextCalls, 1);
});

test('新 step 先接收真实输入、再成功 qq_send 后恢复空收尾资格', async (t) => {
  const h = makeHarness(t);
  const { promise } = h.startRun();
  await tick();
  beginInitialStep(h);
  sendBatch(h, 1, 1, [{ id: 'q1', name: 'qq_send' }]);

  h.emit(stepStart(1, 2));
  h.emit(userMessage('roost', 'new request'));
  sendBatch(h, 1, 2, [{ id: 'q2', name: 'qq_send' }]);
  beginEmptyStep(h, 1, 3);

  const result = await h.requestError({ turn: 1, step: 3 });
  assert.deepEqual(result.action, { kind: 'complete' });
  assert.equal(result.nextCalls, 0);
  await finishCompleted(h, promise, 1, 3);
});

test('nextStep/nextTurn 排队允许当前 complete，middleware 不消费或修改队列', async (t) => {
  const h = makeHarness(t);
  const { promise } = h.startRun();
  await tick();
  beginInitialStep(h);
  sendBatch(h, 1, 1, [{ id: 'q1', name: 'qq_send' }]);
  beginEmptyStep(h);
  const inserted = {
    id: 'queued',
    role: 'user',
    source: { kind: 'roost' },
    content: [{ type: 'text', text: 'queued request' }],
  };
  h.emit({
    type: 'agent/inbox/spliced',
    data: { target: 'next-step', start: 0, inserted: [inserted] },
  });
  h.emit({
    type: 'agent/inbox/spliced',
    data: { target: 'next-turn', start: 0, inserted: [inserted] },
  });
  h.agent.inbox.nextStep.push(inserted);
  h.agent.inbox.nextTurn.push(inserted);
  const nextStep = h.agent.inbox.nextStep;
  const nextTurn = h.agent.inbox.nextTurn;

  const result = await h.requestError();
  assert.deepEqual(result.action, { kind: 'complete' });
  assert.equal(result.nextCalls, 0);
  assert.equal(h.agent.inbox.nextStep, nextStep);
  assert.equal(h.agent.inbox.nextTurn, nextTurn);
  assert.deepEqual(h.agent.inbox.nextStep, [inserted]);
  assert.deepEqual(h.agent.inbox.nextTurn, [inserted]);
  await finishCompleted(h, promise);
});

test('当前 step 成功发送后又真实消费新 user 输入时仍不建立资格', async (t) => {
  const h = makeHarness(t);
  h.startRun();
  await tick();
  beginInitialStep(h);

  const call = { id: 'q1', name: 'qq_send' };
  h.emit(assistantTools(1, 1, [call]));
  h.emit(toolCall(1, 1, call));
  h.runner.noteActivity('S1');
  h.emit(toolResult(1, 1, call));
  h.emit(userMessage('roost', 'new input after send'));
  h.emit(stepEnd(1, 1));
  beginEmptyStep(h);

  const result = await h.requestError();
  assert.equal(result.action, undefined);
  assert.equal(result.nextCalls, 1);
});

test('正常工具多步继续；后续真实工具批之后空回复不再继承旧资格', async (t) => {
  const h = makeHarness(t);
  h.startRun();
  await tick();
  beginInitialStep(h);
  sendBatch(h, 1, 1, [{ id: 'q1', name: 'qq_send' }]);

  h.emit(stepStart(1, 2));
  h.emit(userMessage('runtime-context'));
  h.emit(assistantTools(1, 2, [{ id: 'look', name: 'chat_look' }]));
  h.emit(toolCall(1, 2, { id: 'look', name: 'chat_look' }));
  h.emit(toolResult(1, 2, { id: 'look' }));
  h.emit(stepEnd(1, 2));

  beginEmptyStep(h, 1, 3);
  const result = await h.requestError({ turn: 1, step: 3 });
  assert.equal(result.action, undefined);
  assert.equal(result.nextCalls, 1);
});

test('新 turn/start 清空旧候选，迟到的旧 step 事件不污染当前 turn', async (t) => {
  const h = makeHarness(t);
  h.startRun();
  await tick();
  beginInitialStep(h);
  sendBatch(h, 1, 1, [{ id: 'q1', name: 'qq_send' }]);

  h.emit(turnStart(2));
  h.emit(stepStart(2, 2));
  h.emit(toolCall(1, 1, { id: 'late', name: 'qq_send' }));
  h.emit(toolResult(1, 1, { id: 'late' }));
  h.emit(userMessage('runtime-context'));
  h.emit({
    type: 'assistant/attempt',
    data: { turn: 2, step: 2, stream: [] },
  });

  const result = await h.requestError({ turn: 2, step: 2 });
  assert.equal(result.action, undefined);
  assert.equal(result.nextCalls, 1);
});

test('旧无 turn/start 的 noteActivity 仍可按空正文成功收尾，但后续 turn/start 会清旧资格', async (t) => {
  const legacy = makeHarness(t);
  const legacyPromise = legacy.startRun().promise;
  legacy.runner.noteActivity('S1');
  legacy.emit(turnEnd(1));
  await tick();
  assert.equal(await legacyPromise, '');
  legacy.runner.dispose();

  const fresh = makeHarness(t);
  const freshPromise = fresh.startRun().promise.catch((error) => error);
  fresh.runner.noteActivity('S1');
  fresh.emit(turnStart(1));
  fresh.emit(stepStart(1, 1));
  fresh.emit(stepEnd(1, 1));
  fresh.emit(turnEnd(1));
  await tick();
  const error = await freshPromise;
  assert.equal(error.kind, 'empty');
});

test('没有成功 qq_send 的空正文仍按 empty 失败', async (t) => {
  const h = makeHarness(t);
  const promise = h.startRun().promise.catch((error) => error);
  beginInitialStep(h);
  h.emit(stepEnd(1, 1));
  h.emit(turnEnd(1));
  await tick();
  const error = await promise;
  assert.equal(error.kind, 'empty');
});

test('dispose 会注销 request-error middleware', async (t) => {
  const h = makeHarness(t);
  assert.equal(h.requestEntries.length, 1);
  const entry = h.requestEntries[0];
  assert.equal(entry.options?.prepend, true);
  h.runner.dispose();
  assert.equal(entry.active, false);
});
