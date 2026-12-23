/**
 * Branding slots for a print document.
 *
 * The server resolves branding (server/utils/pdfBranding.ts) and passes it in
 * the print URL; this parses it back. Print code reads slots and never asks
 * which variant it is in, which is what keeps the GenReady and white-label
 * documents structurally identical.
 */
import { createContext, useContext, type ReactNode } from 'react';
import {
  DEFAULT_ACCENT,
  GENREADY_TAGLINE,
  GENREADY_CREDIT,
  GENREADY_FOOTER,
  GENREADY_WORDMARK,
  GENREADY_TITLE_PREFIX,
  GENREADY_WORDMARK_TRACKING,
  WHITELABEL_WORDMARK_TRACKING,
  WHITELABEL_WORDMARK_COLOR,
} from '@shared/printBranding';

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export interface PrintBranding {
  variant: 'genready' | 'whitelabel';
  wordmark:
    | { kind: 'logo'; src: string }
    | { kind: 'text'; text: string; letterSpacing: string; color: string }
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
   * GenReady variant, the agency brand name on white-label, null (line left
   * out) when the agency has no brand name. Mirrors
   * server/utils/pdfBranding.ts's ResolvedBranding.preparedByName; kept a
   * distinct slot from footerLabel even though white-label happens to
   * share the same value today.
   */
  preparedByName: string | null;
  clientName: string | null;
}

/** Logos are served from our own uploads mount; anything else is not a logo. */
function safeLogo(value: string | null): string | null {
  return value && value.startsWith('/attached_assets/uploads/') ? value : null;
}

export function parsePrintBranding(search: string): PrintBranding {
  const params = new URLSearchParams(search);
  const clientName = params.get('client')?.trim() || null;

  if (params.get('wl') !== '1') {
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
      clientName,
    };
  }

  const label = params.get('brand')?.trim() || '';
  const logo = safeLogo(params.get('logo'));
  const color = params.get('color') || '';

  let wordmark: PrintBranding['wordmark'] = { kind: 'none' };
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
    titlePrefix: label || 'Report',
    preparedByName: label || null,
    clientName,
  };
}

const BrandingContext = createContext<PrintBranding>(parsePrintBranding(''));

export function PrintBrandingProvider({
  branding,
  children,
}: {
  branding: PrintBranding;
  children: ReactNode;
}) {
  return <BrandingContext.Provider value={branding}>{children}</BrandingContext.Provider>;
}

export function usePrintBranding(): PrintBranding {
  return useContext(BrandingContext);
}
