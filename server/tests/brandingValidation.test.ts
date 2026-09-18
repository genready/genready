import { describe, it, expect } from 'vitest';
import { brandColorSchema, clientNameSchema } from '../utils/brandingValidation';

describe('brandColorSchema', () => {
  it('accepts a six-digit hex colour', () => {
    expect(brandColorSchema.parse({ brandColor: '#1d4ed8' }).brandColor).toBe('#1d4ed8');
  });

  it('accepts an empty string, which clears the colour', () => {
    expect(brandColorSchema.parse({ brandColor: '' }).brandColor).toBe('');
  });

  it('rejects a css colour keyword', () => {
    expect(() => brandColorSchema.parse({ brandColor: 'red' })).toThrow();
  });

  it('rejects anything that could break out of a style attribute', () => {
    expect(() => brandColorSchema.parse({ brandColor: '#fff;background:url(x)' })).toThrow();
  });

  it('rejects three-digit shorthand, so the stored value is always one shape', () => {
    expect(() => brandColorSchema.parse({ brandColor: '#fff' })).toThrow();
  });
});

describe('clientNameSchema', () => {
  it('accepts a client name and trims it', () => {
    expect(clientNameSchema.parse({ clientName: '  Northwind Ltd ' }).clientName).toBe(
      'Northwind Ltd',
    );
  });

  it('accepts an empty string, which clears the name', () => {
    expect(clientNameSchema.parse({ clientName: '' }).clientName).toBe('');
  });

  it('rejects a name over 120 characters', () => {
    expect(() => clientNameSchema.parse({ clientName: 'x'.repeat(121) })).toThrow();
  });
});
