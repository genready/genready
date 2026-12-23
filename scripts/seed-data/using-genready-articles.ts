/**
 * "Using GenReady" help articles: how the product itself works, as opposed to
 * what the report measures.
 *
 * Plan limits live in shared/plans.ts and change, so these articles describe
 * what each feature does and send readers to /pricing for the numbers. Do not
 * copy limits into this text; nothing would keep them in sync.
 */
import {
  BRIEFS_PER_MONTH,
  GAP_LIST_SIZE,
  PLATFORM_EXAMPLES,
  PROVE_WEEKS,
} from '../../shared/aiGaps';
import {
  ANSWER_TEXT_RETENTION_DAYS,
  MAX_BRANDED_PROMPTS,
  MAX_TRACK_PROMPTS,
  SETUP_PROMPTS,
  SNAPSHOT_PROMPTS,
} from '../../shared/aiTracking';
import type { SeedArticle } from './help-articles';

export const usingGenreadyArticles: SeedArticle[] = [
  {
    title: 'Adding and Verifying Your Domain',
    slug: 'adding-and-verifying-your-domain',
    helpCategory: 'using-genready',
    helpOrder: 10,
    metricKey: 'adding-and-verifying-your-domain',
    excerpt:
      'Prove you own a site with a DNS record, a meta tag or a file, then run site-wide analyses and track its score over time.',
    content: `
<h2>Why verify a domain</h2>
<p>Anyone can scan a single page. Adding and verifying a domain unlocks the features that work across a whole site: site-wide analyses that crawl many pages at once, a score history for the domain, and grouped issues that show which problems repeat across pages. Verification proves the site is yours before we crawl it on your behalf.</p>
<p>Monitored domains are part of the paid plans. The number you can add depends on your plan; see the <a href="/pricing">pricing page</a> for current limits.</p>

<h2>Add the domain</h2>
<ol>
<li>Open <a href="/domains">Your sites</a> and add the domain, for example <code>example.com</code>.</li>
<li>Pick a verification method. Each gives you a token that is unique to your account.</li>
<li>Put the token in place, then click <strong>Verify now</strong>.</li>
</ol>

<h2>The three verification methods</h2>
<table>
<thead><tr><th>Method</th><th>What to add</th><th>Best when</th></tr></thead>
<tbody>
<tr><td>DNS TXT record</td><td>A TXT record on the domain with the value <code>genready-verification=YOUR_TOKEN</code></td><td>You manage DNS. It keeps working through site redesigns.</td></tr>
<tr><td>HTML meta tag</td><td><code>&lt;meta name="genready-site-verification" content="YOUR_TOKEN"&gt;</code> in your homepage's <code>&lt;head&gt;</code></td><td>You can edit your site's template but not DNS.</td></tr>
<tr><td>File upload</td><td>A file at <code>/.well-known/genready-YOUR_TOKEN.txt</code> whose only content is the token</td><td>You can upload files to your web root.</td></tr>
</tbody>
</table>

<h2>If verification fails</h2>
<p>The message "Could not verify. Double-check placement and try again." means we looked and did not find the exact token. The usual causes:</p>
<ul>
<li>DNS has not propagated yet. New TXT records can take from a few minutes to a few hours to become visible. Wait, then try again.</li>
<li>The meta tag was added to a page other than the homepage, or it is injected by JavaScript after the page loads. We read the HTML your server sends, so the tag has to be in it.</li>
<li>The file has extra content, such as an HTML wrapper added by a CMS, or it sits at a different path. It must contain the token and nothing else, and be served over HTTPS.</li>
<li>A firewall or bot-protection rule blocks our request. Allow it for the verification path, or use the DNS method, which does not touch your web server.</li>
</ul>
<p>Leave the record, tag or file in place after verifying. We recheck ownership from time to time.</p>

<h2>After verification</h2>
<p>Click <strong>Analyze a full site</strong> on the domain's dashboard to crawl it. Your plan sets how many pages one analysis can cover. The dashboard then shows the site's score, which issues affect the most pages, and how the score moves between analyses.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>If you can reach your DNS settings, use the TXT record. It survives theme changes and redeploys that silently drop a meta tag or a file.</p>
</div>`,
  },
  {
    title: 'Scheduled Scans: Monitoring Pages Automatically',
    slug: 'scheduled-scans',
    helpCategory: 'using-genready',
    helpOrder: 20,
    metricKey: 'scheduled-scans',
    excerpt:
      'Rescan important pages daily, weekly or monthly so you see when a deploy, a CMS change or a new firewall rule hurts your AI readiness.',
    content: `
<h2>What scheduled scans do</h2>
<p>A scheduled scan reruns the analysis of one page on a fixed cadence. Each run produces a normal report, so you can compare results over time and spot the day something changed.</p>
<p>AI readiness breaks quietly. A redesign moves content behind JavaScript, a security plugin starts blocking GPTBot, a CMS update drops your schema markup. None of these produce an error you would notice. A scheduled scan catches them within one cycle.</p>

<h2>Set one up</h2>
<ol>
<li>Open <a href="/scheduled-scans">Scheduled scans</a> and click <strong>Add scheduled scan</strong>.</li>
<li>Enter the page URL.</li>
<li>Choose a cadence: daily, weekly or monthly.</li>
</ol>
<p>Scheduled scans are part of the paid plans, and each plan includes a set number of scan slots. See the <a href="/pricing">pricing page</a> for current limits.</p>

<h2>When scans run</h2>
<table>
<thead><tr><th>Cadence</th><th>Next run</th></tr></thead>
<tbody>
<tr><td>Daily</td><td>Every day at midnight UTC</td></tr>
<tr><td>Weekly</td><td>Seven days after the previous run</td></tr>
<tr><td>Monthly</td><td>Same time one calendar month after the previous run</td></tr>
</tbody>
</table>

<h2>Which pages to schedule</h2>
<p>Pick the pages you most want AI engines to cite, and the templates the rest of your site is built from:</p>
<ul>
<li>your homepage and main product or pricing page,</li>
<li>one representative article or docs page per template,</li>
<li>any page that has lost visibility before.</li>
</ul>
<p>Scanning one page per template tells you about every page that uses it, which covers far more of your site than the number of slots suggests.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Schedule a daily scan of your homepage. Deploys and plugin updates break it more often than any other page, and a daily scan finds out the next morning.</p>
</div>`,
  },
  {
    title: 'Using the GenReady API and MCP Server',
    slug: 'genready-api-and-mcp',
    helpCategory: 'using-genready',
    helpOrder: 30,
    metricKey: 'genready-api-and-mcp',
    excerpt:
      'Run scans from your own code with an API key, or connect an AI assistant to GenReady through MCP. How to get started with each.',
    content: `
<h2>Two ways to use GenReady outside the website</h2>
<p>The REST API is for your own code: CI checks, internal dashboards, client reporting. The MCP server is for AI assistants: connect one, and it can scan pages and read reports for you in a conversation.</p>
<p>MCP tools call the same API with your own credentials, so both count against your plan's monthly API allowance. See the <a href="/pricing">pricing page</a> for current limits.</p>

<h2>The REST API</h2>
<ol>
<li>Create a key on the <a href="/api-keys">API keys</a> page. Keys start with <code>gr_live_</code>. Copy it when it is shown, because it is not shown again.</li>
<li>Send it as a Bearer token on every request.</li>
<li>Start an analysis, then poll its status until the report is ready.</li>
</ol>
<pre><code>curl -X POST https://genready.ai/api/v1/analyze \\
  -H "Authorization: Bearer gr_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://example.com/page"}'</code></pre>
<p>The response includes a <code>statusUrl</code> to poll and a <code>reportUrl</code> for the finished report. If you would rather not poll, add a webhook on the API keys page and we notify you when an analysis completes.</p>
<p>The full reference, with every endpoint and response field, is in the <a href="/docs/api">API documentation</a>.</p>

<h2>The MCP server</h2>
<p>GenReady runs a remote MCP server at <code>https://genready.ai/mcp</code>. There is nothing to install. Coding agents connect with an API key. For example, in Claude Code:</p>
<pre><code>claude mcp add --transport http genready https://genready.ai/mcp \\
  --header "Authorization: Bearer gr_live_YOUR_API_KEY"</code></pre>
<p>If you want the assistant to read site-wide fix plans, enable <strong>Read site data</strong> when you create the key. Connector-style clients such as claude.ai use OAuth instead: they ask you to sign in to GenReady and approve access, and you never paste a key. The <a href="/docs/mcp">MCP documentation</a> covers each client and lists every tool the server offers.</p>

<h2>Keeping keys safe</h2>
<ul>
<li>Store keys in environment variables or a secret manager, never in code you commit.</li>
<li>Use one key per integration, with a clear name, so you can revoke one without breaking the others.</li>
<li>If a key may have been exposed, revoke it. It stops working immediately. Rotating instead gives you a new key and keeps the old one working for 24 hours, so you can update your integrations without downtime.</li>
</ul>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add a GenReady scan of your homepage to your deploy pipeline and fail the build if the score drops sharply. You find out about a regression before your visitors or an AI crawler do.</p>
</div>`,
  },
  {
    title: 'Connect Google Search Console',
    slug: 'connect-google-search-console',
    helpCategory: 'using-genready',
    helpOrder: 40,
    metricKey: 'connect-google-search-console',
    excerpt:
      'Connect Google Search Console to see how often Google shows your site in AI answers, and to verify a domain you own.',
    content: `
<h2>What the connection does</h2>
<p>GenReady reads clicks and impressions from your Search Console account. You see how often Google shows your site in AI answers and in web search. GenReady can also use the connection to verify a domain.</p>
<p>The access is read-only. GenReady cannot change anything in Search Console.</p>

<h2>Connect your Google account</h2>
<ol>
<li>Open the <a href="/domains">Domains</a> page.</li>
<li>Click <strong>Connect Google Search Console</strong>.</li>
<li>Pick the Google account that owns your Search Console properties.</li>
<li>On the Google screen, tick the box for Search Console data, then click <strong>Continue</strong>.</li>
<li>Wait until Google sends you back to GenReady.</li>
</ol>
<p>The Domains page now lists the Search Console properties of that account. A property that matches one of your domains links to that domain automatically. A property that matches no domain stays in a separate list.</p>
<p>If you do not tick the box, GenReady shows the error "Google did not give access to Search Console data". Click <strong>Try again</strong> in the message and tick the box on the Google screen.</p>

<h2>What you see on the domain dashboard</h2>
<p>Open a domain. The <strong>Google Search</strong> section is above the issues.</p>
<table>
<thead><tr><th>Plan</th><th>What you see</th></tr></thead>
<tbody>
<tr><td>Free</td><td>Totals for the last 28 days: Google AI impressions and Google AI clicks.</td></tr>
<tr><td>Paid</td><td>The same totals, a daily chart of AI clicks, AI impressions and web clicks, and a before and after view for each fix. The view compares the 28 days before the fix with the days after it.</td></tr>
</tbody>
</table>
<p>On a paid plan, GenReady stores the daily totals of each domain. After you connect Google or add a domain, GenReady loads up to 16 months of daily totals in the background. For 1 site, this takes less than 1 minute. For 50 sites, it can take up to 5 minutes. Then reload the domain dashboard to see the chart. A daily job reads the last 7 days again. See the <a href="/pricing">pricing page</a> for the plans that include this.</p>
<p>The 28-day totals can be up to 12 hours old. Google reports AI data from 18 May 2026. Earlier days show no AI numbers.</p>

<h2>Verify a domain through Search Console</h2>
<p>You do not need a DNS record, a meta tag or a file. GenReady verifies a domain for you when your Google account is the Owner of a matching property.</p>
<ol>
<li>Add the domain on the <a href="/domains">Domains</a> page.</li>
<li>Connect the Google account that owns the matching property.</li>
<li>Look at the domain on the Domains page. Its status is verified.</li>
</ol>
<p>Only the Owner permission level counts. A user with a lower level, for example Full user, cannot verify the domain. Ask the Owner of the property to connect, or use a different method. See <a href="/help/adding-and-verifying-your-domain">Adding and Verifying Your Domain</a>.</p>
<p>Keep the Google account connected and keep Owner access. GenReady checks the access again from time to time.</p>
<p>A property that matches none of your domains appears in the list <strong>Not monitored yet</strong>. Click <strong>Add as domain</strong> to add it.</p>

<h2>Disconnect Google</h2>
<ol>
<li>Open the <a href="/domains">Domains</a> page.</li>
<li>Find the Google account in the Search Console list.</li>
<li>Click <strong>Disconnect</strong>.</li>
<li>Confirm in the dialog.</li>
</ol>
<p>GenReady deletes the connection, the property list and the stored daily numbers. GenReady also revokes its access at Google. If another connection of yours uses the same Google permission, GenReady keeps that permission active.</p>
<p>Your domains and their reports stay. A domain that you verified only through this account is no longer verified. Verify it again with a different method.</p>
<p>If your paid plan ends, GenReady deletes the stored daily numbers after 90 days.</p>

<h2>Messages you can see</h2>
<table>
<thead><tr><th>Message</th><th>What it means</th><th>What to do</th></tr></thead>
<tbody>
<tr><td>Google Search Console is not configured.</td><td>GenReady has no Google connection set up on its side. There is no <strong>Connect</strong> button.</td><td>You cannot fix this. Contact <a href="/support">support</a>.</td></tr>
<tr><td>Could not load Google data. Try again later.</td><td>Google did not return the numbers.</td><td>Wait a few minutes. Reload the page.</td></tr>
<tr><td>The <strong>Reconnect</strong> button</td><td>Google access for the account ended. You removed it at Google, or Google ended it.</td><td>Click <strong>Reconnect</strong> and allow access again.</td></tr>
<tr><td>No Search Console property matches this domain.</td><td>The connected account has no property for this domain.</td><td>Add the site in Search Console. Or connect the account that has it.</td></tr>
</tbody>
</table>`,
  },
  {
    title: 'Regression Email Alerts',
    slug: 'regression-email-alerts',
    helpCategory: 'using-genready',
    helpOrder: 50,
    metricKey: 'regression-email-alerts',
    excerpt:
      'GenReady emails you when a serious problem that you fixed comes back. See which scans send the email, what it contains and how to turn it off.',
    content: `
<h2>What a regression is</h2>
<p>A regression is a problem that was gone and came back. For example, you unblock GPTBot. A later plugin update blocks it again.</p>
<p>The fix is lost, and nothing shows an error. The regression email tells you when the next scan finds it.</p>

<h2>Which scans send the email</h2>
<p>Two kinds of scan send the email:</p>
<ul>
<li>A <a href="/help/scheduled-scans">scheduled scan</a> of one page.</li>
<li>A full check of a site. Every Pro and Agency plan, at any size, includes one for each site every week.</li>
</ul>
<p>A single-page scan that you start by hand sends no email. A re-scan of a few pages sends none either. You already see the result on the screen.</p>

<h2>What the email contains</h2>
<p>The email lists only problems with the severity critical or high. A problem with a lower severity never starts an email.</p>
<p>The email names each problem. It links to the report or to the site dashboard. A scan sends 1 email at most. If a scan finds 7 problems that came back, all 7 are in that 1 email.</p>
<p>GenReady sends no email when the cause is a change in how GenReady scores. A new version of a rule can find a problem that the old version missed. Your site did not change, so there is no email. GenReady never sends this email for rules that an AI model judges. It also never sends it for loading speed, because the speed of a page changes from one scan to the next.</p>

<h2>Turn the email off</h2>
<p>Use one of two ways:</p>
<ul>
<li>Click <strong>Unsubscribe</strong> at the bottom of the email. On the page that opens, click <strong>Turn off regression alerts</strong>. You do not need to sign in.</li>
<li>Open <a href="/profile/account">Account settings</a>. Turn off <strong>Email me when a fix stops working</strong>.</li>
</ul>
<p>To turn the alerts on again, use the same switch in Account settings.</p>

<h2>Which plans have it</h2>
<p>Regression email alerts are part of every Pro and Agency plan, at any size. A Free account does not get the email. See the <a href="/pricing">pricing page</a> for the plans.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Schedule a daily scan of your homepage. A daily scan finds a regression within 1 day.</p>
</div>`,
  },
  {
    title: 'Track your AI visibility',
    slug: 'track-ai-visibility',
    helpCategory: 'using-genready',
    helpOrder: 60,
    metricKey: 'track-ai-visibility',
    excerpt:
      'See how often ChatGPT, Gemini and Google AI name your brand and link to your site, how to read the weekly number, and how to change the prompts.',
    content: `
<h2>What GenReady tracks</h2>
<p>People ask AI for advice on products, problems and companies. AI visibility tracking shows how often the answers include you. GenReady asks your prompts in 4 AI engines, reads each answer and counts 2 things:</p>
<ul>
<li><strong>Named</strong>: the answer contains one of your brand names.</li>
<li><strong>Cited</strong>: the answer has a link to your site in its sources.</li>
</ul>
<p>The 4 engines are ChatGPT, Gemini, Google AI Mode and Google AI Overview. An AI Overview is the AI answer that Google puts above some search results. The numbers come from the real answers of these engines. GenReady does not estimate them.</p>
<p>Tracking is part of the paid plans. See the <a href="/pricing">pricing page</a>.</p>

<h2>Set up the tracking</h2>
<p>Verify the domain and scan the site first. GenReady uses the text of your pages to suggest prompts. See <a href="/help/adding-and-verifying-your-domain">Adding and Verifying Your Domain</a>.</p>
<ol>
<li>Open the domain from the <a href="/domains">Domains</a> page. The <strong>AI visibility</strong> section is above Google Search.</li>
<li>Click <strong>Set up tracking</strong>. The first screen says which scan GenReady reads. Open the list under the text to see its pages.</li>
<li>Click <strong>Suggest prompts</strong>. This can take up to 2 minutes.</li>
<li><strong>Prompts:</strong> read the prompts. Change or delete the ones that your customers would not ask. Add the ones that are missing. Click <strong>Next</strong>.</li>
<li><strong>Brand:</strong> check the brand names. An answer counts as named when it contains one of them. Click <strong>Next</strong>.</li>
<li><strong>Country:</strong> choose the country where your customers are. The engines answer as if the person is in that country.</li>
<li>Click <strong>Start tracking</strong>.</li>
</ol>
<p>GenReady suggests ${SETUP_PROMPTS} prompts. You can track up to ${MAX_TRACK_PROMPTS} prompts for each site, so you have ${MAX_TRACK_PROMPTS - SETUP_PROMPTS} places for prompts of your own.</p>
<p>Your plan can start tracking on the number of its sites + 2 new sites in 30 days. A site that you delete and add again counts as a new site. When you reach the limit, GenReady saves your prompts, and the section shows the day when tracking of the site starts. On that day it starts without a click from you.</p>

<h3>The Search Console box</h3>
<p>If a connected Google account has a property for the domain, you see the box <strong>Use my Search Console queries to suggest prompts</strong>. It is not ticked. If you tick it, GenReady sends your top 100 search queries of the last 28 days to an AI model, so the prompts are closer to what people search for. GenReady does not store the list. Without the box, GenReady uses only your site: its address and name, and the addresses and text of up to 10 pages.</p>
<p>The prompts you save stay when you disconnect Google. The <a href="/privacy#ai-visibility">privacy policy</a> says what we send and to whom.</p>

<h2>When GenReady checks</h2>
<p>The first check runs on the day the tracking starts. After that, each site has 3 check days a week: Monday, Wednesday and Friday, or Tuesday, Thursday and Saturday. GenReady picks the days for you, and the section shows the next one. On a check day, GenReady asks each prompt once in each engine. While a check runs, the section shows how many answers are in and about how long the rest takes. You can close the page.</p>
<p>A week starts on Monday, and all days are in UTC. GenReady does not make up for a missed check day, so that week has fewer answers.</p>

<h2>Read the number and the range</h2>
<p>An example: "Named in 34% of AI answers (28-40%)", and below it "from 240 answers this week".</p>
<ul>
<li><strong>34%</strong> is the share of all answers of the week that name your brand.</li>
<li><strong>28-40%</strong> is the range. On the lowest check day of the week, 28% of the answers named you. On the highest, 40% did. You see a range when the week has 2 or more check days.</li>
<li><strong>240 answers</strong> is how many answers the number comes from.</li>
</ul>
<p>AI engines give a different answer each time, even to the same prompt. A small change can be chance. If you go from 34% to 37% and both weeks have a range of about 28-40%, treat it as no change. Look at the chart over several weeks. A number that keeps moving in one direction, and leaves the old range, tells you more than one good week.</p>
<p>The chart also marks the days when a fix was verified and when you added, changed or deleted prompts.</p>

<h3>Searches without an AI Overview</h3>
<p>Google does not show an AI Overview for each search. A search without one does not count as an answer, so it does not lower your number. The Google AI Overview row shows how often there was one, for example "Shown in 62% of searches". Empty and failed answers do not count either.</p>

<h2>Prompts with your brand name</h2>
<p>A prompt such as "Is Example Shop reliable?" contains your brand, so the answers usually name you. These prompts would make the main number look better than it is. GenReady counts them separately and shows them in a small line under the engines. At most ${MAX_BRANDED_PROMPTS} prompts can contain a brand name.</p>

<h2>See the answers</h2>
<p>The table <strong>Latest answer to each prompt</strong> shows the newest result in each engine. Click a result to read the answer and its sources.</p>
<p>GenReady keeps the text of an answer for ${ANSWER_TEXT_RETENTION_DAYS} days. After that, you still see the result and the sources. The weekly numbers stay too.</p>

<h2>Change your prompts</h2>
<ol>
<li>Click <strong>Edit prompts</strong> in the AI visibility section.</li>
<li>Add, change or delete prompts. Click <strong>Brand</strong> or <strong>Country</strong> at the top to change the brand names or the country.</li>
<li>Click <strong>Save prompts</strong>.</li>
</ol>
<p>GenReady asks the new prompts on the next check day. A prompt that you change counts as a new prompt, and earlier weeks keep the numbers of the old one. New brand names count from the next answers. Many changes at once make 2 weeks hard to compare, so change a few prompts at a time.</p>

<h2>Where to add your site</h2>
<p>The section <strong>Where to add your site</strong> lists the places that AI cites for your prompts, where your brand is missing. It also lists new Reddit and X threads and page ideas (see below). Use it to decide where to work next. The list is on the domain page under the AI visibility numbers. It shows when the tracking is active.</p>
<p>GenReady builds the list again each week. It reads the answers of the last 4 weeks and keeps up to ${GAP_LIST_SIZE} places. If your site is new, the list can be empty for the first week.</p>

<h3>The 3 tabs</h3>
<p>Each tab holds one kind of place and the work that it needs. The number on a tab is the count of its places.</p>
<ul>
<li><strong>Post here</strong>: a site where people post their own content, such as Reddit or YouTube. A card for a site shows up to ${PLATFORM_EXAMPLES} links that AI cites on it, with their titles. A card for a Reddit or X thread shows the thread.</li>
<li><strong>Ask to be listed</strong>: one page that AI cites, for example a review or a list of tools on another site. You ask the author to add your brand.</li>
<li><strong>Write your own page</strong>: AI cites a page of another brand, for example its product page or a how-to. You write a page like it on your site.</li>
</ul>
<p>A card for a place that AI cites shows how many answers cited it in the last 4 weeks, and for how many of your prompts. It shows 3 prompts. To see the others, click the count under them, for example <strong>+15 more prompts</strong>. A new thread that AI does not cite yet has no count.</p>

<h3>Cards from Reddit and X</h3>
<p>Each week, GenReady also reads public Reddit and X posts from the last 7 days about the topics of your site. It adds the best ones to the list, and they show first in their tab.</p>
<ul>
<li>In <strong>Post here</strong>, a card is a thread where someone asks a question that you can answer. It shows the subreddit (or X), the age of the post, and a line on why the thread fits you.</li>
<li>In <strong>Write your own page</strong>, a card is an idea for a page. It comes from several posts that ask the same question.</li>
</ul>
<p>A label says why a card is there:</p>
<ul>
<li><strong>New this week</strong>: the post is new, and no AI answer cites it yet.</li>
<li><strong>AI cites this thread</strong>: AI answers to your prompts already cite this thread. The card shows how many.</li>
</ul>

<h3>Get a plan</h3>
<ol>
<li>Click the button on a card. The button says what you get: <strong>Get 3 video ideas</strong> or <strong>Get 3 post ideas</strong>, <strong>Get a pitch email</strong>, <strong>Get a page outline</strong>, or <strong>Get reply points</strong> on a Reddit or X thread. GenReady writes the plan. This can take up to 2 minutes.</li>
<li>Read the plan in the window that opens. It says why the place matters and what to do.</li>
</ol>
<p>The plan depends on the tab:</p>
<ul>
<li><strong>Post here</strong>: 3 ideas for a post or a video, each with the points to cover.</li>
<li><strong>Ask to be listed</strong>: what the page lists now, what to offer its author, and a short pitch email.</li>
<li><strong>Write your own page</strong>: the questions your page must answer, what other pages cover that yours does not, and a heading outline.</li>
</ul>
<p>You can get ${BRIEFS_PER_MONTH} plans for each site in a calendar month (UTC). A plan that you dismiss counts. A plan that GenReady fails to write does not count, so you can try again. The count starts again on the first day of the next month.</p>
<p>Your plans stay in <strong>Your plans</strong> under the list, also when the place leaves the list.</p>

<h3>Send the pitch email yourself</h3>
<p>The pitch email has a subject and a short text. Click <strong>Copy the email</strong>, then send it from your own mail. GenReady sends nothing for you. Read the email first and change it if you want.</p>

<h3>Mark the work as done</h3>
<p>When you did the work, click <strong>I did it</strong>.</p>
<ul>
<li>For <strong>Ask to be listed</strong>, the link is optional. Add it if you have the address of the new page.</li>
<li>For <strong>Post here</strong> and <strong>Write your own page</strong>, GenReady needs the link to your post, your video or your new page. A link to a post must be on that platform. A link to a new page must be on your own site.</li>
</ul>
<p>If you will not act on a place, click <strong>Dismiss</strong>.</p>

<h3>Prove: did it work?</h3>
<p>After you click <strong>I did it</strong>, GenReady watches the result for ${PROVE_WEEKS} weeks. The plan shows 2 signals:</p>
<ul>
<li><strong>The place names you.</strong> GenReady reads the page once a week and checks for your brand name. For <strong>Ask to be listed</strong>, it reads the cited page. For <strong>Post here</strong>, it reads the link you gave. For <strong>Write your own page</strong>, it reads the new page you linked and checks that the page is live. If you connected Search Console, it also shows the impressions of that page. At the start the signal says "First check within a week". If GenReady cannot read a page, the signal says "Could not read the page". That says nothing about your work.</li>
<li><strong>AI names you.</strong> The share of AI answers to the prompts of this plan that name your brand, before and after you clicked <strong>I did it</strong>. GenReady takes the numbers from the answers it already tracks. It asks no new prompts for this.</li>
</ul>
<p>Treat the second signal with care. AI answers change from one check to the next, and a gain of a few points can be chance.</p>

<h3>Reply points</h3>
<p>Click <strong>Get reply points</strong> on a thread card. The plan shows what the thread asks, what the top comments do not cover, and <strong>Points you can make (pick 1 or 2)</strong>. A thread plan counts in the same ${BRIEFS_PER_MONTH} plans a month as any other plan.</p>
<p>GenReady writes points, not a reply. Follow these rules:</p>
<ol>
<li>Pick 1 or 2 points and write the reply in your own words.</li>
<li>Answer the question first.</li>
<li>Do not add a link to your site. A reply with a link reads like an ad.</li>
<li>Name your brand only when it answers the question, and say that you work there.</li>
<li>Open the link <strong>Read the rules of r/name</strong> in the plan, and read the rules of the community before you post.</li>
</ol>

<h3>Done and Prove for a reply</h3>
<p>After you post, click <strong>I did it</strong> and paste the link of your reply. On Reddit, open your reply in a browser and copy the address. A share link with /s/ does not work. The link must point to a reply in the same thread. On X, it must be a different post than the one on the card. For an idea in <strong>Write your own page</strong>, paste the link of the new page on your site.</p>
<p>For ${PROVE_WEEKS} weeks, GenReady checks your reply once a week. The first signal says one of these:</p>
<ul>
<li><strong>Your reply is live</strong>, with its score.</li>
<li><strong>Your reply was removed</strong>. On Reddit, the comment now shows as removed or deleted.</li>
<li><strong>Could not check your reply</strong>. GenReady could not read it. This says nothing about your reply.</li>
</ul>
<p>The second signal is the same as for other plans. It also shows how many AI answers now cite the thread and name you.</p>

<h3>Use the list with an AI agent</h3>
<p>An AI agent that you connect can read the list. If you allow <strong>Make content plans</strong> on the connection, the agent can also make and update plans. Its plans count in the same ${BRIEFS_PER_MONTH} plans a month, and the reply rules stay the same.</p>

<h2>The free snapshot</h2>
<p>A Free account gets 1 snapshot. GenReady asks ${SNAPSHOT_PROMPTS} prompts one time in the 4 engines and shows how many answers name your brand. The prompts do not contain your brand name, and they never use Search Console data. The engines answer as if the person is in the United States.</p>
<ol>
<li>Add your site on the <a href="/domains">Domains</a> page. You do not need to verify it.</li>
<li>Scan a page of the site.</li>
<li>Open the domain. The snapshot starts by itself.</li>
</ol>
<p>The card says "Your AI snapshot is in the queue" until the result is ready. GenReady starts a limited number of snapshots each day, so this can take more than 1 day. If another account had a snapshot of the same site in the last 30 days, you see that result. In the same way, another account that adds your site can see yours: the prompts and the counts, not who you are.</p>

<h2>Messages you can see</h2>
<table>
<thead><tr><th>Message</th><th>What it means</th><th>What to do</th></tr></thead>
<tbody>
<tr><td>Verify this domain to track it</td><td>GenReady tracks only domains that you verified.</td><td>Verify the domain.</td></tr>
<tr><td>Tracking starts when capacity is available</td><td>Your prompts are saved. GenReady cannot start new sites at the moment.</td><td>Nothing. The tracking starts by itself.</td></tr>
<tr><td>Next check delayed</td><td>GenReady has paused the checks of all sites for now.</td><td>Nothing. Your numbers stay, and the checks start again by themselves.</td></tr>
<tr><td>Answer text kept for ${ANSWER_TEXT_RETENTION_DAYS} days</td><td>The text of this answer is deleted.</td><td>The next check brings a new answer with its text. If you see "Verify this domain to track it" instead of the next check, verify the domain.</td></tr>
</tbody>
</table>`,
  },
  {
    title: 'Agency: team, clients and client reports',
    slug: 'agency-team-clients-and-client-reports',
    helpCategory: 'using-genready',
    helpOrder: 70,
    metricKey: 'agency-team-clients-and-client-reports',
    excerpt:
      'How to add team members, group sites into clients, give clients a read-only login and download a white-label client report on an Agency plan.',
    content: `
<p>These features are part of the Agency plans. They let you share one account with colleagues, group your sites by client, give clients a read-only login, and download one PDF report for each client.</p>
<h2>What you get</h2>
<ul>
<li><strong>Seats.</strong> Agency 10 sites has 3 seats, Agency 25 sites has 5, and Agency 50 sites has 10. You take one. Colleagues take the rest.</li>
<li><strong>Clients.</strong> A client is a name that groups some of your sites. There is no limit on how many clients you make.</li>
<li><strong>Client logins.</strong> Up to 5 for each client. They never use a seat.</li>
<li><strong>Client reports.</strong> One PDF for each client, with your branding.</li>
</ul>
<p>Client logins and reports show results that GenReady already measured. They never start a new AI run.</p>
<h2>Add a colleague to your team</h2>
<p>Only the account owner can do this.</p>
<ol>
<li>Open Profile Settings, then Team.</li>
<li>Type the email address of your colleague.</li>
<li>Select Send invite.</li>
</ol>
<p>The invite link works for 7 days. If it expires, select Resend in the list. To cancel it, select Cancel.</p>
<p>Your colleague opens the link and does one of two things:</p>
<ul>
<li>If the email has no GenReady account, they create one. The email address is fixed to the one you invited.</li>
<li>If the email already has an account, they sign in, then accept.</li>
</ul>
<p>GenReady refuses the accept in these cases:</p>
<ul>
<li>The account already belongs to a team, or has a team or clients of its own.</li>
<li>The account has sites that are not archived.</li>
<li>The account has a paid plan or a subscription.</li>
</ul>
<p>In these cases, ask your colleague to archive their sites or cancel the plan first, or invite a different email address.</p>
<p>A seat is used by you, each active colleague and each open invite. When all seats are in use, the Send invite button is off. Remove a colleague or cancel an open invite to free a seat.</p>
<h3>What a colleague can do</h3>
<p>A colleague works on all sites in your account: scans, results, reports, clients and client reports. They cannot:</p>
<ul>
<li>change billing or seats,</li>
<li>delete the account,</li>
<li>connect or disconnect Google Search Console.</li>
</ul>
<p>GenReady sends the emails about your sites, such as regression alerts and scheduled scan results, to the owner only. Colleagues get only the emails about their own access.</p>
<h2>Make a client</h2>
<p>The owner and colleagues can do this.</p>
<ol>
<li>Open Clients. The link is in the left sidebar, and each site in the site list links to its client.</li>
<li>Under Add a client, type the client name (up to 120 characters) and select Add client. Two clients cannot have the same name.</li>
<li>On the client card, select Choose sites, tick the sites of this client and save. A site belongs to one client at most.</li>
</ol>
<p>If your sites already have a client name from the PDF report, the page offers Create clients from your existing client names. It makes one client for each name and puts the sites in it. Nothing changes until you select it.</p>
<p>Sites you leave out of every client stay private to your team.</p>
<h2>Give a client a login</h2>
<ol>
<li>Open Clients.</li>
<li>On the client card, type the email address under &quot;Invite a client user to&quot; and the client name.</li>
<li>Select Send invite.</li>
</ol>
<p>The client gets an email from GenReady that names your agency. The link works for 7 days. The client creates an account or signs in with the invited email address, and then sees the client portal.</p>
<p>One client can have 5 logins, open invites included. If you reach the limit, remove a login first.</p>
<h2>Download a client report</h2>
<ol>
<li>Open Clients.</li>
<li>On the client card, select Download report.</li>
</ol>
<p>You get one PDF for the client. It covers all of the client&#39;s sites that are active and shows:</p>
<ul>
<li>A cover page with the client name, your logo, the period, and totals for sites, AI readiness, open issues, AI visibility and fixes.</li>
<li>For each site, the AI readiness score and its change, the most important issues the audit found, and your work: the fixes GenReady verified in the last 28 days and the regressions that are still open.</li>
<li>For each site with AI visibility tracking, AI visibility for each AI engine in the last 4 weeks against the 4 weeks before, and the change in points.</li>
<li>The top places where AI looks for answers, and what to do at each place.</li>
<li>Your plans for those places, with their status and the &quot;Did it work?&quot; result.</li>
</ul>
<p>A site with no AI visibility tracking shows the score, the issues and your work only.</p>
<p>Paused sites are left out. A client with many sites takes longer to build.</p>
<p>The report uses the name, logo and color from Profile Settings, then Branding. Set them first. Without a brand name, the report uses your account name.</p>
<p>The limit is 10 PDF exports an hour for each person. It counts every PDF, not only client reports.</p>
<h3>From the API</h3>
<p>An Agency API key with the <code>domain:read</code> scope can call:</p>
<ul>
<li><code>GET /api/v1/clients</code> for the list of clients and their site ids.</li>
<li><code>GET /api/v1/clients/:id/report</code> for the PDF.</li>
</ul>
<p>A key that belongs to a colleague works too. A key limited to one site does not.</p>
<h2>What a client sees</h2>
<p>A client who signs in sees the client portal, with your logo, your name and your color. A small &quot;Powered by GenReady&quot; line is in the footer.</p>
<ul>
<li><strong>Home.</strong> The client name, the list of their sites with the score and the AI visibility figure, and a Download report button.</li>
<li><strong>A site.</strong> The AI readiness score, the issues the audit found (by severity, by category, and the most important open issues), and your work: fixes verified in the last 28 days and open regressions with the date they came back.</li>
<li><strong>AI visibility.</strong> The chart over time, and the sites that AI cites most.</li>
<li><strong>Places and plans.</strong> The places where AI looks for answers, and the plans you wrote. The client can open a plan to read it.</li>
</ul>
<p>The client can also change their password and leave the portal.</p>
<h3>What a client cannot do</h3>
<ul>
<li>Add or remove sites.</li>
<li>Start scans or any AI run.</li>
<li>Edit prompts, write plans or change a status.</li>
<li>See your billing, your plan, other clients or other sites.</li>
<li>Use the normal GenReady app. Their login opens the portal only.</li>
</ul>
<p>If a site is paused or archived, or you take it out of the client, the client no longer sees it.</p>
<h2>Remove access</h2>
<p><strong>A colleague.</strong> Open Team, find the person and select Remove, then Remove member. They are signed out now. Their API keys and app connections stop working. They keep a free account of their own.</p>
<p><strong>A client login.</strong> Open Clients, find the person in the client card and select Remove, then Remove client user. You can invite them again later. A client can also leave the portal themselves.</p>
<p><strong>An open invite.</strong> Select Cancel next to the invite.</p>
<p><strong>A whole client.</strong> Select Delete on the client card. Every client login of that client loses access, and open invites are cancelled. Your sites and their reports stay in your account.</p>
<h2>What happens when you change or end the plan</h2>
<ul>
<li><strong>To a smaller Agency size with fewer seats.</strong> If you have more colleagues than the new seats allow, GenReady pauses the newest ones. The oldest stay. On the Team page, select Choose who keeps a seat to pick who stays. Open invites above the limit are cancelled. If seats come back later, paused colleagues return, oldest first.</li>
<li><strong>To Pro or Free, or the plan ends.</strong> All colleagues and all client logins are paused. Open colleague invites are cancelled. Your clients, sites and data stay. A paused colleague sees a page that says their seat is paused. They can leave the team or sign out. A paused client sees that the portal is off. When you return to an Agency plan, they get access again.</li>
<li><strong>Fewer sites on the new plan.</strong> Sites that you pause do not show in the client portal and are left out of the client report.</li>
</ul>
<p>Client logins never use a seat. When the plan is Agency again, every paused client login comes back at once.</p>
<h2>Common questions</h2>
<p><strong>Can a colleague belong to two teams?</strong> No. One account belongs to one team.</p>
<p><strong>Can I give a client more than 5 logins?</strong> No. The limit is 5 for each client.</p>
<p><strong>Who gets the regression alert emails?</strong> The owner.</p>
<p><strong>Does a client login cost anything?</strong> No. It does not use a seat.</p>`,
  },
];
