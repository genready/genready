/**
 * The wordmark slot at the top of a cover: the logo, the text wordmark, or an
 * empty spacer that keeps the layout steady when white-label has neither a
 * logo nor a brand name. Shared by the site cover and the client report cover.
 */
import { usePrintBranding } from '../branding-context';

export function PrintWordmark() {
  const { wordmark, footerLabel } = usePrintBranding();

  if (wordmark.kind === 'logo') {
    return (
      <img
        src={wordmark.src}
        alt={footerLabel || 'Logo'}
        onError={(e) => {
          e.currentTarget.style.display = 'none';
        }}
        style={{
          maxHeight: '64px',
          maxWidth: '320px',
          objectFit: 'contain',
          marginBottom: '8px',
        }}
      />
    );
  }

  if (wordmark.kind === 'none') {
    return (
      <div
        data-wordmark-spacer
        aria-hidden="true"
        style={{ height: '38px', marginBottom: '8px' }}
      />
    );
  }

  return (
    <div
      style={{
        fontSize: '32px',
        fontWeight: 800,
        letterSpacing: wordmark.letterSpacing,
        color: wordmark.color,
        marginBottom: '8px',
        textAlign: 'center',
      }}
    >
      {wordmark.text}
    </div>
  );
}
