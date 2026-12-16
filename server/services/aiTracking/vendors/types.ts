/** The contract between AI visibility tracking and the vendor that answers the prompts. */
import type { AiEngine } from '../../../../shared/aiTracking';

export interface VendorTask {
  /** Idempotency key. The vendor returns one result for each key. */
  key: string;
  engine: AiEngine;
  prompt: string;
  /** The short query for Google AI Overview. The other engines use the prompt. */
  searchQuery: string;
  /** Upper-case alpha-2 country code. */
  country: string;
  language: string | null;
  /** 1 (lowest) to 10 (highest). */
  priority: number;
}

/**
 * A refused task has the vendor's own error code, or one of 3 labels that mean
 * "send it again later with the same key": 'missing_result' (the response has no
 * result for the task), 'out_of_credits' and 'try_later' (a limit or an outage).
 */
export type VendorSubmitResult =
  | { key: string; ok: true; taskId: string; creditsToCharge: number }
  | { key: string; ok: false; error: string };

export interface VendorAnswer {
  text: string;
  /** A url can be relative: the vendor returns it as given. */
  sources: { position: number; url: string; label: string | null }[];
  entities: string[];
  /** Google AI Overview only: false when Google showed no overview. Null for the other engines. */
  aioPresent: boolean | null;
  creditsCharged: number;
}

export type VendorPollResult =
  | { state: 'pending' }
  | { state: 'completed'; answer: VendorAnswer }
  /** creditsCharged is over 0 when the vendor answered and charged, but the answer cannot be read. */
  | { state: 'failed'; error: string; creditsCharged: number };

export type VendorErrorKind = 'rate_limited' | 'unavailable' | 'out_of_credits' | 'auth' | 'other';

/** The message never holds the API key or a response body. */
export class VendorError extends Error {
  readonly kind: VendorErrorKind;
  readonly retryAfterSec: number | null;

  constructor(kind: VendorErrorKind, message: string, retryAfterSec: number | null = null) {
    super(message);
    this.name = 'VendorError';
    this.kind = kind;
    this.retryAfterSec = retryAfterSec;
  }
}

export interface AnswerVendor {
  id: 'cloro';
  engines: readonly AiEngine[];
  /** At most 500 tasks. An empty list makes no request. Returns one result for each task, in the order given. */
  submit(tasks: VendorTask[]): Promise<VendorSubmitResult[]>;
  poll(taskId: string): Promise<VendorPollResult>;
  /** Upper-case alpha-2 codes the engine can route to. Cached for 24 hours. An empty list is a VendorError. */
  countries(engine: AiEngine): Promise<string[]>;
}

const EMPTY_ANSWER_CHARS = 160;

/**
 * A provider can return success with no sources and a few words. Retry such an answer once.
 * "Google shows no AI Overview" (aioPresent false) is a valid result, not an empty answer.
 */
export function isEmptyAnswer(answer: VendorAnswer): boolean {
  if (answer.aioPresent === false) return false;
  return answer.sources.length === 0 && answer.text.trim().length < EMPTY_ANSWER_CHARS;
}
