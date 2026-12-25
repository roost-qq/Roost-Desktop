// Only ordinary messages which have already passed the inbound decision and
// permission checks are eligible. Keep the policy out of proactive/system turns.
const DECLINE = /(?:不用|不要|不必|无需|别|请勿|禁止|不需要|不想让你)[^。！？\n]{0,16}(?:回|答|理我|说话|出声|接话|讲话|发言)|保持(?:沉默|安静)|(?:do not|don['’]t|no need to)\s+(?:respond|reply|answer)|no (?:reply|response) (?:needed|required)/i;

export function createDesktopFirstReply() {
  const directed = new WeakSet();
  const seen = new Set();
  function observe(payload, kind, items) {
    if (kind !== 'c2c' && !(kind === 'group' && items.some(it =>
      it?.mentioned === true || (it?.mentioned == null && it?.event === 'GROUP_AT_MESSAGE_CREATE')))) return;
    if (items.some(it => it?.isCommand || it?.command)) return;
    directed.add(payload);
  }
  function begin(payload, chat) {
    if (!directed.has(payload)) return false;
    const key = chat.kind + ':' + chat.chatId;
    if (seen.has(key)) return false;
    if (seen.size >= 4096) seen.delete(seen.values().next().value);
    seen.add(key);
    return !DECLINE.test(String(payload.text || ''));
  }
  return { observe, begin };
}

export const FIRST_REPLY_HINT = '【本次会话提示】这是桌面端启动后第一次收到对方直接发来的消息。请回应当前消息，即使只是打招呼也请简短接话。不要因为历史会话已经结束就跳过。对方明确要求安静时请尊重。';

export function firstReplyText(text, first, used) {
  // Do not trigger a second paid request or resend anything after a tool
  // action, a review block or a deliberate close. Normal review still applies.
  if (!first || used?.parts || used?.files || used?.closed || used?.failedTypes?.length) return text;
  return /^\s*<<\s*skip\s*>>\s*$/i.test(text) ? '在，消息收到了。' : text;
}
