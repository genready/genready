import React from "react";
import { Badge } from "@/components/ui/badge";
import { Users, Target, CheckCircle, AlertCircle, Info } from "lucide-react";

interface CompactToneAnalysisProps {
  data: string | any;
}

export function CompactToneAnalysis({ data }: CompactToneAnalysisProps) {
  // Parse the data if it's a string
  let parsedData: any;
  try {
    parsedData = typeof data === 'string' ? JSON.parse(data) : data;
  } catch (error) {
    console.error('Failed to parse tone analysis JSON:', error);
    return (
      <div className="text-xs text-red-600 bg-red-50 px-2 py-1 rounded">
        Failed to parse tone analysis data
      </div>
    );
  }

  // Extract data from various possible structures
  const toneData = parsedData.audience_tone_analysis || parsedData;
  
  if (!toneData) {
    return (
      <div className="text-xs text-gray-600 bg-gray-50 px-2 py-1 rounded">
        No tone analysis data available
      </div>
    );
  }

  // Normalize target_audience - handle string, object {segment, knowledge_level}, or missing
  const rawAudience = toneData.target_audience;
  const targetAudienceStr: string = typeof rawAudience === 'string'
    ? rawAudience
    : typeof rawAudience === 'object' && rawAudience !== null
      ? String(rawAudience.segment || rawAudience.name || JSON.stringify(rawAudience))
      : '';

  // Support both detected_tone (single string, new format) and detected_tones (array, legacy)
  const detectedTones: string[] = toneData.detected_tones
    || (toneData.detected_tone ? [toneData.detected_tone] : []);
  const suitability: string = toneData.suitability_assessment || '';
  // Support both reasoning (new format) and justification (legacy)
  const justification: string = toneData.reasoning || toneData.justification || '';
  const complexityLevel: string = toneData.complexity_level || '';

  // Helper function to get suitability color
  const getSuitabilityColor = (assessment: string) => {
    const lower = assessment?.toLowerCase() || '';
    if (lower.includes('excellent') || lower.includes('perfect')) {
      return 'text-green-700 bg-green-100 border-green-200';
    }
    if (lower.includes('good') || lower.includes('suitable')) {
      return 'text-blue-700 bg-blue-100 border-blue-200';
    }
    if (lower.includes('fair') || lower.includes('moderate')) {
      return 'text-yellow-700 bg-yellow-100 border-yellow-200';
    }
    if (lower.includes('poor') || lower.includes('mismatch')) {
      return 'text-red-700 bg-red-100 border-red-200';
    }
    return 'text-gray-700 bg-gray-100 border-gray-200';
  };

  // Helper function to get suitability icon
  const getSuitabilityIcon = (assessment: string) => {
    const lower = assessment?.toLowerCase() || '';
    if (lower.includes('excellent') || lower.includes('perfect')) {
      return <CheckCircle className="w-3 h-3" />;
    }
    if (lower.includes('poor') || lower.includes('mismatch')) {
      return <AlertCircle className="w-3 h-3" />;
    }
    return <Info className="w-3 h-3" />;
  };

  return (
    <div className="space-y-2">
      {/* Single row: audience • tone • complexity • tone match */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">

        {(targetAudienceStr || complexityLevel) && (
          <span className="flex items-center gap-1">
            <Users className="w-3 h-3 text-slate-400" />
            <span className="font-semibold text-slate-900">Audience:</span>{' '}
            {targetAudienceStr || 'Not specified'}
            {complexityLevel && <span className="text-slate-400"> • Complexity: {complexityLevel}</span>}
          </span>
        )}

        {detectedTones.length > 0 && (
          <span className="flex items-center gap-1">
            <Target className="w-3 h-3 text-slate-400" />
            <span className="font-semibold text-slate-900">Tone:</span>{' '}
            {detectedTones.join(', ')}
          </span>
        )}

        {suitability && (
          <span className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border font-medium ${getSuitabilityColor(suitability)}`}>
            {getSuitabilityIcon(suitability)}
            <span>Tone match: {suitability}</span>
          </span>
        )}

      </div>

      {/* Justification */}
      {justification && (
        <div className="text-xs text-slate-500 leading-relaxed">
          {justification}
        </div>
      )}
    </div>
  );
}