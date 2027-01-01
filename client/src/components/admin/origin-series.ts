import { CHANNELS, ORIGINS, type Channel, type Origin } from '@shared/accountOrigins';
import type { Series } from './column-chart';

/** Each origin keeps its color, also when another one has no account in the period. */
const COLORS: Record<Origin, string> = {
  web: '#257de0',
  claude: '#f47230',
  claude_code: '#00b894',
  chatgpt: '#f2a600',
  other_agent: '#ee7fac',
  wordpress: '#008a17',
  invite: '#6a4ce2',
};

export const ORIGIN_SERIES: readonly Series[] = ORIGINS.map(({ id, label }) => ({
  id,
  label,
  color: COLORS[id],
}));

/** Checked with each other for color blindness. */
const CHANNEL_COLORS: Record<Channel, string> = {
  web: COLORS.web,
  agent: COLORS.other_agent,
  wordpress: COLORS.wordpress,
  api: '#f2a600',
};

export const CHANNEL_SERIES: readonly Series[] = CHANNELS.map(({ id, label }) => ({
  id,
  label,
  color: CHANNEL_COLORS[id],
}));
