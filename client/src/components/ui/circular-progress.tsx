import { cn } from "@/lib/utils";

interface CircularProgressProps {
  value: number;
  label: string;
  className?: string;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  color?: "emerald" | "blue" | "amber" | "violet" | "orange" | "red";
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
  emerald: "text-emerald-600",
  blue: "text-blue-600",
  amber: "text-amber-600",
  violet: "text-violet-600",
  orange: "text-orange-600",
  red: "text-red-600",
};

const progressColorClasses = {
  emerald: "border-emerald-600",
  blue: "border-blue-600",
  amber: "border-amber-600",
  violet: "border-violet-600",
  orange: "border-orange-600",
  red: "border-red-600",
};

export function CircularProgress({ 
  value, 
  label, 
  className, 
  size = "md",
  color = "emerald",
  showLabel = true
}: CircularProgressProps) {
  const percentage = Math.min(100, Math.max(0, value));
  const circumference = 2 * Math.PI * 45; // radius of 45
  const strokeDashoffset = circumference - (percentage / 100) * circumference;

  return (
    <div className={cn("flex flex-col items-center space-y-3", className)}>
      <div className={cn("relative", sizeClasses[size])}>
        {/* Background circle */}
        <div className="absolute inset-0 rounded-full border-8 border-slate-200"></div>
        
        {/* Progress circle using conic-gradient */}
        <div 
          className={cn("absolute inset-0 rounded-full", progressColorClasses[color])}
          style={{
            background: `conic-gradient(${
              color === 'emerald' ? '#059669' :
              color === 'blue' ? '#2563eb' :
              color === 'amber' ? '#d97706' :
              color === 'violet' ? '#7c3aed' :
              color === 'orange' ? '#ea580c' :
              '#dc2626'
            } ${percentage * 3.6}deg, #e2e8f0 0deg)`,
            mask: 'radial-gradient(closest-side, transparent 79%, black 80%)',
            WebkitMask: 'radial-gradient(closest-side, transparent 79%, black 80%)'
          }}
        ></div>
        
        {/* Score text */}
        <div className="absolute inset-0 flex items-center justify-center">
          <span className={cn(
            "font-bold", 
            size === "xl" ? "text-3xl" : 
            size === "lg" ? "text-2xl" : 
            size === "md" ? "text-lg" : 
            size === "sm" ? "text-base" : 
            "text-sm",
            colorClasses[color]
          )}>
            {Math.round(value)}
          </span>
        </div>
      </div>
      {showLabel && (
        <span className="text-sm font-medium text-slate-700 text-center">{label}</span>
      )}
    </div>
  );
}