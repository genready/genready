import fs from 'fs';
import path from 'path';
import type { AppSetting, InsertAppSetting } from '@shared/schemas/settings';

interface SerializedSetting {
  id: string;
  value: string;
  description: string | null;
  updatedAt: string | null;
}

export class AppSettingsStore {
  private settings = new Map<string, AppSetting>();
  private readonly filePath: string;
  private loaded = false;
  /**
   * mtimeMs of the file as of our last successful load/write. `null` means we
   * have never observed the file (not loaded yet, or it didn't exist at the
   * time). Used to detect that another process (e.g. a sibling PM2 cluster
   * worker) has written a newer version of the file since we last read it.
   */
  private lastKnownMtimeMs: number | null = null;

  constructor(filePath?: string) {
    this.filePath = filePath ?? path.join(process.cwd(), 'data', 'app-settings.json');
  }

  /**
   * Reloads from disk if we've never loaded, or if the file's mtime has
   * changed since our last load/write (i.e. another process modified it).
   * Falls back gracefully (empty settings, no throw) when the file is
   * missing or unreadable/malformed, matching prior behavior.
   */
  private reloadIfStale(): void {
    let statMtimeMs: number | null = null;
    try {
      statMtimeMs = fs.statSync(this.filePath).mtimeMs;
    } catch {
      // File doesn't exist (yet). Nothing to reload; keep whatever is cached.
      this.loaded = true;
      return;
    }

    if (this.loaded && statMtimeMs === this.lastKnownMtimeMs) {
      // Already loaded and file hasn't changed since — no need to re-read.
      return;
    }

    this.load(statMtimeMs);
  }

  private load(statMtimeMs: number | null): void {
    this.loaded = true;
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as SerializedSetting[];
      const nextSettings = new Map<string, AppSetting>();
      for (const s of parsed) {
        nextSettings.set(s.id, {
          id: s.id,
          value: s.value,
          description: s.description ?? null,
          updatedAt: s.updatedAt ? new Date(s.updatedAt) : null,
        });
      }
      this.settings = nextSettings;
      this.lastKnownMtimeMs = statMtimeMs;
    } catch {
      // Missing or malformed file: start empty so callers fall back to defaults.
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(Array.from(this.settings.values()), null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // Best-effort cleanup only; ignore if it never got created or is already gone.
      }
      throw err;
    }
    // Record the mtime we just produced so this writer doesn't immediately
    // treat its own write as an external change and reload unnecessarily.
    try {
      this.lastKnownMtimeMs = fs.statSync(this.filePath).mtimeMs;
    } catch {
      this.lastKnownMtimeMs = null;
    }
  }

  get(id: string): AppSetting | undefined {
    this.reloadIfStale();
    return this.settings.get(id);
  }

  getAll(): AppSetting[] {
    this.reloadIfStale();
    return Array.from(this.settings.values());
  }

  upsert(setting: InsertAppSetting): AppSetting {
    this.reloadIfStale();
    const existing = this.settings.get(setting.id);
    const updated: AppSetting = {
      id: setting.id,
      value: setting.value,
      description: setting.description ?? existing?.description ?? null,
      updatedAt: new Date(),
    };
    this.settings.set(setting.id, updated);
    this.persist();
    return updated;
  }
}

export const appSettingsStore = new AppSettingsStore();
