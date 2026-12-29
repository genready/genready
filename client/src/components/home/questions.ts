import { GAP_WINDOW_DAYS } from '@shared/aiGaps';
import { MAX_TRACK_PROMPTS } from '@shared/aiTracking';
import type { Question } from '@/components/public/questions';

/** "Questions people ask" of the home page, and the FAQ in its structured data. */
export const HOME_QUESTIONS: readonly Question[] = [
  {
    question: 'Can AI bots read a page that needs JavaScript?',
    answer:
      'Some can, and many do not. In tests by Vercel and MERJ (December 2024), the bots of OpenAI, Anthropic and Perplexity read only the raw HTML, so text that JavaScript adds was missing for them. Googlebot and Bingbot can run JavaScript. The safe way is server rendering: your server sends the full text in the HTML. A page scan compares both versions and shows how much text is missing.',
    source: { key: 'vercelCrawlers', text: 'tests by Vercel and MERJ' },
  },
  {
    question: 'How do you track AI answers?',
    answer: `You choose up to ${MAX_TRACK_PROMPTS} questions that your customers ask. On three days a week we ask them in ChatGPT, Gemini, Google AI Mode and Google AI Overview. We read each answer and count how often it names your brand or links to your site. The numbers come from real answers, not estimates.`,
  },
  {
    question: 'Where do the ideas for adding my site come from?',
    answer: `From the answers to your own questions. We collect the pages that AI cited in the last ${GAP_WINDOW_DAYS / 7} weeks and keep the ones where your brand is missing. Each week we also look for new Reddit posts about your topics.`,
  },
  {
    question: 'How do I get cited in Perplexity or ChatGPT?',
    answer:
      'No single trick gets you cited. Let the AI search bots in, answer the question directly, be easy to find in normal search, and keep the page current.',
  },
  {
    question: 'Should I block AI bots in my robots.txt?',
    answer:
      'If you want to show up in AI answers, allow the bots of AI search, such as OAI-SearchBot, PerplexityBot and Claude-SearchBot. Training bots, such as GPTBot, are a separate choice.',
  },
  {
    question: 'Does schema markup help AI understand my site?',
    answer:
      'It states facts for machines, but it is not a shortcut to citations. An Ahrefs study of 1,885 pages (May 2026) found no more citations after pages added it.',
    source: { key: 'ahrefsSchema', text: 'Ahrefs study' },
  },
  {
    question: 'Which AI search engines do the checks cover?',
    answer:
      'ChatGPT Search, Perplexity, Google AI Overviews, Claude and Microsoft Copilot. For all of them, a bot must reach the page and get its text.',
  },
  {
    question: 'Can AI agents use my website?',
    answer:
      'We look for eight new standards that let agents act on a site. Very few sites have them today, and you lose no points without them.',
  },
];
