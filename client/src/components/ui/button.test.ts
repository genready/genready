import { describe, expect, it } from 'vitest';
import { cn } from '@/lib/utils';
import { amberButton, primaryButton, secondaryButton } from '@/components/ai-visibility/styles';
import { buttonVariants } from './button';

const classes = (className: string) => cn(className).split(' ');

describe('the height of a button', () => {
  it.each([
    ['default', 'h-10'],
    ['sm', 'h-9'],
    ['icon', 'h-10'],
  ] as const)('%s is 44 px on a phone and %s on a larger screen', (size, height) => {
    const list = classes(buttonVariants({ size }));
    expect(list).toContain('max-md:min-h-11');
    expect(list).toContain(height);
  });

  it.each([
    ['main', primaryButton],
    ['outline', secondaryButton],
    ['amber', amberButton],
  ])('is 44 px on a phone for the %s button of AI visibility too', (_name, button) => {
    expect(classes(button)).toContain('max-md:min-h-11');
  });

  it('is 44 px wide on a phone when the button is an icon', () => {
    expect(classes(buttonVariants({ size: 'icon' }))).toContain('max-md:min-w-11');
  });

  // A minimum, so a caller can make a button lower only on a larger screen.
  it('stays 44 px on a phone when the caller sets a height', () => {
    const list = classes(buttonVariants({ size: 'sm', className: 'h-7' }));
    expect(list).toContain('max-md:min-h-11');
    expect(list).toContain('h-7');
    expect(list).not.toContain('h-9');
  });
});
