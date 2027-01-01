import { describe, expect, it } from 'vitest';
import { APP_ROUTE_PATTERNS } from './appRoutes';
import { recordedAddress } from './pageAddress';

const HOST = 'genready.ai';
const SECRET = 'Zk3-_aB9xyz';
const QUERY = `token=${SECRET}&set=1&code=${SECRET}&state=${SECRET}&t=${SECRET}&returnTo=%2Finvite%2F${SECRET}`;

/** The address of a page, with a secret in each place that can hold one. */
const addressOf = (route: string) =>
  `https://${HOST}${route.replace(/:\w+/g, SECRET)}?${QUERY}&utm_source=mail#${SECRET}`;

describe('the recorded address of a page', () => {
  // appRoutes.test.ts keeps the list equal to the router of the client, so a
  // new page is in this test. If its parameter is the name of a public page,
  // add the page here. If not, it needs nothing.
  it('has a value from the path only where that value is the name of a public page', () => {
    const withValue = APP_ROUTE_PATTERNS.filter((route) =>
      recordedAddress(addressOf(route), HOST).includes(SECRET),
    );
    expect(withValue).toEqual([
      '/admin/:section',
      '/profile/:section',
      '/blog/:slug',
      '/help/:slug',
    ]);
  });

  it.each(APP_ROUTE_PATTERNS)('of %s keeps the campaign and nothing else of the query', (route) => {
    const { pathname, search, hash } = new URL(recordedAddress(addressOf(route), HOST));
    expect([search, hash]).toEqual(['?utm_source=mail', '']);
    // A part of a site is one of a fixed list of names. Anything else is no page.
    const expected = route.endsWith('/:part') ? '/:unknown' : route;
    if (!/:slug|:section/.test(route)) expect(pathname).toBe(expected);
  });

  it.each([
    ['/reset-password?token=SECRET', '/reset-password'],
    ['/reset-password?token=SECRET&set=1', '/reset-password'],
    ['/invite/SECRET', '/invite/:token'],
    ['/Invite/SECRET/', '/invite/:token'],
    ['/auth/login?returnTo=/invite/SECRET', '/auth/login'],
    ['/auth/login?returnTo=%2Foauth%2Fauthorize%3Fstate%3DSECRET', '/auth/login'],
    ['/report/SECRET#SECRET', '/report/:jobId'],
    ['/dashboard/report/SECRET', '/dashboard/report/:jobId'],
    ['/dashboard/domains/SECRET/issues?x=SECRET', '/dashboard/domains/:id/issues'],
    // No page of the router: it is not known what these hold.
    ['/invite/SECRET/more', '/:unknown'],
    ['/oauth/authorize?state=SECRET', '/:unknown'],
    ['/api/email/regression-alerts/unsubscribe?u=1&t=SECRET', '/:unknown'],
    [
      '/blog/a-post?utm_source=x&utm_medium=y&token=SECRET',
      '/blog/a-post?utm_source=x&utm_medium=y',
    ],
    ['/?ref=producthunt', '/?utm_source=producthunt&utm_medium=referral'],
    ['/', '/'],
  ])('%s is %s', (address, recorded) => {
    const found = recordedAddress(`https://${HOST}${address.replaceAll('SECRET', SECRET)}`, HOST);
    expect(found).toBe(`https://${HOST}${recorded}`);
  });

  it.each([
    ['https://www.google.com/', 'https://www.google.com/'],
    ['https://news.example/a/b?session=1#c', 'https://news.example/a/b'],
    ['https://user:pw@news.example/', 'https://news.example/'],
    ['android-app://com.google.android.gm/', 'android-app://com.google.android.gm/'],
    ['', ''],
    ['no address', ''],
  ])('of another site: "%s" is "%s"', (address, recorded) => {
    expect(recordedAddress(address, HOST)).toBe(recorded);
  });
});
