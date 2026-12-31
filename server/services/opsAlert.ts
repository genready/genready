/** One operator email for AI tracking alerts (spend, database size). Never throws. */
import { sendTransactionalEmail } from '../auth';
import { isEmailConfigured } from '../utils/emailConfigured';
import { escapeHtml } from '../utils/sanitization';

const SUBJECT_PREFIX = '[GenReady] ';

/**
 * Email the operator. The recipient is ALERT_EMAIL, else MAIL_FROM. A missing
 * recipient or a mailer error is logged (error class only) and swallowed: the
 * caller is a job that must go on. False means that no email went out.
 */
export async function sendOpsAlert(subject: string, text: string): Promise<boolean> {
  try {
    const to = process.env.ALERT_EMAIL || process.env.MAIL_FROM;
    if (!to || !isEmailConfigured()) {
      console.warn('[ops-alert] not sent: RESEND_API_KEY or MAIL_FROM is not configured');
      return false;
    }
    const html = `<div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 640px;">${escapeHtml(text).replace(/\n/g, '<br>')}</div>`;
    await sendTransactionalEmail({ to, subject: `${SUBJECT_PREFIX}${subject}`, html, text });
    return true;
  } catch (err) {
    console.error('[ops-alert] send failed:', err instanceof Error ? err.name : 'unknown');
    return false;
  }
}
