import { describe, expect, it } from 'vitest';
import { siteReportAccess, siteSharing } from './siteReportAccess';

const OWNER = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const LIST = 'agency@example.com, Owner+Public@Example.com';

const access = (
  ownerEmail: string,
  viewerId: string | undefined,
  publicEmails: string | undefined,
  sharedAt: Date | null = null,
) => siteReportAccess({ ownerId: OWNER, ownerEmail, sharedAt }, viewerId, publicEmails);

describe('siteReportAccess', () => {
  it('lets the owner in, listed or not', () => {
    expect(access('a@example.com', OWNER, '')).toBe('owner');
    expect(access('agency@example.com', OWNER, LIST)).toBe('owner');
  });

  it('lets anyone read a listed account, case and spaces ignored', () => {
    expect(access('owner+public@example.com', undefined, LIST)).toBe('viewer');
    expect(access('AGENCY@example.com', OTHER, LIST)).toBe('viewer');
  });

  it('keeps every other account private', () => {
    expect(access('owner@example.com', undefined, LIST)).toBeNull();
    expect(access('owner@example.com', OTHER, LIST)).toBeNull();
    expect(access('owner@example.com', undefined, undefined)).toBeNull();
    expect(access('owner@example.com', undefined, ' , ')).toBeNull();
  });

  it('lets anyone read a site that its owner shares', () => {
    expect(access('owner@example.com', undefined, '', new Date())).toBe('viewer');
    expect(access('owner@example.com', OTHER, undefined, new Date())).toBe('viewer');
    expect(access('owner@example.com', OWNER, undefined, new Date())).toBe('owner');
  });
});

describe('siteSharing', () => {
  it('is off until the owner makes a link', () => {
    expect(siteSharing(null, 'a@example.com', LIST)).toEqual({ on: false, canStop: false });
  });

  it('can stop after the owner made a link', () => {
    expect(siteSharing(new Date(), 'a@example.com', LIST)).toEqual({ on: true, canStop: true });
  });

  it('is always on for a listed account, link or not', () => {
    expect(siteSharing(null, 'agency@example.com', LIST)).toEqual({ on: true, canStop: false });
    expect(siteSharing(new Date(), 'agency@example.com', LIST)).toEqual({
      on: true,
      canStop: false,
    });
  });
});
