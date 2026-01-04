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
  
  // Use framer-motion's useSpring for smooth animation
  const springValue = useSpring(0, {
    stiffness: 100,
    damping: 20,
    restDelta: 0.001
  });

  useEffect(() => {
    springValue.set(percentage);
  }, [percentage, springValue]);

  // Transform spring value to background gradient and text display
  const background = useTransform(springValue, (latest) => {
    const score = latest;
    let bg = "#ff4e43"; // Poor - Red
    if (score >= 90) bg = "#0cce6a"; // Excellent - Green
    else if (score >= 50) bg = "#ffa400"; // Fair - Amber
    
    return `conic-gradient(${bg} ${latest * 3.6}deg, #e2e8f0 0deg)`;
  });

  const textColorClass = useTransform(springValue, (latest) => {
    if (latest >= 90) return "text-emerald-500";
    if (latest >= 50) return "text-amber-500";
    return "text-red-500";
  });

  // Determine static grade-based color for the initial state/text if needed, 
  // but we'll try to use motion for as much as possible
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

        {/* Progress circle using conic-gradient with motion */}
        <motion.div
          className="absolute inset-0 rounded-full"
          style={{
            background,
            mask: "radial-gradient(closest-side, transparent 79%, black 80%)",
            WebkitMask:
              "radial-gradient(closest-side, transparent 79%, black 80%)",
          }}
        ></motion.div>

        {/* Score text */}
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
