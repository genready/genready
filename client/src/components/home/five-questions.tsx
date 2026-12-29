import type { ComponentType } from 'react';
import { Link } from 'wouter';
import { BRIEFS_PER_MONTH, GAP_LIST_SIZE, PROVE_WEEKS } from '@shared/aiGaps';
import { PLANS } from '@shared/plans';
import { JsGapExample } from '@/components/public/examples/js-gap';
import { PlacesExample } from '@/components/public/examples/places';
import { RefusedBotExample } from '@/components/public/examples/refused-bot';
import { SiteScoreExample } from '@/components/public/examples/site-score';
import { VisibilityExample } from '@/components/public/examples/visibility';
import { ExampleCard, FactList } from '@/components/public/section';
import { H2, TEXT_LINK, WRAP } from '@/components/public/styles';
import { soldPlanNames } from '@/lib/plan-texts';
import { cn } from '@/lib/utils';

interface HomeQuestion {
  id: string;
  title: string;
  answer: string;
  facts: readonly [string, string, string];
  free?: boolean;
  Example: ComponentType;
  more: { href: string; label: string };
}

/** The result first, then the reasons. */
const QUESTIONS: readonly HomeQuestion[] = [
  {
    id: 'named',
    title: 'Do AI answers name me?',
    answer:
      'We ask four AI engines the questions that your customers ask. Then we count the answers that name you or link to your site.',
    facts: [
      'The numbers come from real answers',
      'You see which sites the answers cite',
      'You see each week if the share goes up or down',
    ],
    Example: VisibilityExample,
    more: { href: '/ai-visibility', label: 'How AI visibility works' },
  },
  {
    id: 'places',
    title: 'Where should I add my site to get cited?',
    answer:
      'AI answers cite other sites when people ask about your topic. We find the places where you are missing, so you know where to add your site and raise your chance to be cited.',
    facts: [
      `A new list each week, with up to ${GAP_LIST_SIZE} places`,
      `${BRIEFS_PER_MONTH} plans a month for each site: post ideas, a pitch email or a page outline`,
      `After you do the work, we watch the result for ${PROVE_WEEKS} weeks`,
    ],
    Example: PlacesExample,
    more: { href: '/ai-visibility#places', label: 'How the suggestions work' },
  },
  {
    id: 'read',
    title: 'Can AI read my page?',
    answer:
      'Many AI bots read only the raw HTML of a page. If your text needs JavaScript, they can get an empty page.',
    facts: [
      'We load your page as a bot and in a browser',
      'You see how much text is missing',
      'We name the framework, so the fix is specific',
    ],
    free: true,
    Example: JsGapExample,
    more: { href: '/js-rendering', label: 'How the rendering check works' },
  },
  {
    id: 'reach',
    title: 'Can AI bots reach my site?',
    answer:
      'Your robots.txt can let a bot in while your firewall refuses it. A robots.txt check does not find this.',
    facts: [
      'You see which AI bots came, and how often',
      'You see which bots your site refused',
      'It works with the Free plan of Cloudflare',
    ],
    Example: RefusedBotExample,
    more: { href: '/ai-bot-visits', label: 'How AI bot visits works' },
  },
  {
    id: 'whole-site',
    title: 'Is my whole site ready for AI?',
    answer:
      'One page does not show the state of a site. A site scan checks your pages and gives each section its own score. You can run one per week.',
    facts: [
      'A strong blog does not hide a weak product area',
      'Each run shows what changed',
      'You get ready files for robots.txt, llms.txt and JSON-LD',
    ],
    Example: SiteScoreExample,
    more: { href: '/site-scans', label: 'How site scans work' },
  },
];

const cost = (free?: boolean) =>
  free
    ? 'Free. No account needed.'
    : `Part of the ${soldPlanNames()} plans, from $${PLANS.pro1.monthlyPrice} a month.`;

function QuestionPart({ question, flip }: { question: HomeQuestion; flip: boolean }) {
  const { id, title, answer, facts, free, Example, more } = question;
  return (
    <section
      aria-labelledby={id}
      className={cn('py-14 md:py-20', flip ? 'border-y border-slate-200 bg-white' : 'bg-slate-50')}
    >
      <div
        className={cn(
          WRAP,
          'grid items-center gap-10 lg:gap-16',
          flip ? 'lg:grid-cols-[6fr_5fr]' : 'lg:grid-cols-[5fr_6fr]',
        )}
      >
        <div>
          <h2 id={id} className={cn('scroll-mt-24', H2)}>
            {title}
          </h2>
          <p className="mb-6 mt-4 text-lg leading-relaxed text-slate-600">{answer}</p>
          <FactList items={facts} />
          <p className="mt-6 text-sm text-slate-600">{cost(free)}</p>
          <p className="mt-3">
            <Link href={more.href} className={TEXT_LINK}>
              {more.label}
            </Link>
          </p>
        </div>
        {/* The text is first in the document, so it is first on a phone and for a screen reader. */}
        <div data-example className={cn('min-w-0', flip && 'lg:order-first')}>
          <ExampleCard>
            <Example />
          </ExampleCard>
        </div>
      </div>
    </section>
  );
}

/** Five questions, each with its answer and an example on the page itself. */
export function FiveQuestions() {
  return (
    <>
      {QUESTIONS.map((question, i) => (
        <QuestionPart key={question.id} question={question} flip={i % 2 === 1} />
      ))}
    </>
  );
}
