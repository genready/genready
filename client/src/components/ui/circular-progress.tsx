import { cn } from "@/lib/utils";

interface CircularProgressProps {
  value: number;
  label: string;
  className?: string;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  color?: "emerald" | "blue" | "amber" | "violet" | "orange" | "red" | "yellow";
  showLabel?: boolean;
}

const sizeClasses = {
  xs: "w-12 h-12",
  sm: "w-16 h-16",
  md: "w-20 h-20",
  lg: "w-40 h-40",
  xl: "w-48 h-48",
};

const colorClasses = {
  emerald: "text-emerald-500",
  blue: "text-blue-600",
  amber: "text-amber-500",
  violet: "text-violet-600",
  orange: "text-orange-600",
  red: "text-red-500",
  yellow: "text-yellow-500",
};

const progressColorClasses = {
  emerald: "border-emerald-600",
  blue: "border-blue-600",
  amber: "border-amber-600",
  violet: "border-violet-600",
  orange: "border-orange-600",
  red: "border-red-600",
  yellow: "border-yellow-500",
};

export function CircularProgress({
  value,
  label,
  className,
  size = "md",
  color = "emerald",
  showLabel = true,
}: CircularProgressProps) {
  const percentage = Math.min(100, Math.max(0, value));
  const circumference = 2 * Math.PI * 45; // radius of 45
  const strokeDashoffset = circumference - (percentage / 100) * circumference;

  // Determine grade-based color
  const getGradeColor = (score: number) => {
    if (score >= 90) return { bg: "#0cce6a", text: "text-emerald-500" }; // Excellent - Green
    if (score >= 50) return { bg: "#ffa400", text: "text-amber-500" }; // Fair - Amber
    return { bg: "#ff4e43", text: "text-red-500" }; // Poor - Red
  };

  const gradeColor = getGradeColor(percentage);

  return (
    <div className={cn("flex flex-col items-center space-y-3", className)}>
      <div className={cn("relative", sizeClasses[size])}>
        {/* Background circle */}
        <div className="absolute inset-0 rounded-full border-8 border-slate-200"></div>

        {/* Progress circle using conic-gradient */}
        <div
          className="absolute inset-0 rounded-full"
          style={{
            background: `conic-gradient(${gradeColor.bg} ${percentage * 3.6}deg, #e2e8f0 0deg)`,
            mask: "radial-gradient(closest-side, transparent 79%, black 80%)",
            WebkitMask:
              "radial-gradient(closest-side, transparent 79%, black 80%)",
          }}
        ></div>

        {/* Score text */}
        <div className="absolute inset-0 flex items-center justify-center">
          <span
            className={cn(
              "font-bold",
              size === "xl"
                ? "text-3xl"
                : size === "lg"
                  ? "text-2xl"
                  : size === "md"
                    ? "text-lg"
                    : size === "sm"
                      ? "text-base"
                      : "text-sm",
              gradeColor.text,
            )}
          >
            {Math.round(value)}%
          </span>
        </div>
      </div>
      {showLabel && (
        <span className="text-sm font-medium text-slate-700 text-center">
          {label}
        </span>
      )}
    </div>
  );
}
