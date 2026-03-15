// Simple in-memory cache for host-level resources (robots.txt, sitemaps)
// This avoids redundant fetches for the same host within a time window

interface CacheEntry {
  content: string | null;
  timestamp: number;
  status: 'success' | 'not_found' | 'error';
}

class HostResourceCache {
  private cache: Map<string, CacheEntry> = new Map();
  private readonly TTL = 5 * 60 * 1000; // 5 minutes TTL
  private readonly MAX_ENTRIES = 100; // Prevent unbounded memory growth

  private getCacheKey(hostname: string, resource: string): string {
    return `${hostname}:${resource}`;
  }

  get(hostname: string, resource: string): CacheEntry | null {
    const key = this.getCacheKey(hostname, resource);
    const entry = this.cache.get(key);
    
    if (!entry) return null;
    
    // Check if entry has expired
    if (Date.now() - entry.timestamp > this.TTL) {
      this.cache.delete(key);
      return null;
    }
    
    return entry;
  }

  set(hostname: string, resource: string, content: string | null, status: 'success' | 'not_found' | 'error'): void {
    // Implement simple LRU by deleting oldest entries when cache is full
    if (this.cache.size >= this.MAX_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) {
        this.cache.delete(oldestKey);
      }
    }
    
    const key = this.getCacheKey(hostname, resource);
    this.cache.set(key, {
      content,
      timestamp: Date.now(),
      status
    });
  }

  /**
   * Clear all cached entries for a specific hostname.
   * Used when re-running crawlability checks to ensure fresh robots.txt/sitemap data.
   */
  clearHost(hostname: string): void {
    const prefix = `${hostname}:`;
    for (const key of Array.from(this.cache.keys())) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
      }
    }
  }

  clear(): void {
    this.cache.clear();
  }

  getStats(): { size: number; maxSize: number; ttl: number } {
    return {
      size: this.cache.size,
      maxSize: this.MAX_ENTRIES,
      ttl: this.TTL
    };
  }
}

// Export singleton instance
export const hostCache = new HostResourceCache();