import { useState } from 'react';
import { useLocation } from 'wouter';
import { appReportPath, publicReportPath } from '@/lib/app-paths';
import { analyzeUrl } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { classifyScanError } from '@/lib/scan-error';
import { trackEvent } from '@/lib/analytics';
import { useAuth } from '@/hooks/use-auth';

export interface UpgradePromptData {
  reason?: 'daily_exhausted' | 'monthly_exhausted';
  resetAt?: string | null;
  used?: number;
  limit?: number;
  plan?: string;
}

/**
 * The scan submit flow shared by the homepage and the marketing landing
 * pages: kick off an analysis, route to its report, and translate the
 * guardrail errors into the signup / upgrade dialogs instead of a raw
 * error string.
 *
 * `source` is passed through to the scan_started event so we can tell which
 * page a scan was launched from.
 */
export function useScanLauncher(source: string) {
  const [, setLocation] = useLocation();
  const { isAuthenticated } = useAuth();
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [showSignupPrompt, setShowSignupPrompt] = useState(false);
  const [showUpgradePrompt, setShowUpgradePrompt] = useState(false);
  const [upgradePromptData, setUpgradePromptData] = useState<UpgradePromptData>({});

  const handleAnalyze = async (url: string) => {
    setIsAnalyzing(true);
    setAnalyzeError(null);

    try {
      let domain = '';
      try {
        domain = new URL(url.startsWith('http') ? url : `https://${url}`).hostname;
      } catch {
        // An unparseable URL just means no domain dimension on the event;
        // the server validates the URL itself.
      }
      trackEvent('scan_started', { url, domain, source });
      const response = await analyzeUrl(url);
      queryClient.invalidateQueries({ queryKey: ['/api/my-reports'] });
      setLocation((isAuthenticated ? appReportPath : publicReportPath)(response.jobId));
    } catch (error: unknown) {
      const action = classifyScanError(error);
      if (action.kind === 'signup') {
        setShowSignupPrompt(true);
      } else if (action.kind === 'upgrade') {
        setUpgradePromptData({
          reason: 'daily_exhausted',
          resetAt: action.resetAt,
          plan: action.plan,
        });
        setShowUpgradePrompt(true);
      } else {
        setAnalyzeError(action.message);
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  return {
    handleAnalyze,
    isAnalyzing,
    analyzeError,
    clearError: () => setAnalyzeError(null),
    showSignupPrompt,
    setShowSignupPrompt,
    showUpgradePrompt,
    setShowUpgradePrompt,
    upgradePromptData,
  };
}
