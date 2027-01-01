import { PLANS } from '@shared/plans';
import { useEffect, type ReactNode } from 'react';
import { Link } from 'wouter';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { UrlInputForm } from '@/components/url-input-form';
import { SignupPromptDialog } from '@/components/signup-prompt-dialog';
import { UpgradePromptDialog } from '@/components/upgrade-prompt-dialog';
import { useScanLauncher } from '@/hooks/use-scan-launcher';
import { setPageSEO } from '@/lib/seo';
import { WP_ORG_URL } from '@/lib/official-pages';
import { wordpressInstallState, type InstallLink } from '@/lib/wordpress-install';
import { m } from 'framer-motion';
import { JsonLd } from '@/components/json-ld';

/* ─── Install state ─── */

/**
 * Flip to true when the plugin is live in the WordPress.org directory. The
 * hero and the install section then link to WP_ORG_URL and show the steps.
 */
const WP_ORG_LIVE = true;
const SOURCE_URL = 'https://github.com/genready/genready-wordpress-plugin';

const INSTALL = wordpressInstallState({
  live: WP_ORG_LIVE,
  wpOrgUrl: WP_ORG_URL,
  sourceUrl: SOURCE_URL,
});

/* ─── Data ─── */
/* Source of every claim: genready-wordpress-plugin/readme.txt (version 1.7.0). */

const STEPS = [
  {
    title: 'Scan',
    body: 'Pick any public page on your site. GenReady loads it from the internet, as an AI crawler does, and gives it an AI readiness score.',
  },
  {
    title: 'See what is wrong',
    body: 'Each check says pass, warning or fail, and why. Most content and crawlability problems also say how to fix them. The checks cover your content, if AI crawlers can reach and load the page, and the standards that AI agents use.',
  },
  {
    title: 'Fix it',
    body: 'Change the content yourself, or let GenReady write the robots.txt, llms.txt and structured data (paid plan). You see each change before you apply it.',
  },
] as const;

const FREE_FEATURES = [
  {
    title: 'A score for any public page',
    body: 'Pick a page on your site and get its AI readiness score, with the Content, Crawlability and Agents scores.',
  },
  {
    title: 'How AI sees this page',
    body: 'A screenshot of the page next to the text that AI crawlers read.',
  },
  {
    title: 'Findings',
    body: 'A list of findings that tells you what to fix, and why. You see it in the WordPress editor too. Scan again after a fix to see which problems are solved.',
  },
  {
    title: '3 scans a day for each site',
    body: 'Without an account, the plugin can show a result for 30 days.',
  },
] as const;

const ACCOUNT_STEPS = [
  'You enter an email address and click "Create my free account".',
  'GenReady proves that the site is yours. It asks your site for a one-time code, and the plugin answers it once.',
  'GenReady creates a free account, adds your site and moves your earlier results into the account.',
  'The plugin adds a GenReady verification tag to your home page.',
  'GenReady emails you a link to set your password.',
] as const;

const FIXES = [
  {
    name: 'robots.txt',
    body: 'Rules for AI crawlers and a Content-Signal line. GenReady checks each change with two robots.txt parsers. It refuses a change that alters access for a crawler that is not an AI crawler.',
  },
  {
    name: 'llms.txt',
    body: 'A summary of your site and your best pages for AI agents, built from your WordPress pages and posts.',
  },
  {
    name: 'JSON-LD',
    body: 'Structured data for one post, one page or your home page. GenReady adds only the missing properties. It never overwrites a value from your theme or SEO plugin.',
  },
] as const;

/** The readme "External services" section, per button. */
const DATA_SENT = [
  {
    when: '"Check AI readiness" and "Scan again", without an account',
    what: 'Your site address, the page address, the plugin version and the WordPress version. GenReady then loads that public page from the internet, like a crawler, and keeps the result. The plugin keeps a random key for each result, so it can show the result to you.',
  },
  {
    when: '"Scan this page" in the editor, and the list of its problems',
    what: 'The same data as for a scan on the GenReady page. The address is the public address of the page, and your text in the editor is not sent. When you open the list of problems of an earlier scan, the plugin asks GenReady for that result.',
  },
  {
    when: '"How AI sees this page"',
    what: 'Your browser loads the screenshot of the page from GenReady, so GenReady receives your IP address.',
  },
  {
    when: '"Create my free account"',
    what: 'The email address you enter, your site address, the keys of your earlier results, a random one-time code, the plugin version and the WordPress version. GenReady then asks your site for that code at /wp-json/genready/v1/proof/. The plugin answers each code once, within 2 minutes.',
  },
  {
    when: '"Connect to GenReady", and every request after you connect',
    what: 'Your site address, and for a scan the page address. The plugin version and the WordPress version go in the User-Agent header.',
  },
  {
    when: '"Send my admin email to fill in the sign-in form"',
    what: 'Your admin email address, only when you tick this box, and only on the Connect click.',
  },
  {
    when: 'Fix previews',
    what: 'For robots.txt, your current robots.txt. For llms.txt, your current llms.txt, your site title and tagline, and the titles, addresses and types of your public pages and posts. If you change the site summary in the plugin, it sends your text in place of the tagline. For JSON-LD, the ID of your GenReady report, and the title, author display name and dates of that one post or page. If your home page shows your latest posts, it sends your site title and no post details.',
  },
  {
    when: 'The "Site issues" tab, when you open it or click "Refresh"',
    what: 'A request for the last site scan, with the key of your site. It has no page content. The plugin keeps the answer for 5 minutes.',
  },
  {
    when: '"Check the live file"',
    what: 'The path and a hash of a file you applied. GenReady then fetches that public file from your site.',
  },
  {
    when: '"Use an API key"',
    what: 'The API key you paste.',
  },
  {
    when: '"Disconnect", if you used "Connect to GenReady"',
    what: 'A request to end the connection, with its token. The plugin sends the same request when you delete it.',
  },
  {
    when: '"Turn on" in the "AI bots" tab',
    what: 'The plugin downloads the public address lists of the bots from GenReady. It does this soon after the click, after an activation or an update of the plugin, and then once a week while the check is on. GenReady receives the IP address of your server and the plugin version. It does not receive your site address, your counts or any data about your visitors.',
  },
] as const;

/** The details of the "AI bots" check that the readme gives in short form. */
const BOT_CHECK = [
  'It counts the visits of known AI and search bots. It compares the IP address with public lists, in memory, and does not store it.',
  'For each day it stores the bot, if it was confirmed, the answer it got, the plugin that refused it, the number of visits and the time of the last one. For a confirmed AI bot it also stores the page, without the text after the "?". For Google and Bing it stores no page.',
  'The counts are in one table in your WordPress database. The plugin deletes counts that are older than 30 days. "Turn off" deletes all counts.',
  'It adds the file 0-genready-bots.php to wp-content/mu-plugins, so the check starts before your other plugins. The file goes away when you turn off the check, deactivate the plugin or delete it. If WordPress cannot delete the file, it stays and does nothing.',
  'When an administrator opens the tab, the plugin can read the logs of Wordfence and All-In-One Security (AIOS) in your database, also while the check is off. It stores nothing from these logs.',
] as const;

const REQUIREMENTS = [
  { label: 'WordPress', value: '6.5 or newer, tested up to 7.2' },
  { label: 'PHP', value: '7.4 or newer' },
  { label: 'License', value: 'GPLv2 or later' },
  { label: 'Version', value: '1.7.0' },
] as const;

const FAQS = [
  {
    q: 'Do I need a GenReady account?',
    a: 'No. "Check AI readiness" shows the score of any public page on your site, 3 times a day. A free account saves your site and your results. The fixes need a paid GenReady plan.',
  },
  {
    q: 'Does it change what Google may crawl?',
    a: 'No. GenReady checks every robots.txt change with two parsers. It refuses the change when it alters access for a crawler that is not an AI crawler.',
  },
  {
    q: 'What happens if I deactivate the plugin?',
    a: 'Your settings, results and bot counts stay. Fixes that the plugin serves stop, because the plugin is off. A robots.txt or llms.txt file that the plugin wrote to your site root stays, because it holds your own rules plus the AI rules that GenReady checked. Delete the plugin to restore your original files. The "AI bots" check stops too. The plugin removes its file from the mu-plugins folder and ends the weekly download. If the check was on, it starts again when you activate the plugin.',
  },
  {
    q: 'What happens if I delete the plugin?',
    a: 'The plugin removes its options, post meta and transients. It also removes the table with the bot counts and its file in the mu-plugins folder. It restores your original robots.txt or llms.txt only when nobody edited the file after the plugin wrote it. If you are connected, it also revokes the connection at GenReady.',
  },
  {
    q: 'What happens if my plan ends?',
    a: 'Fixes you applied stay, and the plugin keeps serving them. They stop updating. Undo still works without a connection.',
  },
] as const;

/* ─── Pieces ─── */

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2';

const PRIMARY_BUTTON = cn(buttonVariants({ size: 'lg' }), 'text-base');
const SECONDARY_BUTTON = cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'text-base');
const TEXT_LINK = `font-semibold text-blue-700 underline decoration-blue-300 underline-offset-4 hover:decoration-blue-700 rounded-sm ${FOCUS_RING}`;

function CtaLink({ link, className }: { link: InstallLink; className: string }) {
  if (link.external) {
    return (
      <a href={link.href} data-button="" className={className} rel="noopener">
        {link.label}
      </a>
    );
  }
  return (
    <Link href={link.href} data-button="" className={className}>
      {link.label}
    </Link>
  );
}

function SectionHeading({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2 id={id} className="text-2xl md:text-3xl font-bold text-slate-900 mb-3">
      {children}
    </h2>
  );
}

function WordPressJsonLd() {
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
          {
            '@type': 'ListItem',
            position: 2,
            name: 'WordPress plugin',
            item: 'https://genready.ai/wordpress',
          },
        ],
      },
    ],
  };
  return <JsonLd data={data} />;
}

/* ─── Page ─── */

export default function WordPressPlugin() {
  const scan = useScanLauncher();

  useEffect(() => {
    setPageSEO({
      title: 'Get Your WordPress Site Cited by ChatGPT | GenReady Plugin',
      description:
        'Scan your WordPress pages for AI search, see what keeps ChatGPT, Claude and Perplexity from citing them, and fix it. Free scan, no account needed.',
      path: '/wordpress',
    });
  }, []);

  return (
    <div className="flex flex-col min-h-screen bg-slate-50">
      <WordPressJsonLd />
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
        {/* 1. Hero */}
        <section className="relative overflow-hidden bg-gradient-to-br from-slate-50 via-blue-50/40 to-slate-50 py-16 md:py-24">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,_var(--tw-gradient-stops))] from-blue-100/50 via-transparent to-transparent" />
          <div className="relative max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <m.div initial={false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
              <span className="inline-flex items-center gap-2 rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-blue-800 mb-5">
                WordPress plugin
              </span>
              <h1 className="text-4xl md:text-5xl lg:text-[3.4rem] font-bold text-slate-900 mb-5 tracking-tight leading-[1.08]">
                Get your WordPress site cited by ChatGPT, Claude and Perplexity
              </h1>
              <p className="text-lg md:text-xl text-slate-600 max-w-2xl leading-relaxed">
                GenReady scans your pages as an AI crawler does, shows what to fix, and adds
                robots.txt, llms.txt and structured data for you. The scan is free and needs no
                account. The fixes need a paid plan.
              </p>
            </m.div>

            <m.div
              className="mt-10 flex flex-wrap gap-3"
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.15 }}
            >
              <CtaLink link={INSTALL.primary} className={PRIMARY_BUTTON} />
              <CtaLink link={INSTALL.secondary} className={SECONDARY_BUTTON} />
            </m.div>
            <p className="mt-4 text-sm text-slate-600">{INSTALL.status}</p>

            <m.dl
              className="mt-12 grid grid-cols-1 gap-x-6 gap-y-6 sm:grid-cols-3"
              initial={false}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.6, delay: 0.3 }}
            >
              {[
                { v: '3', l: 'free scans a day for each site' },
                { v: '3', l: 'fixes: robots.txt, llms.txt and JSON-LD' },
                { v: '0', l: 'scripts or cookies added to your public pages' },
              ].map((s) => (
                <div key={s.l} className="border-l-2 border-blue-300 pl-4">
                  <dt className="text-2xl md:text-3xl font-bold text-slate-900 tabular-nums">
                    {s.v}
                  </dt>
                  <dd className="text-sm text-slate-600 mt-0.5">{s.l}</dd>
                </div>
              ))}
            </m.dl>
          </div>
        </section>

        {/* 2. Scan, results, fixes */}
        <section
          aria-labelledby="how"
          className="py-16 md:py-24 bg-white border-y border-slate-200"
        >
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <SectionHeading id="how">Scan, see what is wrong, fix it</SectionHeading>
            <p className="text-slate-600 mb-10 max-w-2xl leading-relaxed">
              People ask ChatGPT, Claude and Perplexity, and the answers cite web pages. No tool can
              promise a citation. GenReady shows the problems that make one less likely, and helps
              you fix them.
            </p>
            <ol className="grid gap-x-8 gap-y-8 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <li key={s.title} className="border-t-2 border-blue-300 pt-4">
                  <span aria-hidden="true" className="font-mono text-sm font-bold text-blue-700">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <h3 className="mt-1 text-lg font-bold text-slate-900 mb-2">{s.title}</h3>
                  <p className="text-[15px] text-slate-600 leading-relaxed">{s.body}</p>
                </li>
              ))}
            </ol>
            <figure className="mt-12">
              <img
                src="/images/wordpress-score.webp"
                alt="The result of a scan in WordPress: an AI readiness score of 88, a Content score of 87, a Crawlability score of 89, and a screenshot of the page"
                width="1098"
                height="420"
                loading="lazy"
                decoding="async"
                className="h-auto w-full rounded-lg border border-slate-200"
              />
              <figcaption className="mt-2 text-sm text-slate-600">
                The result of a scan in WordPress.
              </figcaption>
            </figure>
          </div>
        </section>

        {/* 3. Free, no account */}
        <section aria-labelledby="free" className="py-16 md:py-24 bg-slate-50">
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <SectionHeading id="free">What you get without an account</SectionHeading>
            <p className="text-slate-600 mb-10 max-w-2xl leading-relaxed">
              Install the plugin, open Settings → GenReady and click &quot;Check AI readiness&quot;.
              You see the score inside WordPress.
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              {FREE_FEATURES.map((f) => (
                <div
                  key={f.title}
                  className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm transition-shadow hover:shadow-md"
                >
                  <h3 className="text-lg font-bold text-slate-900 mb-2">{f.title}</h3>
                  <p className="text-[15px] text-slate-600 leading-relaxed">{f.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 4. Fixes */}
        <section aria-labelledby="fixes" className="py-16 md:py-24 bg-white">
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <SectionHeading id="fixes">Fixes with a paid plan</SectionHeading>
            <p className="text-slate-600 mb-8 max-w-2xl leading-relaxed">
              The GenReady service generates the fixes. The plugin previews, applies, serves and
              undoes them.
            </p>

            <ol
              aria-label="How every fix works"
              className="mb-4 flex flex-wrap items-center gap-2 text-sm font-semibold"
            >
              {['Preview', 'Apply', 'Undo'].map((s, i) => (
                <li key={s} className="flex items-center gap-2">
                  {i > 0 && (
                    <span aria-hidden="true" className="text-slate-400">
                      →
                    </span>
                  )}
                  <span className="rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-blue-800">
                    {s}
                  </span>
                </li>
              ))}
            </ol>
            <p className="mb-10 text-[15px] text-slate-600">
              Every fix has a preview, an Apply button and an Undo button. Nothing changes on your
              site until you click Apply.
            </p>

            <div className="grid gap-4 md:grid-cols-3">
              {FIXES.map((f) => (
                <div
                  key={f.name}
                  className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
                >
                  <h3 className="font-mono text-lg font-bold text-slate-900 mb-2">{f.name}</h3>
                  <p className="text-[15px] text-slate-600 leading-relaxed">{f.body}</p>
                </div>
              ))}
            </div>

            <h3 className="mt-12 text-lg font-bold text-slate-900 mb-2">
              The problems of your whole site
            </h3>
            <p className="max-w-2xl text-[15px] text-slate-600 leading-relaxed">
              With a paid plan you can scan the whole site once a week, on genready.ai. The
              &quot;Site issues&quot; tab then shows what the scan found, the worst problem first,
              with the fix and links to edit your pages.
            </p>

            <p className="mt-8 text-[15px] text-slate-600">
              The fixes and the site scan need a paid GenReady plan.{' '}
              <Link href="/pricing" className={TEXT_LINK}>
                See the plans
              </Link>
            </p>
          </div>
        </section>

        {/* 5. AI bots */}
        <section
          aria-labelledby="ai-bots"
          className="py-16 md:py-24 bg-slate-50 border-y border-slate-200"
        >
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <SectionHeading id="ai-bots">
              Also included: see which AI bots visit your site
            </SectionHeading>
            <p className="text-slate-600 max-w-2xl leading-relaxed">
              The &quot;AI bots&quot; tab shows which AI bots came to your site in the last 30 days,
              how often, and which pages they opened. It also finds bots that a security plugin or a
              rule on your server refuses, and says what you can change. It is free and needs no
              account. To count the bots, open the &quot;AI bots&quot; tab and click &quot;Turn
              on&quot;.
            </p>
            <figure className="mt-8">
              <img
                src="/images/wordpress-ai-bots.webp"
                alt="The AI bots tab in WordPress: ChatGPT, Claude, Apple, OpenAI, Perplexity, GPTBot, Googlebot and Bingbot, each with its last visit, its number of visits and a bar for each day"
                width="1098"
                height="650"
                loading="lazy"
                decoding="async"
                className="h-auto w-full rounded-lg border border-slate-200"
              />
              <figcaption className="mt-2 text-sm text-slate-600">
                The &quot;AI bots&quot; tab on a test site with example numbers.
              </figcaption>
            </figure>
            <p className="mt-6 text-sm text-slate-600 leading-relaxed max-w-2xl">
              The &quot;AI bots&quot; check is off until an administrator turns it on. It then
              counts the visits of 17 known AI and search bots, and the counts stay in your
              WordPress database. The check has limits. It does not work on a multisite network. It
              does not see a visit that a page cache answers before WordPress starts, so the numbers
              can be too low on a site with a page cache. It cannot see a refusal by your host or by
              Cloudflare, because that visit never reaches WordPress. Google and Bing have no list
              of pages. Meta and ByteDance do not publish the addresses of their bots, so the tab
              shows their visits as &quot;Not confirmed&quot;.
            </p>
          </div>
        </section>

        {/* 6. Free account */}
        <section aria-labelledby="account" className="py-16 md:py-24 bg-white">
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <SectionHeading id="account">A free account in one click</SectionHeading>
            <p className="text-slate-600 mb-10 max-w-2xl leading-relaxed">
              A free account saves your site and your results. The plugin makes it for you.
            </p>
            <ol className="space-y-4">
              {ACCOUNT_STEPS.map((step, i) => (
                <li
                  key={step}
                  className="flex gap-5 rounded-xl border border-slate-200 bg-white px-6 py-5 shadow-sm"
                >
                  <span
                    aria-hidden="true"
                    className="pt-0.5 font-mono text-sm font-bold text-blue-700"
                  >
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <p className="max-w-2xl text-[15px] text-slate-700 leading-relaxed">{step}</p>
                </li>
              ))}
            </ol>
            <p className="mt-6 text-sm text-slate-600 leading-relaxed max-w-2xl">
              If nobody sets the password within 30 days, GenReady deletes the account. Already have
              an account? Click &quot;Already have a GenReady account? Connect&quot; in the plugin
              and sign in.
            </p>
          </div>
        </section>

        {/* 7. Works with */}
        <section
          aria-labelledby="works-with"
          className="py-16 md:py-20 bg-slate-50 border-y border-slate-200"
        >
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <SectionHeading id="works-with">Works with your SEO plugin</SectionHeading>
            <ul className="mt-6 mb-6 flex flex-wrap gap-3">
              {['Yoast SEO', 'Rank Math', 'All in One SEO'].map((name) => (
                <li
                  key={name}
                  className="rounded-xl border border-slate-200 bg-white px-5 py-3 font-semibold text-slate-900 shadow-sm"
                >
                  {name}
                </li>
              ))}
            </ul>
            <p className="text-slate-600 max-w-2xl leading-relaxed">
              The plugin detects them and avoids duplicate llms.txt files and duplicate structured
              data. For JSON-LD, it adds missing properties to your SEO plugin&apos;s graph and does
              not overwrite what that plugin sets. It also clears the page cache of the common cache
              plugins after each change.
            </p>
          </div>
        </section>

        {/* 8. Privacy */}
        <section aria-labelledby="privacy" className="py-16 md:py-24 bg-white">
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <SectionHeading id="privacy">What the plugin sends, and when</SectionHeading>
            <ul className="mt-6 mb-10 grid gap-3 sm:grid-cols-3">
              {[
                'Nothing until an administrator clicks a button on the GenReady page or in the editor.',
                'Never any data about your visitors.',
                'No JavaScript, no cookies and no requests to GenReady on your public pages.',
              ].map((t) => (
                <li
                  key={t}
                  className="rounded-xl border-2 border-blue-200 bg-blue-50/60 p-5 text-[15px] font-medium text-slate-800 leading-relaxed"
                >
                  {t}
                </li>
              ))}
            </ul>

            <h3 className="text-lg font-bold text-slate-900 mb-4">Button by button</h3>
            <dl className="divide-y divide-slate-200 rounded-xl border border-slate-200">
              {DATA_SENT.map((row) => (
                <div
                  key={row.when}
                  className="grid gap-1 px-5 py-4 md:grid-cols-[16rem_1fr] md:gap-6"
                >
                  <dt className="font-semibold text-slate-900 text-[15px]">{row.when}</dt>
                  <dd className="text-[15px] text-slate-600 leading-relaxed">{row.what}</dd>
                </div>
              ))}
            </dl>

            <h3 className="mt-10 text-lg font-bold text-slate-900 mb-4">
              What the &quot;AI bots&quot; check does on your site
            </h3>
            <ul className="max-w-2xl list-disc space-y-2 pl-5 text-[15px] text-slate-600 leading-relaxed">
              {BOT_CHECK.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>

            <h3 className="mt-10 text-lg font-bold text-slate-900 mb-4">The verification tag</h3>
            <p className="max-w-2xl text-[15px] text-slate-600 leading-relaxed">
              The plugin adds a verification meta tag to your home page when you create an account,
              connect, or click &quot;Verify now&quot; or &quot;Add the verification tag&quot;.
              Visitors do not see it. GenReady loads your home page about once every 7 days to check
              the tag. While connected, the Account tab can remove the tag and add it back. Without
              the tag, the site loses its verified status at the next check. After you disconnect,
              the tag stays until you deactivate or delete the plugin.
            </p>

            <p className="mt-6 max-w-2xl text-[15px] text-slate-600 leading-relaxed">
              When you verify the site or start a scan, GenReady fetches your public pages and
              robots.txt from the internet, like a crawler. The plugin stores your keys and tokens
              encrypted in your WordPress database. Read the{' '}
              <Link href="/privacy" className={TEXT_LINK}>
                privacy policy
              </Link>{' '}
              and the{' '}
              <Link href="/terms" className={TEXT_LINK}>
                terms of service
              </Link>
              .
            </p>
          </div>
        </section>

        {/* 9. Agencies */}
        <section aria-labelledby="agencies" className="py-16 md:py-20 bg-slate-50">
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <div className="relative rounded-xl border-2 border-blue-300 bg-gradient-to-br from-blue-50/60 to-white p-7 md:p-10 shadow-md">
              <SectionHeading id="agencies">For agencies</SectionHeading>
              <p className="text-slate-700 max-w-2xl leading-relaxed">
                One GenReady account covers all your client sites. The {PLANS.agency10.label} plan
                includes {PLANS.agency10.monitoredDomains} to {PLANS.agency50.monitoredDomains}{' '}
                sites, by size. Each site has its own connection, so a problem on one site does not
                reach your other sites.
              </p>
              <Button asChild size="lg" className="mt-6 text-base">
                <Link href="/for-agencies">GenReady for agencies</Link>
              </Button>
            </div>
          </div>
        </section>

        {/* 10. Install and requirements */}
        <section
          aria-labelledby="install"
          className="py-16 md:py-24 bg-white border-y border-slate-200"
        >
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 grid gap-10 md:grid-cols-2">
            <div>
              <SectionHeading id="install">Install</SectionHeading>
              <p className="text-slate-600 leading-relaxed">{INSTALL.status}</p>
              {INSTALL.steps.length > 0 && (
                <ol className="mt-6 list-decimal space-y-2 pl-5 text-[15px] text-slate-700 leading-relaxed">
                  {INSTALL.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              )}
              <div className="mt-6 flex flex-wrap gap-3">
                <CtaLink link={INSTALL.primary} className={PRIMARY_BUTTON} />
              </div>
              <p className="mt-6 text-[15px] text-slate-600">
                Source code:{' '}
                <a href={SOURCE_URL} className={`${TEXT_LINK} break-all`} rel="noopener">
                  github.com/genready/genready-wordpress-plugin
                </a>
              </p>
            </div>
            <div>
              <h2 className="text-2xl md:text-3xl font-bold text-slate-900 mb-6">Requirements</h2>
              <dl className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/60">
                {REQUIREMENTS.map((r) => (
                  <div key={r.label} className="flex justify-between gap-4 px-5 py-3.5">
                    <dt className="font-semibold text-slate-900">{r.label}</dt>
                    <dd className="text-right text-slate-600">{r.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        {/* 11. FAQ */}
        <section aria-labelledby="faq" className="py-16 md:py-24 bg-slate-50">
          <div className="max-w-read mx-auto px-4 sm:px-6 lg:px-8">
            <h2 id="faq" className="text-2xl md:text-3xl font-bold text-slate-900 mb-10">
              Questions people ask
            </h2>
            <dl className="space-y-6">
              {FAQS.map((f) => (
                <div
                  key={f.q}
                  className="rounded-xl border border-slate-200 bg-white px-6 py-5 shadow-sm"
                >
                  <dt className="font-bold text-slate-900 mb-2">{f.q}</dt>
                  <dd className="text-[15px] text-slate-600 leading-relaxed">{f.a}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="relative overflow-hidden bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 py-16 md:py-20">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(139,92,246,0.18),_transparent_60%)]" />
          <div className="relative mx-auto max-w-2xl px-4 sm:px-6 text-center">
            <h2 className="mb-3 text-2xl md:text-3xl font-bold text-white">Check a page now</h2>
            <p className="mb-8 text-slate-300">
              Try the scanner on genready.ai. Paste the address of any public page.
            </p>
            <UrlInputForm
              onSubmit={scan.handleAnalyze}
              isLoading={scan.isAnalyzing}
              serverError={scan.analyzeError}
              onErrorClear={scan.clearError}
              variant="dark"
            />
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
