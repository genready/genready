import { describe, it, expect } from 'vitest';
import { zoneForHost } from './zoneMatch';

const OLD = new Date('2026-12-01T00:00:00Z');
const NEW = new Date('2026-12-20T00:00:00Z');
const zone = (rowId: string, name: string, connectionCreatedAt = OLD) => ({
  rowId,
  name,
  connectionCreatedAt,
});

describe('zoneForHost', () => {
  it('matches the zone with the name of the host', () => {
    expect(zoneForHost('example.com', [zone('z1', 'example.com')])).toBe('z1');
  });

  it('matches a parent zone', () => {
    expect(zoneForHost('shop.blog.example.com', [zone('z1', 'example.com')])).toBe('z1');
  });

  it('prefers the longest zone name, in any order and at any age', () => {
    const parent = zone('parent', 'example.com', OLD);
    const child = zone('child', 'blog.example.com', NEW);
    expect(zoneForHost('blog.example.com', [parent, child])).toBe('child');
    expect(zoneForHost('blog.example.com', [child, parent])).toBe('child');
  });

  it('does not match a host that only ends with the same letters', () => {
    expect(zoneForHost('badexample.com', [zone('z1', 'example.com')])).toBeNull();
  });

  it('does not match a zone below the host', () => {
    expect(zoneForHost('example.com', [zone('z1', 'blog.example.com')])).toBeNull();
  });

  it('takes the oldest connection when two zones have the same name', () => {
    const older = zone('older', 'example.com', OLD);
    const newer = zone('newer', 'example.com', NEW);
    expect(zoneForHost('example.com', [newer, older])).toBe('older');
    expect(zoneForHost('example.com', [older, newer])).toBe('older');
  });

  it('gives the same answer in any order when the connections are equally old', () => {
    const a = zone('a', 'example.com');
    const b = zone('b', 'example.com');
    expect(zoneForHost('example.com', [b, a])).toBe('a');
    expect(zoneForHost('example.com', [a, b])).toBe('a');
  });

  it('compares names without case and in the ASCII form', () => {
    expect(zoneForHost('xn--bcher-kva.example', [zone('z1', 'Bücher.example')])).toBe('z1');
  });

  it('gives null without zones, and ignores a zone with no name', () => {
    expect(zoneForHost('example.com', [])).toBeNull();
    expect(zoneForHost('example.com', [zone('z1', '')])).toBeNull();
  });
});
