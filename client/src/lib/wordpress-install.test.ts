import { describe, it, expect } from 'vitest';
import { wordpressInstallState } from './wordpress-install';

const WP_ORG_URL = 'https://wordpress.org/plugins/genready/';
const SOURCE_URL = 'https://github.com/genready/genready-wordpress-plugin';

describe('wordpressInstallState', () => {
  describe('before the plugin is on WordPress.org', () => {
    const state = wordpressInstallState({
      live: false,
      wpOrgUrl: WP_ORG_URL,
      sourceUrl: SOURCE_URL,
    });

    it('sends the primary CTA to the scanner on the home page', () => {
      expect(state.primary).toEqual({ label: 'Check a page now', href: '/', external: false });
    });

    it('offers the GitHub source as the secondary link', () => {
      expect(state.secondary.href).toBe(SOURCE_URL);
      expect(state.secondary.external).toBe(true);
    });

    it('offers no download and no install steps', () => {
      const hrefs = [state.primary.href, state.secondary.href];
      expect(hrefs).not.toContain(WP_ORG_URL);
      expect(state.steps).toEqual([]);
    });

    it('says the plugin is coming to the WordPress.org plugin directory', () => {
      expect(state.status).toContain('WordPress.org plugin directory');
    });
  });

  describe('after the plugin is on WordPress.org', () => {
    const state = wordpressInstallState({
      live: true,
      wpOrgUrl: WP_ORG_URL,
      sourceUrl: SOURCE_URL,
    });

    it('sends the primary CTA to the WordPress.org listing', () => {
      expect(state.primary).toEqual({
        label: 'Get it on WordPress.org',
        href: WP_ORG_URL,
        external: true,
      });
    });

    it('moves the scanner to the secondary link', () => {
      expect(state.secondary).toEqual({ label: 'Check a page now', href: '/', external: false });
    });

    it('lists the install steps, ending at the first check', () => {
      expect(state.steps.length).toBeGreaterThanOrEqual(3);
      expect(state.steps.join(' ')).toContain('"GenReady"');
      expect(state.steps[state.steps.length - 1]).toContain('"Check AI readiness"');
    });

    it('does not call the plugin "coming"', () => {
      expect(state.status).not.toMatch(/coming/i);
    });
  });
});
