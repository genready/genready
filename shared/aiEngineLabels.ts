import type { AiEngine } from './aiTracking';

/** The names of the AI engines in the app, on the public pages and in the texts for agents. */
export const ENGINE_LABELS: Record<AiEngine, string> = {
  chatgpt: 'ChatGPT',
  aioverview: 'Google AI Overview',
  aimode: 'Google AI Mode',
  gemini: 'Gemini',
};
