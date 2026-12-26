/**
 * One request to a provider that shows if it accepts a key. Each one costs
 * nothing. An answer of a provider can repeat a part of the key, so no text
 * here uses it: a result has only fixed sentences, names and the HTTP status.
 */
import { geminiModel } from '../services/ai/providers/gemini';

/** `not checked`: the provider gave no clear answer, so the key can still be good. */
export type ServiceState = 'OK' | 'missing' | 'wrong' | 'not checked';

export interface CheckResult {
  state: ServiceState;
  /** What to do next. Not there for OK. */
  message?: string;
}

const TIME_LIMIT_MS = 8_000;
export const OK: CheckResult = { state: 'OK' };

const value = (name: string) => process.env[name]?.trim() ?? '';

interface Request {
  provider: string;
  url: string;
  init?: RequestInit;
  /** Null when the answer says nothing about the key. */
  read(status: number, body: string): CheckResult | null;
}

async function ask({ provider, url, init, read }: Request): Promise<CheckResult> {
  let status: number;
  let body: string;
  try {
    const signal = AbortSignal.timeout(TIME_LIMIT_MS);
    const response = await fetch(url, { ...init, signal });
    status = response.status;
    body = await response.text();
  } catch {
    return {
      state: 'not checked',
      message: `No answer from ${provider}. Check the internet connection of this computer, then run the check again.`,
    };
  }
  return (
    read(status, body) ?? {
      state: 'not checked',
      message: `${provider} gave no clear answer (HTTP ${status}). Run the check again later.`,
    }
  );
}

const refused = (provider: string, name: string): CheckResult => ({
  state: 'wrong',
  message: `${provider} refused ${name}. Copy the key again, or make a new one.`,
});

const bearer = (name: string): RequestInit => ({
  headers: { Authorization: `Bearer ${value(name)}` },
});

/** For a provider that answers 401 to a wrong key. A 403 can also come from a firewall. */
export function askWithKey(
  provider: string,
  name: string,
  url: string,
  init: RequestInit = bearer(name),
): Promise<CheckResult> {
  return ask({
    provider,
    url,
    init,
    read: (status, body) => {
      if (status === 200) return OK;
      // A limited key of OpenAI that may not list the models can still write text.
      if (status === 401 && !/missing scopes/i.test(body)) return refused(provider, name);
      return null;
    },
  });
}

export function askAnthropic(): Promise<CheckResult> {
  const headers = { 'x-api-key': value('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01' };
  const url = 'https://api.anthropic.com/v1/models?limit=1';
  return askWithKey('Anthropic', 'ANTHROPIC_API_KEY', url, { headers });
}

/** Asks for the model that GenReady uses, so it also finds a wrong GEMINI_MODEL. */
export function askGemini(): Promise<CheckResult> {
  const model = encodeURIComponent(geminiModel().replace(/^models\//, ''));
  return ask({
    provider: 'Google',
    url: `https://generativelanguage.googleapis.com/v1beta/models/${model}`,
    init: { headers: { 'x-goog-api-key': value('GEMINI_API_KEY') } },
    read: (status, body) => {
      if (status === 200) return OK;
      // Google answers a wrong key with 400, and a blocked one with 403. A proxy also sends 403.
      const blocked = status === 403 && body.includes('PERMISSION_DENIED');
      if (blocked || (status === 400 && /API_KEY_INVALID|API key expired/i.test(body))) {
        return refused('Google', 'GEMINI_API_KEY');
      }
      if (status !== 404) return null;
      return {
        state: 'wrong',
        message: value('GEMINI_MODEL')
          ? 'Google does not know the model in GEMINI_MODEL. Correct the name, or delete the line.'
          : 'Google no longer has the model that this version of GenReady uses. Update GenReady, or set GEMINI_MODEL to another model.',
      };
    },
  });
}

/**
 * Asks for a new token with a made-up old one. The provider checks the client
 * first: `invalid_client` is about our two values, `invalid_grant` only about
 * the made-up token.
 */
function askOAuth(
  provider: string,
  url: string,
  names: [id: string, secret: string],
  form: Record<string, string>,
  headers: Record<string, string> = {},
): Promise<CheckResult> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: 'setup-check',
    ...form,
  });
  return ask({
    provider,
    url,
    init: { method: 'POST', headers, body },
    read: (_status, text) => {
      if (text.includes('"invalid_grant"')) return OK;
      if (!text.includes('"invalid_client"')) return null;
      return {
        state: 'wrong',
        message: `${provider} does not accept ${names.join(' with ')}. Copy both again from the same client.`,
      };
    },
  });
}

export function askGoogleOAuth(): Promise<CheckResult> {
  return askOAuth(
    'Google',
    'https://oauth2.googleapis.com/token',
    ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    { client_id: value('GOOGLE_CLIENT_ID'), client_secret: value('GOOGLE_CLIENT_SECRET') },
  );
}

export function askCloudflareOAuth(): Promise<CheckResult> {
  const client = `${value('CLOUDFLARE_OAUTH_CLIENT_ID')}:${value('CLOUDFLARE_OAUTH_CLIENT_SECRET')}`;
  return askOAuth(
    'Cloudflare',
    'https://dash.cloudflare.com/oauth2/token',
    ['CLOUDFLARE_OAUTH_CLIENT_ID', 'CLOUDFLARE_OAUTH_CLIENT_SECRET'],
    {},
    { Authorization: `Basic ${Buffer.from(client).toString('base64')}` },
  );
}

export function askBrightData(): Promise<CheckResult> {
  return ask({
    provider: 'Bright Data',
    url: 'https://api.brightdata.com/zone/get_active_zones',
    init: bearer('BRIGHTDATA_API_KEY'),
    read: (status, body) => {
      if (status === 401) return refused('Bright Data', 'BRIGHTDATA_API_KEY');
      if (status !== 200) return null;
      const zones = readZones(body);
      if (!zones) return null;
      if (zones.includes(value('BRIGHTDATA_SERP_ZONE'))) return OK;
      return {
        state: 'wrong',
        message:
          'The account at Bright Data has no active zone with the name in BRIGHTDATA_SERP_ZONE. Copy the name of your SERP API zone.',
      };
    },
  });
}

function readZones(body: string): unknown[] | null {
  try {
    const zones: unknown = JSON.parse(body);
    return Array.isArray(zones) ? zones.map((zone) => zone?.name) : null;
  } catch {
    return null;
  }
}

export function askResend(): Promise<CheckResult> {
  return ask({
    provider: 'Resend',
    url: 'https://api.resend.com/domains',
    init: bearer('RESEND_API_KEY'),
    read: (status, body) => {
      // A key that may only send email cannot list the domains. It is enough.
      if (status === 200 || body.includes('only send emails')) return OK;
      if (/API key is (invalid|not active)/i.test(body)) return refused('Resend', 'RESEND_API_KEY');
      return null;
    },
  });
}

/** Without the address of a page: site-shot checks the key first, then it stops. */
export function askSiteShot(): Promise<CheckResult> {
  const query = new URLSearchParams({ userkey: value('SITESHOT_API_KEY'), response_type: 'json' });
  return ask({
    provider: 'site-shot',
    url: `https://api.site-shot.com/?${query}`,
    read: (status) => {
      if (status === 401) return refused('site-shot', 'SITESHOT_API_KEY');
      return status === 200 || status === 400 || status === 422 ? OK : null;
    },
  });
}

/** With a made-up answer of a visitor. Nothing can check the site key. */
export function askTurnstile(): Promise<CheckResult> {
  return ask({
    provider: 'Cloudflare',
    url: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: value('TURNSTILE_SECRET_KEY'), response: 'setup-check' }),
    },
    read: (_status, body) => {
      if (body.includes('invalid-input-secret'))
        return refused('Cloudflare', 'TURNSTILE_SECRET_KEY');
      return body.includes('invalid-input-response') ? OK : null;
    },
  });
}
