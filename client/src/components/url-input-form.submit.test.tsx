// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EARLY_SUBMIT_SCRIPT } from '@shared/earlySubmit';
import { UrlInputForm } from './url-input-form';

type Props = ComponentProps<typeof UrlInputForm>;

let root: Root | undefined;
let container: HTMLElement;
const onSubmit = vi.fn();
const field = () => container.querySelector('input')!;
const button = () => container.querySelector('button')!;
const setNative = (value: string) =>
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value);

async function render(props: Partial<Props> = {}) {
  root = createRoot(container);
  await act(async () => root!.render(<UrlInputForm onSubmit={onSubmit} {...props} />));
}
/** The page of the server, before React starts. */
function serverPage() {
  container.innerHTML = renderToString(<UrlInputForm onSubmit={onSubmit} />);
}
async function startReact() {
  await act(async () => {
    root = hydrateRoot(container, <UrlInputForm onSubmit={onSubmit} />);
  });
}
async function type(value: string) {
  await act(async () => {
    setNative(value);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
/** Enter does what a click on the submit button does: nothing when it is disabled. */
const enter = () => act(async () => button().click());

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  onSubmit.mockClear();
  container = document.body.appendChild(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container.remove();
  vi.useRealTimers();
});

describe('Enter in the address field', () => {
  it('starts the scan', async () => {
    await render();
    await type('example.com');
    await enter();
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('https://example.com');
  });

  // A pause after "example" showed an error, and the button stayed disabled for
  // half a second after the rest was typed. Enter did nothing in that time.
  it('starts the scan right after a pause in the middle of the address', async () => {
    await render();
    await type('example');
    await wait(600);
    expect(container.textContent).toContain('Enter a full address');
    await type('example.com');
    await enter();
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('https://example.com');
  });

  it('says what is wrong with an address that cannot work', async () => {
    await render();
    await type('example');
    await enter();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Enter a full address, for example example.com');
  });

  it('says that the field is empty', async () => {
    await render();
    await enter();
    await wait(600);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Enter a valid URL');
  });
});

describe('before React starts', () => {
  /** The browser sends the form. True when the page would load again. */
  const pageLoadsAgain = () =>
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

  it('keeps an address that a person typed', async () => {
    serverPage();
    setNative('example.com');
    await startReact();
    await wait(600);
    expect(field().value).toBe('example.com');
    expect(onSubmit).not.toHaveBeenCalled();
    await enter();
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('https://example.com');
  });

  it('keeps Enter, and starts the scan when React is ready', async () => {
    // The page script is a constant of ours.
    window.eval(EARLY_SUBMIT_SCRIPT);
    serverPage();
    setNative('example.com');
    expect(pageLoadsAgain()).toBe(false);
    expect(container.querySelector('form')!.getAttribute('aria-busy')).toBe('true');

    await startReact();
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('https://example.com');
    expect(container.querySelector('form')!.hasAttribute('aria-busy')).toBe(false);

    // From now on the form does it alone.
    await enter();
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });
});
