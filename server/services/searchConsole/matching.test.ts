import { describe, it, expect } from 'vitest';
import {
  PERMISSION_RANK,
  chooseLinks,
  hostPageFilter,
  pageUrlFilter,
  normalizePropertyHost,
  provesOwnership,
} from './matching';

const prop = (id: string, siteUrl: string, permissionLevel = 'siteOwner') => ({
  id,
  siteUrl,
  permissionLevel,
});
const dom = (id: string, hostname: string) => ({ id, hostname });

describe('PERMISSION_RANK', () => {
  it('orders the four Google permission levels', () => {
    expect(PERMISSION_RANK).toEqual({
      siteOwner: 3,
      siteFullUser: 2,
      siteRestrictedUser: 1,
      siteUnverifiedUser: 0,
    });
  });
});

describe('normalizePropertyHost', () => {
  it('lowercases a domain property and strips the trailing dot', () => {
    expect(normalizePropertyHost('sc-domain:Example.COM.')).toEqual({
      host: 'example.com',
      kind: 'domain',
    });
  });

  it('converts a Unicode domain property to its ASCII (punycode) form', () => {
    expect(normalizePropertyHost('sc-domain:Bücher.de')).toEqual({
      host: 'xn--bcher-kva.de',
      kind: 'domain',
    });
  });

  it('rejects a domain property that is not a valid hostname', () => {
    expect(normalizePropertyHost('sc-domain:exa mple.com')).toBeNull();
  });

  it('links and proves a Unicode domain property for the punycode hostname GenReady stores', () => {
    const property = { id: 'p1', siteUrl: 'sc-domain:bücher.de', permissionLevel: 'siteOwner' };
    const stored = new URL('https://bücher.de/').hostname; // xn--bcher-kva.de
    expect(chooseLinks([{ id: 'd1', hostname: stored }], [property])).toEqual([
      { domainId: 'd1', propertyId: 'p1', filtered: false },
    ]);
    expect(provesOwnership(stored, property)).toBe(true);
  });

  it('strips www and the scheme from a URL-prefix property', () => {
    expect(normalizePropertyHost('https://www.example.com/')).toEqual({
      host: 'example.com',
      kind: 'prefix',
    });
    expect(normalizePropertyHost('http://example.com/')).toEqual({
      host: 'example.com',
      kind: 'prefix',
    });
  });

  it('returns null for a prefix with a path', () => {
    expect(normalizePropertyHost('https://example.com/blog/')).toBeNull();
  });

  it('returns null for input that is not a property', () => {
    expect(normalizePropertyHost('')).toBeNull();
    expect(normalizePropertyHost('sc-domain:')).toBeNull();
    expect(normalizePropertyHost('not a url')).toBeNull();
    expect(normalizePropertyHost('ftp://example.com/')).toBeNull();
  });

  it('keeps the www label of a domain property', () => {
    expect(normalizePropertyHost('sc-domain:www.example.com')).toEqual({
      host: 'www.example.com',
      kind: 'domain',
    });
  });
});

describe('chooseLinks', () => {
  it('links an IDN (punycode) domain', () => {
    expect(
      chooseLinks(
        [dom('d1', 'xn--bcher-kva.example')],
        [prop('p1', 'https://xn--bcher-kva.example/')],
      ),
    ).toEqual([{ domainId: 'd1', propertyId: 'p1', filtered: false }]);
  });

  it('prefers siteOwner over siteFullUser for the same host', () => {
    const links = chooseLinks(
      [dom('d1', 'example.com')],
      [
        prop('p1', 'https://example.com/', 'siteFullUser'),
        prop('p2', 'https://www.example.com/', 'siteOwner'),
      ],
    );
    expect(links).toEqual([{ domainId: 'd1', propertyId: 'p2', filtered: false }]);
  });

  it('prefers an exact URL-prefix match over sc-domain, even with lower permission', () => {
    const links = chooseLinks(
      [dom('d1', 'example.com')],
      [
        prop('p1', 'sc-domain:example.com', 'siteOwner'),
        prop('p2', 'https://example.com/', 'siteFullUser'),
      ],
    );
    expect(links).toEqual([{ domainId: 'd1', propertyId: 'p2', filtered: false }]);
  });

  it('links sc-domain to the apex and a subdomain, both filtered', () => {
    const links = chooseLinks(
      [dom('d1', 'example.com'), dom('d2', 'blog.example.com')],
      [prop('p1', 'sc-domain:example.com')],
    );
    expect(links).toEqual([
      { domainId: 'd1', propertyId: 'p1', filtered: true },
      { domainId: 'd2', propertyId: 'p1', filtered: true },
    ]);
  });

  it('does not filter an sc-domain link when nothing else shares the host', () => {
    expect(chooseLinks([dom('d1', 'example.com')], [prop('p1', 'sc-domain:example.com')])).toEqual([
      { domainId: 'd1', propertyId: 'p1', filtered: false },
    ]);
  });

  it('filters the apex when a subdomain of it is monitored too', () => {
    const links = chooseLinks(
      [dom('d1', 'example.com'), dom('d2', 'shop.example.com')],
      [prop('p1', 'sc-domain:example.com'), prop('p2', 'https://shop.example.com/')],
    );
    expect(links).toEqual([
      { domainId: 'd1', propertyId: 'p1', filtered: true },
      { domainId: 'd2', propertyId: 'p2', filtered: false },
    ]);
  });

  it('does not match a domain property by string suffix', () => {
    expect(
      chooseLinks([dom('d1', 'badexample.com')], [prop('p1', 'sc-domain:example.com')]),
    ).toEqual([]);
  });

  it('links one domain to exactly one property among URL-prefix variants', () => {
    const links = chooseLinks(
      [dom('d1', 'example.com')],
      [
        prop('p1', 'http://example.com/'),
        prop('p2', 'https://example.com/'),
        prop('p3', 'https://www.example.com/'),
      ],
    );
    expect(links).toHaveLength(1);
  });

  it('breaks an equal-permission tie by https, then no-www, then siteUrl order', () => {
    const variants = [
      prop('http', 'http://example.com/'),
      prop('httpWww', 'http://www.example.com/'),
      prop('httpsWww', 'https://www.example.com/'),
      prop('https', 'https://example.com/'),
    ];
    const pick = (props: typeof variants) =>
      chooseLinks([dom('d1', 'example.com')], props)[0].propertyId;
    expect(pick(variants)).toBe('https');
    expect(pick([...variants].reverse())).toBe('https');
    expect(pick(variants.filter((p) => p.id !== 'https'))).toBe('httpsWww');
    expect(pick(variants.filter((p) => p.id === 'http' || p.id === 'httpWww'))).toBe('http');
    // Same scheme and www: siteUrl string order decides (differs by letter case only).
    expect(pick([prop('b', 'https://Example.com/'), prop('a', 'https://example.com/')])).toBe('b');
  });

  it('prefers a higher permission among prefix variants before the tie-breaks', () => {
    const links = chooseLinks(
      [dom('d1', 'example.com')],
      [
        prop('https', 'https://example.com/', 'siteFullUser'),
        prop('http', 'http://www.example.com/', 'siteOwner'),
      ],
    );
    expect(links[0].propertyId).toBe('http');
  });

  it('links a siteUrl once when two connections list it, keeping the higher permission', () => {
    const links = chooseLinks(
      [dom('d1', 'example.com')],
      [
        prop('p1', 'sc-domain:example.com', 'siteFullUser'),
        prop('p2', 'sc-domain:example.com', 'siteOwner'),
      ],
    );
    expect(links).toEqual([{ domainId: 'd1', propertyId: 'p2', filtered: false }]);
  });

  it('prefers the higher permission between two sc-domain properties', () => {
    const links = chooseLinks(
      [dom('d1', 'blog.example.com')],
      [
        prop('p1', 'sc-domain:example.com', 'siteFullUser'),
        prop('p2', 'sc-domain:blog.example.com', 'siteOwner'),
      ],
    );
    expect(links).toEqual([{ domainId: 'd1', propertyId: 'p2', filtered: false }]);
  });

  it('does not link a siteUnverifiedUser-only property', () => {
    expect(
      chooseLinks(
        [dom('d1', 'example.com')],
        [prop('p1', 'https://example.com/', 'siteUnverifiedUser')],
      ),
    ).toEqual([]);
  });

  it('links the sc-domain when the prefix property is unverified', () => {
    const links = chooseLinks(
      [dom('d1', 'example.com')],
      [
        prop('p1', 'https://example.com/', 'siteUnverifiedUser'),
        prop('p2', 'sc-domain:example.com', 'siteFullUser'),
      ],
    );
    expect(links).toEqual([{ domainId: 'd1', propertyId: 'p2', filtered: false }]);
  });

  it('skips properties that match no domain and domains that match no property', () => {
    expect(
      chooseLinks(
        [dom('d1', 'example.com')],
        [prop('p1', 'https://other.com/'), prop('p2', 'https://example.com/blog/')],
      ),
    ).toEqual([]);
  });

  it('does not mutate its inputs', () => {
    const domains = Object.freeze([Object.freeze(dom('d1', 'example.com'))]);
    const properties = Object.freeze([
      Object.freeze(prop('p1', 'https://example.com/')),
      Object.freeze(prop('p2', 'sc-domain:example.com')),
    ]);
    expect(() => chooseLinks(domains as never, properties as never)).not.toThrow();
  });
});

describe('provesOwnership', () => {
  it('lets siteOwner on a domain property prove a subdomain', () => {
    expect(provesOwnership('blog.example.com', prop('p', 'sc-domain:example.com'))).toBe(true);
    expect(provesOwnership('example.com', prop('p', 'sc-domain:example.com'))).toBe(true);
  });

  it('proves nothing for siteFullUser', () => {
    expect(provesOwnership('example.com', prop('p', 'sc-domain:example.com', 'siteFullUser'))).toBe(
      false,
    );
  });

  it('lets siteOwner on a www prefix property prove the bare host', () => {
    expect(provesOwnership('example.com', prop('p', 'https://www.example.com/'))).toBe(true);
  });

  it('proves nothing for another domain', () => {
    expect(provesOwnership('example.com', prop('p', 'sc-domain:other.com'))).toBe(false);
  });

  it('is label-safe: example.com does not cover badexample.com', () => {
    expect(provesOwnership('badexample.com', prop('p', 'sc-domain:example.com'))).toBe(false);
  });

  it('does not let a prefix property prove a subdomain', () => {
    expect(provesOwnership('blog.example.com', prop('p', 'https://example.com/'))).toBe(false);
  });

  it('proves nothing for a prefix property with a path', () => {
    expect(provesOwnership('example.com', prop('p', 'https://example.com/blog/'))).toBe(false);
  });
});

describe('hostPageFilter', () => {
  it('escapes the host into an anchored regex', () => {
    expect(hostPageFilter('a.b.com')).toBe('^https?://(www\\.)?a\\.b\\.com/');
  });
});

describe('pageUrlFilter', () => {
  const matches = (filter: string, url: string) => new RegExp(filter).test(url);

  it('matches http, https, www and a trailing slash of one page', () => {
    const f = pageUrlFilter('https://www.Example.com/blog/post/');
    for (const url of [
      'https://example.com/blog/post',
      'https://example.com/blog/post/',
      'http://example.com/blog/post',
      'https://www.example.com/blog/post/',
      'http://www.example.com/blog/post',
    ]) {
      expect(matches(f, url)).toBe(true);
    }
  });

  it('does not match other pages, other hosts or longer paths', () => {
    const f = pageUrlFilter('https://example.com/blog/post');
    for (const url of [
      'https://example.com/blog/post2',
      'https://example.com/blog/post/more',
      'https://example.com/blog',
      'https://sub.example.com/blog/post',
      'https://exampleXcom/blog/post',
      'https://example.com/blog/post?x=1',
    ]) {
      expect(matches(f, url)).toBe(false);
    }
  });

  it('turns the home page into the host with an optional slash', () => {
    const f = pageUrlFilter('https://example.com/');
    expect(f).toBe('^https?://(www\\.)?example\\.com/?$');
    expect(matches(f, 'https://example.com')).toBe(true);
    expect(matches(f, 'https://example.com/')).toBe(true);
    expect(matches(f, 'https://example.com/a')).toBe(false);
  });

  it('escapes regex characters in the path and keeps the query as is', () => {
    const f = pageUrlFilter('https://example.com/a+b(1)/c.html?q=1&r=2#top');
    expect(f).toContain('a\\+b\\(1\\)/c\\.html');
    expect(matches(f, 'https://example.com/a+b(1)/c.html?q=1&r=2')).toBe(true);
    expect(matches(f, 'https://example.com/aab(1)/c.html?q=1&r=2')).toBe(false);
    expect(matches(f, 'https://example.com/a+b(1)/c.html?q=1&r=3')).toBe(false);
    expect(matches(f, 'https://example.com/a+b(1)/cXhtml?q=1&r=2')).toBe(false);
  });

  it('matches a text that is not a URL whole', () => {
    expect(pageUrlFilter('not a url.')).toBe('^not a url\\.$');
  });
});

describe('chooseLinks tie-break between accounts', () => {
  it('picks the same property whatever the row order, on the lower property id', () => {
    const domains = [{ id: 'd1', hostname: 'example.com' }];
    const a = { id: 'p-aaa', siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' };
    const b = { id: 'p-bbb', siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' };
    expect(chooseLinks(domains, [a, b])[0].propertyId).toBe('p-aaa');
    expect(chooseLinks(domains, [b, a])[0].propertyId).toBe('p-aaa');
  });
});
