/** "Scan" on one row. Each row has its own scan state, so an error shows where it happened. */
import { Loader2 } from 'lucide-react';
import { SignupPromptDialog } from '@/components/signup-prompt-dialog';
import { UpgradePromptDialog } from '@/components/upgrade-prompt-dialog';
import { useScanLauncher } from '@/hooks/use-scan-launcher';
import { COPY } from '@/lib/ai-bots';
import { errorText, secondaryButton } from '../ai-visibility/styles';

export function ScanButton({ url, path }: { url: string; path: string }) {
  const scan = useScanLauncher('ai-bots-section');
  const { plan, reason, resetAt } = scan.upgradePromptData;
  return (
    <>
      {/* aria-disabled, not disabled: the focus stays here when the scan does not start. */}
      <button
        type="button"
        onClick={() => !scan.isAnalyzing && void scan.handleAnalyze(url)}
        aria-disabled={scan.isAnalyzing}
        aria-label={`${COPY.scan} ${path}`}
        className={`${secondaryButton} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
      >
        {scan.isAnalyzing && (
          <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        )}
        {scan.isAnalyzing ? COPY.scanning : COPY.scan}
      </button>
      {scan.analyzeError && (
        <p role="alert" className={`mt-1 max-w-[16rem] ${errorText}`}>
          {scan.analyzeError}
        </p>
      )}
      <SignupPromptDialog open={scan.showSignupPrompt} onOpenChange={scan.setShowSignupPrompt} />
      <UpgradePromptDialog
        open={scan.showUpgradePrompt}
        onOpenChange={scan.setShowUpgradePrompt}
        plan={plan}
        reason={reason}
        resetAt={resetAt}
      />
    </>
  );
}
