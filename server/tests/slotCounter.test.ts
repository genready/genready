import { describe, it, expect } from 'vitest';
import { createSlotCounter } from '../utils/slotCounter';

describe('createSlotCounter', () => {
  it('grants slots up to the max, then refuses', () => {
    const counter = createSlotCounter(2);
    expect(counter.tryAcquire()).toBe(true);
    expect(counter.tryAcquire()).toBe(true);
    expect(counter.tryAcquire()).toBe(false);
    expect(counter.active()).toBe(2);
  });

  it('frees slots on release', () => {
    const counter = createSlotCounter(1);
    expect(counter.tryAcquire()).toBe(true);
    counter.release();
    expect(counter.tryAcquire()).toBe(true);
  });

  it('never goes below zero on extra releases', () => {
    const counter = createSlotCounter(1);
    counter.release();
    counter.release();
    expect(counter.active()).toBe(0);
    expect(counter.tryAcquire()).toBe(true);
  });
});
