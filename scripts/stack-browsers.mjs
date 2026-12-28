/**
 * Opens the sign-in page of a self-hosted copy in Chromium, Firefox and WebKit,
 * at localhost and at 127.0.0.1, and signs in. scripts/stack-test.mjs runs it.
 * By hand, against a copy that already has an account:
 *   npx playwright install --with-deps chromium firefox webkit
 *   EMAIL=... PASSWORD=... node scripts/stack-browsers.mjs 3030
 */
const HOSTS = ['localhost', '127.0.0.1'];
const OURS = /(^|\.)(genready\.ai|hdrobots\.com)$/;

/** Throws at the first thing that does not work. */
async function signIn(browser, base, { email, password }) {
  const context = await browser.newContext({ baseURL: base });
  const asked = [];
  // For the message of a failure.
  const seen = [];
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.on('request', (request) => {
      if (OURS.test(new URL(request.url()).hostname)) asked.push(request.url());
      if (request.isNavigationRequest()) seen.push(`opens ${request.url()}`);
    });
    page.on('requestfailed', (request) => {
      seen.push(`failed: ${request.url()} ${request.failure()?.errorText}`);
    });
    page.on('pageerror', (err) => seen.push(`error: ${err.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') seen.push(`console: ${message.text()}`);
    });
    await page.goto('/auth/login');
    await page.getByLabel('Email or username').fill(email);
    await page.getByLabel('Password').fill(password);
    const width = await page
      .getByTestId('img-auth-logo')
      .evaluate((img) => img.decode().then(() => img.naturalWidth));
    if (!width) throw new Error('the picture of the page is empty');
    await page.getByTestId('button-login').click();
    await page.waitForURL(/\/dashboard(\/|$)/);
    // Without the cookie, a new load leads back to the sign-in. At once, while the
    // app still loads: the app must not get in the way of a fast person.
    await page.reload();
    await page.getByRole('heading', { level: 1, name: /^(Page scans|Sites)$/ }).waitFor();
    const names = (await context.cookies()).map(({ name }) => name);
    if (!names.includes('auth-token')) throw new Error(`the cookies are only: ${names}`);
    if (asked.length) throw new Error(`the page asked for ${asked}`);
  } catch (err) {
    const last = seen.slice(-12).map((line) => line.slice(0, 300));
    throw new Error([err.message.trim(), ...last].join('\n'), { cause: err });
  } finally {
    await context.close();
  }
}

/** One result for each browser and address. `problem` is empty when it works. */
export async function checkBrowsers(port, account) {
  const engines = await import('@playwright/test');
  const results = [];
  for (const name of ['chromium', 'firefox', 'webkit']) {
    let browser;
    for (const host of HOSTS) {
      let problem = '';
      try {
        browser ??= await engines[name].launch();
        await signIn(browser, `http://${host}:${port}`, account);
      } catch (err) {
        problem = err.message;
      }
      results.push({ browser: name, host, problem });
    }
    await browser?.close();
  }
  return results;
}

if (import.meta.main) {
  const { EMAIL: email, PASSWORD: password } = process.env;
  if (!email || !password) throw new Error('Set EMAIL and PASSWORD to an account of the copy.');
  for (const { browser, host, problem } of await checkBrowsers(process.argv[2] ?? 3030, {
    email,
    password,
  })) {
    console.log(`${problem ? 'FAIL' : 'ok  '} ${browser} at ${host} ${problem}`);
    if (problem) process.exitCode = 1;
  }
}
