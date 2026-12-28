import { describe, expect, it } from 'vitest';
import { linesWith, readClientFile } from './source-scan';

/** The value of a color in the light theme, which is the only one the app shows. */
function root(name: string): string | undefined {
  const block = /:root \{([\s\S]*?)\n\}/.exec(readClientFile('index.css'))?.[1] ?? '';
  return new RegExp(`${name}: ([^;]+);`).exec(block)?.[1];
}

describe('the colors of the design', () => {
  it.each([
    ['--primary', 'hsl(221, 83%, 53%)', 'blue #2563eb: the main action'],
    ['--ring', 'hsl(221, 83%, 53%)', 'blue #2563eb: the focus'],
    ['--link', 'hsl(224, 76%, 48%)', 'blue #1d4ed8: links in text'],
    ['--link-hover', 'hsl(226, 71%, 40%)', 'blue #1e40af'],
    ['--brand', 'hsl(222, 47%, 11%)', 'navy #0f172a: the brand'],
    ['--destructive-hover', 'hsl(0, 84%, 35%)', 'a darker red, for the pointer'],
    ['--secondary-hover', 'hsl(210, 17%, 90%)', 'a darker grey, for the pointer'],
  ])('%s is %s (%s)', (name, value) => {
    expect(root(name)).toBe(value);
  });

  it('only a scan field has the round button', () => {
    const files = linesWith(/variant=.*['"]primary['"]/).map((line) => line.split(':')[0]);
    expect(files).toEqual(['components/url-input-form.tsx']);
  });
});
