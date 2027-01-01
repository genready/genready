# Add keys for more features

You need none of these keys. A scan without a key gives you a real report. Each key adds one feature.

Every key works the same way:

**1. Write the lines into a file named `.env`.** The file is in the `genready` folder, next to `docker-compose.yml`. If it does not exist, make it. Write one name on each line. This is an example:

```bash
GEMINI_API_KEY=your-key
```

If a value has a space, `#`, `$` or `<`, put it in single quotes: `MAIL_FROM='GenReady <no-reply@example.com>'`.

**2. Start GenReady again.** Your account and reports stay.

```bash
docker compose up -d --wait --wait-timeout 300
```

**3. Check the key.**

```bash
docker compose exec app node dist/cli.js doctor
```

In the part "Optional services", each service has one of these words:

| Word          | Meaning                                                        |
| ------------- | -------------------------------------------------------------- |
| `OK`          | The service accepts your key.                                  |
| `missing`     | The key is not set. The next line names what to add.           |
| `wrong`       | The key does not work. The next line says why.                 |
| `not checked` | GenReady could not ask the service. The key can still be good. |

The output never shows a key. Keep the file `.env` private, because the keys are in it.

Do you run GenReady from a clone of the source code, without Docker? Then `.env` counts only when it has the line `SELF_HOSTED=1`, and the check is `npm run doctor`.

**More than one AI key:** Gemini, Groq, OpenAI and Anthropic all write the same AI text, so one is enough. With more than one, GenReady uses the first one of this list: Groq, OpenAI, Anthropic, Gemini. To choose another one, click "Account" in the menu, then "Admin", then "AI settings", and change "AI Provider".

## Gemini

**Free plan.** Adds a description of each page, written by AI, and better page types.

With this key, GenReady sends text from the pages you scan to Google. On the free tier, Google may use that text to improve its products. Do not use a free key for pages with private content. If other people in the EU, the EEA, Switzerland or the United Kingdom use your copy, [Google's terms](https://aistudio.google.com/docs/terms) ask for a paid key.

1. Open [Google AI Studio](https://aistudio.google.com/apikey) and sign in with a Google account.
2. Click "Create API key" and copy the key.
3. Write this line into `.env`:

   ```bash
   GEMINI_API_KEY=your-key
   ```

4. Start GenReady again and scan a page.

You see the description in the report, in the part "How AI understands your page". Old reports do not change.

A new key can need a minute before it works. GenReady uses the model `gemini-3.5-flash-lite`. For another model, add `GEMINI_MODEL` with its name. A Gemini model that you saved in the Admin Panel ("AI settings", field "Model") wins over the default and over `GEMINI_MODEL`.

**How far a free key goes:** in our test in December 2026, Google allowed 15 requests per minute for this model. A page needs 2 or 3 requests, so that is 5 to 7 pages per minute. When you reach this limit, GenReady waits and tries again, and the scan takes longer. If the wait is too long, the report has no AI text.

Big models have a much smaller free limit. For `gemini-3.8-flash` we saw 20 requests per day. Google can change the limits. [Google AI Studio](https://aistudio.google.com/rate-limit) shows the ones of your account.

## Groq

**Free plan.** Adds the same AI text as Gemini.

Make a key at [Groq](https://console.groq.com/keys), then write this line into `.env`:

```bash
GROQ_API_KEY=your-key
```

## OpenAI

**Paid.** Adds the same AI text as Gemini.

Make a key at [OpenAI](https://platform.openai.com/api-keys). GenReady does not limit what you spend, so set a limit there too. Then write this line into `.env`:

```bash
OPENAI_API_KEY=your-key
```

## Anthropic

**Paid.** Adds the same AI text as Gemini.

Make a key in the [Claude Console](https://platform.claude.com/keys/api-keys). GenReady does not limit what you spend, so set a limit there too. Then write this line into `.env`:

```bash
ANTHROPIC_API_KEY=your-key
```

## OpenRouter

**Paid.** Adds the check if a page stays on its topic. It also writes the AI texts of [AI visibility](#ai-visibility) and chooses the posts of [Listen](#listen).

Make a key at [OpenRouter](https://openrouter.ai/settings/keys). GenReady does not limit what you spend, so set a limit there too. Then write this line into `.env`:

```bash
OPENROUTER_API_KEY=your-key
```

This key does not replace a Gemini, Groq, OpenAI or Anthropic key. The description of a page needs one of those.

## Google sign-in

**Free.** Adds the button "Sign in with Google".

You make an "OAuth client" at Google. It tells Google that your copy of GenReady may ask people to sign in.

1. Open [Clients in the Google Cloud console](https://console.cloud.google.com/auth/clients). Choose a project, or make a new one.
2. If you see "Google Auth platform not configured yet", click "Get Started". Enter a name for the app and your email address. For the audience, choose who may sign in:
   - "Personal": only the Google account that makes the project. You cannot change this later.
   - "External": other people too. While the app is in the status "Testing", add each person under "Audience", "Test users".
3. Go back to "Clients", click "Create client" and choose "Web application".
4. Under "Authorized redirect URIs", add this address:

   ```text
   http://localhost:3030/auth/google/callback
   ```

   If you use another port or your own domain, change the part before `/auth`. It must be the same as the address in your browser. Google accepts `http://` only for `localhost`, and it does not accept an IP address.

5. Create the client. Copy the client ID and the client secret now, because Google shows the secret only once.
6. Write both into `.env`:

   ```bash
   GOOGLE_CLIENT_ID=your-client-id
   GOOGLE_CLIENT_SECRET=your-client-secret
   ```

7. Start GenReady again.

You see "Sign in with Google" on the sign-in page. A change at Google can need 5 minutes to a few hours before it works.

If you made the admin account with a password, keep using the password. The Google button does not open that account, and you see "Sign in with your password." It also does not let new people in while sign-up is closed.

## Search Console

**Free.** Adds the clicks and impressions of your sites in Google Search.

It uses the same Google client as [Google sign-in](#google-sign-in). If you do not have one, do steps 1 to 6 of that part first. Then:

1. Open the [Google Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com) in the same project and click "Enable".
2. Open your client under [Clients](https://console.cloud.google.com/auth/clients). Under "Authorized redirect URIs", add a second address and save it:

   ```text
   http://localhost:3030/api/search-console/callback
   ```

3. Write these three lines into `.env`. The first two can already be there:

   ```bash
   GOOGLE_CLIENT_ID=your-client-id
   GOOGLE_CLIENT_SECRET=your-client-secret
   SEARCH_CONSOLE_ENABLED=1
   ```

4. Start GenReady again.
5. Open http://localhost:3030/dashboard/domains and click "Connect Google Search Console". On the Google screen, tick the box for Search Console data.

You see "Connected." and the number of sites that GenReady linked. A site gets its numbers when it is in your GenReady and in your Search Console account.

If the connection ends after 7 days, your Google app has the audience "External" and the status "Testing". Google ends such a connection after 7 days. Two ways to fix it:

- Under "Audience", click "Publish app". Google can then show a warning that it did not verify the app. This is your own app, so you can continue.
- Make a new project with the audience "Personal". It has no 7-day limit and no warning, but only your own Google account can use it.

## AI visibility

**Free plan with a monthly limit, then paid.** Checks if ChatGPT, Gemini and Google AI name your site. The answers come from a service named cloro.

Make a key in the [cloro dashboard](https://dashboard.cloro.com), then write these lines into `.env`:

```bash
CLORO_API_KEY=your-key
AI_TRACKING_ENABLED=1
```

Start GenReady again and open the page of a site. In the part "AI visibility", click "Set up tracking". GenReady then asks your prompts 3 times a week.

Without an [OpenRouter](#openrouter) key, click "Add prompts by hand" and write your own prompts. GenReady then does not suggest prompts, make content plans or show the AI snapshot.

The [free plan](https://cloro.com/pricing) has 3,000 credits in a month. That is enough for about 12 prompts on one site. With 20 prompts it ends after about 19 days.

**Set your own limit.** GenReady counts what the checks cost and stops at 100 USD in a month. For a lower limit, add this line. With the free plan, use `1.2`:

```bash
CLORO_MONTHLY_CAP_USD=1.2
```

At 85% of the limit, no new site can start. At 100%, all checks stop until the next month. GenReady calculates with a price for 1,000 credits, which can be different from yours. Set your own price with `CLORO_USD_PER_1K_CREDITS`, and the first day of your month at cloro with `CLORO_BILLING_DAY`.

## Listen

**Paid.** Adds posts from Reddit as ideas for content. The posts come from a service named Bright Data.

Listen also needs [AI visibility](#ai-visibility) for the site and an [OpenRouter](#openrouter) key. Bright Data has a free plan with a monthly limit, but OpenRouter is paid. OpenRouter chooses the posts. If it refuses your key, you see no posts but still pay Bright Data, so check the key with `doctor`.

1. Make an account at [Bright Data](https://brightdata.com), make an API key, and make a zone of the type "SERP API".
2. Write these lines into `.env`:

   ```bash
   CLORO_API_KEY=your-cloro-key
   AI_TRACKING_ENABLED=1
   OPENROUTER_API_KEY=your-openrouter-key
   BRIGHTDATA_API_KEY=your-key
   BRIGHTDATA_SERP_ZONE=the-name-of-your-zone
   LISTEN_ENABLED=1
   ```

3. Start GenReady again.

GenReady looks for posts one time each week. They come into the list of ideas in the part "AI visibility" of your site. To add posts from X, also write `LISTEN_X_ENABLED=1`.

**Set your own limit.** Listen stops when it reaches 50 USD in a month. For a lower limit, add this line:

```bash
BRIGHTDATA_MONTHLY_CAP_USD=5
```

GenReady calculates with a price for 1,000 records and for 1,000 searches. Set your own prices with `BRIGHTDATA_USD_PER_1K_RECORDS` and `BRIGHTDATA_USD_PER_1K_SERP`, and the first day of your month with `BRIGHTDATA_BILLING_DAY`.

## AI bot visits

**Free.** Shows which AI bots visit your sites, for sites that use the Cloudflare proxy.

1. Open the [Cloudflare dashboard](https://dash.cloudflare.com). Go to "Manage Account", then "OAuth clients", and click "Create client".
2. Add this redirect URL. Change the first part if you use another port or your own domain:

   ```text
   http://localhost:3030/api/cloudflare/callback
   ```

3. Choose the scopes `analytics.read`, `zone.read` and `offline_access`. The client can stay private if your sites are in the same Cloudflare account.
4. Copy the client ID and the client secret. Cloudflare shows the secret only once.
5. Write these lines into `.env`:

   ```bash
   CLOUDFLARE_OAUTH_CLIENT_ID=your-client-id
   CLOUDFLARE_OAUTH_CLIENT_SECRET=your-client-secret
   CLOUDFLARE_ANALYTICS_ENABLED=1
   ```

6. Start GenReady again.
7. Open http://localhost:3030/dashboard/domains and click "Connect Cloudflare".

GenReady reads the visits every night. It cannot change anything in Cloudflare. To find out if a bot is real, it also downloads the public lists of IP addresses from the companies that run the bots.

## Email

**Free plan.** Sends an email for a new password and for a score that went down. The emails go out through a service named Resend.

1. Make a key at [Resend](https://resend.com/api-keys).
2. Add the domain of your sender address at Resend and follow the steps there. Without this, Resend does not send your emails.
3. Write these lines into `.env`:

   ```bash
   RESEND_API_KEY=your-key
   MAIL_FROM=no-reply@example.com
   ```

4. Start GenReady again.

To test it, sign out and use "Forgot password?" on the sign-in page. `doctor` checks only the key, not the sender address.

Warnings about costs, the size of the database and new errors go to `MAIL_FROM`, at most 10 errors a day. To get them at another address, add `ALERT_EMAIL`.

## Screenshots

**Free plan.** Adds a picture of the page to each report. The pictures come from a service named site-shot.

Make a key at [site-shot](https://www.site-shot.com), then write this line into `.env`:

```bash
SITESHOT_API_KEY=your-key
```

## CAPTCHA

**Free.** Protects the sign-in and sign-up forms against bots. You need it only when your copy is open to the internet.

1. Open [Turnstile in the Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/turnstile) and click "Add widget".
2. Add the host name of your copy, for example `genready.example.com`, and click "Create".
3. Write both values into `.env`:

   ```bash
   VITE_TURNSTILE_SITE_KEY=your-site-key
   TURNSTILE_SECRET_KEY=your-secret-key
   ```

4. Start GenReady again.

You see the Turnstile check on the sign-in page. The CAPTCHA is on only when both values are set.
