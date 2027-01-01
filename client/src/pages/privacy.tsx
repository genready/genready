import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { TextPageMain } from '@/components/text-page-main';

export default function Privacy() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />

      <TextPageMain title="Privacy Policy" updated="January 1, 2027">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 sm:p-10">
          <div className="prose prose-slate max-w-none prose-headings:font-semibold prose-h2:text-xl prose-h2:mt-8 prose-h2:mb-3 prose-h3:text-base prose-h3:mt-6 prose-p:leading-relaxed prose-li:leading-relaxed prose-a:text-blue-700 prose-a:no-underline hover:prose-a:underline">
            <p>
              This Privacy Policy explains how <strong>Super Easy EOOD</strong> ("we", "us", "our"),
              a company registered in Bulgaria (EIK 207122172, str. Iskurska 14, s. Negovan, Sofia),
              collects, uses, and protects your personal data when you use <strong>GenReady</strong>{' '}
              (<a href="https://genready.ai">genready.ai</a>).
            </p>
            <p>
              We take your privacy seriously. We collect only what we need, we don't sell your data,
              and we give you full control over your information.
            </p>

            <h2>1. Who we are</h2>
            <table>
              <tbody>
                <tr>
                  <td>
                    <strong>Company</strong>
                  </td>
                  <td>Super Easy EOOD (Супер изи ЕООД)</td>
                </tr>
                <tr>
                  <td>
                    <strong>EIK</strong>
                  </td>
                  <td>207122172</td>
                </tr>
                <tr>
                  <td>
                    <strong>Address</strong>
                  </td>
                  <td>str. Iskurska 14, s. Negovan, Sofia, Bulgaria</td>
                </tr>
                <tr>
                  <td>
                    <strong>Contact</strong>
                  </td>
                  <td>
                    <a href="mailto:support@genready.ai">support@genready.ai</a>
                  </td>
                </tr>
              </tbody>
            </table>
            <p>
              For the purposes of the EU General Data Protection Regulation (GDPR), Super Easy EOOD
              is the data controller for the personal data described in this policy.
            </p>

            <h2>2. What data we collect</h2>

            <h3>2.1 Account information</h3>
            <p>When you create an account, we collect:</p>
            <ul>
              <li>
                <strong>Email address</strong> - to identify your account and send service-related
                communications
              </li>
              <li>
                <strong>Username</strong> - to personalize your experience
              </li>
              <li>
                <strong>Password</strong> (hashed) - if you register with email/password
              </li>
              <li>
                <strong>Google account ID</strong> - if you sign in with Google OAuth
              </li>
              <li>
                <strong>Profile avatar</strong> - if you upload one
              </li>
            </ul>

            <h3>2.2 Scan and analysis data</h3>
            <p>When you scan a website, we collect and store:</p>
            <ul>
              <li>
                The <strong>URL</strong> you submitted for analysis
              </li>
              <li>
                <strong>Extracted text and HTML content</strong> from the scanned page
              </li>
              <li>
                <strong>Analysis results</strong>, including AI readiness scores, recommendations,
                and metadata (author, publish date, schema markup)
              </li>
              <li>
                <strong>Page screenshot</strong> captured during analysis
              </li>
            </ul>
            <p>
              This data is stored in your account so you can review your scan history and track
              improvements over time.
            </p>

            <h3>2.3 Support messages</h3>
            <p>
              When you submit a support ticket, we collect your name, email address, and the content
              of your message. This is sent to us via email and used solely to respond to your
              inquiry.
            </p>

            <h3>2.4 Website analytics</h3>
            <p>
              We use <strong>Umami</strong>, a privacy-focused, cookie-less analytics tool that we
              self-host. It collects anonymous, aggregated usage data such as page views, referral
              sources, and device types. <strong>No cookies are set</strong>, no personal data is
              stored, and we do not share the analytics data with anyone. Individual visitors cannot
              be identified. The analytics script and its page-view requests travel through
              Cloudflare&apos;s network, so Cloudflare handles your IP address and browser details
              to deliver them (see section 5).
            </p>

            <h3>2.5 Product analytics</h3>
            <p>
              We also record how GenReady itself is used, so we can see which features work and what
              people cannot find. These records stay in our own database and are not shared with
              anyone, with one exception: the text of a new error is sent to us by email through
              Resend (see section 5). We record:
            </p>
            <ul>
              <li>
                The pages and features you use, such as page views, scans started, reports viewed,
                the parts of a report you open, fixes you copy or download, report links you copy,
                PDF downloads, AI agents you connect, upgrade prompts you see, checkouts you start
                and requests to our API
              </li>
              <li>
                The first time you scroll, touch, click or press a key after a page loads. It tells
                us that a person is on the page and not a program. We do not record where you
                clicked or what you typed.
              </li>
              <li>
                Help center activity: what you type into the help search, which result you open, and
                your answer to "Was this article helpful?"
              </li>
              <li>
                Errors in your browser while you use GenReady: the error message, the technical
                trace and the page path. We remove web address parameters, email addresses and long
                numbers before we store them.
              </li>
              <li>
                Errors on our server while it answers you: the technical message, the trace and the
                address pattern
              </li>
              <li>
                Calls from AI agents over MCP: the first time an agent loads our tools, and for each
                call the name of the tool, whether it worked and how long it took. We do not record
                what the agent asked for or what it got back.
              </li>
              <li>
                Campaign tags in the link you followed to GenReady (the <code>utm_source</code>,{' '}
                <code>utm_medium</code>, <code>utm_campaign</code>, <code>utm_content</code> and{' '}
                <code>utm_term</code> parameters, or a <code>ref</code> parameter that names a known
                launch site when the link has no <code>utm_source</code>), for example the name of
                the site that had the link. When you create an account, we add the tags of your
                visit on the same day to the sign-up record, so we can see which channels bring new
                users. We also add the first page of that visit and the name of the site you came
                from. We read the tags from the address of the page and do not store them on your
                device.
              </li>
            </ul>
            <p>With each of these events we store:</p>
            <ul>
              <li>The time, and the user agent string of your browser or AI agent</li>
              <li>
                Your IP address with the last part removed (for example <code>203.0.113.0</code>),
                so it no longer points to a single connection. From this shortened address we find
                the country on our own server, to see which countries our visitors come from.
              </li>
              <li>
                Your account ID, if you are signed in or use an API key or a connected AI agent
              </li>
              <li>
                The kind of visitor: a person, an AI agent, a bot or our own team. We tell them
                apart by the account, the name your browser sends, and whether software controls the
                browser.
              </li>
              <li>
                A visitor code made from a one-way hash of your IP address and browser, using a
                secret that changes every day. It lets us count visitors without recognising the
                same person from one day to the next.
              </li>
            </ul>
            <p>
              Nothing is stored on or read from your device for this: no cookies and no local
              storage. For help searches we remove email addresses and long numbers and keep at most
              100 characters, but please do not type personal information into the search box.
            </p>
            <p>
              We sometimes look at the events of one account, for example to find the cause of a
              problem or to see where a feature is hard to use. We do not give accounts a score, and
              we make no automatic decisions from these events.
            </p>
            <p>
              We keep these records for 12 months and then delete them automatically. If you delete
              your account, the events linked to it are deleted straight away. You can object to
              this processing at any time by emailing us (see section 8).
            </p>

            <h3>2.6 Security data</h3>
            <p>
              To protect the service from abuse, we may log IP addresses in connection with rate
              limiting and automated attack detection. This data is used solely for security
              purposes.
            </p>

            <h3>2.7 WordPress plugin</h3>
            <p>
              The GenReady WordPress plugin sends data to GenReady when a site administrator uses
              it. The one exception is the weekly download described below. To check a page without
              an account, it sends the site address, the page address, and the plugin and WordPress
              versions. We scan that public page and keep the result like any scan made without an
              account. The plugin can show the result for 30 days. When the administrator creates an
              account in the plugin, it also sends the email address they enter. We create a free
              account for that address, add the site, move the earlier results into the account and
              email a link to set a password. If nobody sets the password within 30 days, we delete
              the account and its data. When the administrator asks for a fix, the plugin also sends
              what the fix needs. For robots.txt, that is the current robots.txt. For llms.txt, it
              is the current llms.txt, the site title and tagline, and the titles, addresses and
              types of published pages and posts. For JSON-LD, it is the ID of the GenReady report
              and the title, author name and dates of one post or page. If the home page shows the
              latest posts, it sends the site title and no post details. If the administrator
              agrees, it sends their email address to fill in the sign-in form. When the plugin
              shows a screenshot of a page, the browser of the administrator loads the image from
              GenReady, so we receive the IP address of the administrator. The plugin sets no
              cookies and sends no data about site visitors.
            </p>
            <p>
              The plugin has a check named &quot;AI bots&quot;. It is off until an administrator
              turns it on. It then counts the visits of known AI and search bots. To confirm that a
              bot is real, the plugin compares the IP address with public address lists in memory.
              It does not store the address. The counts stay in the WordPress database of the site,
              and we do not receive them.
            </p>
            <p>
              While the check is on, the plugin downloads the address lists from genready.ai. It
              does this soon after &quot;Turn on&quot;, after an activation or an update of the
              plugin, and then once a week. With each download we receive the IP address of the web
              server of the site and the plugin version. We do not receive the site address, the
              counts or any data about site visitors. We leave these downloads out of our product
              analytics (section 2.5). Our web server writes them to its normal access log, like
              every request to genready.ai: the time, the IP address, the file and the plugin
              version. We delete each entry after 30 days at the latest.
            </p>

            <h3 id="marketing-email">2.8 Marketing email</h3>
            <p>
              At sign-up you can tick one box: "Email me product news and offers from GenReady." The
              box starts unchecked. If you tick it, we store that you agreed, when you agreed, and
              the exact sentence you agreed to. If you leave it unchecked, we store nothing.
            </p>
            <p>
              The legal basis is your consent (Art. 6(1)(a) GDPR). You can withdraw it at any time.
              Turn off the "Product news and offers" switch on the account page and we remove the
              record.
            </p>
            <p>
              We send no marketing email without your consent. No email provider receives your
              address for marketing yet. If that changes, we will name the provider in section 5.
            </p>

            <h3 id="google-search-console">2.9 Google Search Console data</h3>
            <p>
              You can connect a Google account so that GenReady reads Search Console data for your
              sites. This is optional. We read nothing until you click Connect Google Search Console
              on the Sites page and allow access on Google&apos;s consent screen.
            </p>
            <p>
              We ask for read-only access to Search Console, plus your Google email address and
              account ID. We cannot change anything in your Search Console.
            </p>
            <p>What we read:</p>
            <ul>
              <li>
                The list of your Search Console properties, with your permission level on each one
              </li>
              <li>
                Clicks and impressions per day and per page for Google web search, in total and for
                Google AI features (Google reports AI data from May 18, 2026)
              </li>
              <li>
                Your top 100 search queries of the last 28 days and the country that sends you the
                most clicks, but only when you tick a box to allow it. See &quot;Search queries for
                prompt suggestions&quot; below.
              </li>
            </ul>
            <p>What we store:</p>
            <ul>
              <li>
                The email address of the connected Google account. We show it on the Sites page, so
                you can see which account is connected.
              </li>
              <li>
                The Google account ID, and a refresh token that lets us read your data later. We
                store the token encrypted at rest. We never show it and never write it to logs.
              </li>
              <li>
                The numbers for the last 28 days. We keep them in server memory for up to 12 hours
                and do not write them to our database.
              </li>
              <li>
                On a paid plan, the daily clicks and impressions of each site. The first time we
                load them, we read up to 16 months of past days (Google AI data only from May 18,
                2026). After that, a daily job reads the last 7 days again. We use these totals for
                the history chart and for the before and after view of your fixes. Free accounts
                have no stored history.
              </li>
            </ul>
            <p>
              The permission level also lets you verify a site. If you own a property that matches a
              site you added, you can verify that site through Search Console.
            </p>
            <p>
              <strong>Search queries for prompt suggestions.</strong> When you set up AI visibility
              tracking (section <a href="#ai-visibility">2.11</a>), you can tick &quot;Use my Search
              Console queries to suggest prompts&quot;. The box starts unticked, and without it we
              do not read your queries. If you tick it, we read your top 100 search queries and send
              them through OpenRouter to an AI model, which suggests prompts to track. We suggest
              the country that sends you the most clicks as the country to ask from. We do not store
              the list of queries. We store the time you allowed it, and what you save from the
              suggestions: the prompts, the brand names and the country. A saved prompt can be based
              on one of your queries.
            </p>
            <p>
              <strong>How long we keep it.</strong> We keep the connection and the stored daily
              numbers until you disconnect or delete your account. If you lose the paid plan
              feature, we delete the stored history 90 days later.
            </p>
            <p>
              <strong>How to delete it.</strong> Click Disconnect next to the Google account on the
              Sites page. We then delete the connection, the properties and the stored daily
              numbers. We also revoke the token at Google, unless another active connection of yours
              uses the same Google permission. You can also remove GenReady in your Google account
              settings, or email us (see section 8). The prompts, the brand names and the country
              you saved for AI visibility tracking, and the time you allowed us to use your queries,
              stay after you disconnect. They are your tracking settings.
            </p>
            <p>
              We show this data only to you in GenReady. We do not sell it or use it for
              advertising. We share only two things, and only if you tick the box. The search
              queries go to OpenRouter, and the saved prompts and the country go to cloro, which
              asks the AI services (section <a href="#ai-visibility">2.11</a>). GenReady&apos;s use
              and transfer to any other app of information received from Google APIs will adhere to
              the{' '}
              <a
                href="https://developers.google.com/terms/api-services-user-data-policy"
                target="_blank"
                rel="noopener noreferrer"
              >
                Google API Services User Data Policy
              </a>
              , including the Limited Use requirements.
            </p>

            <h3 id="cloudflare">2.10 Cloudflare data</h3>
            <p>
              If your plan includes it, you can connect a Cloudflare account. GenReady then shows
              which AI bots visit your sites and which ones your sites refuse. This is optional. We
              read nothing until you click Connect Cloudflare and approve the access on
              Cloudflare&apos;s screen.
            </p>
            <p>
              We ask for read-only access. The approval covers all zones (domains) of the Cloudflare
              accounts that you approve. We cannot change anything in Cloudflare.
            </p>
            <p>What we read:</p>
            <ul>
              <li>
                The ID of your Cloudflare login, the names of the accounts that you approve, and the
                names and plans of their zones
              </li>
              <li>
                Only for the sites that you have in GenReady: the requests whose user agent names a
                bot on our list, such as GPTBot or Googlebot. For these requests we read the day,
                the page path, the user agent, the IP address, the status code and the content type.
                We also read how Cloudflare labels the bot and whether a Cloudflare rule acted on
                the request.
              </li>
              <li>
                If no such bot came, whether the site had any requests through Cloudflare in the
                last 7 days. We read only a count.
              </li>
            </ul>
            <p>
              <strong>IP addresses.</strong> The name in a user agent can be false. To check that a
              request comes from the real bot, we compare its IP address with the lists that the
              operators of the bots publish. We do this in server memory. We do not store the IP
              address and never write it to logs. A tool on a person&apos;s computer can use the
              name of a bot too. So the IP address of a person can be in this check. The legal basis
              for this check is our legitimate interest (Art. 6(1)(f)): the owner of a site needs to
              know which visits come from real bots. We check the address only in memory and never
              store it.
            </p>
            <p>What we store:</p>
            <ul>
              <li>
                A refresh token that lets us read your data later. We store the token encrypted at
                rest. We never show it and never write it to logs.
              </li>
              <li>
                The ID of your Cloudflare login, the account names, and the names and plans of the
                zones
              </li>
              <li>
                The number of visits per day for each bot, and for each page path with its status
                code. The path has no query string (the part after a &quot;?&quot;).
              </li>
              <li>
                Which bots the robots.txt file of your site blocks, as our last check found it
              </li>
              <li>
                Which bots you or your team members marked as blocked on purpose, who set each mark
                and when
              </li>
            </ul>
            <p>
              <strong>How long we keep it.</strong> We keep the counts for each page for 90 days and
              the totals for each bot for 16 months. If you lose the plan feature, we stop reading,
              and we delete all these counts 90 days later. The connection, the account names and
              the zone names stay until you disconnect or delete your account. The &quot;blocked on
              purpose&quot; marks stay until you remove them or delete your account. The result of
              the robots.txt check stays until you delete your account, also after you disconnect.
              If you delete a site from GenReady, we stop reading its visits. Its stored counts stay
              for the times above, or until you disconnect.
            </p>
            <p>
              <strong>How to delete it.</strong> Click Disconnect next to the Cloudflare account on
              the Sites page. We then delete the token, the login ID, the account names, the zone
              names and the stored counts of the connected sites. We also ask Cloudflare to end the
              approval. You can check this in your Cloudflare account. If another Cloudflare
              connection of yours covers the same site, the counts of that site stay. When you
              delete your GenReady account, we delete all of this data and ask Cloudflare to end the
              approval. You can also end the approval yourself in your Cloudflare account, or email
              us (see section 8).
            </p>
            <p>
              We show this data only to you and your team members in GenReady. We do not sell it or
              use it for advertising, and we do not use it to train AI models.
            </p>

            <h3 id="ai-visibility">2.11 AI visibility tracking</h3>
            <p>
              On a paid plan, GenReady can ask AI services questions about your field and count how
              often the answers name your brand or link to your site. We call these questions
              prompts. Nothing is asked until you set up the tracking for a site and save the
              prompts.
            </p>
            <p>
              <strong>Prompt suggestions.</strong> To suggest prompts, we send the address and
              display name of your site, and the addresses and the beginning of the text of up to 10
              pages that you scanned. They go through OpenRouter to an AI model. We first remove the
              part after a &quot;?&quot; or &quot;#&quot; from each page address. Your Search
              Console queries go with it only if you tick the box (section{' '}
              <a href="#google-search-console">2.9</a>). We tell OpenRouter to use only model hosts
              that do not keep the data and do not train on it.
            </p>
            <p>
              <strong>Asking the prompts.</strong> We send each prompt to a company called cloro. It
              puts the prompt to ChatGPT, Google and Gemini and returns the answers. cloro gets the
              prompt, a short Google search version of it, the country, the language, a random task
              number and the priority of the task. We do not send your name or your email address. A
              prompt can contain your brand name. Please do not write personal information in your
              prompts.
            </p>
            <p>
              <strong>Briefs.</strong> To write a brief, GenReady sends these to the same AI model
              as the prompt setup: your prompts and brand names, the address and display name of
              your site, the addresses (without the part after a &quot;?&quot; or &quot;#&quot;) and
              the start of the text of your scanned pages, parts of the AI answers that cite the
              place, and the public text of the cited page. It does not send your name, your email
              address or your Search Console data.
            </p>
            <p>
              <strong>Reddit and X posts.</strong> Each week, GenReady collects public Reddit and X
              posts about the topics of your site. It does this through a company called Bright
              Data. Bright Data searches Reddit for the topic words of your site. When that finds no
              posts, it searches Google for Reddit threads about those words. It finds X posts with
              a Google search. Then it reads the public posts that these searches find. Bright Data
              gets the topic words and the public links of posts. We keep the title, the text and
              the top comments of a post for 90 days, without author names. We keep the link, the
              score and the date of a post for 26 weeks. A link to an X post can hold the user name
              of its author. To pick the posts and to write reply points, we send the post text to
              the same AI model as the prompt setup. It gets the same data as for briefs: your
              prompts and brand names, the address and display name of your site, the addresses and
              the start of the text of your scanned pages, and parts of the AI answers that cite the
              thread. When you mark a reply as done, we send its link to Bright Data to check that
              it is live. The link of a Reddit comment or of an X post can hold a user name.
            </p>
            <p>
              <strong>What we store.</strong> Your prompts, brand names, country and language. For
              each answer: the text, the web addresses it cites and their titles, the brands that
              ChatGPT names, and whether your brand or site is in it. For each brief, we store its
              text, the link you give when you mark it done, and the result of each weekly page
              check.
            </p>
            <p>
              <strong>The free snapshot.</strong> On a free account, we ask 5 prompts one time. This
              starts by itself when you open the dashboard of a site in your account after you scan
              one of its pages. The prompts come from your own scan: we send the address of the site
              and the addresses and text of the scanned pages through OpenRouter in the same way.
              The country is always the United States. The prompts of a snapshot never use Search
              Console data. If you saved brand names for the site on an earlier paid plan, we use
              those names to count the answers that name your brand. If another account adds the
              same site within 30 days, we can show it your result instead of asking again. That
              account then sees the 5 prompts and how many answers name the brand. It does not see
              who you are, your scan or the text of the answers. In the same way, the result you see
              can come from another account.
            </p>
            <p>
              <strong>How long we keep it.</strong> We delete the text of the answers after 90 days.
              The rest stays for as long as you have an account: your settings, your prompts, the
              results (named or not, cited or not), the cited web addresses with their titles, and
              the brand names that ChatGPT gave. If you delete a prompt, we stop asking it, but we
              keep it with its past results. If you remove the site, we stop asking all its prompts.
              We delete a brief and its weekly checks with the site. To have this data deleted
              sooner, email us (see section 8).
            </p>
            <p>
              When you delete your account, we delete all of this except two shared lists of public
              data. One lists the web addresses and titles that AI answers cited. The other lists
              the pages and platform sites that GenReady checked for the gap list, with the kind it
              gave each one: article, platform or not a gap. Neither list shows which account, site
              or prompt an entry came from. Both can include pages of your site.
            </p>

            <h3 id="client-users">2.12 Client users</h3>
            <p>
              An agency can invite its clients to a read-only portal. When an agency invites a
              client user, we store their email address. When they join, we also store their name
              and the agency that invited them. A client user sees the reports of the sites that the
              agency shares with that client. The agency can remove a client user at any time, and a
              client user can leave the portal.
            </p>

            <h2>3. How we use your data</h2>
            <p>We use your personal data to:</p>
            <ul>
              <li>
                <strong>Provide the service</strong> - run scans, generate reports, and display your
                history
              </li>
              <li>
                <strong>Authenticate you</strong> - verify your identity when you log in
              </li>
              <li>
                <strong>Communicate with you</strong> - respond to support requests and send
                essential service notifications (e.g. password resets)
              </li>
              <li>
                <strong>Protect the service</strong> - detect and prevent abuse, fraud, and security
                threats
              </li>
              <li>
                <strong>Improve the service</strong> - understand how GenReady is used and what our
                help center is missing, through the analytics described in sections 2.4 and 2.5
              </li>
              <li>
                <strong>Publish research</strong> - publish aggregated, anonymous statistics about
                scanned pages (for example, &quot;38% of scanned pages have no structured
                data&quot;). We never publish URLs, domains or account details, and we never publish
                a number that is based on fewer than 50 sites
              </li>
            </ul>
            <p>
              We do <strong>not</strong> use your data for advertising, profiling, or automated
              decision-making that produces legal effects.
            </p>

            <h2>4. Legal basis for processing (GDPR)</h2>
            <p>We process your personal data under the following legal bases:</p>
            <ul>
              <li>
                <strong>Contract performance</strong> (Art. 6(1)(b)) - processing necessary to
                provide the service you signed up for
              </li>
              <li>
                <strong>Legitimate interest</strong> (Art. 6(1)(f)) - security, fraud prevention,
                improving the service through the analytics described in sections 2.4 and 2.5 and
                the history of accounts (section 7), publishing aggregated, anonymous research about
                scanned pages (section 3), and checking that a visit comes from the real bot
                (section <a href="#cloudflare">2.10</a>)
              </li>
              <li>
                <strong>Consent</strong> (Art. 6(1)(a)) - where you voluntarily provide data, such
                as when submitting a support ticket, and when you tick the box for marketing email
                (section <a href="#marketing-email">2.8</a>). You can withdraw that consent on the
                account page. We also ask for your consent before we use your Search Console queries
                to suggest prompts (section <a href="#google-search-console">2.9</a>). It covers the
                suggestions you ask for with the box ticked, and the box starts unticked each time.
              </li>
            </ul>

            <h2>5. Third-party services</h2>
            <p>We use the following third-party services to operate GenReady:</p>
            <table>
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Purpose</th>
                  <th>Data shared</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <strong>Hetzner</strong> (EU company, US servers)
                  </td>
                  <td>Hosting infrastructure</td>
                  <td>All data is stored on Hetzner servers</td>
                </tr>
                <tr>
                  <td>
                    <strong>Neon</strong>
                  </td>
                  <td>Managed PostgreSQL database</td>
                  <td>
                    Account data, scan results, AI visibility data (prompts, answers and results),
                    Cloudflare data (section 2.10)
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Google OAuth</strong>
                  </td>
                  <td>Social sign-in</td>
                  <td>Google account ID (only if you choose Google sign-in)</td>
                </tr>
                <tr>
                  <td>
                    <strong>Google (Search Console API)</strong>
                  </td>
                  <td>
                    Search Console numbers, property list and, if you allow it, search queries, only
                    after you connect an account
                  </td>
                  <td>
                    Your Google access token and the site address of each property we request. We
                    send no scan data.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Cloudflare</strong>
                  </td>
                  <td>Bot protection (Turnstile CAPTCHA) and delivery of our analytics script</td>
                  <td>
                    Browser signals for Turnstile verification; your IP address and browser details
                    when the analytics script loads
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Cloudflare (API)</strong>
                  </td>
                  <td>
                    The list of your zones and the requests of bots to your sites, only after you
                    connect an account
                  </td>
                  <td>
                    Your Cloudflare access token and the address of each site we request. We send no
                    scan data.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Resend</strong>
                  </td>
                  <td>Transactional email</td>
                  <td>
                    Email address (for password resets and support replies), and the text of new
                    technical errors
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>AI providers</strong> (OpenAI, Anthropic, Google, Groq)
                  </td>
                  <td>Content analysis</td>
                  <td>
                    Extracted page text (for analysis only, not stored by providers for training)
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>OpenRouter</strong>
                  </td>
                  <td>
                    Text embeddings for content analysis; prompt suggestions for AI visibility
                    tracking
                  </td>
                  <td>
                    Extracted page text from the pages you scan. For prompt suggestions also the
                    page addresses, the address and display name of your site and, if you tick the
                    box, your top Search Console queries. OpenRouter may pass that request only to
                    model hosts that do not keep the data and do not train on it.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Cloro Incorporation Ltd.</strong> (cloro.com), Malta
                  </td>
                  <td>Answers from ChatGPT, Google and Gemini for AI visibility tracking</td>
                  <td>
                    The prompts and their short Google search version, the country, the language, a
                    random task number and the priority of the task
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Bright Data Ltd.</strong> (brightdata.com), Israel
                  </td>
                  <td>
                    Public Reddit and X posts for the gap list of AI visibility tracking, found with
                    a Reddit search or a Google search
                  </td>
                  <td>
                    The topic words of your site, the public links of posts, and the link of a reply
                    that you mark as done. We send no email address. The address of an X post can
                    hold the user name of its author.
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>Site-shot</strong> (site-shot.com)
                  </td>
                  <td>Page screenshots shown in reports</td>
                  <td>The URL of each page you scan</td>
                </tr>
                <tr>
                  <td>
                    <strong>Polar</strong> (
                    <a href="https://polar.sh" target="_blank" rel="noopener noreferrer">
                      polar.sh
                    </a>
                    )
                  </td>
                  <td>Payment processing (merchant of record)</td>
                  <td>Email address, billing information, payment details</td>
                </tr>
              </tbody>
            </table>
            <p>We do not sell, rent, or trade your personal data to anyone.</p>

            <h2>6. International data transfers</h2>
            <p>
              Our servers are hosted in the <strong>United States</strong> by{' '}
              <strong>Hetzner</strong>, a European company headquartered in Germany. Some
              third-party services may also process data outside the European Economic Area (EEA).
            </p>
            <p>Where data is transferred outside the EEA, we rely on:</p>
            <ul>
              <li>The EU-U.S. Data Privacy Framework (where applicable)</li>
              <li>Standard Contractual Clauses (SCCs) approved by the European Commission</li>
              <li>Adequacy decisions by the European Commission</li>
            </ul>

            <h2>7. Data retention</h2>
            <p>
              We retain your personal data{' '}
              <strong>indefinitely for as long as your account is active</strong>. When you delete
              your account, we delete all associated personal data, including scan reports and
              analysis history. Two shared lists of public web data stay: the web addresses and
              titles that AI answers cited, and the pages that GenReady checked for the gap list,
              with their kind. They have no link to your account (section 2.11).
            </p>
            <p>
              If nobody sets the password of an account that the WordPress plugin created within 30
              days, we delete the account and all its data, except the history below.
            </p>
            <p>
              Product analytics (section 2.5) are kept for 12 months and then deleted automatically.
            </p>
            <p>
              We keep a short history of each account: when it started and how you signed up, each
              change of plan and whether it was a trial, the first payment, a cancellation with the
              reason you chose from the list, and the deletion. We need it to count how many
              accounts stay, so the 12-month limit does not apply to it. When you delete your
              account, we remove your account ID from this history and shorten each time to the day.
              What stays are those facts, the plan names, whether you paid, the days on the plan,
              the age of the account, the number of finished scans, who deleted the account (you,
              our team or the automatic cleanup), and whether it was an account of our team. Your
              name and email address are not in it.
            </p>
            <p>
              Google Search Console data (section 2.9) is kept until you disconnect the Google
              account or delete your account. If you lose the paid plan feature, we delete the
              stored daily numbers 90 days later.
            </p>
            <p>
              For Cloudflare data (section 2.10), we keep the counts for each page for 90 days and
              the totals for each bot for 16 months. The connection stays until you disconnect the
              Cloudflare account or delete your account. If you lose the plan feature, we delete all
              stored counts 90 days later. The result of the robots.txt check stays until you delete
              your account. The &quot;blocked on purpose&quot; marks stay until you remove them or
              delete your account.
            </p>
            <p>
              For AI visibility tracking (section 2.11), we keep the text of AI answers for 90 days.
              We also keep the title, the text and the top comments of Reddit and X posts for 90
              days. Your settings, your prompts and the results stay until you delete your account,
              also after you disconnect Google Search Console or your paid plan ends.
            </p>
            <p>
              Security logs (IP-based rate limiting data) are retained for up to 90 days and then
              automatically purged.
            </p>
            <p>
              The access log of our web server contains each request to genready.ai: the time, the
              IP address, the address of the page or file, and the name of the browser or program.
              We delete each entry after 30 days at the latest.
            </p>

            <h2>8. Your rights</h2>
            <p>Under the GDPR, you have the right to:</p>
            <ul>
              <li>
                <strong>Access</strong> - request a copy of the personal data we hold about you
              </li>
              <li>
                <strong>Rectification</strong> - ask us to correct inaccurate data
              </li>
              <li>
                <strong>Erasure</strong> ("right to be forgotten") - ask us to delete your data
              </li>
              <li>
                <strong>Portability</strong> - receive your data in a structured, machine-readable
                format
              </li>
              <li>
                <strong>Restriction</strong> - ask us to limit how we process your data
              </li>
              <li>
                <strong>Objection</strong> - object to processing based on legitimate interest
              </li>
              <li>
                <strong>Withdraw consent</strong> - where processing is based on consent, you can
                withdraw it at any time
              </li>
            </ul>
            <p>
              To exercise any of these rights, email us at{' '}
              <a href="mailto:support@genready.ai">support@genready.ai</a>. We will respond within
              30 days.
            </p>
            <p>
              You also have the right to lodge a complaint with a supervisory authority. In
              Bulgaria, this is the <strong>Commission for Personal Data Protection</strong> (CPDP)
              at{' '}
              <a href="https://www.cpdp.bg" target="_blank" rel="noopener noreferrer">
                cpdp.bg
              </a>
              .
            </p>

            <h2>9. Cookies and local storage</h2>
            <p>
              GenReady sets the cookies below. All of them are <strong>strictly necessary</strong>{' '}
              for the site to work securely, so they don't require your consent:
            </p>
            <ul>
              <li>
                <code>sessionId</code> - a random identifier set on your first visit. We use it to
                protect against cross-site request forgery (CSRF) by checking that requests sent to
                GenReady come from your browser and not from another site. It expires after 7 days.
              </li>
              <li>
                <code>x-csrf-token</code> - a security token that works with <code>sessionId</code>{' '}
                for the same CSRF protection. It's set the first time your browser sends something
                to GenReady, such as starting an analysis, logging in or opening a report, and is
                deleted when you close your browser.
              </li>
              <li>
                <code>auth-token</code> - keeps you logged in. It's set when you log in and removed
                when you log out, or after 7 days.
              </li>
              <li>
                Cookies for a sign-in at Google, or when you connect Google Search Console or
                Cloudflare: a security token that shows that the answer belongs to your request, and
                the page to go back to. For a sign-in at Google we also keep your choice about
                marketing emails, and the random identifier of your browser, so the reports you ran
                before the sign-in join your account. They expire after 10 minutes at the latest.
              </li>
            </ul>
            <p>
              One more cookie, <code>gr_internal</code>, marks the browsers of our own team, so we
              do not count our own visits. It is set only when someone opens the page made for it,
              together with an entry in local storage that turns Umami off. It expires after 1 year.
            </p>
            <p>
              We also keep a small amount of data in your browser's local storage, only to make
              features you use work: a random identifier that lets you return to a report you ran
              without an account, and an API key you choose to enter in the API playground. Neither
              is used for analytics or advertising.
            </p>
            <p>
              We do <strong>not</strong> use tracking cookies, advertising cookies, or any
              third-party cookies. None of our analytics (sections 2.4 and 2.5) store or read
              anything on your device, which is why we do not show a cookie consent banner.
            </p>

            <h2>10. Age requirement</h2>
            <p>
              GenReady is not intended for use by anyone under the age of <strong>16</strong>. We do
              not knowingly collect personal data from children. If you believe a child under 16 has
              provided us with personal data, please contact us and we will promptly delete it.
            </p>

            <h2>11. Security</h2>
            <p>
              We implement appropriate technical and organizational measures to protect your data,
              including encrypted connections (HTTPS/TLS), hashed passwords, rate limiting, and
              automated attack detection. However, no method of electronic transmission or storage
              is 100% secure.
            </p>

            <h2>12. Changes to this policy</h2>
            <p>
              We may update this Privacy Policy from time to time. If we make significant changes,
              we will notify you by posting a notice on the site or sending you an email. The "Last
              updated" date at the top reflects the latest revision.
            </p>

            <h2>13. Contact</h2>
            <p>
              If you have any questions about this Privacy Policy or how we handle your data,
              contact us:
            </p>
            <ul>
              <li>
                <strong>Email:</strong> <a href="mailto:support@genready.ai">support@genready.ai</a>
              </li>
              <li>
                <strong>Support page:</strong> <a href="/support">genready.ai/support</a>
              </li>
              <li>
                <strong>Company:</strong> Super Easy EOOD (Супер изи ЕООД), EIK 207122172, str.
                Iskurska 14, s. Negovan, Sofia, Bulgaria
              </li>
            </ul>
          </div>
        </div>
      </TextPageMain>

      <Footer />
    </div>
  );
}
