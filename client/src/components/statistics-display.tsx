import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { BarChart3, TrendingUp, TrendingDown, Minus, Info, Hash, Percent, DollarSign, Calendar, Users, Activity } from "lucide-react";

interface StatisticItem {
  name?: string;
  label?: string;
  title?: string;
  metric?: string;
  statistic?: string; // Added for compatibility
  value?: number | string;
  unit?: string;
  percentage?: number;
  trend?: 'up' | 'down' | 'neutral' | string;
  change?: number | string;
  description?: string;
  context?: string;
  category?: string;
  type?: string;
  source?: string | null;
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
  
  // Add logging to debug the data
  console.log('StatisticsDisplay received data:', data);
  
  try {
    if (typeof data === 'string') {
      const cleanedData = data.trim();
      
      try {
        const parsed = JSON.parse(cleanedData);
        console.log('Parsed statistics JSON:', parsed);
        
        if (parsed.statistics && Array.isArray(parsed.statistics)) {
          statistics = parsed.statistics;
        } else if (parsed.stats && Array.isArray(parsed.stats)) {
          statistics = parsed.stats;
        } else if (Array.isArray(parsed)) {
          statistics = parsed;
        } else if (typeof parsed === 'object' && (parsed.value || parsed.name || parsed.label || parsed.statistic)) {
          // Single statistic object
          statistics = [parsed];
        }
      } catch (jsonError) {
        console.log('JSON parsing failed for statistics:', jsonError);
        
        // Try to extract statistics from text format
        const lines = cleanedData.split('\n').filter(line => line.trim());
        const statPatterns = lines.filter(line => 
          line.match(/\d+/) || // Has numbers
          line.includes('%') || // Has percentages
          line.includes(':') || // Has key-value pairs
          line.match(/^\d+\./) || // Numbered list
          line.match(/^[-•*]/) // Bullet points
        );
        
        if (statPatterns.length > 0) {
          statistics = statPatterns.map(line => {
            const cleanedLine = line
              .replace(/^\d+\.\s*/, '')
              .replace(/^[-•*]\s*/, '')
              .trim();
            
            // Try to extract name and value
            const colonSplit = cleanedLine.split(':');
            if (colonSplit.length === 2) {
              return {
                name: colonSplit[0].trim(),
                value: colonSplit[1].trim()
              };
            }
            
            return { name: cleanedLine, value: '' };
          });
        }
      }
    } else if (data && typeof data === 'object') {
      if (data.statistics && Array.isArray(data.statistics)) {
        statistics = data.statistics;
      } else if (data.stats && Array.isArray(data.stats)) {
        statistics = data.stats;
      } else if (Array.isArray(data)) {
        statistics = data;
      } else if (data.value || data.name || data.label) {
        statistics = [data];
      } else {
        // Handle AI analysis objects with specific structure
        const extractedStats: StatisticItem[] = [];
        
        // Extract E-E-A-T scores
        if (data.llm_eeat_assessment && typeof data.llm_eeat_assessment === 'object') {
          const eeat = data.llm_eeat_assessment;
          if (eeat.overall_score !== undefined) {
            extractedStats.push({
              name: 'E-E-A-T Overall Score',
              value: Number(eeat.overall_score),
              unit: '/10',
              category: 'Content Quality',
              description: 'Expertise, Experience, Authoritativeness, and Trustworthiness assessment'
            });
          }
          if (eeat.expertise_score !== undefined) {
            extractedStats.push({
              name: 'Expertise Score',
              value: Number(eeat.expertise_score),
              unit: '/10',
              category: 'E-E-A-T',
              description: 'Level of expertise demonstrated in the content'
            });
          }
          if (eeat.experience_score !== undefined) {
            extractedStats.push({
              name: 'Experience Score',
              value: Number(eeat.experience_score),
              unit: '/10',
              category: 'E-E-A-T',
              description: 'Evidence of first-hand experience'
            });
          }
          if (eeat.authoritativeness_score !== undefined) {
            extractedStats.push({
              name: 'Authoritativeness Score',
              value: Number(eeat.authoritativeness_score),
              unit: '/10',
              category: 'E-E-A-T',
              description: 'Recognition as an authority in the field'
            });
          }
          if (eeat.trustworthiness_score !== undefined) {
            extractedStats.push({
              name: 'Trustworthiness Score',
              value: Number(eeat.trustworthiness_score),
              unit: '/10',
              category: 'E-E-A-T',
              description: 'Level of trust and credibility'
            });
          }
        }
        
        // Extract content clarity score
        if (data.llm_clarity_assessment && typeof data.llm_clarity_assessment === 'object') {
          const clarity = data.llm_clarity_assessment;
          if (clarity.score !== undefined) {
            extractedStats.push({
              name: 'Content Clarity',
              value: Number(clarity.score),
              unit: '/10',
              category: 'Content Quality',
              description: 'How clear and understandable the content is'
            });
          }
        }
        
        // Extract helpful content score
        if (data.llm_helpful_content_assessment && typeof data.llm_helpful_content_assessment === 'object') {
          const helpful = data.llm_helpful_content_assessment;
          if (helpful.score !== undefined) {
            extractedStats.push({
              name: 'Content Helpfulness',
              value: Number(helpful.score),
              unit: '/10',
              category: 'Content Quality',
              description: 'How helpful and valuable the content is'
            });
          }
        }
        
        // Add site type as a statistic if available
        if (data.llm_inferred_site_type && typeof data.llm_inferred_site_type === 'string') {
          extractedStats.push({
            name: 'Site Type',
            value: data.llm_inferred_site_type,
            category: 'Site Classification',
            description: 'AI-inferred website category'
          });
        }
        
        statistics = extractedStats;
      }
    }
    
    // Filter out empty statistics
    statistics = statistics.filter(s => 
      s && (s.name || s.label || s.title || s.metric || s.value !== undefined || s.statistic)
    );
    
    console.log('Processed statistics:', statistics);
    
  } catch (error) {
    console.error('Failed to parse statistics data:', error, 'Raw data:', data);
    return (
      <div className="bg-gradient-to-br from-amber-50 to-orange-50 border border-amber-200 rounded-xl p-6">
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="w-12 h-12 bg-amber-100 rounded-full flex items-center justify-center">
            <Info className="w-6 h-6 text-amber-600" />
          </div>
          <div>
            <p className="text-sm font-medium text-amber-800 mb-1">Unable to parse statistics</p>
            <p className="text-xs text-amber-600">The data format could not be recognized</p>
          </div>
        </div>
      </div>
    );
  }

  if (!statistics || statistics.length === 0) {
    return (
      <div className="bg-gradient-to-br from-slate-50 to-gray-50 border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center">
            <BarChart3 className="w-6 h-6 text-slate-600" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-700 mb-1">No statistics extracted</p>
            <p className="text-xs text-slate-500">The AI couldn't identify any statistics from this content</p>
          </div>
        </div>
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
    const value = stat.value !== undefined ? stat.value : (stat.statistic || '');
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
    <div className="space-y-4">
      {/* Compact header */}
      <div className="flex items-center justify-between p-3 bg-gradient-to-r from-blue-50 to-indigo-50 rounded-lg border border-blue-100">
        <div className="flex items-center space-x-3">
          <div className="p-2 bg-white rounded-lg shadow-sm">
            <BarChart3 className="w-5 h-5 text-blue-600" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-800">
              {statistics.length} {statistics.length === 1 ? 'Statistic' : 'Statistics'} Found
            </p>
            <p className="text-xs text-slate-500">Key metrics from the content</p>
          </div>
        </div>
        <Activity className="w-4 h-4 text-indigo-400" />
      </div>
      
      {Object.entries(groupedStats).map(([category, stats]) => (
        <div key={category}>
          {Object.keys(groupedStats).length > 1 && (
            <h4 className="text-sm font-semibold text-slate-700 mb-3">{category}</h4>
          )}
          
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {stats.map((stat, index) => {
              const progressValue = getProgressValue(stat);
              
              return (
                <Card key={`${category}-${index}`} className="hover:shadow-md transition-all duration-200 border-0 bg-gradient-to-br from-white to-slate-50 overflow-hidden group">
                  <CardContent className="p-4">
                    {/* Header with icon */}
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-1.5 bg-blue-100 rounded-lg">
                        {getIcon(stat)}
                      </div>
                      {stat.trend && (
                        <div className="flex items-center text-xs">
                          {getTrendIcon(stat.trend)}
                        </div>
                      )}
                    </div>
                    
                    {/* Main Value - Most Prominent */}
                    <div className="mb-2">
                      <div className="text-2xl font-bold text-slate-900 leading-tight">
                        {formatValue(stat)}
                      </div>
                      {stat.change !== undefined && (
                        <div className={`text-xs font-medium ${
                          typeof stat.change === 'number' && stat.change > 0 ? 'text-green-600' :
                          typeof stat.change === 'number' && stat.change < 0 ? 'text-red-600' :
                          'text-slate-600'
                        }`}>
                          {typeof stat.change === 'number' && stat.change > 0 && '+'}
                          {stat.change}{stat.unit || ''}
                        </div>
                      )}
                    </div>
                    
                    {/* Context Description - Compact */}
                    {(stat.description || stat.context) && (
                      <p className="text-xs text-slate-600 leading-relaxed mb-3 overflow-hidden" 
                         style={{ 
                           display: '-webkit-box',
                           WebkitLineClamp: 2,
                           WebkitBoxOrient: 'vertical'
                         }}>
                        {stat.description || stat.context}
                      </p>
                    )}
                    
                    {/* Progress Bar - Minimal */}
                    {progressValue !== null && (
                      <div className="mb-2">
                        <Progress value={progressValue} className="h-1.5" />
                        <div className="flex justify-between items-center mt-1">
                          <span className="text-xs text-slate-500">{progressValue.toFixed(0)}%</span>
                        </div>
                      </div>
                    )}
                    
                    {/* Compact Additional Info */}
                    <div className="flex flex-wrap gap-1 text-xs">
                      {stat.benchmark !== undefined && (
                        <span className="bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">
                          Benchmark: {stat.benchmark}
                        </span>
                      )}
                      {stat.source && (
                        <span className="bg-blue-50 text-blue-600 px-2 py-0.5 rounded-full">
                          {stat.source}
                        </span>
                      )}
                    </div>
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