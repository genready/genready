/**
 * TXT lookups for domain verification, asked of the domain's own name servers.
 *
 * Through the host's resolver, a Verify click made before the record existed
 * cached "no TXT record" for the zone's negative TTL (1,800 s on Cloudflare),
 * so a record that public resolvers already returned stayed invisible to us
 * for up to 30 minutes. The authoritative servers answer from the zone itself.
 * If they cannot be reached, the system resolver still answers.
 */
import { promises as dns } from 'dns';

type TxtLookup = (hostname: string) => Promise<string[][]>;

export interface TxtLookupDeps {
  resolveNs: (name: string) => Promise<string[]>;
  resolve4: (host: string) => Promise<string[]>;
  /** A TXT lookup that asks only these servers. */
  txtVia: (servers: string[]) => TxtLookup;
  fallback: TxtLookup;
}

/** Answers that mean the servers replied: the record is not there. */
const AUTHORITATIVE_NO = new Set(['ENODATA', 'ENOTFOUND']);

const defaultDeps: TxtLookupDeps = {
  resolveNs: (name) => dns.resolveNs(name),
  resolve4: (host) => dns.resolve4(host),
  txtVia: (servers) => {
    const resolver = new dns.Resolver({ timeout: 3000, tries: 1 });
    resolver.setServers(servers);
    return (hostname) => resolver.resolveTxt(hostname);
  },
  fallback: (hostname) => dns.resolveTxt(hostname),
};

/** The hostname, then each parent with at least two labels. */
function zoneCandidates(hostname: string): string[] {
  const labels = hostname.split('.');
  const out: string[] = [];
  for (let i = 0; i <= labels.length - 2; i++) out.push(labels.slice(i).join('.'));
  return out;
}

async function nameServerIps(hostname: string, deps: TxtLookupDeps): Promise<string[]> {
  for (const zone of zoneCandidates(hostname)) {
    const ns = await deps.resolveNs(zone).catch(() => [] as string[]);
    if (ns.length === 0) continue;
    const ips = await Promise.allSettled(ns.map((host) => deps.resolve4(host)));
    return ips.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  }
  return [];
}

export async function resolveTxtAuthoritative(
  hostname: string,
  deps: TxtLookupDeps = defaultDeps,
): Promise<string[][]> {
  const servers = await nameServerIps(hostname, deps);
  if (servers.length === 0) return deps.fallback(hostname);
  try {
    return await deps.txtVia(servers)(hostname);
  } catch (err) {
    if (AUTHORITATIVE_NO.has((err as { code?: string }).code ?? '')) throw err;
    return deps.fallback(hostname);
  }
}
