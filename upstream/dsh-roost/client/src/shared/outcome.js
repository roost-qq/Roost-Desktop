/** Normalized client result while retaining any business-level `status`. */
export function ok(value, checkedAt = Date.now()) {
  return withStatus({ kind: 'ok', value, checkedAt }, value);
}

/** A revision conflict that carries the authority's current value. */
export function conflict(message, details = {}) {
  return withStatus({
    kind: 'conflict',
    message: cleanMessage(message),
    currentRevision: details.currentRevision,
    current: details.current,
    httpStatus: details.httpStatus ?? 409,
  }, details.value);
}

/** A request that cannot currently produce an answer. */
export function unavailable(message, details = {}) {
  return withStatus({
    kind: 'unavailable',
    message: cleanMessage(message),
    retryable: details.retryable !== false,
    mayHaveCommitted: details.mayHaveCommitted === true,
    code: details.code,
    httpStatus: details.httpStatus,
    value: details.value,
  }, details.value);
}

/** Cancellation is intentionally silent and carries no diagnostic message. */
export function cancelled(reason = 'cancelled') {
  return { kind: 'cancelled', reason };
}

/** The service understood the request but declined it. */
export function refused(message, details = {}) {
  return withStatus({
    kind: 'refused',
    message: cleanMessage(message),
    field: details.field,
    code: details.code,
    httpStatus: details.httpStatus,
    value: details.value,
  }, details.value);
}

/** Return the business status without allowing it to replace the HTTP status. */
export function businessStatus(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value.status;
}

/** Bound an external diagnostic so HTML and credential-shaped text cannot leak. */
export function cleanMessage(value, maxLength = 600) {
  let text = String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(
      /(?<![\\"])\b(authorization)\b(\s*[:=]\s*)(?:(?:bearer|basic|digest)\s+)?(?:"[^"]*"|'[^']*'|[^&#\s,;}]+)/gi,
      '$1$2[redacted]',
    )
    .replace(
      /((?:\\?["'])?(?:access[_-]?key|login[_-]?password|x-roost-desktop-auth|dsh-desktop-session|roost_sid|api[_-]?key|app[_-]?secret|access[_-]?token|refresh[_-]?token|client[_-]?secret|token|secret|password|passphrase|authorization|cookie|private[_-]?key|key)(?:\\?["'])?\s*:\s*)(?:\\?["'](?:\\.|[^"'\\])*\\?["']|[^,\s}\]]+)/gi,
      '$1"[redacted]"',
    )
    .replace(
      /\b(access[_-]?key|login[_-]?password|x-roost-desktop-auth|dsh-desktop-session|roost_sid|api[_-]?key|app[_-]?secret|access[_-]?token|refresh[_-]?token|client[_-]?secret|token|secret|password|passphrase|authorization|cookie|private[_-]?key|key)=([^&#\s,;}]+)/gi,
      '$1=[redacted]',
    )
    .replace(
      /(?<![\\"])\b(access[_-]?key|login[_-]?password|x-roost-desktop-auth|dsh-desktop-session|roost_sid|api[_-]?key|app[_-]?secret|access[_-]?token|refresh[_-]?token|client[_-]?secret|token|secret|password|passphrase|authorization|cookie|private[_-]?key|key)\b\s*:\s*(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi,
      '$1: [redacted]',
    )
    .replace(/(https?:\/\/)[^/\s:@]+(?::[^/\s@]*)?@/gi, '$1<redacted>@')
    .replace(/\b(bearer\s+)[^\s,;]+/gi, '$1[redacted]')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/gi, '[redacted-private-key]')
    .replace(/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s"'<>]+/gi, '$1<redacted-user>')
    .replace(
      /\b(user|username|account|owner)(\s*[:=]\s*|\s+)(?!(?:is|was|not|id|name)\b)[A-Za-z0-9._-]{2,64}\b/gi,
      '$1$2<redacted-user>',
    )
    .replace(/\s+/g, ' ')
    .trim();
  text = text.slice(0, maxLength);
  return text;
}

function withStatus(outcome, value) {
  const status = businessStatus(value);
  if (status !== undefined) outcome.status = status;
  return outcome;
}
