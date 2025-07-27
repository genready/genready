import { cn } from "@/lib/utils";

interface CircularProgressProps {
  value: number;
  label: string;
  className?: string;
  size?: "sm" | "md" | "lg";
  color?: "emerald" | "blue" | "amber" | "violet";
}

const sizeClasses = {
  sm: "w-16 h-16",
  md: "w-20 h-20",
  lg: "w-32 h-32",
};

const colorClasses = {
  emerald: "text-emerald-600",
  blue: "text-blue-600", 
  amber: "text-amber-600",
  violet: "text-violet-600",
};

const strokeColorClasses = {
  emerald: "stroke-emerald-600",
  blue: "stroke-blue-600",
  amber: "stroke-amber-600", 
  violet: "stroke-violet-600",
};

export function CircularProgress({ 
  value, 
  label, 
  className, 
  size = "md",
  color = "emerald"
}: CircularProgressProps) {
  const radius = 40;
  const strokeWidth = 6;
  const normalizedRadius = radius - strokeWidth * 2;
  const circumference = normalizedRadius * 2 * Math.PI;
  const strokeDasharray = `${circumference} ${circumference}`;
  const strokeDashoffset = circumference - (value / 100) * circumference;

  return (
    <div className={cn("flex flex-col items-center space-y-2", className)}>
      <div className={cn("relative", sizeClasses[size])}>
        <svg
          className="w-full h-full transform -rotate-90"
          width={radius * 2}
          height={radius * 2}
        >
          {/* Background circle */}
          <circle
            stroke="currentColor"
            fill="transparent"
            strokeWidth={strokeWidth}
            strokeDasharray={strokeDasharray}
            style={{ strokeDashoffset: 0 }}
            r={normalizedRadius}
            cx={radius}
            cy={radius}
            className="text-slate-200"
          />
          {/* Progress circle */}
          <circle
            stroke="currentColor"
            fill="transparent"
            strokeWidth={strokeWidth}
            strokeDasharray={strokeDasharray}
            style={{ strokeDashoffset }}
            r={normalizedRadius}
            cx={radius}
            cy={radius}
            className={cn("transition-all duration-500 ease-in-out", strokeColorClasses[color])}
            strokeLinecap="round"
          />
        </svg>
        {/* Score text */}
        <div className="absolute inset-0 flex items-center justify-center">
          <span className={cn(
            "font-bold", 
            size === "lg" ? "text-2xl" : size === "md" ? "text-lg" : "text-base",
            colorClasses[color]
          )}>
            {Math.round(value)}
          </span>
        </div>
      </div>
      <span className="text-sm font-medium text-slate-700 text-center">{label}</span>
    </div>
  );
}