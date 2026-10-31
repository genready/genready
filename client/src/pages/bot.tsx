import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { ChevronRight } from 'lucide-react';
import { Link } from 'wouter';

const CHECK_UA = 'Mozilla/5.0 (compatible; GenReadyBot/1.0; +https://genready.ai/bot)';
const RESEARCH_UA = 'GenReadyBot/1.0 (+https://genready.ai/bot)';

export default function Bot() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />

      <div className="bg-white border-b border-slate-200">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
          <div className="flex items-center gap-2 text-sm text-slate-500 mb-4">
            <Link href="/" className="hover:text-slate-700 transition-colors">
              Home
            </Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <span className="text-slate-800 font-medium">GenReadyBot</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-2">GenReadyBot</h1>
          <p className="text-slate-600 text-sm">Last updated: October 31, 2026</p>
        </div>
      </div>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-10 flex-1 w-full">
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6 sm:p-10">
          <div className="prose prose-slate max-w-none prose-headings:font-semibold prose-h2:text-xl prose-h2:mt-8 prose-h2:mb-3 prose-h3:text-base prose-h3:mt-6 prose-p:leading-relaxed prose-li:leading-relaxed prose-a:text-blue-700 prose-a:no-underline hover:prose-a:underline">
            <p>
              GenReadyBot is the name <a href="https://genready.ai">GenReady</a> uses when it visits
              a website. GenReady checks how well a site works for AI search engines and AI agents.
              This page says what the bot requests, how it behaves, and how to block it.
            </p>

            <h2>When you see it in your logs</h2>
            <p>There are two cases.</p>
            <ul>
              <li>
                Someone ran a GenReady check on your site. GenReady loads the page they asked for in
                a browser, to see what an AI crawler would see. The user agent is{' '}
                <code>{CHECK_UA}</code>.
              </li>
              <li>
                GenReady also runs its own research checks on public websites. Those requests use{' '}
                <code>{RESEARCH_UA}</code>.
              </li>
            </ul>

            <h2>What the research checks request</h2>
            <p>
              Public pages only: the home page, <code>/robots.txt</code>, <code>/llms.txt</code>,{' '}
              <code>/sitemap.xml</code>, and a few pages such as <code>/contact</code>,{' '}
              <code>/about</code> and <code>/projects</code>. Every request is a plain GET. The bot
              reads the HTML as your server sends it. It does not run scripts, log in or fill in
              forms.
            </p>

            <h2>How it behaves</h2>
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

            <h2>What we keep, and what we may do with it</h2>
            <p>
              We keep what the checks found, for example whether your robots.txt blocks AI search
              crawlers, and the contact details your site prints in public. If we find a clear
              technical problem, we may write to you about it. We send one message and at most one
              reminder. Reply "stop" and we do not write again.
            </p>

            <h2>Block it</h2>
            <p>
              To stop the research checks, add this to your robots.txt. The bot then requests
              nothing from your site except the robots.txt file itself.
            </p>
            <pre>
              <code>{'User-agent: GenReadyBot\nDisallow: /'}</code>
            </pre>
            <p>
              To stop the research visits and any message from us, email{' '}
              <a href="mailto:support@genready.ai">support@genready.ai</a> with your domain.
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
