/** True when this server can send email: sendTransactionalEmail (server/auth.ts) needs both values. */
export function isEmailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM);
}
