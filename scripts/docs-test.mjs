/**
 * Reads the commands and the links out of the public documents. A comment above
 * a code block, `<!-- test: name -->`, makes it a tested one: scripts/stack-docs.mjs
 * and scripts/stack-backup.mjs run the commands of the guide in Docker, and
 * .github/workflows/docs-test.yml runs those of docs/development.md.
 *
 *   node scripts/docs-test.mjs README.md quick-start    shows the commands
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const MARKER = /^ *<!-- test: ([\w-]+) -->\n/gm;
/** Directly after a marker, with only empty lines between. */
const BLOCK = /\s*^ *```bash\n([^]*?)^ *```$/my;

const withUnixLines = (text) => text.replaceAll('\r\n', '\n');

/** The names of all markers, in the order of the page. */
export const markersIn = (markdown) =>
  [...withUnixLines(markdown).matchAll(MARKER)].map(([, name]) => name);

/** The lines of the bash blocks under `<!-- test: marker -->`, in the order of the page. */
export function extractCommands(markdown, marker) {
  const text = withUnixLines(markdown);
  const found = [...text.matchAll(MARKER)].filter(([, name]) => name === marker);
  if (!found.length) throw new Error(`The page has no <!-- test: ${marker} -->.`);
  return found.flatMap((match) => {
    BLOCK.lastIndex = match.index + match[0].length;
    const lines = (BLOCK.exec(text)?.[1] ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (!lines.length) throw new Error(`There is no bash block under <!-- test: ${marker} -->.`);
    return lines;
  });
}

/** The commands of a page of this repository. */
export function commands(page, marker) {
  const file = path.resolve(import.meta.dirname, '..', page);
  return extractCommands(readFileSync(file, 'utf8'), marker);
}

const withoutBlocks = (markdown) => markdown.replace(/^ *```[^]*?^ *```$/gm, '');

/** The anchor that GitHub makes from a heading. */
export const anchorOf = (heading) =>
  heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/ #+ *$/, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');

/** The anchors of all headings. A second heading with the same text gets `-1`. */
export function anchorsIn(markdown) {
  const seen = new Map();
  return [...withoutBlocks(markdown).matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => {
    const anchor = anchorOf(heading);
    const count = seen.get(anchor) ?? 0;
    seen.set(anchor, count + 1);
    return count ? `${anchor}-${count}` : anchor;
  });
}

/** The targets of all links and pictures, also in HTML, but not in code. */
export function linksIn(markdown) {
  const text = withoutBlocks(markdown).replace(/`[^`\n]*`/g, '');
  const kinds = [
    /\]\(<([^>]+)>/g,
    /\]\(([^)<\s][^)\s]*)/g,
    /\b(?:src|href)="([^"]+)"/g,
    /^ *\[[^\]]+\]: (\S+)/gm,
  ];
  return kinds.flatMap((kind) => [...text.matchAll(kind)].map(([, target]) => target));
}

if (import.meta.main) {
  const [page, marker] = process.argv.slice(2);
  console.log(commands(page, marker).join('\n'));
}
