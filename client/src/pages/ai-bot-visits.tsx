import { useEffect, type ReactNode } from 'react';
import { Link } from 'wouter';
import { AI_BOT_CATALOG, PAGE_ROWS_KEPT_DAYS, TOTALS_KEPT_MONTHS } from '@shared/aiBots';
import { staticPageMeta } from '@shared/pageMeta';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { JsonLd } from '@/components/json-ld';
import { UrlInputForm } from '@/components/url-input-form';
import { SignupPromptDialog } from '@/components/signup-prompt-dialog';
import { UpgradePromptDialog } from '@/components/upgrade-prompt-dialog';
import { BotGroups } from '@/components/ai-bots/bot-groups';
import { FixFirstTable } from '@/components/ai-bots/fix-first-table';
import { WarningText } from '@/components/ai-bots/refused-warning';
import { FAQS, GROUP_TEXT, PROOF_ROWS, REAL_CASE, STEPS } from '@/components/ai-bot-visits/content';
import { EXAMPLE } from '@/components/ai-bot-visits/example-data';
import { VisitPath } from '@/components/ai-bot-visits/visit-path';
import { TRIAL_BUTTON, TRIAL_TERMS } from '@/components/pricing/pricing-content';
import { useScanLauncher } from '@/hooks/use-scan-launcher';
import {
  COPY,
  GROUP_TITLES,
  HELP_URL,
  soldPlanNames,
  unconfirmedText,
  windowText,
} from '@/lib/ai-bots';
import { trackEvent } from '@/lib/analytics';
import { setPageSEO } from '@/lib/seo';

const PATH = '/ai-bot-visits';
const META = staticPageMeta(PATH)!;
const BOT_COUNT = AI_BOT_CATALOG.length;

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2';
const TEXT_LINK = `rounded-sm font-medium text-blue-700 underline decoration-blue-300 underline-offset-4 hover:decoration-blue-700 ${FOCUS_RING}`;
const PRIMARY = `inline-flex items-center justify-center rounded-xl px-6 py-3 font-semibold shadow-sm transition-colors ${FOCUS_RING}`;
const WRAP = 'mx-auto max-w-5xl px-4 sm:px-6 lg:px-8';
const H2 = '[text-wrap:balance] text-2xl md:text-3xl font-bold tracking-tight text-slate-900';
const BODY = 'max-w-[65ch] leading-relaxed text-slate-600';

/* ─── Pieces ─── */

function PageJsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'FAQPage',
        mainEntity: FAQS.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a },
        })),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'GenReady', item: 'https://genready.ai' },
          { '@type': 'ListItem', position: 2, name: 'AI bot visits', item: META.canonical },
        ],
      },
    ],
  };
  return <JsonLd data={data} />;
}

/** A part of the real screen with example numbers. */
function ExampleCard({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-300/40">
      {children}
    </div>
  );
}

function ExampleNote() {
  return <p className="text-sm text-slate-500">{EXAMPLE.label}</p>;
}

function Hero() {
  return (
    <section aria-labelledby="hero-title" className="bg-white pt-14 md:pt-20">
      <div className={WRAP}>
        <h1
          id="hero-title"
          className="max-w-[18ch] text-4xl [text-wrap:balance] font-bold leading-[1.08] tracking-tight text-slate-900 md:text-5xl lg:text-[3.6rem]"
        >
          Your robots.txt lets AI search in. Your firewall may not.
        </h1>
        <p className="mt-5 max-w-2xl text-lg leading-relaxed text-slate-600 md:text-xl">
          GenReady reads the visits from Cloudflare and shows which AI bots came to your site and
          which ones it refused.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
          <Link
            href="/pricing"
            data-button
            className={`${PRIMARY} bg-slate-900 text-white hover:bg-slate-700 hover:text-white`}
          >
            {TRIAL_BUTTON}
          </Link>
          <a href="#scan" className={TEXT_LINK}>
            Scan one page for free
          </a>
        </div>
        <p className="mt-6 max-w-2xl text-slate-700">
          Works on Cloudflare&apos;s Free plan. Your site must use the Cloudflare proxy.
        </p>
        <p className="mt-2 max-w-2xl text-sm text-slate-600">
          Part of the {soldPlanNames()} plans. {TRIAL_TERMS}
        </p>
      </div>

      {/* The card stands half on the white and half on the grey ground. */}
      <div className="mt-14 bg-gradient-to-b from-white from-50% to-slate-50 to-50% pb-12 md:mt-16">
        <div className={WRAP}>
          <VisitPath />
          <div className="mt-10">
            <ExampleCard>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 px-5 py-4 sm:px-6">
                <h2 className="text-lg font-semibold text-slate-900">
                  {COPY.title}
                  <span className="ml-2 text-sm font-normal text-slate-500">
                    {windowText(null)}
                  </span>
                </h2>
                <ExampleNote />
              </div>
              <div className="flex gap-3 border-y border-amber-200 bg-amber-50 px-5 py-4 sm:px-6">
                <WarningText warning={EXAMPLE.warning} />
              </div>
              <div className="px-5 py-5 sm:px-6">
                <BotGroups
                  groups={EXAMPLE.groups}
                  estimated={false}
                  busy={false}
                  onUndo={() => undefined}
                />
              </div>
            </ExampleCard>
          </div>
        </div>
      </div>
    </section>
  );
}

function Cause() {
  return (
    <section aria-labelledby="cause" className="bg-slate-50 pb-16 pt-6 md:pb-24 md:pt-12">
      <div className={`${WRAP} grid gap-6 md:grid-cols-[2fr_3fr] md:gap-12`}>
        <h2 id="cause" className={H2}>
          A rule against scrapers can stop AI bots too
        </h2>
        <div className={`space-y-4 ${BODY}`}>
          <p>
            A common way to keep scrapers out is to block whole hosting networks. AI bots run in the
            same networks, so the same rule can refuse them. Your robots.txt does not change, and a
            robots.txt check finds nothing wrong.
          </p>
          <p>
            GenReady names the bot, counts the refused visits, and says if your firewall or your
            server refused them. The{' '}
            <Link href={HELP_URL} className={TEXT_LINK}>
              guide to AI bot visits
            </Link>{' '}
            shows how to find the rule and let the bot pass.
          </p>
          <p>
            If you want the block, click &quot;{COPY.blockOnPurpose}&quot;. The warning goes away.
          </p>
        </div>
      </div>
      <div className={`${WRAP} mt-12 md:mt-16`}>
        <RealCase />
      </div>
    </section>
  );
}

function RealCase() {
  const { site, bot, read, visits, period } = REAL_CASE;
  return (
    <div className="grid gap-6 border-t-2 border-slate-900 pt-6 md:grid-cols-[2fr_3fr] md:gap-12">
      <div>
        <h3 className="font-bold text-slate-900">It happened on our own site</h3>
        <p className="mt-4 text-slate-700">
          <span className="block text-6xl font-bold leading-none tracking-tight text-amber-900 md:text-7xl">
            {read}
          </span>{' '}
          <span className="mt-3 block max-w-[28ch] leading-relaxed">
            of about {visits.toLocaleString('en-US')} visits by{' '}
            <span className="whitespace-nowrap">{bot}</span> got through to {site}
          </span>
        </p>
        <p className="mt-2 text-sm text-slate-600">Real numbers, {period}</p>
      </div>
      <div className={`space-y-4 ${BODY}`}>
        <p>
          The robots.txt of {site} allows this bot. Cloudflare still refused every visit with error
          403 (access forbidden). A firewall rule there blocked whole hosting networks, and one of
          them has the largest address range that Anthropic publishes for its Claude bots.
        </p>
        <p>
          The other three AI search bots, OAI-SearchBot, PerplexityBot and Applebot, read the site
          in the same weeks. GenReady showed the refused one on the day we connected Cloudflare.
        </p>
        <p>We changed the rule on 24 December. Within minutes, the bot could read our pages.</p>
      </div>
    </div>
  );
}

function Steps() {
  return (
    <section aria-labelledby="steps" className="border-y border-slate-200 bg-white py-16 md:py-20">
      <div className={WRAP}>
        <h2 id="steps" className={H2}>
          Set it up once, with no code on your site
        </h2>
        <ol className="mt-10 grid gap-8 md:grid-cols-3 md:gap-10">
          {STEPS.map((step, i) => (
            <li key={step.title} className="flex gap-4 md:block">
              <span aria-hidden className="text-3xl font-bold leading-none text-slate-400">
                {i + 1}
              </span>
              <div className="md:mt-4">
                <h3 className="font-bold text-slate-900">{step.title}</h3>
                <p className="mt-1 text-[15px] leading-relaxed text-slate-600">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Groups() {
  return (
    <section aria-labelledby="groups" className="bg-slate-50 py-16 md:py-24">
      <div className={WRAP}>
        <h2 id="groups" className={H2}>
          {BOT_COUNT} bots in 4 groups
        </h2>
        <p className={`mt-3 ${BODY}`}>
          The group tells you how much a refusal matters. A refused training bot can be your own
          choice. A refused search bot cannot read your pages, so its AI tool may not find them.
        </p>
        <dl className="mt-8 divide-y divide-slate-200 border-y border-slate-200">
          {GROUP_TITLES.map(({ group, title }) => (
            <div
              key={group}
              className="grid gap-x-10 gap-y-2 py-6 md:grid-cols-[11rem_1fr] lg:grid-cols-[13rem_1fr_17rem]"
            >
              <dt className="text-lg font-bold leading-snug text-slate-900">{title}</dt>
              <dd className="text-[15px] leading-relaxed text-slate-600">
                {GROUP_TEXT[group].job} {GROUP_TEXT[group].refusal}
              </dd>
              <dd className="font-mono text-sm leading-relaxed text-slate-700 md:col-start-2 lg:col-start-3">
                <ul className="flex flex-wrap gap-x-4">
                  {AI_BOT_CATALOG.filter((b) => b.group === group).map((b) => (
                    <li key={b.id}>{b.id}</li>
                  ))}
                </ul>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Proof() {
  return (
    <section aria-labelledby="proof" className="border-y border-slate-200 bg-white py-16 md:py-24">
      <div className={WRAP}>
        <h2 id="proof" className={H2}>
          A scanner with a bot&apos;s name does not count
        </h2>
        <p className={`mt-3 ${BODY}`}>
          Any program can call itself GPTBot. GenReady counts a visit only when its IP address is on
          the list that the operator of the bot publishes, or when Cloudflare marks the bot as
          verified.
        </p>
        <table className="mt-8 block w-full text-left text-[15px] sm:table" role="table">
          <caption className="sr-only">Three requests and whether GenReady counts them</caption>
          <thead role="rowgroup" className="sr-only sm:not-sr-only sm:table-header-group">
            <tr role="row" className="border-b border-slate-300 text-sm text-slate-600">
              {['Name in the request', 'What the check finds', 'Result'].map((title) => (
                <th
                  key={title}
                  scope="col"
                  role="columnheader"
                  className="py-2 pr-6 font-medium last:pr-0"
                >
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup" className="block sm:table-row-group">
            {PROOF_ROWS.map((row) => (
              <tr
                key={row.check}
                role="row"
                className="block border-b border-slate-200 py-3 last:border-0 sm:table-row"
              >
                <td role="cell" className="block font-mono text-sm sm:table-cell sm:py-3 sm:pr-6">
                  {row.name}
                </td>
                <td role="cell" className="block text-slate-600 sm:table-cell sm:py-3 sm:pr-6">
                  {row.check}
                </td>
                <td
                  role="cell"
                  className={`block font-semibold sm:table-cell sm:whitespace-nowrap sm:py-3 ${
                    row.counts ? 'text-emerald-800' : 'text-slate-600'
                  }`}
                >
                  {row.counts ? 'Counted' : 'Not counted'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={`mt-6 ${BODY}`}>
          The visits that fail the check get one line of their own, such as &quot;
          {unconfirmedText(EXAMPLE.unconfirmed, false)}&quot;
        </p>
      </div>
    </section>
  );
}

function FixFirst() {
  return (
    <section aria-labelledby="fix-first" className="bg-slate-50 py-16 md:py-24">
      <div className={WRAP}>
        <h2 id="fix-first" className={H2}>
          Start with the pages that AI bots already read
        </h2>
        <p className={`mt-3 ${BODY}`}>
          The list has the pages that AI bots visited and that need work: they have open issues,
          they gave an error, or GenReady never scanned them. In your account, you open the issues
          or start the scan from the same row.
        </p>
        <div className="mt-8">
          <ExampleCard>
            <div className="px-5 py-5 sm:px-6">
              <FixFirstTable
                pages={EXAMPLE.pages}
                estimated={false}
                hasIssues={false}
                hasActions={false}
              />
            </div>
          </ExampleCard>
          <div className="mt-3">
            <ExampleNote />
          </div>
        </div>
      </div>
    </section>
  );
}

function Access() {
  const columns = [
    {
      title: 'What it reads',
      items: [
        'The names of the Cloudflare accounts that you approve, and the names and plans of their sites.',
        `Requests that use the name of one of the ${BOT_COUNT} bots, only for sites that you have in GenReady.`,
        'If no bot came, only whether the site had any request in the last 7 days.',
      ],
    },
    {
      title: 'What it keeps',
      items: [
        'The ID of your Cloudflare login, and a token for the read-only access. The token is stored encrypted.',
        'The names of the accounts and the sites, and the plans of the sites.',
        `The number of visits of each bot, for ${TOTALS_KEPT_MONTHS} months.`,
        `The number of visits to each page address, for ${PAGE_ROWS_KEPT_DAYS} days. The address has no query string (the part after a "?").`,
      ],
    },
    {
      title: 'What it does not do',
      items: [
        'It cannot change anything in Cloudflare. The access is read-only.',
        'It does not store IP addresses. It checks them in memory.',
        'It does not store the requests, only the counts.',
      ],
    },
  ];
  return (
    <section aria-labelledby="access" className="border-y border-slate-200 bg-white py-16 md:py-24">
      <div className={WRAP}>
        <h2 id="access" className={H2}>
          What GenReady does with your Cloudflare data
        </h2>
        <div className="mt-8 grid gap-10 lg:grid-cols-3">
          {columns.map(({ title, items }) => (
            <div key={title}>
              <h3 className="font-bold text-slate-900">{title}</h3>
              <ul className="mt-3 list-disc space-y-3 pl-5 leading-relaxed text-slate-600 marker:text-slate-400">
                {items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="mt-8 text-slate-600">
          You can disconnect at any time. The{' '}
          <Link href="/privacy#cloudflare" className={TEXT_LINK}>
            privacy policy
          </Link>{' '}
          has the full list.
        </p>
      </div>
    </section>
  );
}

function Questions() {
  return (
    <section aria-labelledby="faq" className="bg-slate-50 py-16 md:py-24">
      <div className={WRAP}>
        <h2 id="faq" className={H2}>
          Questions people ask
        </h2>
        <dl id="faq-list" className="mt-8 grid gap-x-14 gap-y-8 md:grid-cols-2">
          {FAQS.map((f) => (
            <div key={f.q}>
              <dt className="font-bold text-slate-900">{f.q}</dt>
              <dd className="mt-1.5 text-[15px] leading-relaxed text-slate-600">{f.a}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-10 text-[15px] text-slate-600">
          More details:{' '}
          <Link href="/docs/mcp" className={TEXT_LINK}>
            MCP guide
          </Link>
          ,{' '}
          <Link href="/docs/api" className={TEXT_LINK}>
            API documentation
          </Link>{' '}
          and{' '}
          <Link href="/for-agencies" className={TEXT_LINK}>
            GenReady for agencies
          </Link>
          .
        </p>
      </div>
    </section>
  );
}

function ClosingAction({ scan }: { scan: ReturnType<typeof useScanLauncher> }) {
  return (
    <section aria-labelledby="start" className="bg-slate-900 py-16 md:py-20">
      <div className={`${WRAP} grid gap-14 lg:grid-cols-[2fr_3fr] lg:gap-16`}>
        <div>
          <h2 id="start" className="text-2xl font-bold tracking-tight text-white md:text-3xl">
            See who your site refused
          </h2>
          <p className="mb-6 mt-3 text-slate-300">
            Connect Cloudflare during the trial. The first numbers load right away.
          </p>
          <Link
            href="/pricing"
            data-button
            className={`${PRIMARY} bg-white text-slate-900 hover:bg-slate-200 hover:text-slate-900 focus-visible:ring-white focus-visible:ring-offset-slate-900`}
          >
            {TRIAL_BUTTON}
          </Link>
          <p className="mt-4 text-sm text-slate-300">{TRIAL_TERMS}</p>
        </div>
        <div id="scan" className="min-w-0 scroll-mt-24">
          <h3 className="text-xl font-bold text-white">Or scan one page first</h3>
          <p className="mb-6 mt-3 text-slate-300">
            It is free. The report shows what AI crawlers get from the page.
          </p>
          <UrlInputForm
            onSubmit={scan.handleAnalyze}
            isLoading={scan.isAnalyzing}
            serverError={scan.analyzeError}
            onErrorClear={scan.clearError}
            variant="dark"
          />
        </div>
      </div>
    </section>
  );
}

/* ─── Page ─── */

export default function AiBotVisits() {
  const scan = useScanLauncher('ai-bot-visits-page');

  useEffect(() => {
    trackEvent('page_view', {
      referrer: document.referrer || null,
      path: window.location.pathname,
    });
    setPageSEO({ title: META.title, description: META.description, path: PATH });
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <PageJsonLd />
      <Header />
      <SignupPromptDialog open={scan.showSignupPrompt} onOpenChange={scan.setShowSignupPrompt} />
      <UpgradePromptDialog
        open={scan.showUpgradePrompt}
        onOpenChange={scan.setShowUpgradePrompt}
        plan={scan.upgradePromptData.plan}
        reason={scan.upgradePromptData.reason}
        resetAt={scan.upgradePromptData.resetAt}
      />
      <main className="flex-1">
        <Hero />
        <Cause />
        <Steps />
        <Groups />
        <Proof />
        <FixFirst />
        <Access />
        <Questions />
        <ClosingAction scan={scan} />
      </main>
      <Footer />
    </div>
  );
}
