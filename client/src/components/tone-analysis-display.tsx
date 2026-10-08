import React from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import {
  Smile,
  Frown,
  Meh,
  Heart,
  Zap,
  Shield,
  Brain,
  Users,
  TrendingUp,
  AlertTriangle,
  CheckCircle,
  Info,
} from 'lucide-react';

interface ToneItem {
  tone?: string;
  name?: string;
  label?: string;
  confidence?: number;
  score?: number;
  percentage?: number;
  strength?: 'low' | 'medium' | 'high';
  description?: string;
  context?: string;
  examples?: string[];
  sentiment?: 'positive' | 'negative' | 'neutral';
}

interface ToneAnalysisProps {
  data:
    | string
    | {
        tones?: ToneItem[];
        tone_analysis?: ToneItem[];
        overall_tone?: string;
        dominant_tones?: ToneItem[];
        [key: string]: any;
      };
}

export function ToneAnalysisDisplay({ data }: ToneAnalysisProps) {
  // Parse the data if it's a string
  let parsedData: any;
  try {
    parsedData = typeof data === 'string' ? JSON.parse(data) : data;
  } catch {
    return (
      <div className="p-4 bg-red-50 border border-red-200 rounded-lg">
        <p className="text-red-800 text-sm">Failed to parse tone analysis data</p>
      </div>
    );
  }

  // Extract tone data from various possible structures
  let tones: ToneItem[] = [];
  let overallTone = '';

  // Handle our audience_tone_analysis format (from tone_analysis prompt)
  if (parsedData.audience_tone_analysis) {
    const ata = parsedData.audience_tone_analysis;
    overallTone = ata.detected_tone || '';
    tones = [
      ata.detected_tone && {
        tone: 'Detected Tone',
        name: ata.detected_tone,
        description: `Complexity: ${ata.complexity_level || 'unknown'}`,
      },
      ata.target_audience && { tone: 'Target Audience', name: ata.target_audience },
      ata.suitability_assessment && {
        tone: 'Suitability',
        name: ata.suitability_assessment,
        description: ata.reasoning || '',
      },
    ].filter(Boolean) as ToneItem[];
  } else if (parsedData.tones) {
    tones = parsedData.tones;
  } else if (parsedData.tone_analysis) {
    tones = parsedData.tone_analysis;
  } else if (parsedData.dominant_tones) {
    tones = parsedData.dominant_tones;
  } else if (Array.isArray(parsedData)) {
    tones = parsedData;
  }

  if (parsedData.overall_tone) {
    overallTone = parsedData.overall_tone;
  }

  if (!tones || tones.length === 0) {
    return (
      <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg">
        <p className="text-amber-800 text-sm">No tone analysis data available</p>
      </div>
    );
  }

  // Helper function to get tone icon
  const getToneIcon = (tone: ToneItem) => {
    const toneName = (tone.tone || tone.name || tone.label || '').toLowerCase();

    if (toneName.includes('positive') || toneName.includes('joy') || toneName.includes('happy')) {
      return <Smile className="w-4 h-4 text-green-600" />;
    }
    if (toneName.includes('negative') || toneName.includes('anger') || toneName.includes('sad')) {
      return <Frown className="w-4 h-4 text-red-600" />;
    }
    if (toneName.includes('neutral') || toneName.includes('analytical')) {
      return <Meh className="w-4 h-4 text-gray-600" />;
    }
    if (toneName.includes('confident') || toneName.includes('assertive')) {
      return <TrendingUp className="w-4 h-4 text-blue-600" />;
    }
    if (toneName.includes('fear') || toneName.includes('concern')) {
      return <AlertTriangle className="w-4 h-4 text-orange-600" />;
    }
    if (toneName.includes('trust') || toneName.includes('reliable')) {
      return <Shield className="w-4 h-4 text-green-600" />;
    }
    if (toneName.includes('professional') || toneName.includes('formal')) {
      return <CheckCircle className="w-4 h-4 text-blue-600" />;
    }
    if (toneName.includes('emotional') || toneName.includes('passionate')) {
      return <Heart className="w-4 h-4 text-pink-600" />;
    }
    if (toneName.includes('energetic') || toneName.includes('dynamic')) {
      return <Zap className="w-4 h-4 text-yellow-600" />;
    }
    if (toneName.includes('friendly') || toneName.includes('warm')) {
      return <Users className="w-4 h-4 text-green-600" />;
    }
    if (toneName.includes('thoughtful') || toneName.includes('intellectual')) {
      return <Brain className="w-4 h-4 text-purple-600" />;
    }

    return <Info className="w-4 h-4 text-slate-600" />;
  };

  // Helper function to get confidence/score
  const getScore = (tone: ToneItem): number => {
    if (tone.confidence !== undefined) return Math.round(tone.confidence * 100);
    if (tone.score !== undefined) return Math.round(tone.score * (tone.score <= 1 ? 100 : 1));
    if (tone.percentage !== undefined) return Math.round(tone.percentage);
    return 0;
  };

  // Helper function to get strength color
  const getStrengthColor = (tone: ToneItem): string => {
    const score = getScore(tone);
    if (tone.strength === 'high' || score >= 80)
      return 'bg-green-100 text-green-800 border-green-200';
    if (tone.strength === 'medium' || score >= 60)
      return 'bg-blue-100 text-blue-800 border-blue-200';
    if (tone.strength === 'low' || score >= 40)
      return 'bg-yellow-100 text-yellow-800 border-yellow-200';
    return 'bg-gray-100 text-gray-800 border-gray-200';
  };

  return (
    <div className="space-y-4">
      {/* Compact header */}
      <div className="flex items-center justify-between p-3 bg-gradient-to-r from-purple-50 to-pink-50 rounded-lg border border-purple-100">
        <div className="flex items-center space-x-3">
          <div className="p-2 bg-white rounded-lg shadow-sm">
            <Brain className="w-5 h-5 text-purple-600" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-800">Tone Analysis Results</p>
            <p className="text-xs text-slate-500">
              {tones.length} {tones.length === 1 ? 'tone' : 'tones'} detected
              {overallTone && ` • Overall: ${overallTone}`}
            </p>
          </div>
        </div>
        <Users className="w-4 h-4 text-purple-400" />
      </div>

      {/* Tone cards grid - more compact layout */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {tones.map((tone, index) => {
          const score = getScore(tone);
          const toneName = tone.tone || tone.name || tone.label || `Tone ${index + 1}`;

          return (
            <Card
              key={index}
              className="hover:shadow-md transition-all duration-200 border-0 bg-gradient-to-br from-white to-slate-50 group"
            >
              <CardContent className="p-4">
                {/* Header with icon and score */}
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center space-x-2">
                    <div className="p-1.5 bg-purple-100 rounded-lg">{getToneIcon(tone)}</div>
                    <h4 className="font-medium text-slate-900 text-sm capitalize">{toneName}</h4>
                  </div>
                  {score > 0 && (
                    <Badge className={`text-xs px-2 py-0.5 ${getStrengthColor(tone)}`}>
                      {score}%
                    </Badge>
                  )}
                </div>

                {/* Progress bar for confidence/score */}
                {score > 0 && (
                  <div className="mb-3">
                    <Progress value={score} className="h-2" aria-label={`${toneName} confidence`} />
                    <div className="flex justify-between items-center mt-1">
                      <span className="text-xs text-slate-500">Confidence</span>
                      <span className="text-xs text-slate-600 font-medium">{score}%</span>
                    </div>
                  </div>
                )}

                {/* Description/Context */}
                {(tone.description || tone.context) && (
                  <p
                    className="text-xs text-slate-600 leading-relaxed mb-3 overflow-hidden"
                    style={{
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                    }}
                  >
                    {tone.description || tone.context}
                  </p>
                )}

                {/* Examples if available */}
                {tone.examples && tone.examples.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs text-slate-500 font-medium mb-1">Examples:</p>
                    <div className="flex flex-wrap gap-1">
                      {tone.examples.slice(0, 2).map((example, i) => (
                        <span
                          key={i}
                          className="text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full"
                        >
                          "{example.substring(0, 20)}
                          {example.length > 20 ? '...' : ''}"
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Sentiment indicator */}
                {tone.sentiment && (
                  <div className="mt-2 flex items-center space-x-1">
                    <div
                      className={`w-2 h-2 rounded-full ${
                        tone.sentiment === 'positive'
                          ? 'bg-green-500'
                          : tone.sentiment === 'negative'
                            ? 'bg-red-500'
                            : 'bg-gray-500'
                      }`}
                    ></div>
                    <span className="text-xs text-slate-500 capitalize">{tone.sentiment}</span>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Overall tone summary if available */}
      {overallTone && (
        <div className="mt-4 p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="flex items-center space-x-2">
            <Info className="w-4 h-4 text-slate-600" />
            <span className="text-sm font-medium text-slate-900">Overall Tone:</span>
            <Badge variant="secondary" className="text-xs">
              {overallTone}
            </Badge>
          </div>
        </div>
      )}
    </div>
  );
}
