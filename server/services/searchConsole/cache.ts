/**
 * A bounded in-process cache with a time to live. Insertion-order Map LRU,
 * the same pattern as server/ssr/htmlCache.ts: a read moves the entry to the
 * newest position, and a write past the bound drops the oldest entry.
 */
export interface TtlCache<V> {
  get(key: string): V | undefined;
  set(key: string, value: V): void;
  clear(): void;
}

interface Entry<V> {
  value: V;
  expiresAt: number;
}

export function ttlCache<V>(maxEntries: number, ttlMs: number): TtlCache<V> {
  const store = new Map<string, Entry<V>>();

  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) return undefined;
      store.delete(key);
      if (Date.now() >= entry.expiresAt) return undefined;
      store.set(key, entry);
      return entry.value;
    },
    set(key, value) {
      store.delete(key);
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
      while (store.size > maxEntries) {
        const oldest = store.keys().next().value as string | undefined;
        if (oldest === undefined) break;
        store.delete(oldest);
      }
    },
    clear() {
      store.clear();
    },
  };
}
