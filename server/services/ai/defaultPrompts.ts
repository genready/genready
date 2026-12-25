import type { AIPrompt, InsertAIPrompt } from '@shared/schemas/settings';

export interface DefaultPrompt {
  name: string;
  description: string;
  prompt: string;
}

/** The AI prompts that every install needs. Each text has a `{{content}}` slot. */
export const DEFAULT_PROMPTS: readonly DefaultPrompt[] = [
  {
    name: 'semantic_summary',
    description: 'Summarizes webpage content in one short, simple sentence',
    prompt:
      'Analyze the following webpage content and provide a single, short, simple sentence that summarizes what this content is about. Be concise and clear.\n\nContent:\n{{content}}\n\nSummary:',
  },
  {
    name: 'page_description',
    description: 'Generates a 1-2 sentence description of what the page is about',
    prompt:
      'Read the following webpage content and generate a concise 1-2 sentence description of what this page is about. Focus on the main topic and purpose of the page. Be clear and informative.\n\nContent:\n{{content}}\n\nPage Description:',
  },
  {
    name: 'tone_analysis',
    description: 'Assesses whether the page tone and complexity matches its intended audience',
    prompt: `Analyze the tone and audience alignment of the following webpage content. Return a JSON object with this exact structure:
{
  "audience_tone_analysis": {
    "detected_tone": "<formal|conversational|technical|promotional|educational>",
    "target_audience": "<general public|professionals|developers|beginners|experts>",
    "complexity_level": "<simple|moderate|complex>",
    "suitability_assessment": "<excellent|good|fair|poor> — one word only",
    "reasoning": "<one sentence explaining the assessment>"
  }
}

Rules:
- suitability_assessment must be exactly one of: excellent, good, fair, poor
- "excellent" = tone perfectly matches a clear target audience and serves their needs
- "good" = tone is appropriate with minor issues
- "fair" = tone is inconsistent or slightly mismatched
- "poor" = tone is clearly mismatched or confusing for the intended audience

Content:
{{content}}`,
  },
  // Only `{{content}}` on purpose: pageTypeDetection.ts builds the full text
  // (signals, vocabulary, JSON format) and passes it in as the content.
  {
    name: 'page_type_detection',
    description:
      'Classifies webpage type (Article, Product, HomePage, etc.) from structural signals',
    prompt: '{{content}}',
  },
];

/** What `ensureDefaultPrompts` needs from the storage. */
export interface PromptStore {
  getAIPrompt(name: string): Promise<AIPrompt | undefined>;
  createAIPrompt(prompt: InsertAIPrompt): Promise<AIPrompt>;
}

const UNIQUE_VIOLATION = '23505';

/** Postgres unique_violation, whether Drizzle wraps the driver error or not. */
function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  return e?.code === UNIQUE_VIOLATION || e?.cause?.code === UNIQUE_VIOLATION;
}

/**
 * Creates the default prompts that are missing and returns their names. A
 * prompt that exists is never changed, also not an edited or inactive one.
 * The name is unique in the table: when another process creates the same
 * prompt between the read and the insert, that prompt exists and is not an error.
 */
export async function ensureDefaultPrompts(store: PromptStore): Promise<string[]> {
  const created: string[] = [];
  for (const { name, description, prompt } of DEFAULT_PROMPTS) {
    if (await store.getAIPrompt(name)) continue;
    try {
      await store.createAIPrompt({ name, description, prompt, isActive: true });
      created.push(name);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  return created;
}
