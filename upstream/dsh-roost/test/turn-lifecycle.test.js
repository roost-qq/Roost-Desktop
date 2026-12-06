import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createTurnRunner } from '../src/turn.js';

function fakeDsh() {
  const handlers = [];
  const ctx = {
    on: (name, fn) => {
      handlers.push({ name, fn });
      return () => {};
    },
    sessions: { flush: async () => {} },
  };
  const emit = (session, event) => {
    for (const handler of handlers) {
      if (handler.name === 'session/event') handler.fn(session, event);
    }
  };
  return { ctx, emit };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('本地超时先移除 waiter，再同步取消并稳定 reject timeout', { timeout: 1000 }, async () => {
  const { ctx, emit } = fakeDsh();
  const runner = createTurnRunner({ ctx });
  const session = { id: 'timeout-sync-cancel' };
  const calls = [];
  const agent = {
    session,
    followup: () => new Promise(() => {}),
    cancel(cause, options) {
      calls.push({ cause, options, waiting: runner.isWaiting(session.id) });
      emit(session, {
        type: 'turn/end',
        data: {
          turn: 1,
          reason: {
            kind: 'aborted',
            reason: { kind: 'hook', reason: 'roost-turn-timeout' },
          },
        },
      });
    },
  };

  await assert.rejects(
    runner.run(agent, '在吗', { timeoutMs: 20 }),
    (e) => e.kind === 'timeout',
  );
  assert.deepEqual(calls, [
    {
      cause: { kind: 'hook', reason: 'roost-turn-timeout' },
      options: { keepInbox: true },
      waiting: false,
    },
  ]);
  assert.equal(runner.isWaiting(session.id), false);
  runner.dispose();
});

test('本地超时取消抛错时仍 reject timeout，日志不含错误正文', { timeout: 1000 }, async () => {
  const { ctx } = fakeDsh();
  const logs = [];
  const runner = createTurnRunner({
    ctx,
    log: { warn: (message) => logs.push(String(message)) },
  });
  const session = { id: 'timeout-cancel-throws' };
  const agent = {
    session,
    followup: () => new Promise(() => {}),
    cancel() {
      throw new Error('DO_NOT_LEAK');
    },
  };

  await assert.rejects(
    runner.run(agent, '在吗', { timeoutMs: 20 }),
    (e) => e.kind === 'timeout',
  );
  assert.deepEqual(logs, ['本地 turn 超时后取消 agent 失败']);
  assert.ok(!logs.join('\n').includes('DO_NOT_LEAK'));
  runner.dispose();
});

test('旧 attempt 的 followup 迟到失败不会结束新 attempt', { timeout: 1000 }, async () => {
  const { ctx, emit } = fakeDsh();
  const runner = createTurnRunner({ ctx });
  const session = { id: 'late-followup-reject' };
  const firstDelivery = deferred();
  let calls = 0;
  const agent = {
    session,
    followup() {
      calls += 1;
      return calls === 1 ? firstDelivery.promise : new Promise(() => {});
    },
    cancel() {},
  };

  await assert.rejects(
    runner.run(agent, '第一轮', { timeoutMs: 20 }),
    (e) => e.kind === 'timeout',
  );
  const second = runner.run(agent, '第二轮', { timeoutMs: 500 });
  emit(session, { type: 'turn/start', data: { turn: 2 } });
  firstDelivery.reject(new Error('迟到投递失败'));
  await wait(10);
  assert.equal(runner.isWaiting(session.id), true);

  emit(session, {
    type: 'assistant/message',
    data: { turn: 2, message: { content: [{ type: 'text', text: '第二轮完成' }] } },
  });
  emit(session, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } });
  assert.equal(await second, '第二轮完成');
  runner.dispose();
});

test('旧 attempt 的 followup 超时后才 resolve 不会继续 flush 新 attempt', { timeout: 1000 }, async () => {
  const { ctx, emit } = fakeDsh();
  const firstDelivery = deferred();
  let flushes = 0;
  ctx.sessions.flush = async () => {
    flushes += 1;
  };
  const runner = createTurnRunner({ ctx });
  const session = { id: 'late-followup-flush' };
  let calls = 0;
  const agent = {
    session,
    followup() {
      calls += 1;
      return calls === 1 ? firstDelivery.promise : Promise.resolve();
    },
    cancel() {},
  };

  await assert.rejects(
    runner.run(agent, '第一轮', { timeoutMs: 20 }),
    (e) => e.kind === 'timeout',
  );
  const second = runner.run(agent, '第二轮', { timeoutMs: 500 });
  emit(session, { type: 'turn/start', data: { turn: 2 } });
  await wait(5);
  assert.equal(flushes, 1);

  firstDelivery.resolve();
  await wait(10);
  assert.equal(flushes, 1, '旧投递不能在新 attempt 上补做 flush');

  emit(session, {
    type: 'assistant/message',
    data: { turn: 2, message: { content: [{ type: 'text', text: '第二轮完成' }] } },
  });
  emit(session, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } });
  assert.equal(await second, '第二轮完成');
  runner.dispose();
});

test('followup 投递失败会结束当前 run 且不产生 unhandled rejection', async (t) => {
  const unhandled = [];
  const onUnhandled = (error) => unhandled.push(error);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  const { ctx } = fakeDsh();
  const runner = createTurnRunner({ ctx, timeoutSec: 5 });
  const session = { id: 'followup-rejects' };
  const agent = {
    session,
    followup: async () => {
      throw new Error('DO_NOT_LEAK');
    },
  };

  await assert.rejects(
    runner.run(agent, '在吗'),
    (e) => e.kind === 'send-failed',
  );
  await wait(10);
  assert.deepEqual(unhandled, []);
  runner.dispose();
});

test('兼容旧事件：assistant 和 completed 都不带 turn 时仍保留正文', async () => {
  const { ctx, emit } = fakeDsh();
  const runner = createTurnRunner({ ctx, timeoutSec: 5 });
  const session = { id: 'legacy-no-turn' };
  const agent = {
    session,
    followup: async () => {},
  };

  const pending = runner.run(agent, '在吗');
  emit(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: '旧式回复' }] } },
  });
  emit(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } });

  assert.equal(await pending, '旧式回复');
  runner.dispose();
});

test('同一个 waiter 换 turn 时清空正文、工具后文本和思考累积', async () => {
  const { ctx, emit } = fakeDsh();
  const runner = createTurnRunner({ ctx, timeoutSec: 5 });
  const session = { id: 'turn-reset' };
  const agent = {
    session,
    followup: async () => {},
  };

  const pending = runner.run(agent, '在吗');
  emit(session, {
    type: 'assistant/message',
    data: {
      turn: 1,
      message: {
        content: [
          { type: 'reasoning', text: '最终：旧思考' },
          { type: 'text', text: '旧正文' },
        ],
      },
    },
  });
  emit(session, { type: 'turn/start', data: { turn: 2 } });
  emit(session, {
    type: 'assistant/message',
    data: { turn: 2, message: { content: [{ type: 'text', text: '新正文' }] } },
  });
  emit(session, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } });

  assert.equal(await pending, '新正文');
  runner.dispose();
});

test('同会话新 attempt 忽略旧 turn 的 assistant 和 turn/end', async () => {
  const { ctx, emit } = fakeDsh();
  const runner = createTurnRunner({ ctx, timeoutSec: 5 });
  const session = { id: 'stale-turn' };
  const agent = {
    session,
    followup: async () => {},
  };

  const first = runner.run(agent, '第一轮');
  emit(session, { type: 'turn/start', data: { turn: 1 } });
  emit(session, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '第一轮完成' }] } },
  });
  emit(session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
  assert.equal(await first, '第一轮完成');

  const second = runner.run(agent, '第二轮');
  emit(session, { type: 'turn/start', data: { turn: 2 } });
  emit(session, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '迟到旧正文' }] } },
  });
  emit(session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
  await wait(5);
  assert.equal(runner.isWaiting(session.id), true, '旧 turn 不能结束新 attempt');

  emit(session, {
    type: 'assistant/message',
    data: { turn: 2, message: { content: [{ type: 'text', text: '第二轮完成' }] } },
  });
  emit(session, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } });
  assert.equal(await second, '第二轮完成');
  runner.dispose();
});

test('超时取消后旧 turn/start 不能解除新 attempt 的 fresh-start 屏障', async () => {
  const { ctx, emit } = fakeDsh();
  const runner = createTurnRunner({ ctx });
  const session = { id: 'old-start-after-timeout' };
  const agent = {
    session,
    followup: () => new Promise(() => {}),
    cancel() {},
  };

  const first = runner.run(agent, '第一轮', { timeoutMs: 20 });
  emit(session, { type: 'turn/start', data: { turn: 1 } });
  emit(session, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '旧轮正文' }] } },
  });
  await assert.rejects(first, (e) => e.kind === 'timeout');

  const second = runner.run(agent, '第二轮', { timeoutMs: 500 });
  emit(session, { type: 'turn/start', data: { turn: 1 } });
  emit(session, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '迟到旧正文' }] } },
  });
  emit(session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
  await wait(5);
  assert.equal(runner.isWaiting(session.id), true);

  emit(session, { type: 'turn/start', data: { turn: 2 } });
  emit(session, {
    type: 'assistant/message',
    data: { turn: 2, message: { content: [{ type: 'text', text: '新轮正文' }] } },
  });
  emit(session, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } });
  assert.equal(await second, '新轮正文');
  runner.dispose();
});

test('空思考补发的旧 followup 迟到失败不会结束新 attempt', { timeout: 1000 }, async () => {
  const { ctx, emit } = fakeDsh();
  const runner = createTurnRunner({ ctx });
  const session = { id: 'empty-retry-late-reject' };
  const retryDelivery = deferred();
  let calls = 0;
  const agent = {
    session,
    followup() {
      calls += 1;
      if (calls === 1) return Promise.resolve();
      if (calls === 2) return retryDelivery.promise;
      return new Promise(() => {});
    },
    cancel() {},
  };

  const first = runner.run(agent, '第一轮', { timeoutMs: 20, retryEmptyThinking: true });
  emit(session, { type: 'turn/start', data: { turn: 1 } });
  emit(session, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'reasoning', text: '还没想好' }] } },
  });
  emit(session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
  await wait(5);
  await assert.rejects(first, (e) => e.kind === 'timeout');

  const second = runner.run(agent, '第二轮', { timeoutMs: 500 });
  emit(session, { type: 'turn/start', data: { turn: 2 } });
  retryDelivery.reject(new Error('迟到空思考补发失败'));
  await wait(10);
  assert.equal(runner.isWaiting(session.id), true);

  emit(session, {
    type: 'assistant/message',
    data: { turn: 2, message: { content: [{ type: 'text', text: '第二轮完成' }] } },
  });
  emit(session, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } });
  assert.equal(await second, '第二轮完成');
  runner.dispose();
});

test('兼容旧事件：没有 turn/start 和 assistant 时直接 error 仍能结束', async () => {
  const { ctx, emit } = fakeDsh();
  const runner = createTurnRunner({ ctx, timeoutSec: 5 });
  const session = { id: 'legacy-direct-error' };
  const agent = {
    session,
    followup: async () => {},
  };

  const pending = runner.run(agent, '在吗');
  emit(session, {
    type: 'turn/end',
    data: {
      turn: 1,
      reason: { kind: 'error', error: { code: 'BAD_REQUEST', status: 400 } },
    },
  });

  await assert.rejects(pending, (e) => e.kind === 'error' && e.status === 400);
  runner.dispose();
});
