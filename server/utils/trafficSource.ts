import type { SourceKind } from '@shared/trafficSources';

export interface TrafficSource {
  kind: SourceKind;
  name: string;
}

/** Each name with its sites. A subdomain counts too, and the first match wins. */
const KNOWN: [SourceKind, string, string[]][] = [
  ['ai', 'ChatGPT', ['chatgpt.com', 'chat.openai.com']],
  ['ai', 'Claude', ['claude.ai', 'claude.com']],
  ['ai', 'Perplexity', ['perplexity.ai']],
  ['ai', 'Gemini', ['gemini.google.com']],
  ['ai', 'Copilot', ['copilot.microsoft.com', 'copilot.com']],
  ['ai', 'Grok', ['grok.com']],
  ['ai', 'DeepSeek', ['chat.deepseek.com']],
  ['ai', 'Mistral', ['chat.mistral.ai']],
  ['ai', 'Meta AI', ['meta.ai']],
  ['search', 'Bing search', ['bing.com']],
  ['search', 'DuckDuckGo search', ['duckduckgo.com']],
  ['search', 'Yahoo search', ['search.yahoo.com', 'search.yahoo.co.jp']],
  ['search', 'Yandex search', ['yandex.com', 'yandex.ru', 'ya.ru']],
  ['search', 'Baidu search', ['baidu.com']],
  ['search', 'Brave search', ['search.brave.com']],
  ['search', 'Ecosia search', ['ecosia.org']],
  ['search', 'Startpage search', ['startpage.com']],
  ['search', 'Qwant search', ['qwant.com']],
  ['search', 'Naver search', ['search.naver.com']],
  ['social', 'X', ['t.co', 'x.com', 'twitter.com']],
  ['social', 'LinkedIn', ['linkedin.com', 'lnkd.in']],
  ['social', 'Facebook', ['facebook.com']],
  ['social', 'Instagram', ['instagram.com']],
  ['social', 'Threads', ['threads.net', 'threads.com']],
  ['social', 'Reddit', ['reddit.com']],
  ['social', 'Hacker News', ['news.ycombinator.com']],
  ['social', 'YouTube', ['youtube.com']],
  ['social', 'Bluesky', ['bsky.app']],
  ['social', 'TikTok', ['tiktok.com']],
];

/** google.com, google.de and google.co.uk, but no other service such as docs.google.com. */
const GOOGLE = /^google\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/;

function known(host: string): TrafficSource | null {
  if (GOOGLE.test(host)) return { kind: 'search', name: 'Google search' };
  const match = KNOWN.find(([, , sites]) =>
    sites.some((site) => host === site || host.endsWith(`.${site}`)),
  );
  return match ? { kind: match[0], name: match[1] } : null;
}

/** Where a visit came from: `host` is the site before, without `www.`, and `campaign` its utm_source. */
export function sourceOf({
  host,
  campaign,
}: {
  host: string | null;
  campaign: string | null;
}): TrafficSource {
  if (campaign) {
    // ChatGPT adds utm_source=chatgpt.com to its links.
    const tagged = known(campaign.toLowerCase());
    return tagged?.kind === 'ai' ? tagged : { kind: 'campaign', name: campaign };
  }
  if (!host) return { kind: 'direct', name: 'Direct or unknown' };
  const site = host.toLowerCase();
  return known(site) ?? { kind: 'site', name: site };
}
