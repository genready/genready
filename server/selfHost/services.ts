/**
 * The only list of the services that a self-hosted copy can use. None is
 * needed. The setup check (doctor.ts), .env.example and the guide
 * docs/self-host/keys.md follow it.
 */
import { KEYS_GUIDE_URL } from '@shared/selfHost';
import { keyProblem } from './envValues';
import {
  askAnthropic,
  askBrightData,
  askCloudflareOAuth,
  askGemini,
  askGoogleOAuth,
  askResend,
  askSiteShot,
  askTurnstile,
  askWithKey,
  type CheckResult,
} from './serviceRequests';

export type { CheckResult, ServiceState } from './serviceRequests';

/** Where the setup check sends a person when a needed part fails. */
export const INSTALL_HELP_URL = KEYS_GUIDE_URL.replace(
  /keys\.md$/,
  'install.md#if-something-does-not-work',
);

export interface Service {
  id: string;
  name: string;
  /** Every variable that it needs. A name that ends with _ENABLED is a switch and needs 1. */
  env: readonly string[];
  /** What works with it, after "Adds". */
  unlocks: string;
  /** True when it costs nothing or has a free plan. */
  free: boolean;
  /** Its heading in the guide. */
  docs: string;
  /** One of these is enough, so a missing one is no gap when another one is set. */
  group?: 'ai';
  /** Never throws, and never gives back a value of the environment. */
  check(): Promise<CheckResult>;
}

const isSwitch = (name: string) => name.endsWith('_ENABLED');

/** The features compare a switch with exactly `1`. */
function isMissing(name: string): boolean {
  const value = process.env[name];
  return isSwitch(name) ? value !== '1' : !value?.trim();
}

function setText(names: string[]): string {
  const parts = names.map((name) => (isSwitch(name) ? `${name}=1` : name));
  const last = parts.pop();
  return `Set ${parts.length ? `${parts.join(', ')} and ${last}` : last}.`;
}

async function checkService(env: readonly string[], ask: () => Promise<CheckResult>) {
  const missing = env.filter(isMissing);
  if (missing.length) return { state: 'missing', message: setText(missing) } as const;
  for (const name of env) {
    // `GenReady <no-reply@example.com>` is a good sender.
    const problem = name === 'MAIL_FROM' ? null : keyProblem(name, process.env[name] ?? '');
    if (problem) return { state: 'wrong', message: problem } as const;
  }
  return ask();
}

type Definition = Omit<Service, 'docs' | 'check'> & { ask: () => Promise<CheckResult> };

const GOOGLE_CLIENT = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'];
const AI_VISIBILITY = ['CLORO_API_KEY', 'AI_TRACKING_ENABLED'];

const DEFINITIONS: Definition[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    env: ['GEMINI_API_KEY'],
    unlocks: 'a description of each page, written by AI, and better page types',
    free: true,
    group: 'ai',
    ask: askGemini,
  },
  {
    id: 'groq',
    name: 'Groq',
    env: ['GROQ_API_KEY'],
    unlocks: 'the same AI text as Google Gemini, so one of these keys is enough',
    free: true,
    group: 'ai',
    ask: () => askWithKey('Groq', 'GROQ_API_KEY', 'https://api.groq.com/openai/v1/models'),
  },
  {
    id: 'openai',
    name: 'OpenAI',
    env: ['OPENAI_API_KEY'],
    unlocks: 'the same AI text as Google Gemini, so one of these keys is enough',
    free: false,
    group: 'ai',
    ask: () => askWithKey('OpenAI', 'OPENAI_API_KEY', 'https://api.openai.com/v1/models'),
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    env: ['ANTHROPIC_API_KEY'],
    unlocks: 'the same AI text as Google Gemini, so one of these keys is enough',
    free: false,
    group: 'ai',
    ask: askAnthropic,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    env: ['OPENROUTER_API_KEY'],
    unlocks: 'the check if a page stays on its topic, the AI texts of AI visibility, and Listen',
    free: false,
    ask: () => askWithKey('OpenRouter', 'OPENROUTER_API_KEY', 'https://openrouter.ai/api/v1/key'),
  },
  {
    id: 'google-sign-in',
    name: 'Google sign-in',
    env: GOOGLE_CLIENT,
    unlocks: 'the button to sign in with Google',
    free: true,
    ask: askGoogleOAuth,
  },
  {
    id: 'search-console',
    name: 'Google Search Console',
    env: [...GOOGLE_CLIENT, 'SEARCH_CONSOLE_ENABLED'],
    unlocks: 'clicks and impressions of your sites in Google Search',
    free: true,
    ask: askGoogleOAuth,
  },
  {
    id: 'ai-visibility',
    name: 'AI visibility (cloro)',
    env: AI_VISIBILITY,
    unlocks: 'checks if ChatGPT, Gemini and Google AI name your site',
    free: true,
    ask: () =>
      askWithKey('cloro', 'CLORO_API_KEY', 'https://api.cloro.dev/v1/countries?model=chatgpt'),
  },
  {
    id: 'listen',
    name: 'Listen (Bright Data)',
    env: [
      ...AI_VISIBILITY,
      'OPENROUTER_API_KEY',
      'BRIGHTDATA_API_KEY',
      'BRIGHTDATA_SERP_ZONE',
      'LISTEN_ENABLED',
    ],
    unlocks: 'posts from Reddit as ideas for content. It needs AI visibility and OpenRouter too',
    // Bright Data has a free plan, but OpenRouter is paid.
    free: false,
    ask: askBrightData,
  },
  {
    id: 'ai-bot-visits',
    name: 'AI bot visits (Cloudflare)',
    env: [
      'CLOUDFLARE_OAUTH_CLIENT_ID',
      'CLOUDFLARE_OAUTH_CLIENT_SECRET',
      'CLOUDFLARE_ANALYTICS_ENABLED',
    ],
    unlocks: 'which AI bots visit your sites, for sites that use Cloudflare',
    free: true,
    ask: askCloudflareOAuth,
  },
  {
    id: 'email',
    name: 'Email (Resend)',
    env: ['RESEND_API_KEY', 'MAIL_FROM'],
    unlocks: 'emails for a new password and for a score that went down',
    free: true,
    ask: askResend,
  },
  {
    id: 'screenshots',
    name: 'Screenshots (site-shot)',
    env: ['SITESHOT_API_KEY'],
    unlocks: 'a picture of the page in each report',
    free: true,
    ask: askSiteShot,
  },
  {
    id: 'captcha',
    name: 'CAPTCHA (Cloudflare Turnstile)',
    env: ['VITE_TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'],
    unlocks: 'protection of the sign-in and sign-up forms against bots',
    free: true,
    ask: askTurnstile,
  },
];

/** The headings of docs/self-host/keys.md, one for each service, in this order. */
export const KEYS_GUIDE_ANCHORS: readonly string[] = DEFINITIONS.map(({ id }) => id);

export const SERVICES: readonly Service[] = DEFINITIONS.map(({ ask, ...service }) => ({
  ...service,
  docs: `${KEYS_GUIDE_URL}#${service.id}`,
  check: () => checkService(service.env, ask),
}));
