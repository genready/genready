/**
 * Pure helpers for the Delete account dialog (Profile > Account). Kept out of
 * the component so the confirmation rule and the error mapping are tested
 * without rendering React.
 */

export interface DeletionConfirmation {
  typedEmail: string;
  accountEmail: string;
  needsPassword: boolean;
  password: string;
}

/** Mirrors the server: email compared trimmed and case-insensitively. */
export function canSubmitDeletion(c: DeletionConfirmation): boolean {
  const emailOk = c.typedEmail.trim().toLowerCase() === c.accountEmail.trim().toLowerCase();
  return emailOk && (!c.needsPassword || c.password.length > 0);
}

export interface DeletionErrorView {
  message: string;
  showBillingLink: boolean;
}

/** What to show when DELETE /api/account refuses or fails. */
export function describeDeletionError(error: unknown): DeletionErrorView {
  const body = (error as { body?: { code?: string; message?: string } } | null)?.body;
  if (body?.message) {
    return { message: body.message, showBillingLink: body.code === 'SUBSCRIPTION_ACTIVE' };
  }
  return {
    message:
      "We couldn't reach the server, so nothing was deleted. Check your connection and try again.",
    showBillingLink: false,
  };
}
