import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Button } from './button';
import { Card } from './card';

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
