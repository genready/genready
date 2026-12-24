import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');

const EE_LICENSES = ['server/ee/LICENSE', 'client/src/ee/LICENSE', 'shared/ee/LICENSE'];
const EE_FOLDERS = ['server/ee/', 'client/src/ee/', 'shared/ee/'];

// Relative links such as [text](./LICENSE) or [text](./server/ee/LICENSE)
function relativeLinks(markdown: string): string[] {
  return [...markdown.matchAll(/\]\((\.\/[^)#\s]*)\)/g)].map((m) => m[1]);
}

describe('ee license files', () => {
  it('exist and have the same text', () => {
    const texts = EE_LICENSES.map((file) => {
      expect(existsSync(resolve(root, file)), file).toBe(true);
      return read(file);
    });
    expect(texts[1]).toBe(texts[0]);
    expect(texts[2]).toBe(texts[0]);
  });
});

describe('license documents', () => {
  const readmeLicense = read('README.md').split(/^## License$/m)[1] ?? '';

  it('only link to files and folders that exist', () => {
    for (const text of [read('LICENSING.md'), readmeLicense]) {
      const links = relativeLinks(text);
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) {
        expect(existsSync(resolve(root, link)), link).toBe(true);
      }
    }
  });

  it('name all three ee folders', () => {
    for (const file of ['README.md', 'CONTRIBUTING.md', 'LICENSING.md']) {
      const text = read(file);
      for (const folder of EE_FOLDERS) {
        expect(text, `${file} names ${folder}`).toContain(`\`${folder}\``);
      }
    }
  });
});

describe('docker image', () => {
  it('copies the license files and does not ignore LICENSING.md', () => {
    const dockerfile = read('Dockerfile');
    expect(dockerfile).toMatch(/^COPY LICENSE LICENSING\.md \.\/$/m);
    expect(dockerfile).toMatch(/^COPY server\/ee\/LICENSE \.\/server\/ee\/LICENSE$/m);

    const rules = read('.dockerignore')
      .split('\n')
      .map((line) => line.trim());
    expect(rules).toContain('!LICENSING.md');
    expect(rules.indexOf('!LICENSING.md')).toBeGreaterThan(rules.indexOf('*.md'));
    expect(rules).not.toContain('LICENSE');
  });
});
