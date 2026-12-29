import { Link } from 'wouter';
import { BASE_URL } from '@shared/pageMeta';
import { PLANS } from '@shared/plans';
import { CodeText } from '@/components/home/code-text';
import { ExampleCard, FactList, PublicSection } from '@/components/public/section';
import { H2, TEXT_LINK, WRAP } from '@/components/public/styles';

const FIXES = [
  { title: 'Let OAI-SearchBot in', why: 'Your robots.txt refuses it' },
  { title: 'Add links to your sources', why: '3 claims have no source' },
  { title: 'Make the page smaller', why: 'It is 1.4 MB' },
] as const;

/** The fixes first, then the score. The page about the score explains the checks. */
export function ReportSection() {
  return (
    <PublicSection id="report" title="Know what to fix first">
      <div className="mt-6 grid items-start gap-10 lg:grid-cols-[5fr_6fr] lg:gap-16">
        <div>
          <p className="text-lg leading-relaxed text-slate-600">
            Each page scan puts the problems in order and tells you how to fix them. The score shows
            if a change helped: compare it with the last score of the same page.
          </p>
          <p className="mt-4 leading-relaxed text-slate-600">
            The score has three parts: access, content and standards for AI agents.{' '}
            <Link href="/how-the-score-works" className={TEXT_LINK}>
              How the score works
            </Link>
          </p>
          <p className="mt-6 text-sm text-slate-600">
            Free. The list of fixes needs a free account.
          </p>
        </div>
        <div className="min-w-0">
          <ExampleCard>
            <div className="px-5 py-5 sm:px-6">
              <h3 className="font-semibold text-slate-900">Fix first</h3>
              <ol className="mt-3 divide-y divide-slate-200 border-y border-slate-200">
                {FIXES.map(({ title, why }, i) => (
                  <li key={title} className="flex gap-4 py-3">
                    <span aria-hidden className="font-bold tabular-nums text-slate-400">
                      {i + 1}
                    </span>
                    <span>
                      <span className="block font-medium text-slate-900">{title}</span>
                      <span className="block text-sm text-slate-600">{why}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <div className="mt-5 flex items-center gap-5">
                <p>
                  <span className="text-4xl font-bold tabular-nums text-slate-900">78</span>
                  <span className="text-slate-600"> / 100</span>
                </p>
                <div>
                  <h3 className="font-semibold text-slate-900">Page score</h3>
                  <p className="text-sm text-slate-600">Up 9 since the last scan</p>
                </div>
              </div>
            </div>
          </ExampleCard>
        </div>
      </div>
    </PublicSection>
  );
}

const CLIENT_FACTS = [
  `${PLANS.agency10.monitoredDomains} to ${PLANS.agency50.monitoredDomains} client sites, with one site scan per week for each`,
  'One PDF report for each client, with your brand',
  'A read-only login for each client',
] as const;

const REQUEST = `curl -X POST ${BASE_URL}/api/v1/analyze \\
  -H "Authorization: Bearer gr_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://example.com"}'`;

/** Two short parts next to each other: one for agencies, one for developers. */
export function AudienceSections() {
  return (
    <div className="border-y border-slate-200 bg-white py-16 md:py-24">
      <div className={`${WRAP} grid gap-14 lg:grid-cols-2 lg:gap-16`}>
        <section aria-labelledby="agencies" className="min-w-0">
          <h2 id="agencies" className={`scroll-mt-24 ${H2}`}>
            Show clients if ChatGPT names them
          </h2>
          <p className="mb-6 mt-4 text-lg leading-relaxed text-slate-600">
            Answer &quot;why does ChatGPT not mention us&quot; with a number, for each client site.
          </p>
          <FactList items={CLIENT_FACTS} />
          <p className="mt-6">
            <Link href="/for-agencies" className={TEXT_LINK}>
              See the Agency plan
            </Link>
          </p>
        </section>
        <section aria-labelledby="developers" className="min-w-0">
          <h2 id="developers" className={`scroll-mt-24 ${H2}`}>
            Check your pages after each deploy
          </h2>
          <p className="mb-6 mt-4 text-lg leading-relaxed text-slate-600">
            Scan pages from your own code or pipeline with the API.
          </p>
          <CodeText>{REQUEST}</CodeText>
          <p className="mt-6">
            <Link href="/docs/api" className={TEXT_LINK}>
              Read the API guide
            </Link>
          </p>
        </section>
      </div>
    </div>
  );
}
