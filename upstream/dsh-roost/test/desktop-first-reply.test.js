import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDesktopFirstReply, firstReplyText, FIRST_REPLY_HINT } from '../src/desktop-first-reply.js';

function eligible(policy, kind, items, text = '你好', chatId = 'room') {
  const payload = { text };
  policy.observe(payload, kind, items);
  return policy.begin(payload, { kind, chatId });
}

test('only the first direct message in a conversation after launch can override a skip', () => {
  const policy = createDesktopFirstReply();
  const incoming = { text: '在吗' };
  const chat = { kind: 'c2c', chatId: 'room' };
  policy.observe(incoming, chat.kind, [{ event: 'C2C_MESSAGE_CREATE' }]);
  assert.equal(policy.begin({ ...incoming }, chat), false, 'a proactive or synthetic turn cannot use incoming evidence');
  assert.equal(policy.begin(incoming, chat), true);
  assert.equal(policy.begin(incoming, chat), false);
  assert.equal(eligible(policy, 'c2c', [{}]), false);
  assert.equal(eligible(policy, 'c2c', [{}], '你好', 'other'), true);
  assert.equal(eligible(policy, 'group', [{ mentioned: true }]), true, 'chat kinds have separate first messages');
  assert.equal(eligible(createDesktopFirstReply(), 'c2c', [{}]), true, 'a fresh desktop process has a fresh policy');
  assert.match(FIRST_REPLY_HINT, /第一次/);
});

test('group mentions count across a batch, ordinary group chatter and unsupported channels do not', () => {
  const policy = createDesktopFirstReply();
  assert.equal(eligible(policy, 'group', [{ mentioned: false, event: 'GROUP_AT_MESSAGE_CREATE' }]), false);
  for (const item of [{}, { mentioned: false, addressed: true }, { event: 'GROUP_MESSAGE_CREATE' }, { mentioned: 'true' }]) {
    assert.equal(eligible(policy, 'group', [item]), false);
  }
  for (const kind of ['guild', 'channel', 'dm', 'system']) {
    assert.equal(eligible(policy, kind, [{ mentioned: true }]), false);
  }
  assert.equal(eligible(policy, 'group', [{ mentioned: true }, { mentioned: false }]), true);
  assert.equal(eligible(policy, 'group', [{ event: 'GROUP_AT_MESSAGE_CREATE' }]), false);
  assert.equal(eligible(policy, 'group', [{ event: 'GROUP_AT_MESSAGE_CREATE' }], '嗨', 'other'), true);
});

test('commands never receive a fallback and never consume the next eligible conversation turn', () => {
  for (const kind of ['c2c', 'group']) {
    const policy = createDesktopFirstReply();
    for (const item of [{ isCommand: true }, { command: '/status' }]) {
      assert.equal(eligible(policy, kind, [{ mentioned: true }, item]), false);
    }
    assert.equal(eligible(policy, kind, [{ mentioned: true }]), true);
  }
});

test('requests for silence suppress the first reply without forcing a later reply', () => {
  for (const text of ['不用回复', '请不要在群里回复我', '请不要再回答', '别理我', '不需要回复', '请保持沉默', '保持安静',
    "Don't reply", 'Do not respond', 'no reply needed', 'No response required', 'No need to answer']) {
    const policy = createDesktopFirstReply();
    const first = eligible(policy, 'c2c', [{}], text);
    assert.equal(first, false, text);
    assert.equal(firstReplyText('<<skip>>', first), '<<skip>>');
    assert.equal(eligible(policy, 'c2c', [{}], '稍后再说'), false, text);
  }
});

test('only a whole skip marker may be replaced, with one fixed short acknowledgement', () => {
  for (const text of ['<<skip>>', '  << SKIP >>\n', '\n<<Skip>>']) {
    assert.equal(firstReplyText(text, true, { parts: 0, files: 0, failedTypes: [], closed: false }), '在，消息收到了。');
    assert.equal(firstReplyText(text, false), text);
    assert.equal(firstReplyText(text, undefined), text);
  }
  for (const text of ['正常回复', '', ' ', '包含 <<skip>> 的句子', '<<skip>>\n<<skip>>', '<skip>', null, undefined]) {
    assert.equal(firstReplyText(text, true), text);
  }
});

test('tool sends, file delivery, failed tool sends and chat close never trigger duplicate acknowledgements', () => {
  for (const used of [{ parts: 1 }, { files: 1 }, { failedTypes: ['text'] }, { failedTypes: ['file'] }, { closed: true }]) {
    assert.equal(firstReplyText('<<skip>>', true, used), '<<skip>>');
    assert.equal(firstReplyText('正常回复', true, used), '正常回复');
  }
});
