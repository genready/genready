import { describe, it, expect } from 'vitest';
import { releaseOf, withVersion } from './release-version.mjs';

describe('releaseOf', () => {
  it('reads the version of a release', () => {
    expect(releaseOf('v0.1.0', '0.1.0')).toEqual({ version: '0.1.0', prerelease: false });
  });

  it('reads a release candidate of the version in the repository', () => {
    expect(releaseOf('v0.1.0-rc.12', '0.1.0')).toEqual({
      version: '0.1.0-rc.12',
      prerelease: true,
    });
  });

  it.each(['v0.2.0', 'v0.1.1-rc.1', 'v0.1.00'])(
    'stops at %s when the repository has another version',
    (tag) => {
      expect(() => releaseOf(tag, '0.1.0')).toThrow(/0\.1\.0/);
    },
  );

  it.each(['0.1.0', 'v0.1', 'v0.1.0-beta.1', 'v0.1.0-rc', 'v0.1.0-rc.1\nlatest', 'v0.1.0;ls', ''])(
    'stops at the tag %j',
    (tag) => {
      expect(() => releaseOf(tag, '0.1.0')).toThrow(/vX\.Y\.Z/);
    },
  );
});

describe('withVersion', () => {
  it('changes only the version of the package itself', () => {
    const text = '{\n  "name": "a",\n  "version": "0.1.0",\n  "x": { "version": "0.1.0" }\n}\n';
    expect(withVersion(text, '0.1.0-rc.1')).toBe(text.replace('0.1.0', '0.1.0-rc.1'));
  });
});
