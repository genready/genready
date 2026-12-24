import type { AiUnavailable } from '@shared/aiStatus';

export type { AiUnavailable };

/** A failed AI call. Its message is safe to log: it never contains a key. */
export class AIRequestError extends Error {
  constructor(
    message: string,
    public readonly reason: AiUnavailable,
  ) {
    super(message);
    this.name = 'AIRequestError';
  }
}

export function noKeyError(): AIRequestError {
  return new AIRequestError('No AI provider has a key', 'no_key');
}

/** Google answers a wrong or expired key with 400, not 401. */
const GOOGLE_KEY_REFUSED = /API_KEY_INVALID|API key (not valid|expired)/i;

function readError(err: unknown): { status?: unknown; message: string } {
  if (typeof err !== 'object' || err === null) return { message: '' };
  const { status, message } = err as { status?: unknown; message?: unknown };
  return { status, message: typeof message === 'string' ? message : '' };
}

export function aiUnavailableReason(err: unknown): AiUnavailable {
  if (err instanceof AIRequestError) return err.reason;
  const { status, message } = readError(err);
  if (status === 401 || status === 403) return 'key_refused';
  if (status === 429) return 'limit_reached';
  if (status === 400 && GOOGLE_KEY_REFUSED.test(message)) return 'key_refused';
  return 'error';
}

/** Things that look like a key, also half hidden as in "sk-abc****1234". */
const KEY_SHAPE = /\b(?:sk|gsk)[-_][\w*.-]{6,}|\bAIza[\w*.-]{6,}/g;

/**
 * The error a provider throws in place of the SDK's own. The SDK error is not
 * kept as `cause`, because a log would print it, and some providers repeat a
 * part of a refused key in their message.
 */
export function toRequestError(provider: string, apiKey: string, err: unknown): AIRequestError {
  if (err instanceof AIRequestError) return err;
  const reason = aiUnavailableReason(err);
  const { status, message } = readError(err);
  const withoutKey = (apiKey ? message.replaceAll(apiKey, '[key]') : message).replace(
    KEY_SHAPE,
    '[key]',
  );
  const detail = reason === 'key_refused' ? 'the key was refused' : withoutKey || 'unknown error';
  const code = typeof status === 'number' ? ` (HTTP ${status})` : '';
  return new AIRequestError(`${provider} request failed${code}: ${detail}`, reason);
}
