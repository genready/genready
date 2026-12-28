import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { ChevronRight } from 'lucide-react';
import { Link } from 'wouter';

const CHECK_UA = 'Mozilla/5.0 (compatible; GenReadyBot/1.0; +https://genready.ai/bot)';
const RESEARCH_UA = 'GenReadyBot/1.0 (+https://genready.ai/bot)';
// The same string as VERIFIER_USER_AGENT in server/utils/verifierUserAgent.ts.
const VERIFIER_UA = 'GenReady-Verifier/1.0 (+https://genready.ai/docs/api)';
// A copy sends the version it has (server/utils/crawlerIdentity.ts).
const SELF_HOSTED_UA =
  'Mozilla/5.0 (compatible; GenReadyBot-SelfHosted/0.1.2; +https://genready.ai/bot)';
// The same string as BROWSER_USER_AGENT in server/utils/crawlerIdentity.ts.
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export default function Bot() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />

      <div className="bg-white border-b border-slate-200">
        <div className="max-w-read mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="flex items-center gap-2 text-sm text-slate-500 mb-4">
            <Link href="/" className="hover:text-slate-700 transition-colors">
              Home
            </Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <span className="text-slate-800 font-medium">GenReadyBot</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-2">GenReadyBot</h1>
          <p className="text-slate-600 text-sm">Last updated: December 28, 2026</p>
        </div>
      </div>

      <main className="max-w-read mx-auto px-4 sm:px-6 lg:px-8 py-10 flex-1 w-full">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 sm:p-10">
          <div className="prose prose-slate max-w-none prose-headings:font-semibold prose-h2:text-xl prose-h2:mt-8 prose-h2:mb-3 prose-h3:text-base prose-h3:mt-6 prose-p:leading-relaxed prose-li:leading-relaxed prose-a:text-blue-700 prose-a:no-underline hover:prose-a:underline">
            <p>
              GenReadyBot is the name <a href="https://genready.ai">GenReady</a> uses when it visits
              a website. GenReady checks how well a site works for AI search engines and AI agents.
              This page says what the bot requests, how it behaves, and how to block it.
            </p>

            <h2>When you see it in your logs</h2>
            <p>There are three cases.</p>
            <ul>
              <li>
                Someone ran a GenReady check on your site. GenReady requests the page they asked
                for, the way an AI crawler would. If the page builds its text with JavaScript,
                GenReady also opens it in a headless browser. Both use the user agent{' '}
                <code>{CHECK_UA}</code>.
              </li>
              <li>
                GenReady also runs its own research checks on public websites. Those requests use{' '}
                <code>{RESEARCH_UA}</code>.
              </li>
              <li>
                Someone makes a content plan in GenReady. To write the plan, GenReady reads a page
                that AI answers cite. When the person marks the plan as done, GenReady checks for
                four weeks, about once a week, whether the page names their brand. It reads the
                cited page again, or the page that the person gave us as the result. These requests
                use the same user agent as a check: <code>{CHECK_UA}</code>.
              </li>
            </ul>

            <h2>Other names a check uses</h2>
            <p>
              A check can send requests under two other kinds of name. They come from GenReady's
              servers. Only two kinds of request on this page do not: the screenshots, and the
              requests of the copies that other people run.
            </p>
            <ul>
              <li>
                If your server answers GenReadyBot with 401, 402 or 403, the check takes that as the
                answer and does not read the page. There is one exception: the person who runs the
                check has added your site to their sites in GenReady. Then the check asks for the
                page once more as desktop Chrome: <code>{BROWSER_UA}</code>. If the page needs
                JavaScript, the headless browser uses this name too. If that name gets the page, the
                report says your site turns away crawlers it does not recognize. Everything else in
                the report is then based on the page the browser got, and the report says so.
              </li>
              <li>
                To see whether your firewall lets AI crawlers in, the check sends one request each
                with the user agents that OpenAI and Perplexity publish for OAI-SearchBot,
                ChatGPT-User and PerplexityBot. A request that times out or gets a 429 or 5xx answer
                is sent once more. These requests do not come from OpenAI or Perplexity, and many
                firewalls check a crawler's IP address as well as its name. So if your firewall
                turns them away, the report marks the result as unverified and does not count it as
                a block.
              </li>
            </ul>

            <h2>When we look at one page or file again</h2>
            <p>
              Outside a check, GenReady sometimes requests one page or one file. These requests use
              the user agent <code>{VERIFIER_UA}</code>. GenReady sends them in these cases:
            </p>
            <ul>
              <li>
                Someone asks whether a problem from a report is fixed. GenReady requests the pages
                with the problem, or your robots.txt, llms.txt or sitemap if the problem is there.
              </li>
              <li>
                GenReady prepares a new robots.txt for your site. It reads the one you have first.
              </li>
              <li>
                Your site is connected to GenReady through Cloudflare. When GenReady loads new
                visits, it also reads your robots.txt to see which AI bots it blocks.
              </li>
              <li>
                Your site uses the GenReady plugin for WordPress. GenReady checks that a file from
                the plugin is live. When someone creates an account from the plugin, GenReady reads
                one address of the plugin to confirm that the request came from your site.
              </li>
            </ul>

            <h2>Screenshots</h2>
            <p>
              A report shows a picture of the page. We do not take it ourselves: we ask a screenshot
              service, Site-shot (site-shot.com), to open the page. This happens during a check of
              one page, or later, when someone opens a report that has no picture yet. The request
              comes from the servers of Site-shot. We do not tell Site-shot which user agent to
              send, so the request does not say GenReadyBot.
            </p>

            <h2>What the research checks request</h2>
            <p>
              Public pages only: the home page, <code>/robots.txt</code>, <code>/llms.txt</code>,{' '}
              <code>/sitemap.xml</code>, and a few pages such as <code>/contact</code>,{' '}
              <code>/about</code> and <code>/projects</code>. Every request is a plain GET. The bot
              reads the HTML as your server sends it. It does not run scripts, log in or fill in
              forms.
            </p>

            <h2>How the research checks behave</h2>
            <p>When the bot does its research checks, it works like this:</p>
            <ul>
              <li>
                It reads your robots.txt first and follows the rules for GenReadyBot, or for{' '}
                <code>*</code> when there are none for it.
              </li>
              <li>
                It waits at least 2 seconds between requests to the same host, and makes one request
                at a time per host.
              </li>
              <li>
                It reads at most 2 MB of a page, gives up after 15 seconds, and follows at most 3
                redirects.
              </li>
              <li>
                It backs off when a site answers 429 or 503. If the site asks it to wait longer than
                60 seconds, it leaves.
              </li>
              <li>It never connects to private network addresses.</li>
            </ul>

            <h2>Which other requests follow robots.txt</h2>
            <p>
              When someone scans a whole site, GenReadyBot reads robots.txt first. It scans only the
              pages that the rules for GenReadyBot allow, or the rules for <code>*</code> when there
              are none for it. If they allow no page, it does not scan the site. To check the
              llms.txt of the site, the scan also requests the home page, that file and at most 10
              pages the file lists, without looking at the rules.
            </p>
            <p>
              A check of one page that someone asks for does not follow robots.txt. The same is true
              for a second check of pages after a fix, for the pages we read for a content plan, and
              for the requests of GenReady-Verifier.
            </p>

            <h2>What we keep, and what we may do with it</h2>
            <p>
              We keep what the checks found, for example whether your robots.txt blocks AI search
              crawlers, and the contact details your site prints in public. If we find a clear
              technical problem, we may write to you about it. We send one message and at most one
              reminder. Reply "stop" and we do not write again.
            </p>

            <h2>Block it</h2>
            <p>
              To stop the research checks and the scans of your whole site, add this to your
              robots.txt. The research checks then request nothing from your site except the
              robots.txt file itself.
            </p>
            <pre>
              <code>{'User-agent: GenReadyBot\nDisallow: /'}</code>
            </pre>
            <p>
              To stop the research visits and any message from us, email{' '}
              <a href="mailto:support@genready.ai">support@genready.ai</a> with your domain.
            </p>

            <h2>Copies that other people run</h2>
            <p>
              GenReady is open source, and anyone can run a copy on their own server. A copy calls
              itself <code>GenReadyBot-SelfHosted</code>, with its version, for example{' '}
              <code>{SELF_HOSTED_UA}</code>. Its requests come from the server of the person who
              runs it, not from us. If that person has a key for the screenshot service, the service
              also opens the page, from its own servers. We do not see what a copy checks, and we
              cannot stop it.
            </p>
            <p>
              Before a copy scans a whole site, it reads robots.txt and follows the rules for both
              names, <code>GenReadyBot</code> and <code>GenReadyBot-SelfHosted</code>. In that scan
              it reads a page only when both may read it. To stop the site scans of copies, but not
              of GenReadyBot, add this:
            </p>
            <pre>
              <code>{'User-agent: GenReadyBot-SelfHosted\nDisallow: /'}</code>
            </pre>
            <p>
              These rules are only for the scan of a whole site. A check of one page does not follow
              them, and neither does a second check of pages after a fix. A copy also uses the names
              in "Other names a check uses" above. If your firewall refuses{' '}
              <code>GenReadyBot-SelfHosted</code>, a check asks again with the name of a desktop
              browser only if the person who runs the check has added your site to their sites in
              GenReady. For any other site, the refusal ends the check. So a block by name does not
              stop every request of a copy.
            </p>

            <h2>Contact</h2>
            <p>
              Questions, or a report that the bot misbehaves:{' '}
              <a href="mailto:support@genready.ai">support@genready.ai</a>. You can also use the{' '}
              <Link href="/support">support page</Link>.
            </p>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
