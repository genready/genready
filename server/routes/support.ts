import { randomUUID } from 'crypto';
import { Router, type Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { isSelfHosted } from '../selfHost/mode';

const router = Router();

// Anyone can send this form, and it mails an address nobody verified
// (security audit run-2). So: a per-IP limit, bounded single-line fields, and
// a confirmation that never repeats what the caller typed.

/** Same rule as getClientIp: req.ip behind trust proxy, loopback is internal. */
function supportClientKey(req: Request): string {
  return (req.ip ?? '').replace(/^::ffff:/, '');
}
const isLoopback = (ip: string) => !ip || ip === '127.0.0.1' || ip === '::1';

const supportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  // One host gets a whole IPv6 /64, so its addresses share one budget (audit run-3).
  keyGenerator: (req) => ipKeyGenerator(supportClientKey(req), 64),
  skip: (req) => isLoopback(supportClientKey(req)),
  validate: { ip: false, keyGeneratorIpFallback: false },
  message: {
    message: 'Too many support requests. Please try again later or email support@genready.ai.',
  },
});

const singleLine = (max: number, label: string) =>
  z
    .string({ required_error: 'All fields are required.' })
    .trim()
    .min(1, 'All fields are required.')
    .max(max, `${label} is too long.`)
    .refine((v) => !/[\r\n]/.test(v), `${label} must be on one line.`);

const supportSchema = z.object({
  name: singleLine(100, 'Name'),
  email: z
    .string({ required_error: 'All fields are required.' })
    .trim()
    .max(254, 'Please enter a valid email address.')
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please enter a valid email address.'),
  subject: singleLine(200, 'Subject'),
  message: z
    .string({ required_error: 'All fields are required.' })
    .trim()
    .min(20, 'Message must be at least 20 characters.')
    .max(5000, 'Message is too long (5000 characters at most).'),
});

const SUPPORT_EMAIL = 'support@genready.ai';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface ResendEmailPayload {
  from: string;
  to: string[];
  reply_to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
}

async function sendEmail(resendApiKey: string, payload: ResendEmailPayload): Promise<void> {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Resend error (${response.status}): ${err}`);
  }
}

// Support ticket
router.post('/api/support', supportLimiter, async (req, res) => {
  // The form sends an email to us. A self-hosted copy sends us nothing.
  if (isSelfHosted()) return res.status(404).json({ message: 'Not found' });
  try {
    const parsed = supportSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res
        .status(400)
        .json({ message: parsed.error.errors[0]?.message ?? 'All fields are required.' });
    }
    const { name, email, subject, message } = parsed.data;

    const resendApiKey = process.env.RESEND_API_KEY;
    const fromEmail = process.env.MAIL_FROM || 'no-reply@genready.ai';

    if (!resendApiKey) {
      console.error('Support ticket: RESEND_API_KEY not configured');
      return res.status(500).json({
        message: 'Email service is not configured. Please email support@genready.ai directly.',
      });
    }

    const safeName = escapeHtml(name);
    const safeEmail = escapeHtml(email);
    const safeSubject = escapeHtml(subject);
    const safeMessage = escapeHtml(message).replace(/\n/g, '<br>');

    const emailSubject = `[Support] ${subject}`;
    // Shared synthetic thread reference so the admin's reply (sent straight to
    // the user via reply_to) and the user's confirmation land in the same
    // mail thread on both ends, even though they're delivered to different inboxes.
    const threadRef = `<ticket-${randomUUID()}@genready.ai>`;
    const threadHeaders = { 'In-Reply-To': threadRef, References: threadRef };

    const adminHtml = `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
        <h2 style="margin-bottom: 4px; color: #1e40af;">New Support Ticket — GenReady</h2>
        <p style="margin: 0 0 20px; color: #6b7280; font-size: 14px;">Submitted via genready.ai/support</p>
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr><td style="padding: 8px 12px; background: #f8fafc; font-weight: 600; width: 100px; border: 1px solid #e2e8f0;">Name</td><td style="padding: 8px 12px; border: 1px solid #e2e8f0;">${safeName}</td></tr>
          <tr><td style="padding: 8px 12px; background: #f8fafc; font-weight: 600; border: 1px solid #e2e8f0;">Email</td><td style="padding: 8px 12px; border: 1px solid #e2e8f0;"><a href="mailto:${safeEmail}" style="color: #1e40af;">${safeEmail}</a></td></tr>
          <tr><td style="padding: 8px 12px; background: #f8fafc; font-weight: 600; border: 1px solid #e2e8f0;">Subject</td><td style="padding: 8px 12px; border: 1px solid #e2e8f0;">${safeSubject}</td></tr>
        </table>
        <div style="margin-top: 16px; padding: 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;">
          <p style="margin: 0 0 8px; font-weight: 600; font-size: 14px;">Message</p>
          <p style="margin: 0; white-space: pre-wrap; font-size: 14px;">${safeMessage}</p>
        </div>
        <p style="margin-top: 20px; font-size: 12px; color: #9ca3af;">Reply directly to this email to respond to the user.</p>
      </div>
    `;

    // Fixed text only: this goes to an address nobody verified, so it must not
    // carry the caller's name, subject or message (security audit run-2).
    const confirmationSubject = 'We received your GenReady support request';
    const confirmationHtml = `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
        <h2 style="margin-bottom: 4px; color: #1e40af;">We got your message</h2>
        <p style="margin: 0 0 20px; color: #6b7280; font-size: 14px;">Thanks for contacting GenReady support. We will reply to this address soon.</p>
        <p style="margin-top: 20px; font-size: 12px; color: #9ca3af;">Reply directly to this email to add more details. Your reply goes to our support inbox and stays attached to this conversation.</p>
        <p style="margin-top: 12px; font-size: 12px; color: #9ca3af;">If you did not contact GenReady support, you can ignore this email.</p>
      </div>
    `;

    const adminSend = sendEmail(resendApiKey, {
      from: fromEmail,
      to: [SUPPORT_EMAIL],
      reply_to: email,
      subject: emailSubject,
      html: adminHtml,
      text: `Name: ${name}\nEmail: ${email}\nSubject: ${subject}\n\nMessage:\n${message}`,
      headers: threadHeaders,
    });

    const confirmationSend = sendEmail(resendApiKey, {
      from: fromEmail,
      to: [email],
      reply_to: SUPPORT_EMAIL,
      subject: confirmationSubject,
      html: confirmationHtml,
      text: 'Thanks for contacting GenReady support. We will reply to this address soon.\n\nReply to this email to add more details.\n\nIf you did not contact GenReady support, you can ignore this email.',
      headers: threadHeaders,
    });

    const [adminResult, confirmationResult] = await Promise.allSettled([
      adminSend,
      confirmationSend,
    ]);

    if (adminResult.status === 'rejected') {
      console.error('Support ticket: admin notification failed:', adminResult.reason);
      return res.status(500).json({
        message:
          'Failed to send your message. Please try again or email support@genready.ai directly.',
      });
    }

    if (confirmationResult.status === 'rejected') {
      console.error('Support ticket: user confirmation failed:', confirmationResult.reason);
    }

    res.json({ message: "Your support ticket has been submitted. We'll get back to you shortly!" });
  } catch (error) {
    console.error('Support ticket error:', error);
    res.status(500).json({
      message: 'An unexpected error occurred. Please email support@genready.ai directly.',
    });
  }
});

export default router;
