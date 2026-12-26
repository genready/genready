import { describe, it, expect } from 'vitest';
import { isLatest, releaseOf, withVersion } from './release-version.mjs';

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

describe('isLatest', () => {
  it.each([
    ['the first release', '0.1.0', []],
    ['a higher version', '0.10.0', ['v0.9.0', 'v0.2.0']],
    ['the full release after its candidates', '0.2.0', ['v0.2.0-rc.1', 'v0.1.0']],
    ['a release while a candidate of a later one exists', '0.1.1', ['v0.2.0-rc.1', 'v0.1.0']],
    ['a release next to tags of another kind', '0.1.0', ['plugin-v9.0.0', '']],
  ])('is true for %s', (_, version, published) => {
    expect(isLatest(version, published)).toBe(true);
  });

  it.each([
    ['a patch of an older line', '0.1.5', ['v0.1.4', 'v0.2.0']],
    ['the same version', '0.2.0', ['v0.2.0']],
    ['a release candidate', '0.3.0-rc.1', ['v0.2.0']],
    ['the first release candidate', '0.1.0-rc.1', []],
  ])('is false for %s', (_, version, published) => {
    expect(isLatest(version, published)).toBe(false);
  });
});
