import { apiRequest } from '@/lib/queryClient';

/** The answer of GET /api/ee/team (server/ee/routes/team.ts). */
export interface TeamMember {
  userId: string;
  name: string;
  email: string;
  suspended: boolean;
  createdAt: string;
}

export interface TeamInvite {
  id: string;
  email: string;
  expiresAt: string;
  expired: boolean;
}

export interface TeamView {
  seats: number;
  used: number;
  owner: { name: string; email: string };
  members: TeamMember[];
  invites: TeamInvite[];
  canManage: boolean;
}

export interface InviteSent {
  inviteId: string;
  emailSent: boolean;
}

/** The answer of GET /api/ee/invites/:token. The email is masked. */
export interface InviteInfo {
  agencyName: string;
  role: 'member' | 'client';
  clientName: string | null;
  email: string;
  userExists: boolean;
}

export const TEAM_KEY = ['/api/ee/team'] as const;

const TEAM = '/api/ee/team';
const inviteUrl = (token: string) => `/api/ee/invites/${encodeURIComponent(token)}`;

export const teamApi = {
  get: async (): Promise<TeamView> => {
    const res = await apiRequest(TEAM, 'GET');
    return (await res.json()) as TeamView;
  },
  invite: async (email: string): Promise<InviteSent> => {
    const res = await apiRequest(`${TEAM}/invites`, 'POST', { email });
    return (await res.json()) as InviteSent;
  },
  resend: async (id: string): Promise<{ emailSent: boolean }> => {
    const res = await apiRequest(`${TEAM}/invites/${id}/resend`, 'POST');
    return (await res.json()) as { emailSent: boolean };
  },
  cancel: async (id: string): Promise<void> => {
    await apiRequest(`${TEAM}/invites/${id}`, 'DELETE');
  },
  remove: async (userId: string): Promise<void> => {
    await apiRequest(`${TEAM}/members/${userId}`, 'DELETE');
  },
  setActive: async (userIds: string[]): Promise<TeamView> => {
    const res = await apiRequest(`${TEAM}/active`, 'PUT', { userIds });
    return (await res.json()) as TeamView;
  },
  leave: async (): Promise<void> => {
    await apiRequest(`${TEAM}/leave`, 'POST');
  },
};

export const inviteApi = {
  read: async (token: string): Promise<InviteInfo> => {
    const res = await apiRequest(inviteUrl(token), 'GET');
    return (await res.json()) as InviteInfo;
  },
  accept: async (token: string): Promise<{ role: 'member' | 'client' }> => {
    const res = await apiRequest(`${inviteUrl(token)}/accept`, 'POST');
    return (await res.json()) as { role: 'member' | 'client' };
  },
  signUp: async (
    token: string,
    body: { username: string; password: string; marketingConsent: boolean },
  ): Promise<{ role: 'member' | 'client' }> => {
    const res = await apiRequest(`${inviteUrl(token)}/signup`, 'POST', body);
    return (await res.json()) as { role: 'member' | 'client' };
  },
};

/** Where a person lands after joining. */
export function homeFor(role: 'member' | 'client'): string {
  return role === 'client' ? '/client' : '/dashboard';
}
