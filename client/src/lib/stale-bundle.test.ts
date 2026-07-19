import { describe, it, expect } from 'vitest';
import { isStaleBundleError } from './stale-bundle';

describe('isStaleBundleError', () => {
  it('detects the common cross-browser dynamic-import failure messages', () => {
    const staleMessages = [
      'Failed to fetch dynamically imported module: https://genready.ai/assets/profile-abc.js',
      'error loading dynamically imported module',
      'Loading chunk 42 failed',
      'importing a module script failed',
      'IMPORTING A MODULE SCRIPT FAILED', // case-insensitive
    ];
    for (const message of staleMessages) {
      expect(isStaleBundleError(new Error(message))).toBe(true);
    }
  });

  it('does not misclassify ordinary render errors as stale-bundle errors', () => {
    expect(isStaleBundleError(new Error("Cannot read properties of null (reading 'cap')"))).toBe(
      false,
    );
    expect(isStaleBundleError(new Error('Something went wrong'))).toBe(false);
  });

  it('handles null/undefined without throwing', () => {
    expect(isStaleBundleError(null)).toBe(false);
    expect(isStaleBundleError(undefined)).toBe(false);
  });
});
