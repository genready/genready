/**
 * An account the WordPress plugin made, before its owner set a password or
 * signed in with Google (spec 8.3). Existing accounts have created_via null,
 * so they are never unclaimed.
 */
export function isUnclaimed(user: {
  createdVia?: string | null;
  claimedAt?: Date | null;
}): boolean {
  return user.createdVia === 'wordpress' && !user.claimedAt;
}
