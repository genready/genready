import { selfHost } from '@/lib/self-host';
import { usePublicSettings } from './use-public-settings';

/**
 * False in a self-hosted copy without email: a page must then promise none.
 * Undefined until the server of a copy has answered. The cloud can always send.
 */
export function useCanEmail(): boolean | undefined {
  const own = selfHost() !== null;
  const { data, isPending } = usePublicSettings({ enabled: own });
  if (!own) return true;
  return isPending ? undefined : data?.emailConfigured !== false;
}
