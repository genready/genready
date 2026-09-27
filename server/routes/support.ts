import { randomUUID } from 'crypto';
import { Router } from 'express';

const router = Router();

const SUPPORT_EMAIL = 'kris@genready.ai';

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
router.post('/api/support', async (req, res) => {
  try {
    const { name, email, subject, message } = req.body;

    if (!name?.trim() || !email?.trim() || !subject?.trim() || !message?.trim()) {
      return res.status(400).json({ message: 'All fields are required.' });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: 'Please enter a valid email address.' });
    }

    if (message.trim().length < 20) {
      return res.status(400).json({ message: 'Message must be at least 20 characters.' });
    }

    const resendApiKey = process.env.RESEND_API_KEY;
    const fromEmail = process.env.MAIL_FROM || 'no-reply@genready.ai';

    if (!resendApiKey) {
      console.error('Support ticket: RESEND_API_KEY not configured');
      return res.status(500).json({
        message: 'Email service is not configured. Please email kris@genready.ai directly.',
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

    const confirmationHtml = `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
        <h2 style="margin-bottom: 4px; color: #1e40af;">We got your message</h2>
        <p style="margin: 0 0 20px; color: #6b7280; font-size: 14px;">Thanks for reaching out to GenReady support, ${safeName}. We'll get back to you shortly.</p>
        <div style="padding: 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;">
          <p style="margin: 0 0 8px; font-weight: 600; font-size: 14px;">Subject</p>
          <p style="margin: 0 0 16px; font-size: 14px;">${safeSubject}</p>
          <p style="margin: 0 0 8px; font-weight: 600; font-size: 14px;">Your message</p>
          <p style="margin: 0; white-space: pre-wrap; font-size: 14px;">${safeMessage}</p>
        </div>
        <p style="margin-top: 20px; font-size: 12px; color: #9ca3af;">Reply directly to this email to add more details — it'll go straight to our support inbox and stay attached to this conversation.</p>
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
      subject: emailSubject,
      html: confirmationHtml,
      text: `Hi ${name},\n\nWe got your message and will get back to you shortly.\n\nSubject: ${subject}\n\nYour message:\n${message}\n\nReply to this email to add more details.`,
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
          'Failed to send your message. Please try again or email kris@genready.ai directly.',
      });
    }

    if (confirmationResult.status === 'rejected') {
      console.error('Support ticket: user confirmation failed:', confirmationResult.reason);
    }

    res.json({ message: "Your support ticket has been submitted. We'll get back to you shortly!" });
  } catch (error) {
    console.error('Support ticket error:', error);
    res
      .status(500)
      .json({ message: 'An unexpected error occurred. Please email kris@genready.ai directly.' });
  }
});

export default router;
