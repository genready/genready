import { afterEach, describe, expect, it, vi } from 'vitest';
import { isKnownAppPath } from '@shared/appRoutes';
import { adminPlace, adminSections, analyticsPath, analyticsTabs } from './admin-nav';

const admin = (path: string) => adminPlace(path, true);
const editor = (path: string) => adminPlace(path, false);

afterEach(() => vi.unstubAllEnvs());

describe('the sections of the admin panel', () => {
  it('shows all of them to an admin and only the articles to an editor', () => {
    expect(adminSections(true).map(({ id }) => id)).toEqual([
      'ai-settings',
      'ai-prompts',
      'articles',
      'users',
      'analytics',
      'resets',
    ]);
    expect(adminSections(false).map(({ id }) => id)).toEqual(['articles']);
  });

  it('opens the first section that the person may see at /admin', () => {
    expect(admin('/admin')).toEqual({ section: 'ai-settings' });
    expect(editor('/admin')).toEqual({ section: 'articles' });
  });

  it('reads the section from the address, also with a slash at the end and another case', () => {
    expect(admin('/admin/users')).toEqual({ section: 'users' });
    expect(admin('/Admin/Users/')).toEqual({ section: 'users' });
  });

  it('has no page for an unknown section, a deeper address, or a section of the admin only', () => {
    expect(admin('/admin/nope')).toBeNull();
    expect(admin('/admin/users/nope')).toBeNull();
    expect(editor('/admin/analytics')).toBeNull();
    expect(editor('/admin/analytics/errors')).toBeNull();
  });
});

describe('the tabs of the analytics', () => {
  it('opens the first tab at the address of the section', () => {
    expect(admin('/admin/analytics')).toEqual({ section: 'analytics', tab: 'accounts' });
    expect(analyticsPath('accounts')).toBe('/admin/analytics');
  });

  it('gives each tab an address that the server and the page know', () => {
    for (const { id } of analyticsTabs()) {
      expect(admin(analyticsPath(id)), id).toEqual({ section: 'analytics', tab: id });
      expect(isKnownAppPath(analyticsPath(id)), id).toBe(true);
    }
  });

  it('has no page for an unknown tab', () => {
    expect(admin('/admin/analytics/nope')).toBeNull();
  });

  it('has no plans in a self-hosted copy', () => {
    expect(analyticsTabs().map(({ id }) => id)).toContain('plans');
    vi.stubEnv('SELF_HOSTED', '1');
    expect(analyticsTabs().map(({ id }) => id)).not.toContain('plans');
    expect(admin('/admin/analytics/plans')).toBeNull();
  });
});
