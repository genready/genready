import {
  issuesFromDetails,
  problemAdvice,
  type PreferenceAdvice,
} from '@shared/aiUsagePreferences';

interface DetectorResult {
  status: 'detected' | 'not_detected' | 'unknown';
  message: string;
  details?: Record<string, unknown>;
}

export interface AiUsageRow {
  /** False for reports from before the check existed. */
  checked: boolean;
  rawValue: string;
  message: string;
  problems: PreferenceAdvice[];
  hasErrors: boolean;
}

const RAW_VALUES: Record<DetectorResult['status'], string> = {
  detected: 'Declared',
  not_detected: 'Not declared',
  unknown: 'Check failed',
};

/** Everything the AI usage preferences row shows, from the stored result. */
export function aiUsageRow(result: DetectorResult | undefined): AiUsageRow {
  if (!result) {
    return {
      checked: false,
      rawValue: 'Not checked',
      message: 'Scan the page again to get this check.',
      problems: [],
      hasErrors: false,
    };
  }
  const problems = problemAdvice(issuesFromDetails(result.details));
  return {
    checked: true,
    rawValue: RAW_VALUES[result.status],
    message: result.message,
    problems,
    hasErrors: problems.some((p) => p.severity !== 'low'),
  };
}
