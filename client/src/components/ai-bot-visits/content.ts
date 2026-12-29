/** The words of the public page /ai-bot-visits. Every number comes from the code, except REAL_CASE. */
import {
  FIRST_LOAD_DAYS,
  PAGE_ROWS_KEPT_DAYS,
  SCREEN_DAYS,
  TOTALS_KEPT_MONTHS,
  type AiBotGroup,
} from '@shared/aiBots';
import { TRIAL_DAYS } from '@shared/plans';
import { COPY } from '@/lib/ai-bots';
import { soldPlanNames } from '@/lib/plan-texts';

export const STEPS = [
  {
    title: 'Add your site',
    body: 'Add the site to GenReady and verify that it is yours.',
  },
  {
    title: 'Connect Cloudflare once',
    body: 'You approve read-only access on the Cloudflare screen. One approval covers all your sites in that Cloudflare account.',
  },
  {
    title: 'Read the visits',
    body: `GenReady loads up to ${FIRST_LOAD_DAYS} days of history right away. After that, it adds the day before, each night.`,
  },
] as const;

/** What the bots of each group do, and what a refusal means there. */
export const GROUP_TEXT: Record<AiBotGroup, { job: string; refusal: string }> = {
  answers: {
    job: 'Someone asks an AI tool a question. The bot opens your page to answer it.',
    refusal: 'If your site refuses it, the tool cannot read your page for that answer.',
  },
  search: {
    job: 'The bot reads your pages so that an AI tool can find them in its search.',
    refusal:
      'If your site often refuses it, you see a warning on the page of your site in GenReady.',
  },
  training: {
    job: 'The bot collects pages that can train AI models.',
    refusal: 'You decide if you want that. A refusal here never gives a warning.',
  },
  engines: {
    job: 'The bot reads your pages for the search engine.',
    refusal: 'You see how often it came and whether your site refused it.',
  },
};

/**
 * A real case on our own site, with the owner's consent. The numbers are fixed on purpose: they are
 * the stored totals of these 30 days. Cloudflare sampled a part of the days, so the page says
 * "about".
 */
export const REAL_CASE = {
  site: 'hdrobots.com',
  bot: 'Claude-SearchBot',
  read: 0,
  visits: 2530,
  period: '24 November to 23 December 2026',
} as const;

/** Three requests with a bot name. Which ones count? */
export const PROOF_ROWS = [
  { name: 'GPTBot', check: 'The IP address is on the list that OpenAI publishes', counts: true },
  { name: 'Meta-ExternalAgent', check: 'Cloudflare marks the bot as verified', counts: true },
  { name: 'GPTBot', check: 'The IP address is on no list, and there is no mark', counts: false },
] as const;

export const FAQS = [
  {
    q: "Does it work on Cloudflare's Free plan?",
    a: 'Yes, it works on Cloudflare\'s Free plan. Your site must use the Cloudflare proxy. That means its DNS record in Cloudflare is set to "Proxied".',
  },
  {
    q: 'My site does not use Cloudflare. Can I see bot visits?',
    a: 'Not yet. GenReady reads the visits from Cloudflare, so a site without it has no numbers here. Page scans and site scans work on any public site.',
  },
  {
    q: 'A page scan already has a firewall check. What is different?',
    a: 'A scan asks for your page with the names of AI bots, but it does so from our own server. Some firewalls refuse such a request and still let the real bot in. AI bot visits shows what happened to the real bots.',
  },
  {
    q: 'I block some AI bots on purpose. Do I see warnings?',
    a: `Not for training bots, and not for bots that your robots.txt blocks. If your firewall refuses another bot and you want that, click "${COPY.blockOnPurpose}". The warning goes away, and you can undo it.`,
  },
  {
    q: 'How do I connect the sites of my clients?',
    a: 'One approval covers all the sites in a Cloudflare account. If a client has a separate account, connect that one too. The person who approves needs access to that Cloudflare account. In GenReady, only the owner of the account can connect. Team members see the numbers.',
  },
  {
    q: 'How far back do the numbers go?',
    a: `The screen shows the last ${SCREEN_DAYS} days. The first load brings up to ${FIRST_LOAD_DAYS} days. GenReady stores the numbers of each page for ${PAGE_ROWS_KEPT_DAYS} days and the totals of each bot for ${TOTALS_KEPT_MONTHS} months.`,
  },
  {
    q: 'Will ChatGPT or Claude cite me once their bots get through?',
    a: 'We cannot promise that. A refused bot cannot read your page at all, so fix that first. Then work on the open issues of the pages that bots read.',
  },
  {
    q: 'Can my AI agent read these numbers?',
    a: 'Yes. Over MCP, your agent uses the tool get_ai_bot_visits. The REST API returns the same data.',
  },
  {
    q: 'Which plans include it?',
    a: `The ${soldPlanNames()} plans, in every size, and also their ${TRIAL_DAYS}-day free trial. The Free plan does not include it.`,
  },
];
