import { useEffect } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link } from 'wouter';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Header } from '@/components/header';
import { SourceLink } from '@/components/source-link';
import { setPageSEO } from '@/lib/seo';
import { staticPageMeta } from '@shared/pageMeta';
import {
  CRAWLABILITY_CAPS,
  CRAWLABILITY_CHECKS,
  HALF,
  MAX_AGENT_BONUS,
  MAX_AUTHOR_BONUS,
  MAX_DEDUCTIONS,
  MAX_STOCK_PHRASE_LOSS,
  MAX_TONE_CHANGE,
} from '@shared/scoreFacts';
import { contentCategories } from '@shared/scoring';

const PATH = '/how-the-score-works';

/** What each group of the content score counts, and what is known about it. */
const CONTENT_GROUPS: Record<string, { counts: string; known: string }> = {
  Density: {
    counts: 'Names, numbers and dates in your text, and words that add nothing',
    known: 'The 2023 paper supports statistics. The share that we ask for is our own choice.',
  },
  Factuality: {
    counts: 'Links to other sites, and the match between the title and the text',
    known: 'The 2023 paper supports added sources. The match is our own measure.',
  },
  Structure: {
    counts: 'Headings, tables and lists, and schema markup',
    known:
      'It makes a page easier to use. Google says that its AI features need no special format.',
  },
  Freshness: {
    counts: 'The date of the page',
    known: 'AI assistants cite somewhat newer pages. It matters most for topics that change.',
  },
  Originality: {
    counts: 'Repeated words and sentences on the page, and stock phrases',
    known: 'A rule for good writing. We compare the page only with itself.',
  },
};

const percent = (weight: number) => Math.round(weight * 100);

interface Row {
  name: string;
  value: number;
  counts?: string;
  known: string;
}

/** One table for both halves. The bar shows the points next to the number. */
function WeightTable({
  caption,
  unit,
  rows,
}: {
  caption: string;
  unit: 'points' | '%';
  rows: Row[];
}) {
  const most = Math.max(...rows.map((row) => row.value));
  return (
    <div
      className="mt-6 overflow-x-auto rounded-xl border border-slate-200 bg-white"
      tabIndex={0}
      role="region"
      aria-label={caption}
    >
      <table className="w-full border-collapse text-left text-[15px]">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-slate-200 text-sm text-slate-600">
            <th scope="col" className="px-3 py-3 sm:px-4 font-medium">
              Check
            </th>
            <th scope="col" className="px-2 py-3 font-medium sm:w-40 sm:px-4">
              {unit === '%' ? 'Share' : 'Points'}
            </th>
            <th scope="col" className="px-3 py-3 sm:px-4 font-medium">
              What is known
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name} className="border-b border-slate-100 align-top last:border-0">
              <th scope="row" className="px-3 py-3 sm:px-4 font-semibold text-slate-900">
                {row.name}
                {row.counts && (
                  <span className="mt-0.5 block text-sm font-normal text-slate-600">
                    {row.counts}
                  </span>
                )}
              </th>
              <td className="px-2 py-3 sm:px-4">
                <span className="flex items-center gap-2 tabular-nums text-slate-900">
                  <span className="w-9 shrink-0 text-right font-semibold">
                    {row.value}
                    {unit === '%' && '%'}
                  </span>
                  <span aria-hidden="true" className="hidden h-2 flex-1 sm:block">
                    <span
                      className="block h-2 rounded-sm bg-primary"
                      style={{ width: `${(row.value / most) * 100}%` }}
                    />
                  </span>
                </span>
              </td>
              <td className="px-3 py-3 sm:px-4 text-slate-600">{row.known}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SECTION = 'mt-12 border-t border-slate-200 pt-10';
const H2 = 'text-2xl font-bold tracking-tight text-slate-900';
const TEXT = 'mt-4 max-w-2xl leading-relaxed text-slate-700';

function AccessPart() {
  return (
    <section aria-labelledby="access" className={SECTION}>
      <h2 id="access" className={H2}>
        Access: {HALF}% of the score
      </h2>
      <p className={TEXT}>
        Can a bot reach the page, and does it get the text? This part has the best evidence.{' '}
        <SourceLink source="openaiBots">OpenAI</SourceLink>,{' '}
        <SourceLink source="anthropicBots">Anthropic</SourceLink> and{' '}
        <SourceLink source="perplexityBots">Perplexity</SourceLink> publish how their bots use
        robots.txt, and <SourceLink source="vercelCrawlers">tests</SourceLink> show that many AI
        bots do not run JavaScript. In your report, this part is the Crawlability score.
      </p>
      <WeightTable
        caption="The checks of the access part"
        unit="points"
        rows={CRAWLABILITY_CHECKS.map(({ label, points, known }) => ({
          name: label,
          value: points,
          known,
        }))}
      />
      <p className={TEXT}>
        The score also goes down by up to {MAX_DEDUCTIONS.javascript} points if a large part of the
        text needs JavaScript, and by up to {MAX_DEDUCTIONS.extractor} points if a text extractor
        drops most of your main text.
      </p>

      <h3 className="mt-8 text-lg font-semibold text-slate-900">
        Serious problems limit the access score
      </h3>
      <p className={TEXT}>
        A page with one of these problems cannot get more points than this, however good the rest
        is. If it has more than one, the lowest limit counts.
      </p>
      <dl className="mt-5 max-w-2xl divide-y divide-slate-200 border-y border-slate-200">
        {CRAWLABILITY_CAPS.map(({ cap, problem }) => (
          <div key={cap} className="flex gap-5 py-3">
            <dt className="w-24 shrink-0 whitespace-nowrap font-semibold tabular-nums text-slate-900">
              At most {cap}
            </dt>
            <dd className="text-slate-700">{problem}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ContentPart() {
  return (
    <section aria-labelledby="content" className={SECTION}>
      <h2 id="content" className={H2}>
        Content: {HALF}% of the score
      </h2>
      <p className={TEXT}>
        Facts, sources, structure, dates and repetition. This part has weaker evidence.{' '}
        <SourceLink source="geoPaper">A research paper from 2023</SourceLink> found that sources,
        quotes and statistics can help, and{' '}
        <SourceLink source="ahrefsFreshness">a study by Ahrefs</SourceLink> found that AI assistants
        cite somewhat newer pages. Most of the other content checks are rules for good writing.
      </p>
      <WeightTable
        caption="The groups of the content part"
        unit="%"
        rows={contentCategories.map(({ name, weight }) => ({
          name,
          value: percent(weight),
          ...CONTENT_GROUPS[name],
        }))}
      />
      <p className={TEXT}>
        Factuality and Freshness do not count for a homepage, a product page and other pages that
        are not articles. The other groups then count more. If a page does not make its type clear,
        an AI model can choose the type, and this can change the score.
      </p>
      <p className={TEXT}>
        Three more things change the content score. On an article, the name of an author, with a
        bio, contact details and a social link, can add up to {MAX_AUTHOR_BONUS} points. An AI model
        says if the tone fits the type of page, and its opinion moves the score by {MAX_TONE_CHANGE}
        % at most. A text full of stock phrases loses up to {MAX_STOCK_PHRASE_LOSS}%. This check
        looks at style. It cannot tell who or what wrote the text.
      </p>
    </section>
  );
}

export default function HowTheScoreWorks() {
  useEffect(() => {
    const meta = staticPageMeta(PATH);
    if (meta) setPageSEO({ title: meta.title, description: meta.description, path: PATH });
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Header />

      <main className="mx-auto w-full max-w-read flex-1 px-4 py-12 sm:px-6 lg:px-8 md:py-16">
        <nav aria-label="Breadcrumb" className="mb-4 flex items-center gap-2 text-sm">
          <Link href="/" className="text-slate-600 transition-colors hover:text-slate-900">
            Home
          </Link>
          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
          <span className="font-medium text-slate-800">How the score works</span>
        </nav>
        <h1 className="text-4xl font-bold tracking-tight text-slate-900 md:text-5xl">
          How the score works
        </h1>
        <p className="mt-5 max-w-2xl text-xl leading-relaxed text-slate-700">
          The score is a checklist with numbers. It does not predict if an AI cites your page, and
          we have not tested it against real citations.
        </p>
        <p className={TEXT}>
          Half of the score is about access: can a bot reach the page, and does it get the text? The
          other half is about the content. We chose the weights and the limits ourselves. We know of
          no AI company that publishes such numbers.
        </p>

        <AccessPart />
        <ContentPart />

        <section aria-labelledby="agents" className={SECTION}>
          <h2 id="agents" className={H2}>
            Agent standards: up to {MAX_AGENT_BONUS} extra points
          </h2>
          <p className={TEXT}>
            Each new standard for AI agents that we find adds 1 point to the total, up to{' '}
            {MAX_AGENT_BONUS}. Very few sites have them today, and you lose no points without them.{' '}
            <SourceLink source="googleAiFeatures">Google says</SourceLink> that its AI features need
            no special files and no special markup.
          </p>
        </section>

        <section aria-labelledby="analyzed" className={SECTION}>
          <h2 id="analyzed" className={H2}>
            How are the results analyzed?
          </h2>
          <p className={TEXT}>
            Our code runs the checks and adds up the points. Each check has its own result, so you
            see where the points are lost.
          </p>
          <p className={TEXT}>
            An AI model has a small part. It writes a short description of the page, says if the
            tone fits, and picks the type of a page that is not clear. A second model compares the
            text with the title, and the result is one check of the content score.
          </p>
        </section>

        <section aria-labelledby="use" className={SECTION}>
          <h2 id="use" className={H2}>
            How to use the score
          </h2>
          <p className={TEXT}>
            Use the list of problems first. Use the number to compare your page with itself after a
            change.
          </p>
          <p className={TEXT}>
            Some checks are there because they are good for a website, not because an AI company
            asks for them. Examples are HTTPS, page size and server speed.
          </p>
          <p className="mt-6">
            <Button asChild size="lg" className="text-base">
              <Link href="/">Check a page for free</Link>
            </Button>
          </p>
        </section>
      </main>

      <Footer />
    </div>
  );
}
