// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@/components/search-console/test-utils';
import ApiDocs from './api-docs';

afterEach(cleanup);

describe('the API guide on a narrow phone', () => {
  // Four tabs on one line made the whole page wider than a screen of 320 px.
  it('puts the tabs of the code examples on a second line when they do not fit', async () => {
    await render(<ApiDocs />);
    const lists = [...document.querySelectorAll('.tabs-list')];
    expect(lists).toHaveLength(3);
    for (const list of lists) {
      expect([...list.classList]).toEqual(expect.arrayContaining(['flex-wrap', 'h-auto']));
    }
  });
});
