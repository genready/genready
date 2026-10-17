// Response bodies get logged (truncated to 80 chars) in server/index.ts for
// quick request tracing. Redact known-sensitive keys before stringifying so a
// future change to that truncation limit (or a token landing early in the
// JSON) can't leak it into logs by accident. Keys compare in lower case.
export const SENSITIVE_RESPONSE_KEYS = new Set([
  'token',
  'csrftoken',
  'password',
  'secret',
  'apikey',
  'authtoken',
  'refreshtoken',
  'accesstoken',
  'sessionid',
  'resettoken',
  'scantoken',
]);

export function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_RESPONSE_KEYS.has(key.toLowerCase())
        ? '[redacted]'
        : redactSensitive(val);
    }
    return out;
  }
  return value;
}
