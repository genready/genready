/**
 * The only place PDF branding ownership and slot values are decided.
 *
 * Nothing else may read brandName / brandLogo / brandColor. Branding reaches
 * the rest of the system only as a ResolvedBranding, which is why the two
 * document variants cannot structurally drift.
 */
import { hasFeature } from '@shared/plans';
import {
  DEFAULT_ACCENT,
  GENREADY_TAGLINE,
  GENREADY_CREDIT,
  GENREADY_FOOTER,
  GENREADY_WORDMARK,
  GENREADY_TITLE_PREFIX,
  GENREADY_FILENAME_SLUG,
  GENREADY_WORDMARK_TRACKING,
  WHITELABEL_WORDMARK_TRACKING,
  WHITELABEL_WORDMARK_COLOR,
} from '@shared/printBranding';

export { DEFAULT_ACCENT };

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const NEUTRAL_TITLE = 'Report';

export interface ResolvedBranding {
  variant: 'genready' | 'whitelabel';
  wordmark:
    | { kind: 'logo'; src: string }
    | { kind: 'text'; text: string; letterSpacing: string; color: string }
    /** White-label with no logo and no brand name: the slot stays empty. */
    | { kind: 'none' };
  accent: string;
  tagline: string | null;
  showQr: boolean;
  creditLine: string | null;
  headerLabel: string;
  footerLabel: string;
  titlePrefix: string;
  /**
   * Who the cover's "Prepared by" line credits - GenReady itself on the
   * GenReady variant, the agency brand name on white-label. null when the
   * agency has no brand name: the line is left out. The account name of a
   * person is never used here. Distinct from footerLabel
   * (running-footer chrome) even though white-label happens to share the
   * same value: footerLabel was never a company name, and the two slots
   * must not be allowed to drift just because they match today.
   */
  preparedByName: string | null;
  filenameSlug: string;
  clientName: string | null;
}

export interface BrandingInput {
  plan: string | null | undefined;
  user: {
    id?: string;
    name?: string | null;
    brandName?: string | null;
    brandLogo?: string | null;
    brandColor?: string | null;
  };
  clientName?: string | null;
}

/**
 * The entity branding belongs to: the account owner. Callers pass the owner id
 * (req.account.ownerId), so every seat of a team shares the cache of the
 * company's branding. The print layer and the cache need no other change.
 */
export function brandingAccountId(user: { id?: string }): string {
  return user.id ?? 'anon';
}

/** The name of the agency on a user row: the brand name, else the account name, else a fixed label. */
export function agencyName(user: BrandingInput['user']): string {
  return (user.brandName || user.name || 'Your agency').trim();
}

/** The brand fields of a user row, for the answer of GET /api/auth/user. */
export function brandFields(user: BrandingInput['user']): {
  brandName: string | null;
  brandLogo: string | null;
  brandColor: string | null;
} {
  return {
    brandName: user.brandName ?? null,
    brandLogo: user.brandLogo ?? null,
    brandColor: user.brandColor ?? null,
  };
}

/** Slugify a brand name to an ASCII filename segment. */
export function brandSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'report';
}

export function resolveBranding(input: BrandingInput): ResolvedBranding {
  const clientName = input.clientName?.trim() || null;

  if (!hasFeature(input.plan, 'report.whiteLabel')) {
    return {
      variant: 'genready',
      wordmark: {
        kind: 'text',
        text: GENREADY_WORDMARK,
        letterSpacing: GENREADY_WORDMARK_TRACKING,
        color: DEFAULT_ACCENT,
      },
      accent: DEFAULT_ACCENT,
      tagline: GENREADY_TAGLINE,
      showQr: true,
      creditLine: GENREADY_CREDIT,
      headerLabel: GENREADY_WORDMARK,
      footerLabel: GENREADY_FOOTER,
      titlePrefix: GENREADY_TITLE_PREFIX,
      preparedByName: GENREADY_TITLE_PREFIX,
      filenameSlug: GENREADY_FILENAME_SLUG,
      clientName,
    };
  }

  // The brand name only. The account name of the person is never a brand.
  const label = (input.user.brandName ?? '').trim();
  const logo = input.user.brandLogo || '';
  const color = input.user.brandColor || '';

  let wordmark: ResolvedBranding['wordmark'] = { kind: 'none' };
  if (logo) wordmark = { kind: 'logo', src: logo };
  else if (label) {
    wordmark = {
      kind: 'text',
      text: label,
      letterSpacing: WHITELABEL_WORDMARK_TRACKING,
      color: WHITELABEL_WORDMARK_COLOR,
    };
  }

  return {
    variant: 'whitelabel',
    wordmark,
    accent: HEX_COLOR.test(color) ? color : DEFAULT_ACCENT,
    tagline: null,
    showQr: false,
    creditLine: null,
    headerLabel: label ? label.toUpperCase() : (clientName ?? '').toUpperCase(),
    footerLabel: label,
    titlePrefix: label || NEUTRAL_TITLE,
    preparedByName: label || null,
    filenameSlug: brandSlug(label),
    clientName,
  };
}
