// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@/components/search-console/test-utils';
import { linesWith } from '@/source-scan';
import { InlineMessage } from './inline-message';
import { Toast, ToastClose, ToastProvider, ToastTitle, ToastViewport } from './toast';

afterEach(cleanup);

const classes = (selector: string) => document.querySelector(selector)!.className.split(' ');

// The browser test of the app pages opens no toast, no message and no menu.
describe('controls for a finger, on a phone', () => {
  it('the close button of a toast is 44 px and shows without a hover', async () => {
    await render(
      <ToastProvider>
        <Toast open data-testid="toast">
          <ToastTitle>Saved</ToastTitle>
          <ToastClose />
        </Toast>
        <ToastViewport />
      </ToastProvider>,
    );
    expect(classes('[toast-close]')).toEqual(
      expect.arrayContaining(['max-md:h-11', 'max-md:w-11', 'max-md:opacity-100']),
    );
    // The text does not go under the button.
    expect(classes('[data-testid=toast]')).toContain('max-md:pr-12');
  });

  it('the dismiss button of a message has an area of 44 px', async () => {
    await render(<InlineMessage variant="info" message="Hi" onDismiss={() => {}} />);
    // The icon is 16 px, and 14 px on each side make 44.
    expect(classes('[aria-label=Dismiss]')).toContain('max-md:before:-inset-[14px]');
  });

  it('the entries of a menu and of a select are 44 px', () => {
    const entries = linesWith(/'(?:relative )?flex .*cursor-default select-none/, {
      only: ['components/ui/dropdown-menu.tsx', 'components/ui/select.tsx'],
    });
    expect(entries).toHaveLength(5);
    expect(entries.filter((line) => !line.includes('max-md:min-h-11'))).toEqual([]);
  });
});
