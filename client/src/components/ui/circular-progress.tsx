import { cn } from "@/lib/utils";
import { motion, useSpring, useTransform } from "framer-motion";
import { useEffect } from "react";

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

const sizePx = {
  xs: 48,
  sm: 64,
  md: 80,
  lg: 160,
  xl: 192,
};

const strokeWidths = {
  xs: 6,
  sm: 8,
  md: 10,
  lg: 16,
  xl: 20,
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
  const containerSize = sizePx[size];
  const strokeWidth = strokeWidths[size];
  const radius = (containerSize - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  
  const springValue = useSpring(0, {
    stiffness: 100,
    damping: 20,
    restDelta: 0.001
  });

  useEffect(() => {
    springValue.set(percentage);
  }, [percentage, springValue]);

  const strokeDashoffset = useTransform(springValue, (latest) => {
    return circumference - (latest / 100) * circumference;
  });

  const strokeColor = useTransform(springValue, (latest) => {
    if (latest >= 90) return "#0cce6a";
    if (latest >= 50) return "#ffa400";
    return "#ff4e43";
  });

  const getGradeColor = (score: number) => {
    if (score >= 90) return { bg: "#0cce6a", text: "text-emerald-500" };
    if (score >= 50) return { bg: "#ffa400", text: "text-amber-500" };
    return { bg: "#ff4e43", text: "text-red-500" };
  };

  const gradeColor = getGradeColor(percentage);

  return (
    <div className={cn("flex flex-col items-center", showLabel && label ? "space-y-3" : "", className)}>
      <div className={cn("relative", sizeClasses[size])}>
        <svg
          width={containerSize}
          height={containerSize}
          className="absolute inset-0"
        >
          <circle
            cx={containerSize / 2}
            cy={containerSize / 2}
            r={radius}
            fill="none"
            stroke="#e2e8f0"
            strokeWidth={strokeWidth}
          />
          <motion.circle
            cx={containerSize / 2}
            cy={containerSize / 2}
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            style={{ 
              strokeDashoffset,
              transformOrigin: "center",
              transform: "rotate(-90deg)"
            }}
          />
        </svg>

        <div className="absolute inset-0 flex items-center justify-center">
          <motion.span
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
            {Math.round(percentage)}
          </motion.span>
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
