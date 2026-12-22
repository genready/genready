import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Alert, AlertDescription } from './alert';

// destructive-foreground is the text color for a SOLID red surface (white).
// The alert surface is pale pink in light mode, so white text on it is
// unreadable (1.1:1). Light mode needs the red text token. Dark mode keeps
// the white token, which is 16:1 on the dark red surface.
describe('Alert destructive variant', () => {
  const html = renderToString(
    <Alert variant="destructive">
      <AlertDescription>Something failed</AlertDescription>
    </Alert>,
  );
  const classes = (html.match(/class="([^"]*)"/)?.[1] ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&gt;/g, '>')
    .split(/\s+/);

  it('does not use the solid-surface text color in light mode', () => {
    expect(classes).not.toContain('text-destructive-foreground');
    expect(classes).not.toContain('[&>svg]:text-destructive-foreground');
  });

  it('uses readable text and icon colors for both themes', () => {
    expect(classes).toContain('bg-destructive-bg');
    expect(classes).toContain('text-destructive');
    expect(classes).toContain('dark:text-destructive-foreground');
    expect(classes).toContain('[&>svg]:text-destructive');
    expect(classes).toContain('dark:[&>svg]:text-destructive-foreground');
  });

  it('keeps role="alert"', () => {
    expect(html).toContain('role="alert"');
  });
});
