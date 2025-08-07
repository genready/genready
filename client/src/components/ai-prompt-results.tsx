import { Card, CardContent } from "@/components/ui/card";
import { Bot } from "lucide-react";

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
}

export function AIPromptResults({ 
  results
}: AIPromptResultsProps) {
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

  return (
    <div className="space-y-4">
      {Object.entries(results).map(([promptName, result]) => {
        return null;
      })}
    </div>
  );
}