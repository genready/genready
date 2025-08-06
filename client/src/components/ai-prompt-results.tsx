import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { 
  Sparkles, 
  ChevronDown, 
  ChevronUp, 
  AlertCircle,
  CheckCircle,
  Clock,
  Bot,
  Move
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";

interface AIPromptResult {
  id: string;
  name: string;
  description: string;
  result?: string;
  error?: string;
  timestamp: string;
  provider?: string;
}

interface AIPromptResultsProps {
  results: Record<string, AIPromptResult>;
  positions?: Record<string, string>;
  onPositionChange?: (promptName: string, position: string) => void;
  isAdmin?: boolean;
}

export function AIPromptResults({ 
  results, 
  positions = {},
  onPositionChange,
  isAdmin = false
}: AIPromptResultsProps) {
  const [expandedPrompts, setExpandedPrompts] = useState<Set<string>>(new Set());
  
  if (!results || Object.keys(results).length === 0) {
    return (
      <Card className="w-full">
        <CardContent className="p-6">
          <div className="flex items-center justify-center text-slate-500">
            <Bot className="w-5 h-5 mr-2" />
            <span>No AI prompt results available</span>
          </div>
        </CardContent>
      </Card>
    );
  }

  const toggleExpanded = (promptName: string) => {
    const newExpanded = new Set(expandedPrompts);
    if (newExpanded.has(promptName)) {
      newExpanded.delete(promptName);
    } else {
      newExpanded.add(promptName);
    }
    setExpandedPrompts(newExpanded);
  };

  const positionOptions = [
    { value: "top", label: "Top of Report" },
    { value: "after-scores", label: "After Scores" },
    { value: "after-ai-view", label: "After AI View" },
    { value: "before-analysis", label: "Before Analysis" },
    { value: "after-analysis", label: "After Analysis" },
    { value: "bottom", label: "Bottom of Report" },
    { value: "hidden", label: "Hidden" }
  ];

  return (
    <Card className="w-full">
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center space-x-2">
            <Sparkles className="w-5 h-5 text-primary" />
            <span>AI Prompt Analysis</span>
          </CardTitle>
          <Badge variant="secondary" className="flex items-center space-x-1">
            <Bot className="w-3 h-3" />
            <span>{Object.keys(results).length} Prompts</span>
          </Badge>
        </div>
        <p className="text-sm text-slate-600 mt-2">
          Custom AI analysis based on admin-configured prompts
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {Object.entries(results).map(([promptName, result]) => {
          const isExpanded = expandedPrompts.has(promptName);
          const hasError = !!result.error;
          const position = positions[promptName] || "after-scores";
          
          return (
            <div 
              key={promptName}
              className="border border-slate-200 rounded-lg overflow-hidden"
            >
              <div className="bg-slate-50 px-4 py-3">
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center space-x-2">
                      <h4 className="font-medium text-slate-900">
                        {result.name}
                      </h4>
                      {hasError ? (
                        <Badge variant="destructive" className="text-xs">
                          <AlertCircle className="w-3 h-3 mr-1" />
                          Error
                        </Badge>
                      ) : (
                        <Badge variant="default" className="text-xs">
                          <CheckCircle className="w-3 h-3 mr-1" />
                          Complete
                        </Badge>
                      )}
                      {result.provider && (
                        <Badge variant="outline" className="text-xs">
                          {result.provider}
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm text-slate-600 mt-1">
                      {result.description}
                    </p>
                    {result.timestamp && (
                      <div className="flex items-center text-xs text-slate-500 mt-2">
                        <Clock className="w-3 h-3 mr-1" />
                        {new Date(result.timestamp).toLocaleString()}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center space-x-2">
                    {isAdmin && onPositionChange && (
                      <Select
                        value={position}
                        onValueChange={(value) => onPositionChange(promptName, value)}
                      >
                        <SelectTrigger className="w-40 h-8 text-xs">
                          <Move className="w-3 h-3 mr-1" />
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {positionOptions.map(option => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => toggleExpanded(promptName)}
                      className="h-8 w-8 p-0"
                    >
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </Button>
                  </div>
                </div>
              </div>
              
              {isExpanded && (
                <div className="px-4 py-3 bg-white border-t border-slate-200">
                  {hasError ? (
                    <div className="flex items-start space-x-2 text-red-600">
                      <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                      <p className="text-sm">{result.error}</p>
                    </div>
                  ) : (
                    <ScrollArea className="max-h-96">
                      <div className="prose prose-sm max-w-none">
                        <p className="text-slate-700 whitespace-pre-wrap">
                          {result.result}
                        </p>
                      </div>
                    </ScrollArea>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}