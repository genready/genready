import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { BarChart3, TrendingUp, TrendingDown, Minus, Info, Hash, Percent, DollarSign, Calendar, Users, Activity } from "lucide-react";

interface StatisticItem {
  name?: string;
  label?: string;
  title?: string;
  metric?: string;
  value?: number | string;
  unit?: string;
  percentage?: number;
  trend?: 'up' | 'down' | 'neutral' | string;
  change?: number | string;
  description?: string;
  context?: string;
  category?: string;
  type?: string;
  source?: string;
  date?: string;
  comparison?: string;
  benchmark?: number | string;
  target?: number | string;
  min?: number;
  max?: number;
  average?: number;
}

interface StatisticsDisplayProps {
  data: string | { statistics?: StatisticItem[] } | any;
}

export function StatisticsDisplay({ data }: StatisticsDisplayProps) {
  // Parse the data if it's a string
  let statistics: StatisticItem[] = [];
  
  try {
    if (typeof data === 'string') {
      const parsed = JSON.parse(data);
      statistics = parsed.statistics || [];
    } else if (data?.statistics) {
      statistics = data.statistics;
    } else if (Array.isArray(data)) {
      statistics = data;
    }
  } catch (error) {
    console.error('Failed to parse statistics data:', error);
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
        <p className="text-amber-800 text-sm">Unable to parse statistics data</p>
      </div>
    );
  }

  if (!statistics || statistics.length === 0) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
        <p className="text-slate-600 text-sm">No statistics found</p>
      </div>
    );
  }

  // Group statistics by category if available
  const groupedStats: Record<string, StatisticItem[]> = {};
  statistics.forEach(stat => {
    const category = stat.category || stat.type || 'General';
    if (!groupedStats[category]) {
      groupedStats[category] = [];
    }
    groupedStats[category].push(stat);
  });

  const getIcon = (stat: StatisticItem) => {
    const name = (stat.name || stat.label || stat.title || '').toLowerCase();
    const unit = (stat.unit || '').toLowerCase();
    
    if (unit === '%' || unit === 'percent' || unit === 'percentage' || stat.percentage !== undefined) {
      return <Percent className="w-5 h-5" />;
    }
    if (unit === '$' || unit === 'usd' || unit === 'dollar' || name.includes('price') || name.includes('cost')) {
      return <DollarSign className="w-5 h-5" />;
    }
    if (name.includes('user') || name.includes('visitor') || name.includes('customer')) {
      return <Users className="w-5 h-5" />;
    }
    if (name.includes('time') || name.includes('date') || name.includes('duration')) {
      return <Calendar className="w-5 h-5" />;
    }
    if (name.includes('performance') || name.includes('speed') || name.includes('rate')) {
      return <Activity className="w-5 h-5" />;
    }
    if (name.includes('count') || name.includes('total') || name.includes('number')) {
      return <Hash className="w-5 h-5" />;
    }
    return <BarChart3 className="w-5 h-5" />;
  };

  const getTrendIcon = (trend?: string) => {
    if (!trend) return null;
    const trendLower = trend.toLowerCase();
    if (trendLower === 'up' || trendLower === 'increase' || trendLower === 'positive') {
      return <TrendingUp className="w-4 h-4 text-green-600" />;
    }
    if (trendLower === 'down' || trendLower === 'decrease' || trendLower === 'negative') {
      return <TrendingDown className="w-4 h-4 text-red-600" />;
    }
    return <Minus className="w-4 h-4 text-slate-400" />;
  };

  const formatValue = (stat: StatisticItem) => {
    const value = stat.value !== undefined ? stat.value : '';
    const unit = stat.unit || '';
    
    if (typeof value === 'number') {
      // Format large numbers
      if (value >= 1000000) {
        return `${(value / 1000000).toFixed(1)}M${unit}`;
      } else if (value >= 1000) {
        return `${(value / 1000).toFixed(1)}K${unit}`;
      } else if (value < 1 && value > 0) {
        return `${value.toFixed(2)}${unit}`;
      } else {
        return `${value}${unit}`;
      }
    }
    return `${value}${unit}`;
  };

  const getProgressValue = (stat: StatisticItem): number | null => {
    if (stat.percentage !== undefined) {
      return Math.min(100, Math.max(0, stat.percentage));
    }
    if (stat.value !== undefined && typeof stat.value === 'number') {
      if (stat.max !== undefined) {
        return (stat.value / stat.max) * 100;
      }
      if (stat.target !== undefined && typeof stat.target === 'number') {
        return (stat.value / stat.target) * 100;
      }
    }
    return null;
  };

  return (
    <div className="space-y-6">
      {/* Statistics count header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center space-x-2">
          <BarChart3 className="w-4 h-4 text-blue-600" />
          <span className="text-sm font-medium text-slate-700">
            {statistics.length} {statistics.length === 1 ? 'statistic' : 'statistics'} found
          </span>
        </div>
      </div>
      
      {Object.entries(groupedStats).map(([category, stats]) => (
        <div key={category}>
          {Object.keys(groupedStats).length > 1 && (
            <h4 className="text-sm font-semibold text-slate-700 mb-3">{category}</h4>
          )}
          
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {stats.map((stat, index) => {
              const statName = stat.name || stat.label || stat.title || stat.metric || 'Statistic';
              const progressValue = getProgressValue(stat);
              
              return (
                <Card key={`${category}-${index}`} className="hover:shadow-md transition-shadow">
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between mb-2">
                      <div className="flex items-center space-x-2 text-slate-600">
                        {getIcon(stat)}
                        <span className="text-sm font-medium">{statName}</span>
                      </div>
                      {stat.trend && getTrendIcon(stat.trend)}
                    </div>
                    
                    {/* Main Value */}
                    <div className="mb-3">
                      <div className="text-2xl font-bold text-slate-900">
                        {formatValue(stat)}
                      </div>
                      
                      {/* Change Indicator */}
                      {stat.change !== undefined && (
                        <div className={`text-sm mt-1 ${
                          typeof stat.change === 'number' && stat.change > 0 ? 'text-green-600' :
                          typeof stat.change === 'number' && stat.change < 0 ? 'text-red-600' :
                          'text-slate-600'
                        }`}>
                          {typeof stat.change === 'number' && stat.change > 0 && '+'}
                          {stat.change}{stat.unit || ''}
                          {stat.comparison && ` ${stat.comparison}`}
                        </div>
                      )}
                    </div>
                    
                    {/* Progress Bar */}
                    {progressValue !== null && (
                      <div className="mb-3">
                        <Progress value={progressValue} className="h-2" />
                        <div className="flex justify-between items-center mt-1">
                          <span className="text-xs text-slate-500">{progressValue.toFixed(0)}%</span>
                          {stat.target !== undefined && (
                            <span className="text-xs text-slate-500">Target: {stat.target}</span>
                          )}
                        </div>
                      </div>
                    )}
                    
                    {/* Additional Info */}
                    <div className="space-y-2">
                      {stat.benchmark !== undefined && (
                        <div className="flex justify-between text-xs">
                          <span className="text-slate-500">Benchmark:</span>
                          <span className="font-medium">{stat.benchmark}</span>
                        </div>
                      )}
                      
                      {stat.average !== undefined && (
                        <div className="flex justify-between text-xs">
                          <span className="text-slate-500">Average:</span>
                          <span className="font-medium">{stat.average}</span>
                        </div>
                      )}
                      
                      {(stat.min !== undefined || stat.max !== undefined) && (
                        <div className="flex justify-between text-xs">
                          <span className="text-slate-500">Range:</span>
                          <span className="font-medium">
                            {stat.min !== undefined ? stat.min : '?'} - {stat.max !== undefined ? stat.max : '?'}
                          </span>
                        </div>
                      )}
                      
                      {stat.source && (
                        <div className="text-xs text-slate-500">
                          Source: {stat.source}
                        </div>
                      )}
                      
                      {stat.date && (
                        <div className="text-xs text-slate-500">
                          Date: {stat.date}
                        </div>
                      )}
                    </div>
                    
                    {/* Description */}
                    {(stat.description || stat.context) && (
                      <div className="mt-3 pt-3 border-t border-slate-100">
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {stat.description || stat.context}
                        </p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}