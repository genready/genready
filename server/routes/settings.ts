import { Router } from 'express';
import { storage } from '../storage';
import type { InsertAppSetting } from '@shared/schemas/settings';
import { aiService } from '../services/ai';
import { aiUnavailableReason } from '../services/ai/unavailable';
import { authenticateToken, requireAdmin } from '../auth';
import { isSelfHosted, isSignupSwitchOn, readFirstAccount } from '../selfHost/mode';
import { isEmailConfigured } from '../utils/emailConfigured';
import { z } from 'zod';
import { uploadImage, validateUploadedFile } from '../middleware/fileUpload';
import fs from 'fs/promises';
import path from 'path';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUUID(value: string): boolean {
  return UUID_REGEX.test(value);
}

const router = Router();

// AI Provider Management Routes

// Get available AI providers and their status
router.get('/api/ai/providers', async (req, res) => {
  try {
    const providers = aiService.getAvailableProviders();
    const currentConfig = aiService.getProviderConfig();
    const currentProviderName = aiService.getCurrentProviderName();

    res.json({
      available: providers,
      current: currentConfig,
      currentProviderName,
      hasRealProvider: aiService.hasRealAIProvider(),
    });
  } catch (error) {
    console.error('Error fetching AI providers:', error);
    res.status(500).json({ message: 'Failed to fetch AI providers' });
  }
});

// Get available models for a specific AI provider
router.get('/api/ai/models/:provider', async (req, res) => {
  try {
    const { provider } = req.params;

    let models: string[] = [];

    switch (provider) {
      case 'groq':
        const { GroqProvider } = await import('../services/ai/providers/groq');
        models = GroqProvider.getAvailableModels();
        break;
      case 'openai':
        models = ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'gpt-4', 'gpt-3.5-turbo'];
        break;
      case 'anthropic':
        // Only models that accept `thinking: disabled` (see the provider).
        models = ['claude-haiku-5-5', 'claude-sonnet-5', 'claude-opus-4-8'];
        break;
      case 'gemini':
        models = [
          'gemini-3.5-flash-lite',
          'gemini-3.8-flash',
          'gemini-2.0-flash-exp',
          'gemini-1.5-pro',
          'gemini-1.5-flash',
          'gemini-1.0-pro',
        ];
        break;
      default:
        return res.status(400).json({ message: 'Unknown provider' });
    }

    res.json({ provider, models });
  } catch (error) {
    console.error(`Error fetching models for ${req.params.provider}:`, error);
    res.status(500).json({ message: 'Failed to fetch models' });
  }
});

// Set AI provider configuration (admin only)
const providerConfigSchema = z.object({
  provider: z.enum(['openai', 'anthropic', 'gemini', 'groq']),
  model: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().min(1).max(4000).optional(),
  customPrompt: z.string().optional(),
});

router.post(
  '/api/ai/providers/config',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res) => {
    try {
      const config = providerConfigSchema.parse(req.body);

      aiService.setProviderConfig(config);

      await storage.upsertAppSetting({
        id: 'ai_provider_config',
        value: JSON.stringify(config),
        description: 'AI provider configuration (provider, model, temperature, etc.)',
      });

      res.json({
        message: 'AI provider configuration updated successfully',
        config: aiService.getProviderConfig(),
        providerName: aiService.getCurrentProviderName(),
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          message: 'Invalid configuration',
          errors: error.errors,
        });
      }

      console.error('Error updating AI provider config:', error);
      res.status(500).json({ message: 'Failed to update AI provider configuration' });
    }
  },
);

// Test AI provider endpoint (admin only)
router.post('/api/ai/test', authenticateToken as any, requireAdmin as any, async (req, res) => {
  try {
    const { text } = req.body;

    if (!text || typeof text !== 'string') {
      return res.status(400).json({ message: 'Text content is required' });
    }

    const result = await aiService.analyzeContent(text.substring(0, 1000));

    res.json({
      provider: aiService.getCurrentProviderName(),
      result,
    });
  } catch (error) {
    console.error('Error testing AI provider:', error);
    res.status(500).json({
      message: 'AI provider test failed',
      reason: aiUnavailableReason(error),
      provider: aiService.getCurrentProviderName(),
    });
  }
});

// App Settings Routes (admin only)

// Get all app settings
router.get(
  '/api/admin/settings',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res) => {
    try {
      const settings = await storage.getAllAppSettings();
      res.json(settings);
    } catch (error) {
      console.error('Error fetching app settings:', error);
      res.status(500).json({ message: 'Failed to fetch app settings' });
    }
  },
);

// Get a specific app setting
router.get(
  '/api/admin/settings/:id',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res) => {
    try {
      const { id } = req.params;
      const setting = await storage.getAppSetting(id);

      if (!setting) {
        return res.status(404).json({ message: 'Setting not found' });
      }

      res.json(setting);
    } catch (error) {
      console.error('Error fetching app setting:', error);
      res.status(500).json({ message: 'Failed to fetch app setting' });
    }
  },
);

// Create or update an app setting
router.post(
  '/api/admin/settings',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res) => {
    try {
      const { id, value, description } = req.body;
      if (!id || !value)
        throw new z.ZodError([{ code: 'custom', path: ['id'], message: 'id and value required' }]);
      const setting: InsertAppSetting = { id, value, description };

      const upsertedSetting = await storage.upsertAppSetting(setting);

      res.json({
        message: 'App setting updated successfully',
        setting: upsertedSetting,
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          message: 'Invalid app setting',
          errors: error.errors,
        });
      }

      console.error('Error updating app setting:', error);
      res.status(500).json({ message: 'Failed to update app setting' });
    }
  },
);

// Logo Upload Routes (admin only)

// Upload a new logo
router.post(
  '/api/admin/logo/upload',
  authenticateToken as any,
  requireAdmin as any,
  uploadImage,
  validateUploadedFile,
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ message: 'No file uploaded' });
      }

      const uploadsDir = path.join(process.cwd(), 'attached_assets', 'uploads');
      await fs.mkdir(uploadsDir, { recursive: true });

      const filePath = path.join(uploadsDir, req.file.filename);
      await fs.writeFile(filePath, req.file.buffer);

      const logoUrl = `/attached_assets/uploads/${req.file.filename}?t=${Date.now()}`;

      await storage.upsertAppSetting({
        id: 'logo_url',
        value: logoUrl,
        description: 'Custom logo URL',
      });

      res.json({
        message: 'Logo uploaded successfully',
        logoUrl,
      });
    } catch (error) {
      console.error('Error uploading logo:', error);
      res.status(500).json({ message: 'Failed to upload logo' });
    }
  },
);

// Get current logo URL
router.get('/api/logo', async (req, res) => {
  try {
    const setting = await storage.getAppSetting('logo_url');

    if (!setting) {
      return res.json({ logoUrl: null });
    }

    res.json({ logoUrl: setting.value });
  } catch (error) {
    console.error('Error fetching logo:', error);
    res.status(500).json({ message: 'Failed to fetch logo' });
  }
});

/** `signupOpen` is null when the database does not say if there is an account. */
async function readSignup(): Promise<{ firstAccount: boolean; signupOpen: boolean | null }> {
  const signupOpen = isSignupSwitchOn();
  try {
    const firstAccount = await readFirstAccount();
    return { firstAccount, signupOpen: firstAccount || signupOpen };
  } catch (err) {
    console.error('Could not check if sign-up is open:', (err as Error)?.name);
    return { firstAccount: false, signupOpen: signupOpen || null };
  }
}

/**
 * What can change while the server runs, so it is not in the pages, which are
 * cached. What stays the same is in a tag (shared/selfHost.ts).
 */
async function signInSettings() {
  if (!isSelfHosted()) return { selfHosted: false, signupOpen: true };
  return {
    selfHosted: true,
    ...(await readSignup()),
    googleSignIn: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    emailConfigured: isEmailConfigured(),
    screenshotsConfigured: Boolean(process.env.SITESHOT_API_KEY),
  };
}

// Get public settings (no auth): the upgrade nudge for the header and the profile, the mode of
// this copy, and what the sign-in pages need
router.get('/api/public-settings', async (req, res) => {
  try {
    const setting = await storage.getAppSetting('upgrade_nudge_enabled');
    const envDefault = process.env.UPGRADE_NUDGE_ENABLED !== 'false';
    const upgradeNudgeEnabled = setting ? setting.value === 'true' : envDefault;
    res.json({ upgradeNudgeEnabled, ...(await signInSettings()) });
  } catch (error) {
    console.error('Error fetching public settings:', error);
    res.status(500).json({ message: 'Failed to fetch public settings' });
  }
});

// AI Prompts Management Routes (admin only)

// Get all AI prompts
router.get(
  '/api/admin/prompts',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res) => {
    try {
      const prompts = await aiService.getAIPrompts();
      res.json(prompts);
    } catch (error) {
      console.error('Error fetching AI prompts:', error);
      res.status(500).json({ message: 'Failed to fetch AI prompts' });
    }
  },
);

// Create a new AI prompt
router.post(
  '/api/admin/prompts',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res) => {
    try {
      const { name, description, prompt, isActive } = req.body;

      if (!name || !description || !prompt) {
        return res.status(400).json({
          message: 'Name, description, and prompt are required',
        });
      }

      const newPrompt = await aiService.createAIPrompt({
        name,
        description,
        prompt,
        isActive: isActive !== undefined ? isActive : true,
      });

      res.json({
        message: 'AI prompt created successfully',
        prompt: newPrompt,
      });
    } catch (error) {
      console.error('Error creating AI prompt:', error);
      res.status(500).json({ message: 'Failed to create AI prompt' });
    }
  },
);

// Update an AI prompt
router.put(
  '/api/admin/prompts/:id',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!isValidUUID(id)) {
        return res.status(400).json({ message: 'Invalid prompt ID format' });
      }
      const updates = req.body;

      const updatedPrompt = await aiService.updateAIPrompt(id, updates);

      res.json({
        message: 'AI prompt updated successfully',
        prompt: updatedPrompt,
      });
    } catch (error) {
      console.error('Error updating AI prompt:', error);
      res.status(500).json({ message: 'Failed to update AI prompt' });
    }
  },
);

// Delete an AI prompt
router.delete(
  '/api/admin/prompts/:id',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!isValidUUID(id)) {
        return res.status(400).json({ message: 'Invalid prompt ID format' });
      }

      await aiService.deleteAIPrompt(id);

      res.json({ message: 'AI prompt deleted successfully' });
    } catch (error) {
      console.error('Error deleting AI prompt:', error);
      res.status(500).json({ message: 'Failed to delete AI prompt' });
    }
  },
);

export default router;
