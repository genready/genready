/** The LLM of the prompt setup: one OpenRouter request with a fixed answer shape. */
import OpenAI from 'openai';
import { PROMPT_GROUPS } from '../../../shared/aiTracking';
import { llmSettings } from './config';

const BASE_URL = 'https://openrouter.ai/api/v1';
/** For one `complete` call: the headers, the body and the request without reasoning. */
const TIMEOUT_MS = 60_000;
const TEMPERATURE = 0.2;
const MAX_TOKENS = 16_000;
/** With the default effort the 25 prompts took 2 times as long and 6,500 tokens, most of them reasoning. */
const REASONING = { effort: 'low' } as const;

/** Only hosts that do not keep the data and do not train on it get the request. */
const PROVIDER = { zdr: true, data_collection: 'deny', require_parameters: true } as const;

/** The shape that normalizeDraft (draft.ts) reads. Strict mode needs every key in `required`. */
const DRAFT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['brandNames', 'language', 'prompts'],
  properties: {
    brandNames: { type: 'array', items: { type: 'string' } },
    language: { type: ['string', 'null'] },
    prompts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'searchQuery', 'group', 'fromSearchConsole'],
        properties: {
          text: { type: 'string' },
          searchQuery: { type: 'string' },
          group: { type: 'string', enum: [...PROMPT_GROUPS] },
          fromSearchConsole: { type: 'boolean' },
        },
      },
    },
  },
};

export interface TrackingLlm {
  /** Returns the answer text. The caller checks it: it is untrusted. */
  complete(instructions: string, input: string): Promise<string>;
}

/**
 * The request came back, but the answer is missing, cut off or empty. A second
 * try can help. `providerFailed`: the 200 response has an error of the provider
 * or a broken body, so the model is not the cause.
 */
export class LlmAnswerError extends Error {
  readonly providerFailed: boolean;
  constructor(reason: string, providerFailed = false) {
    super(reason);
    this.name = 'LlmAnswerError';
    this.providerFailed = providerFailed;
  }
}

type DraftRequest = OpenAI.Chat.ChatCompletionCreateParamsNonStreaming & {
  provider: typeof PROVIDER;
  reasoning?: typeof REASONING;
};

/** The SDK throws the raw SyntaxError when the body of a 200 response is cut off or is not JSON. */
function throwRequestError(err: unknown): never {
  throw err instanceof SyntaxError ? new LlmAnswerError('broken response body', true) : err;
}

/** Null when OPENROUTER_API_KEY is not set. */
export function createTrackingLlm(
  env: Record<string, string | undefined> = process.env,
): TrackingLlm | null {
  const settings = llmSettings(env);
  if (!settings) return null;
  const client = new OpenAI({
    apiKey: settings.apiKey,
    baseURL: BASE_URL,
    timeout: TIMEOUT_MS,
    maxRetries: 0,
    // The SDK reads these from the OPENAI_ variables. The account ids are not for OpenRouter.
    organization: null,
    project: null,
    // With OPENAI_LOG=debug the SDK prints request bodies, which can hold Search Console queries.
    logLevel: 'off',
  });
  return {
    async complete(instructions, input) {
      const request: DraftRequest = {
        model: settings.model,
        messages: [
          { role: 'system', content: instructions },
          { role: 'user', content: input },
        ],
        temperature: TEMPERATURE,
        max_tokens: MAX_TOKENS,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'tracking_setup', strict: true, schema: DRAFT_SCHEMA },
        },
        provider: PROVIDER,
      };
      // The timer of the SDK stops at the headers, so a body that stalls needs this signal.
      const options = { signal: AbortSignal.timeout(TIMEOUT_MS) };
      const reasoned: DraftRequest = { ...request, reasoning: REASONING };
      const response = await client.chat.completions
        .create(reasoned, options)
        .catch((err) => {
          // With require_parameters, OpenRouter answers 404 for a model that has no reasoning.
          if (!(err instanceof OpenAI.APIError) || err.status !== 404) throw err;
          return client.chat.completions.create(request, options);
        })
        .catch(throwRequestError);
      // OpenRouter can answer 200 with an error object and no choices.
      const choice = response.choices?.[0];
      if (!choice) throw new LlmAnswerError('no choice', true);
      if (choice.finish_reason !== 'stop') {
        // OpenRouter has the extra value "error": the provider failed during the answer.
        const reason: string = choice.finish_reason;
        throw new LlmAnswerError(`finish_reason ${reason}`, reason === 'error');
      }
      if (!choice.message?.content) throw new LlmAnswerError('empty answer');
      return choice.message.content;
    },
  };
}
