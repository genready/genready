import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Button } from './button';
import { Card } from './card';
import { Input } from './input';

const classesOf = (element: ReactElement) =>
  (/class="([^"]*)"/.exec(renderToString(element))?.[1] ?? '').split(' ');

describe('the shape of buttons and cards', () => {
  it('a button is blue by default', () => {
    expect(classesOf(<Button>Save</Button>)).toContain('bg-primary');
  });

  // Tailwind makes no class for bg-primary/90: the color is a CSS variable.
  it('the main button gets darker on hover', () => {
    expect(classesOf(<Button>Save</Button>)).toContain('hover:bg-link');
  });

  it.each([
    ['destructive', 'hover:bg-destructive-hover'],
    ['secondary', 'hover:bg-secondary-hover'],
  ] as const)('the %s button gets darker on hover', (variant, hover) => {
    expect(classesOf(<Button variant={variant}>Delete</Button>)).toContain(hover);
  });

  it('a field is 44 px high on a phone', () => {
    expect(classesOf(<Input />)).toContain('max-md:min-h-11');
  });

  it.each(['default', 'outline', 'secondary', 'ghost', 'destructive'] as const)(
    'the %s button has corners of 8 px',
    (variant) => {
      expect(classesOf(<Button variant={variant}>Save</Button>)).toContain('rounded-lg');
    },
  );

  it('the button of a scan field is round', () => {
    expect(classesOf(<Button variant="primary">Analyze</Button>)).toContain('rounded-full');
  });

  it('a card has corners of 12 px', () => {
    expect(classesOf(<Card />)).toContain('rounded-xl');
  });
});
