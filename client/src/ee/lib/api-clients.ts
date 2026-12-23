import type { QueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import type { BriefView, GapList } from '@shared/aiGapTypes';
import type { AiVisibilityOverview, OverviewRange } from '@shared/aiVisibilityTypes';
import type { InviteSent } from './api-team';

/** The message of an error, or the fallback for a value that is not an error. */
export const messageOf = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message ? err.message : fallback;

/** The answer of GET /api/ee/clients (server/ee/routes/clients.ts). */
export interface ClientUser {
  userId: string;
  name: string;
  email: string;
  suspended: boolean;
}

export interface ClientInvite {
  id: string;
  email: string;
  expiresAt: string;
  expired: boolean;
}

export interface ClientRow {
  id: string;
  name: string;
  createdAt: string;
  /** The live sites of the client. */
  domainIds: string[];
  users: ClientUser[];
  invites: ClientInvite[];
}

export const CLIENTS_KEY = ['/api/ee/clients'] as const;

const CLIENTS = '/api/ee/clients';

/**
 * A change to a client moves sites between clients, so the client list, the site
 * list and each single-site read (the PDF dialog shows the client name) are stale.
 */
export function refreshClientData(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: CLIENTS_KEY }),
    queryClient.invalidateQueries({ queryKey: ['domains'] }),
    queryClient.invalidateQueries({ queryKey: ['domain'] }),
  ]);
}

export const clientsApi = {
  list: async (): Promise<ClientRow[]> => {
    const res = await apiRequest(CLIENTS, 'GET');
    return ((await res.json()) as { clients: ClientRow[] }).clients;
  },
  create: async (name: string): Promise<{ id: string }> => {
    const res = await apiRequest(CLIENTS, 'POST', { name });
    return (await res.json()) as { id: string };
  },
  rename: async (id: string, name: string): Promise<void> => {
    await apiRequest(`${CLIENTS}/${id}`, 'PATCH', { name });
  },
  remove: async (id: string): Promise<void> => {
    await apiRequest(`${CLIENTS}/${id}`, 'DELETE');
  },
  setSites: async (id: string, domainIds: string[]): Promise<void> => {
    await apiRequest(`${CLIENTS}/${id}/sites`, 'PUT', { domainIds });
  },
  fromNames: async (): Promise<{ created: number; sitesAdded: number }> => {
    const res = await apiRequest(`${CLIENTS}/from-names`, 'POST');
    return (await res.json()) as { created: number; sitesAdded: number };
  },
  invite: async (id: string, email: string): Promise<InviteSent> => {
    const res = await apiRequest(`${CLIENTS}/${id}/invites`, 'POST', { email });
    return (await res.json()) as InviteSent;
  },
  resend: async (id: string, inviteId: string): Promise<{ emailSent: boolean }> => {
    const res = await apiRequest(`${CLIENTS}/${id}/invites/${inviteId}/resend`, 'POST');
    return (await res.json()) as { emailSent: boolean };
  },
  cancel: async (id: string, inviteId: string): Promise<void> => {
    await apiRequest(`${CLIENTS}/${id}/invites/${inviteId}`, 'DELETE');
  },
  removeUser: async (id: string, userId: string): Promise<void> => {
    await apiRequest(`${CLIENTS}/${id}/users/${userId}`, 'DELETE');
  },
};

/** The client portal (server/ee/routes/clientPortal.ts). Read-only. */
export interface PortalHeader {
  agency: { label: string; logo: string | null; accent: string };
  clientName: string;
}

export interface PortalSite {
  domainId: string;
  hostname: string;
  displayName: string;
  score: number | null;
  visibilityPct: number | null;
}

export interface PortalHome {
  header: PortalHeader;
  sites: PortalSite[];
}

export interface PortalFindings {
  open: number;
  verifiedInPeriod: number;
  regressions: {
    findingId: string;
    ruleId: string;
    label: string;
    primaryUrl: string | null;
    regressedAt: string;
  }[];
}

export type PortalGaps = Omit<GapList, 'briefsLeft' | 'monthLabel'>;

export interface PortalSiteView {
  site: { domainId: string; hostname: string; displayName: string; score: number | null };
  findings: PortalFindings;
  gaps: PortalGaps;
}

export type PortalVisibility = Pick<
  AiVisibilityOverview,
  'state' | 'latestWeek' | 'series' | 'markers' | 'topSources'
>;

export const PORTAL_KEY = ['/api/ee/client'] as const;
/** The header of every portal page. Its own route, so a site page never reads the site list. */
export const PORTAL_HEADER_KEY = ['/api/ee/client', 'header'] as const;
export const portalSiteKey = (domainId: string) => ['/api/ee/client', 'site', domainId] as const;
export const portalVisibilityKey = (domainId: string, range: OverviewRange) =>
  ['/api/ee/client', 'site', domainId, 'visibility', range] as const;
export const portalPlanKey = (domainId: string, briefId: string) =>
  ['/api/ee/client', 'site', domainId, 'plan', briefId] as const;

const PORTAL = '/api/ee/client';

export const portalApi = {
  header: async (): Promise<{ header: PortalHeader }> => {
    const res = await apiRequest(`${PORTAL}/header`, 'GET');
    return (await res.json()) as { header: PortalHeader };
  },
  home: async (): Promise<PortalHome> => {
    const res = await apiRequest(PORTAL, 'GET');
    return (await res.json()) as PortalHome;
  },
  site: async (domainId: string): Promise<PortalSiteView> => {
    const res = await apiRequest(`${PORTAL}/sites/${domainId}`, 'GET');
    return (await res.json()) as PortalSiteView;
  },
  visibility: async (domainId: string, range: OverviewRange): Promise<PortalVisibility> => {
    const res = await apiRequest(`${PORTAL}/sites/${domainId}/visibility?range=${range}`, 'GET');
    return (await res.json()) as PortalVisibility;
  },
  plan: async (domainId: string, briefId: string): Promise<BriefView> => {
    const res = await apiRequest(`${PORTAL}/sites/${domainId}/plans/${briefId}`, 'GET');
    return (await res.json()) as BriefView;
  },
};

/** The PDF of the client report of the owner side and of the portal side. */
export const clientReportPath = (clientId: string) => `${CLIENTS}/${clientId}/report.pdf`;
export const PORTAL_REPORT_PATH = `${PORTAL}/report.pdf`;

/**
 * Fetch a report PDF. A refusal (the limit of 10 renders an hour, a failed
 * render) throws an Error with the message that the server sent. A GET needs no
 * CSRF token, so this is a plain fetch like the other PDF downloads.
 */
export async function fetchReportPdf(path: string): Promise<{ blob: Blob; filename: string }> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: 'include' });
  } catch {
    // A network error has a browser text ("Failed to fetch"): the caller shows its fixed line.
    throw new Error('');
  }
  if (!res.ok) {
    let message = '';
    try {
      const body = (await res.json()) as { message?: unknown };
      if (typeof body.message === 'string') message = body.message;
    } catch {
      // The answer is not JSON: the caller shows its fixed line.
    }
    throw new Error(message);
  }
  const disposition = res.headers.get('Content-Disposition') ?? '';
  return {
    blob: await res.blob(),
    filename: disposition.match(/filename="?([^";]+)"?/)?.[1] ?? 'client-report.pdf',
  };
}
