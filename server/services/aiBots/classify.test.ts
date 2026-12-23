import { describe, it, expect } from 'vitest';
import { classify, type CfRow } from './classify';
import type { IpLists } from './ipLists';

const row = (o: Partial<CfRow>): CfRow => ({
  path: '/',
  userAgent: 'GPTBot/1.2',
  clientIp: '192.0.2.10',
  botCategory: '',
  status: 200,
  originStatus: 200,
  contentType: 'html',
  securitySource: 'unknown',
  count: 3,
  sampleInterval: 1,
  ...o,
});

const lists: IpLists = {
  has: (list, ip) => (list === 'gptbot' || list === 'perplexitybot') && ip === '192.0.2.10',
};

describe('classify', () => {
  it('an IP on the list confirms a bot that Cloudflare does not label', () => {
    expect(classify(row({ userAgent: 'PerplexityBot/1.0' }), lists)).toMatchObject({
      kind: 'confirmed',
      bot: 'PerplexityBot',
      outcome: 'read',
      count: 3,
    });
  });

  it('a Cloudflare category confirms a bot without a published list', () => {
    expect(
      classify(
        row({ userAgent: 'Amazonbot/0.1', clientIp: '198.51.100.1', botCategory: 'AI Crawler' }),
        lists,
      ),
    ).toMatchObject({ kind: 'confirmed', bot: 'Amazonbot' });
  });

  it('a bot without a published list and without a category is unconfirmed', () => {
    expect(classify(row({ userAgent: 'Amazonbot/0.1', clientIp: '198.51.100.1' }), lists)).toEqual({
      kind: 'unconfirmed',
      bot: 'Amazonbot',
      count: 3,
    });
  });

  it('a bot name from another IP is unconfirmed, whatever the path', () => {
    expect(
      classify(
        row({
          userAgent: 'Perplexity-User/1.0',
          clientIp: '198.51.100.1',
          path: '/wp-login.php',
          status: 404,
        }),
        lists,
      ),
    ).toEqual({ kind: 'unconfirmed', bot: 'Perplexity-User', count: 3 });
  });

  it('a bot on the list of another bot is unconfirmed', () => {
    expect(classify(row({ userAgent: 'CCBot/2.0' }), lists)).toMatchObject({ kind: 'unconfirmed' });
  });

  it('a confirmed visit holds the status and the path', () => {
    expect(classify(row({ path: '/pricing', status: 404, originStatus: 404 }), lists)).toEqual({
      kind: 'confirmed',
      bot: 'GPTBot',
      outcome: 'not_found',
      status: 404,
      path: '/pricing',
      refusedBy: null,
      count: 3,
    });
  });

  it('a refusal by a Cloudflare rule and one by the server differ', () => {
    expect(
      classify(row({ status: 403, originStatus: 0, securitySource: 'firewallCustom' }), lists),
    ).toMatchObject({ outcome: 'refused', refusedBy: 'cloudflare' });
    expect(classify(row({ status: 403, originStatus: 403 }), lists)).toMatchObject({
      outcome: 'refused',
      refusedBy: 'server',
    });
  });

  it('a refusal is by Cloudflare only when the origin sent nothing and the rule is known', () => {
    const refusedBy = (originStatus: number, securitySource: string) =>
      classify(row({ status: 403, originStatus, securitySource }), lists);
    expect(refusedBy(0, 'firewallCustom')).toMatchObject({ refusedBy: 'cloudflare' });
    expect(refusedBy(403, 'unknown')).toMatchObject({ refusedBy: 'server' });
    expect(refusedBy(0, 'unknown')).toMatchObject({ refusedBy: 'server' });
    expect(refusedBy(0, '')).toMatchObject({ refusedBy: 'server' });
    expect(refusedBy(500, 'unknown')).toMatchObject({ refusedBy: 'server' });
  });

  it('a file or a person gives null', () => {
    expect(classify(row({ contentType: 'css', path: '/a.css' }), lists)).toBeNull();
    expect(classify(row({ userAgent: 'Chrome/140' }), lists)).toBeNull();
  });

  it('an unconfirmed row with no outcome gives null', () => {
    expect(
      classify(row({ clientIp: '198.51.100.1', contentType: 'css', path: '/a.css' }), lists),
    ).toBeNull();
  });
});
