import { describe, it, expect } from 'vitest';
import { draftForReport } from './url-draft';

describe('draftForReport', () => {
  it('returns null when nothing was typed', () => {
    expect(draftForReport(null, 'a')).toBeNull();
  });

  it('returns the typed value on the report it was typed on', () => {
    expect(draftForReport({ reportId: 'a', value: 'example.com' }, 'a')).toBe('example.com');
  });

  it('keeps an empty draft so the user can clear the input', () => {
    expect(draftForReport({ reportId: 'a', value: '' }, 'a')).toBe('');
  });

  it('drops the draft when another report is opened', () => {
    expect(draftForReport({ reportId: 'a', value: 'example.com' }, 'b')).toBeNull();
  });
});
