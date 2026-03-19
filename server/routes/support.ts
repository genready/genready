import { Router } from "express";

const router = Router();

// Support ticket
router.post("/api/support", async (req, res) => {
  try {
    const { name, email, subject, message } = req.body;

    if (!name?.trim() || !email?.trim() || !subject?.trim() || !message?.trim()) {
      return res.status(400).json({ message: "All fields are required." });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: "Please enter a valid email address." });
    }

    if (message.trim().length < 20) {
      return res.status(400).json({ message: "Message must be at least 20 characters." });
    }

    const resendApiKey = process.env.RESEND_API_KEY;
    const fromEmail = process.env.MAIL_FROM || "no-reply@genready.ai";

    if (!resendApiKey) {
      console.error("Support ticket: RESEND_API_KEY not configured");
      return res.status(500).json({ message: "Email service is not configured. Please email kris@genready.ai directly." });
    }

    const html = `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
        <h2 style="margin-bottom: 4px; color: #1e40af;">New Support Ticket — GenReady</h2>
        <p style="margin: 0 0 20px; color: #6b7280; font-size: 14px;">Submitted via genready.ai/support</p>
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr><td style="padding: 8px 12px; background: #f8fafc; font-weight: 600; width: 100px; border: 1px solid #e2e8f0;">Name</td><td style="padding: 8px 12px; border: 1px solid #e2e8f0;">${name}</td></tr>
          <tr><td style="padding: 8px 12px; background: #f8fafc; font-weight: 600; border: 1px solid #e2e8f0;">Email</td><td style="padding: 8px 12px; border: 1px solid #e2e8f0;"><a href="mailto:${email}" style="color: #1e40af;">${email}</a></td></tr>
          <tr><td style="padding: 8px 12px; background: #f8fafc; font-weight: 600; border: 1px solid #e2e8f0;">Subject</td><td style="padding: 8px 12px; border: 1px solid #e2e8f0;">${subject}</td></tr>
        </table>
        <div style="margin-top: 16px; padding: 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;">
          <p style="margin: 0 0 8px; font-weight: 600; font-size: 14px;">Message</p>
          <p style="margin: 0; white-space: pre-wrap; font-size: 14px;">${message.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>
        </div>
        <p style="margin-top: 20px; font-size: 12px; color: #9ca3af;">Reply directly to this email to respond to the user.</p>
      </div>
    `;

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: ['kris@genready.ai'],
        reply_to: email,
        subject: `[Support] ${subject}`,
        html,
        text: `Name: ${name}\nEmail: ${email}\nSubject: ${subject}\n\nMessage:\n${message}`,
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      console.error("Resend error:", err);
      return res.status(500).json({ message: "Failed to send your message. Please try again or email kris@genready.ai directly." });
    }

    res.json({ message: "Your support ticket has been submitted. We'll get back to you shortly!" });
  } catch (error) {
    console.error("Support ticket error:", error);
    res.status(500).json({ message: "An unexpected error occurred. Please email kris@genready.ai directly." });
  }
});

export default router;
