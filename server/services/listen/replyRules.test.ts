import { describe, expect, it } from 'vitest';
import { replyProblems, rulesUrlOf, REPLY_NORMS, finishThreadBrief } from './replyRules';

const brand = ['Acme'];

describe('replyProblems', () => {
  it('drops a point with a link and keeps the rest', () => {
    const r = replyProblems(
      ['Use X.', 'See https://acme.com/guide.', 'Do Y.', 'Do Z.'],
      brand,
      'acme.com',
    );
    expect(r.kept).toEqual(['Use X.', 'Do Y.', 'Do Z.']);
    expect(r.problems).toContain('url');
  });

  it('drops a bare host and the site host', () => {
    expect(
      replyProblems(['Read example.org today.', 'A.', 'B.', 'C.'], brand, 'acme.com').kept,
    ).toEqual(['A.', 'B.', 'C.']);
    const r = replyProblems(['Visit www.acme.io.', 'A.', 'B.', 'C.'], brand, 'acme.io');
    expect(r.kept).toEqual(['A.', 'B.', 'C.']);
    const s = replyProblems(
      ['We run on ACME.example here.', 'A.', 'B.', 'C.'],
      brand,
      'acme.example',
    );
    expect(s.problems).toContain('site_host');
    expect(s.kept).toEqual(['A.', 'B.', 'C.']);
  });

  it('does not take Node.js or an abbreviation for a host', () => {
    const r = replyProblems(['Node.js works, e.g. for APIs.', 'A.', 'B.'], brand, 'acme.com');
    expect(r.kept).toHaveLength(3);
    expect(r.problems).toEqual([]);
  });

  it('drops a blank point and a point of only spaces', () => {
    const r = replyProblems(['', '   ', 'A.', 'B.', 'C.'], brand, 'acme.com');
    expect(r.kept).toEqual(['A.', 'B.', 'C.']);
    expect(r.problems).toEqual(['blank']);
  });

  it('drops a point over 400 characters with the label too_long', () => {
    const r = replyProblems(['x'.repeat(401), 'y'.repeat(400), 'B.', 'C.'], brand, 'acme.com');
    expect(r.kept).toEqual(['y'.repeat(400), 'B.', 'C.']);
    expect(r.problems).toEqual(['too_long']);
  });

  it('drops an em dash, an en dash and hype words', () => {
    const r = replyProblems(
      [
        'A — B.',
        'A – B.',
        'It is the best way.',
        'An amazing tool.',
        'Sign up now.',
        'Try it today.',
        'A game changer.',
        'A must-have.',
        'Check out the docs.',
        'Ok one.',
        'Ok two.',
        'Ok three.',
      ],
      brand,
      'acme.com',
    );
    expect(r.kept).toEqual(['Ok one.', 'Ok two.', 'Ok three.']);
    expect(r.problems).toEqual(expect.arrayContaining(['em_dash', 'hype']));
  });

  it('keeps only the first point that names the brand', () => {
    const r = replyProblems(
      ['At Acme we saw 30% fewer tickets.', 'Acme does this too.', 'A.', 'B.'],
      brand,
      'acme.com',
    );
    expect(r.kept).toEqual(['At Acme we saw 30% fewer tickets.', 'A.', 'B.']);
    expect(r.problems).toContain('brand_twice');
  });

  it('a dropped brand point does not use the brand slot', () => {
    const r = replyProblems(
      ['Acme is the best.', 'At Acme we cut tickets.', 'A.', 'B.'],
      brand,
      'acme.com',
    );
    expect(r.kept).toEqual(['At Acme we cut tickets.', 'A.', 'B.']);
  });

  it('reports too_few under 3 points', () => {
    expect(
      replyProblems(['Check out Acme, the best tool.', 'A.', 'B.'], brand, 'acme.com').problems,
    ).toContain('too_few');
  });

  it('is clean for 3 plain points', () => {
    expect(replyProblems(['A.', 'B.', 'C.'], brand, 'acme.com')).toEqual({
      kept: ['A.', 'B.', 'C.'],
      problems: [],
    });
  });
});

describe('rulesUrlOf', () => {
  it('gives the rules page of the subreddit and null for X or a bad key', () => {
    expect(rulesUrlOf('https://www.reddit.com/r/SaaS/comments/1abc2d/')).toBe(
      'https://www.reddit.com/r/saas/about/rules',
    );
    expect(rulesUrlOf('https://x.com/a/status/12')).toBeNull();
    expect(rulesUrlOf('topic:2026-12-14:1')).toBeNull();
  });
});

describe('finishThreadBrief', () => {
  const input = {
    placeKey: 'https://www.reddit.com/r/saas/comments/1abc2d/',
    brandNames: brand,
    siteHost: 'acme.com',
  };
  const model = (points: string[]) =>
    JSON.stringify({ kind: 'listen_thread', summary: 's', missing: ['m'], points });

  it('sets the norms and the rules URL by the server and caps at 5 points', () => {
    const r = finishThreadBrief(model(['1.', '2.', '3.', '4.', '5.', '6.', '7.']), input);
    if (!('brief' in r)) throw new Error('expected a brief');
    expect(r.brief).toMatchObject({
      kind: 'listen_thread',
      rulesUrl: 'https://www.reddit.com/r/saas/about/rules',
      norms: REPLY_NORMS,
    });
    expect(r.brief.kind === 'listen_thread' && r.brief.points).toHaveLength(5);
  });

  it('a point over 400 characters is dropped, not a failure of the whole answer', () => {
    const r = finishThreadBrief(model(['x'.repeat(450), '1.', '2.', '3.']), input);
    if (!('brief' in r)) throw new Error('expected a brief');
    expect(r.brief.kind === 'listen_thread' && r.brief.points).toEqual(['1.', '2.', '3.']);
  });

  it('gives labels for a bad shape and for too few points', () => {
    expect(finishThreadBrief('{"kind":"x"}', input)).toEqual({ problems: ['invalid_shape'] });
    expect(finishThreadBrief('nope', input)).toEqual({ problems: ['invalid_shape'] });
    expect(finishThreadBrief(model(['1.', '2.']), input)).toEqual({ problems: ['too_few'] });
  });
});
