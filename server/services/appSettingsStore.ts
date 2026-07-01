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

  constructor(filePath?: string) {
    this.filePath = filePath ?? path.join(process.cwd(), 'data', 'app-settings.json');
  }

  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as SerializedSetting[];
      for (const s of parsed) {
        this.settings.set(s.id, {
          id: s.id,
          value: s.value,
          description: s.description ?? null,
          updatedAt: s.updatedAt ? new Date(s.updatedAt) : null,
        });
      }
    } catch {
      // Missing or malformed file: start empty so callers fall back to defaults.
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Array.from(this.settings.values()), null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  get(id: string): AppSetting | undefined {
    this.load();
    return this.settings.get(id);
  }

  getAll(): AppSetting[] {
    this.load();
    return Array.from(this.settings.values());
  }

  upsert(setting: InsertAppSetting): AppSetting {
    this.load();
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
