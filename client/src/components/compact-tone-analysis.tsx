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

  const targetAudience = toneData.target_audience;
  const detectedTones = toneData.detected_tones || [];
  const suitability = toneData.suitability_assessment;
  const justification = toneData.justification;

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
    <div className="space-y-3">
      {/* Target Audience & Suitability Row */}
      <div className="flex items-center justify-between gap-3">
        {/* Target Audience */}
        {targetAudience && (
          <div className="flex items-center space-x-2 text-xs">
            <Users className="w-3 h-3 text-slate-500" />
            <span className="text-slate-600">
              {targetAudience.segment}
              {targetAudience.knowledge_level && (
                <span className="text-slate-500"> • {targetAudience.knowledge_level}</span>
              )}
            </span>
          </div>
        )}

        {/* Suitability Assessment */}
        {suitability && (
          <div className={`flex items-center space-x-1 px-2 py-1 rounded-lg border text-xs font-medium ${getSuitabilityColor(suitability)}`}>
            {getSuitabilityIcon(suitability)}
            <span>{suitability}</span>
          </div>
        )}
      </div>

      {/* Detected Tones */}
      {detectedTones.length > 0 && (
        <div className="flex items-center space-x-2">
          <Target className="w-3 h-3 text-slate-500 flex-shrink-0" />
          <div className="flex flex-wrap gap-1">
            {detectedTones.map((tone: string, index: number) => (
              <Badge 
                key={index} 
                variant="secondary" 
                className="text-xs px-2 py-0.5 bg-slate-100 text-slate-700 hover:bg-slate-200"
              >
                {tone}
              </Badge>
            ))}
          </div>
        </div>
      )}

      {/* Justification - Compact */}
      {justification && (
        <div className="text-xs text-slate-600 leading-relaxed bg-slate-50 px-3 py-2 rounded-lg">
          {justification.length > 200 ? (
            <>
              {justification.substring(0, 200)}...
              <button className="text-blue-600 hover:text-blue-800 ml-1 font-medium">
                read more
              </button>
            </>
          ) : (
            justification
          )}
        </div>
      )}
    </div>
  );
}