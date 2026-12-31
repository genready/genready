import { useState } from 'react';
import { useLocation } from 'wouter';
import { reportPathFor } from '@/lib/app-paths';
import { analyzeUrl } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { classifyScanError } from '@/lib/scan-error';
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
 * error string. The server counts the scan (scan_started).
 */
export function useScanLauncher() {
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
      const response = await analyzeUrl(url);
      queryClient.invalidateQueries({ queryKey: ['/api/my-reports'] });
      setLocation(reportPathFor(response.jobId, isAuthenticated));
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
