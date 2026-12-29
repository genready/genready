/** The commands and the links of the public documents. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { anchorsIn, extractCommands, linksIn, markersIn } from './docs-test.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

describe('extractCommands', () => {
  const page = `# Page

\`\`\`bash
not marked
\`\`\`

<!-- test: start -->

\`\`\`bash
mkdir genready
cd genready

\`\`\`

1. In a list:

   <!-- test: other -->

   \`\`\`bash
   ls "a b"
   \`\`\`

<!-- test: start -->
\`\`\`bash
docker compose ps
\`\`\`
`;

  it('gives the lines of the marked blocks, in the order of the page', () => {
    expect(extractCommands(page, 'start')).toEqual([
      'mkdir genready',
      'cd genready',
      'docker compose ps',
    ]);
    expect(extractCommands(page, 'other')).toEqual(['ls "a b"']);
    expect(markersIn(page)).toEqual(['start', 'other', 'start']);
  });

  it('reads a file with the line ends of Windows', () => {
    expect(extractCommands(page.replaceAll('\n', '\r\n'), 'other')).toEqual(['ls "a b"']);
  });

  it('fails when the page does not have the marker', () => {
    expect(() => extractCommands(page, 'stop')).toThrow('<!-- test: stop -->');
  });

  it.each([
    ['nothing', ''],
    ['a text before the next block', 'Run:\n\n```bash\nls\n```\n'],
    ['another marker', '<!-- test: b -->\n\n```bash\nls\n```\n'],
    ['a block for PowerShell', '```powershell\nls\n```\n'],
    ['an empty block', '```bash\n\n```\n'],
    ['a block without an end', '```bash\nls\n'],
  ])('fails when under the marker is %s', (_what, text) => {
    expect(() => extractCommands(`<!-- test: a -->\n\n${text}`, 'a')).toThrow('no bash block');
  });
});

describe('anchorsIn', () => {
  it('makes the anchors that GitHub makes', () => {
    const text = [
      '# Rate Limits & Quotas',
      '## Use `docker compose`, not "sudo"!',
      '### See [the page](a.md#b)',
      '## Same',
      '## Same',
      '```bash',
      '# not a heading',
      '```',
      '## Здравей, свят ##',
    ].join('\n');
    expect(anchorsIn(text)).toEqual([
      'rate-limits--quotas',
      'use-docker-compose-not-sudo',
      'see-the-page',
      'same',
      'same-1',
      'здравей-свят',
    ]);
  });
});

describe('linksIn', () => {
  it('finds links, pictures and HTML, but nothing in code', () => {
    const text =
      '[a](a.md#x) ![b](b.png "title") <img src="c.png"> [`d`](<d e.md>)\n' +
      '`[no](no.md)`\n```\n[no](no.md)\n```\n[f]: f.md\n';
    expect(linksIn(text).sort()).toEqual(['a.md#x', 'b.png', 'c.png', 'd e.md', 'f.md']);
  });
});

// Only files of the repository: a file that is only on this computer is not on GitHub.
const FILES = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n');
const PATHS = new Set(FILES.flatMap((file) => [file, ...parentsOf(file)]));
const PAGES = FILES.filter((file) => file.endsWith('.md'));
const REPOSITORY = /^https:\/\/github\.com\/genready\/genready\/(?:blob|tree)\/main\//;

function parentsOf(file: string): string[] {
  const folder = path.dirname(file);
  return folder === '.' ? ['.'] : [folder, ...parentsOf(folder)];
}

/** The file and the heading in the repository, or null for a link to another site. */
function targetOf(page: string, link: string) {
  const own = REPOSITORY.test(link);
  if (!own && /^[a-z]+:/i.test(link)) return null;
  const [name, anchor] = decodeURI(link.replace(REPOSITORY, '')).split('#');
  if (!name) return { file: page, anchor };
  const from = own || name.startsWith('/') ? '.' : path.dirname(page);
  return { file: path.join(from, name).replace(/(.)\/$/, '$1'), anchor };
}

describe('the links of the documents', () => {
  it('covers the README, the page for contributors and all of docs/', () => {
    expect(PAGES).toEqual(expect.arrayContaining(['README.md', 'CONTRIBUTING.md']));
    expect(PAGES.filter((file) => file.startsWith('docs/')).length).toBeGreaterThan(9);
  });

  /** False when a file or a heading of this repository is not there. */
  const leadsSomewhere = (page: string, link: string) => {
    const target = targetOf(page, link);
    if (!target) return true;
    if (!PATHS.has(target.file)) return false;
    if (!target.anchor || !target.file.endsWith('.md')) return true;
    return anchorsIn(read(target.file)).includes(target.anchor);
  };

  it.each(PAGES)('%s: each link to a file or a heading leads somewhere', (page) => {
    expect(linksIn(read(page)).filter((link) => !leadsSomewhere(page, link))).toEqual([]);
  });

  it('covers the addresses in the settings, the issue forms and the code too', () => {
    const address =
      'https://github.com/genready/genready/(blob|tree)/main/[a-zA-Z0-9_./#-]+[a-zA-Z0-9]';
    const found = execFileSync('git', ['grep', '-hoE', address], { cwd: ROOT, encoding: 'utf8' });
    const links = [...new Set(found.trim().split('\n'))];
    expect(links.length).toBeGreaterThan(4);
    expect(links.filter((link) => !leadsSomewhere('.', link))).toEqual([]);
  });
});

describe('the commands of the documents', () => {
  it('starts GenReady with the same commands in the README and in the guide', () => {
    const install = read('docs/self-host/install.md');
    expect(extractCommands(read('README.md'), 'quick-start').join('\n')).toBe(
      [...extractCommands(install, 'download'), ...extractCommands(install, 'start')].join(' && '),
    );
  });

  it.each(['docs/self-host/README.md', 'docs/self-host/server.md'])(
    '%s starts it with the same commands too',
    (page) => {
      const quickStart = extractCommands(read('README.md'), 'quick-start').join('\n');
      expect(read(page)).toContain(`\`\`\`bash\n${quickStart}\n\`\`\``);
    },
  );

  // Docker runs what has a marker, so a command without one is not tested.
  it.each(['docs/self-host/backup.md'])('%s: each bash block has a marker', (page) => {
    const blocks = read(page).match(/^ *```bash$/gm) ?? [];
    expect(blocks.length).toBeGreaterThan(5);
    expect(markersIn(read(page))).toHaveLength(blocks.length);
  });

  it.each([
    ['README.md', 'scripts/stack-docs.mjs'],
    ['docs/self-host/install.md', 'scripts/stack-docs.mjs'],
    ['docs/self-host/upgrade.md', 'scripts/stack-docs.mjs'],
    ['docs/self-host/backup.md', 'scripts/stack-backup.mjs'],
    ['docs/development.md', '.github/workflows/docs-test.yml'],
  ])('%s: %s runs each block with a marker', (page, runner) => {
    const markers = markersIn(read(page));
    expect(markers).not.toEqual([]);
    const code = read(runner);
    expect(code).toContain(page);
    // The README has the commands of `download`, see above.
    const used = markers.filter((marker) => marker !== 'download');
    const isCalled = (marker: string) =>
      [`('${marker}')`, `'${page}', '${marker}'`, `${page} ${marker}`].some((call) =>
        code.includes(call),
      );
    expect(used.filter((marker) => !isCalled(marker))).toEqual([]);
  });

  it('gives a marker only to a page whose commands run', () => {
    const marked = PAGES.filter((page) => markersIn(read(page)).length > 0);
    expect(marked.sort()).toEqual([
      'README.md',
      'docs/development.md',
      'docs/self-host/backup.md',
      'docs/self-host/install.md',
      'docs/self-host/upgrade.md',
    ]);
  });
});
