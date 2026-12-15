/** One operator email for AI tracking alerts (spend, database size). Never throws. */
import { sendTransactionalEmail } from '../auth';

const SUBJECT_PREFIX = '[GenReady] ';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Email the operator. The recipient is ALERT_EMAIL, else MAIL_FROM. A missing
 * recipient or a mailer error is logged (error class only) and swallowed: the
 * caller is a job that must go on.
 */
export async function sendOpsAlert(subject: string, text: string): Promise<void> {
  try {
    const to = process.env.ALERT_EMAIL || process.env.MAIL_FROM;
    if (!to) {
      console.warn('[ops-alert] not sent: no ALERT_EMAIL or MAIL_FROM configured');
      return;
    }
    const html = `<div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 640px;">${escapeHtml(text).replace(/\n/g, '<br>')}</div>`;
    await sendTransactionalEmail({ to, subject: `${SUBJECT_PREFIX}${subject}`, html, text });
  } catch (err) {
    console.error('[ops-alert] send failed:', err instanceof Error ? err.name : 'unknown');
  }
}
