import { useEffect, type ReactNode } from 'react';
import { BASE_URL, staticPageMeta } from '@shared/pageMeta';
import { Footer } from '@/components/footer';
import { Header } from '@/components/header';
import { JsonLd } from '@/components/json-ld';
import { SignupPromptDialog } from '@/components/signup-prompt-dialog';
import { UpgradePromptDialog } from '@/components/upgrade-prompt-dialog';
import { useScanLauncher } from '@/hooks/use-scan-launcher';
import { trackEvent } from '@/lib/analytics';
import { scrollToHash } from '@/lib/scroll-to-hash';
import { setPageSEO } from '@/lib/seo';
import { faqPage, type Question } from './questions';

/** The frame of a product page: header, footer, structured data, and the scan with its dialogs. */
export function ProductPage({
  path,
  name,
  questions,
  children,
}: {
  path: string;
  /** The name in the breadcrumb of the structured data. */
  name: string;
  questions: readonly Question[];
  children: (scan: ReturnType<typeof useScanLauncher>) => ReactNode;
}) {
  const scan = useScanLauncher(`${path.slice(1)}-page`);
  const meta = staticPageMeta(path)!;

  useEffect(() => {
    trackEvent('page_view', {
      referrer: document.referrer || null,
      path: window.location.pathname,
    });
    const { title, description } = staticPageMeta(path)!;
    setPageSEO({ title, description, path });
  }, [path]);

  // A link inside the app, for example /ai-visibility#places, does not jump by itself.
  useEffect(() => {
    scrollToHash(window.location.hash);
  }, []);

  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      faqPage(questions),
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'GenReady', item: BASE_URL },
          { '@type': 'ListItem', position: 2, name, item: meta.canonical },
        ],
      },
    ],
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <JsonLd data={data} />
      <Header />
      <SignupPromptDialog open={scan.showSignupPrompt} onOpenChange={scan.setShowSignupPrompt} />
      <UpgradePromptDialog
        open={scan.showUpgradePrompt}
        onOpenChange={scan.setShowUpgradePrompt}
        plan={scan.upgradePromptData.plan}
        reason={scan.upgradePromptData.reason}
        resetAt={scan.upgradePromptData.resetAt}
      />
      <main className="flex-1">{children(scan)}</main>
      <Footer />
    </div>
  );
}
