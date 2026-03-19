import {
  aiPrompts,
  type AIPrompt,
  type InsertAIPrompt,
  type AppSetting,
  type InsertAppSetting,
} from '@shared/schemas/settings';
import { db } from '../db';
import { eq } from 'drizzle-orm';

export class SettingsRepository {
  // AI Prompts methods
  async getAIPrompts(): Promise<AIPrompt[]> {
    return await db.select().from(aiPrompts);
  }

  async getAIPrompt(name: string): Promise<AIPrompt | undefined> {
    const [prompt] = await db.select().from(aiPrompts).where(eq(aiPrompts.name, name));
    return prompt || undefined;
  }

  async createAIPrompt(prompt: InsertAIPrompt): Promise<AIPrompt> {
    const [created] = await db.insert(aiPrompts).values(prompt).returning();
    return created;
  }

  async updateAIPrompt(id: string, updates: Partial<AIPrompt>): Promise<AIPrompt> {
    // Filter out timestamp fields to avoid conflicts with database auto-generated values
    const { createdAt, updatedAt, ...cleanUpdates } = updates;

    const [updated] = await db
      .update(aiPrompts)
      .set({ ...cleanUpdates, updatedAt: new Date() })
      .where(eq(aiPrompts.id, id))
      .returning();
    return updated;
  }

  async deleteAIPrompt(id: string): Promise<void> {
    await db.delete(aiPrompts).where(eq(aiPrompts.id, id));
  }

  // App Settings methods — in-memory only (app_settings table dropped; config from .env)
  private _appSettings: Map<string, AppSetting> = new Map();

  async getAppSetting(id: string): Promise<AppSetting | undefined> {
    return this._appSettings.get(id);
  }

  async getAllAppSettings(): Promise<AppSetting[]> {
    return Array.from(this._appSettings.values());
  }

  async upsertAppSetting(setting: InsertAppSetting): Promise<AppSetting> {
    const now = new Date();
    const existing = this._appSettings.get(setting.id);
    const updated: AppSetting = {
      id: setting.id,
      value: setting.value,
      description: setting.description ?? existing?.description ?? null,
      updatedAt: now,
    };
    this._appSettings.set(setting.id, updated);
    return updated;
  }
}

export const settingsRepository = new SettingsRepository();
