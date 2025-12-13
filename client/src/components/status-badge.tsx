import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type MetricStatus = "excellent" | "good" | "warning" | "critical" | "excluded";
type CrawlabilityStatus = "Pass" | "Warn" | "Fail";

type StatusBadgeProps = {
  status: MetricStatus | CrawlabilityStatus;
  className?: string;
  "data-testid"?: string;
};

const metricStatusConfig: Record<MetricStatus, { className: string; label: string }> = {
  excellent: {
    className: "bg-emerald-100 text-emerald-700",
    label: "Excellent",
  },
  good: {
    className: "bg-green-100 text-green-700",
    label: "Good",
  },
  warning: {
    className: "bg-amber-100 text-amber-700",
    label: "Needs Work",
  },
  critical: {
    className: "bg-red-100 text-red-700",
    label: "Critical",
  },
  excluded: {
    className: "bg-gray-100 text-gray-500",
    label: "N/A - Homepage",
  },
};

const crawlabilityStatusConfig: Record<CrawlabilityStatus, { className: string; label: string }> = {
  Pass: {
    className: "bg-green-50 text-green-600",
    label: "Pass",
  },
  Warn: {
    className: "bg-amber-100 text-amber-700",
    label: "Warn",
  },
  Fail: {
    className: "bg-red-100 text-red-700",
    label: "Fail",
  },
};

function isMetricStatus(status: string): status is MetricStatus {
  return ["excellent", "good", "warning", "critical", "excluded"].includes(status);
}

function isCrawlabilityStatus(status: string): status is CrawlabilityStatus {
  return ["Pass", "Warn", "Fail"].includes(status);
}

export function StatusBadge({ status, className, "data-testid": testId }: StatusBadgeProps) {
  if (isMetricStatus(status)) {
    const config = metricStatusConfig[status];
    return (
      <Badge
        variant="secondary"
        className={cn("text-xs", config.className, className)}
        data-testid={testId}
      >
        {config.label}
      </Badge>
    );
  }

  if (isCrawlabilityStatus(status)) {
    const config = crawlabilityStatusConfig[status];
    return (
      <Badge
        variant="secondary"
        className={cn("text-xs", config.className, className)}
        data-testid={testId}
      >
        {config.label}
      </Badge>
    );
  }

  return (
    <Badge variant="secondary" className={className} data-testid={testId}>
      {status}
    </Badge>
  );
}

export type { MetricStatus, CrawlabilityStatus };
