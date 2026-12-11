import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { decryptSecret } from '../../lib/crypto';
import { searchConsoleConnections } from '@shared/schemas/searchConsole';
import { GrantRevokedError, getAccessToken } from './googleClient';

/**
 * Run `fn` with a fresh access token for a connection. When Google reports
 * the grant revoked, mark the connection revoked and rethrow so the caller
 * can react. Errors never carry the token: only fixed text is stored.
 */
export async function withAccessToken<T>(
  connectionId: string,
  fn: (token: string) => Promise<T>,
): Promise<T> {
  const [connection] = await db
    .select()
    .from(searchConsoleConnections)
    .where(eq(searchConsoleConnections.id, connectionId))
    .limit(1);
  if (!connection) throw new Error('Search Console connection not found');

  try {
    const refreshToken = decryptSecret(connection.refreshTokenEnc, 'SEARCH_CONSOLE_TOKEN_KEY');
    const accessToken = await getAccessToken(refreshToken);
    return await fn(accessToken);
  } catch (err) {
    if (err instanceof GrantRevokedError) {
      await db
        .update(searchConsoleConnections)
        .set({
          status: 'revoked',
          lastError: 'Google access was revoked or expired.',
          updatedAt: new Date(),
        })
        .where(eq(searchConsoleConnections.id, connectionId));
    }
    throw err;
  }
}
