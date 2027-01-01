/** Where an account started, in the order of the charts. */
export const ORIGINS = [
  { id: 'web', label: 'Website' },
  { id: 'claude', label: 'Claude' },
  { id: 'claude_code', label: 'Claude Code' },
  { id: 'chatgpt', label: 'ChatGPT' },
  { id: 'other_agent', label: 'Other AI agent' },
  { id: 'wordpress', label: 'WordPress plugin' },
  { id: 'invite', label: 'Invitation' },
] as const;
export type Origin = (typeof ORIGINS)[number]['id'];

export const isOrigin = (value: unknown): value is Origin => ORIGINS.some(({ id }) => id === value);

/** Where an account works, and where somebody starts a scan. */
export const CHANNELS = [
  { id: 'web', label: 'Website' },
  { id: 'agent', label: 'AI agent' },
  { id: 'wordpress', label: 'WordPress plugin' },
  { id: 'api', label: 'API' },
] as const;
export type Channel = (typeof CHANNELS)[number]['id'];
