/**
 * The version of a release, from its tag. For .github/workflows/release.yml:
 *   node scripts/release-version.mjs v0.1.0-rc.1          prints version= and prerelease=
 *   node scripts/release-version.mjs v0.1.0-rc.1 --write  also puts it into package.json
 *   node scripts/release-version.mjs v0.1.0 --published <file>  also prints latest=
 *     The file has the tags of all published releases, one on each line.
 * Stops when the tag does not fit the version in package.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { compareVersions } from './stack-tools.mjs';

const PACKAGE = new URL('../package.json', import.meta.url);

/** `current` is the version in package.json, without an -rc part. */
export function releaseOf(tag, current) {
  const [, base, candidate] = /^v(\d+\.\d+\.\d+)(-rc\.\d+)?$/.exec(tag) ?? [];
  if (!base) {
    throw new Error(`The tag ${JSON.stringify(tag)} must look like vX.Y.Z or vX.Y.Z-rc.N.`);
  }
  if (base !== current) {
    throw new Error(
      `The tag ${tag} needs the version ${base} in package.json, but it has ${current}. Change package.json on main first, or use another tag.`,
    );
  }
  return { version: base + (candidate ?? ''), prerelease: Boolean(candidate) };
}

/** The first "version" of package.json is the one of the package itself. */
export function withVersion(text, version) {
  return text.replace(/("version": ")[^"]+/, `$1${version}`);
}

/** A patch of an older line must not move `latest` back, and a candidate never gets it. */
export function isLatest(version, publishedTags) {
  const releases = publishedTags.filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag));
  return (
    !version.includes('-') && releases.every((tag) => compareVersions(version, tag.slice(1)) > 0)
  );
}

if (import.meta.main) {
  try {
    const text = readFileSync(PACKAGE, 'utf8');
    const { version, prerelease } = releaseOf(process.argv[2] ?? '', JSON.parse(text).version);
    if (process.argv.includes('--write')) writeFileSync(PACKAGE, withVersion(text, version));
    console.log(`version=${version}\nprerelease=${prerelease}`);
    const list = process.argv.indexOf('--published');
    if (list > 0) {
      const tags = readFileSync(process.argv[list + 1], 'utf8').split('\n');
      console.log(`latest=${isLatest(version, tags)}`);
    }
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
