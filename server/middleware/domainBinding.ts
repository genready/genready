/**
 * One-site credentials (WordPress plugin grants and one-site API keys).
 *
 * A bound credential may only see and change its own domain. Every refusal is
 * a plain 404, so a credential cannot probe which other sites the account has.
 */
import type { Response } from 'express';
import { normalizeHostname, getDomain } from '../services/domainService';
import { apiError } from '../utils/apiResponse';
import type { ApiKeyAuthenticatedRequest } from './apiKeyAuth';

export interface Binding {
  domainId: string | null;
  hostname: string | null;
}

/** The comparable host of a URL (lower case, no `www.`), or null if it has none. */
export function hostOf(url: string): string | null {
  try {
    return normalizeHostname(new URL(url).hostname);
  } catch {
    return null;
  }
}

export function bindingAllowsHost(binding: Binding, host: string | null): boolean {
  if (!binding.domainId) return true;
  return host !== null && binding.hostname !== null && host === binding.hostname;
}

/** Whether a domain id is the bound one. A bound credential whose domain is gone gets none. */
export function bindingAllowsDomainId(binding: Binding, domainId: string): boolean {
  if (!binding.domainId) return true;
  return binding.hostname !== null && domainId === binding.domainId;
}

/**
 * Whether a stored finding's owner key (`domain:<uuid>` or `origin:<origin>`,
 * see findings/store.ts) belongs to the bound site.
 */
export function bindingAllowsOwnerKey(binding: Binding, ownerKey: string): boolean {
  if (!binding.domainId) return true;
  if (binding.hostname === null) return false;
  if (ownerKey.startsWith('domain:')) return ownerKey.slice('domain:'.length) === binding.domainId;
  if (ownerKey.startsWith('origin:')) {
    return bindingAllowsHost(binding, hostOf(ownerKey.slice('origin:'.length)));
  }
  return false;
}

const resolved = new WeakMap<object, Binding>();

export async function resolveBinding(req: ApiKeyAuthenticatedRequest): Promise<Binding> {
  const cached = resolved.get(req);
  if (cached) return cached;
  const domainId = req.apiKey?.domainId ?? null;
  let binding: Binding = { domainId: null, hostname: null };
  if (domainId) {
    const domain = await getDomain(domainId);
    // A bound credential whose domain is gone, archived or owned by another
    // account sees nothing (defense in depth against a bug in bound-key creation).
    // The site belongs to the account owner, not to the person who made the key
    // (a member's key is bound to an owner site). No account: it sees nothing.
    let hostname: string | null = null;
    const ownerId = req.account?.ownerId;
    if (domain && !domain.archivedAt && ownerId !== undefined && domain.userId === ownerId) {
      try {
        hostname = normalizeHostname(domain.hostname);
      } catch {
        hostname = null;
      }
    }
    binding = { domainId, hostname };
  }
  resolved.set(req, binding);
  return binding;
}

/**
 * The refusal for another site's resource. Pass the message the route's own
 * not-found branch uses: the two must be byte-identical, or a bound credential
 * could tell "another site of this account" from "missing" by the wording.
 */
export function boundNotFound(res: Response, message = 'Not found') {
  return apiError(res, 404, 'NOT_FOUND', message);
}
