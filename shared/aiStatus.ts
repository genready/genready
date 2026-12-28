/**
 * Why a report has no AI text. Stored as `aiPromptResults.ai_status`; a report
 * that has AI text, and every report from before this existed, has no status.
 */
export type AiUnavailable = 'no_key' | 'key_refused' | 'limit_reached' | 'error';

/**
 * One line per reason, shown in place of the page description. The same text
 * is read by a visitor of the cloud and by someone who runs their own copy, so
 * it names the owner of the server and never tells the reader to add a key.
 */
export const AI_UNAVAILABLE_TEXT: Record<AiUnavailable, string> = {
  no_key: 'No AI text: this server has no AI key. The owner of the server can add one.',
  key_refused:
    'No AI text: the AI provider refused the key of this server. The owner of the server must check the key.',
  // An hour: until then, a scan of an unchanged page copies this report (contentHashService.ts).
  limit_reached:
    'No AI text: the AI key of this server reached its limit. Scan this page again after an hour.',
  // No advice: some of these errors do not go away, for example a retired model.
  error: 'No AI text: the request to the AI provider failed.',
};
