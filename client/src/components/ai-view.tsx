import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Eye, FileText, Image } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { AnalysisReport } from "@shared/schema";

interface AIViewProps {
  report: AnalysisReport;
}

export function AIView({ report }: AIViewProps) {
  const [activeView, setActiveView] = useState<'screenshot' | 'markdown'>('screenshot');

  // Check if we have the necessary data
  const hasScreenshot = report.screenshotData;
  const hasMarkdown = report.markdownContent;

  if (!hasScreenshot && !hasMarkdown) {
    return null;
  }

  return (
    <Card className="w-full">
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center space-x-2">
            <Eye className="w-5 h-5 text-primary" />
            <span>AI View</span>
          </CardTitle>
          <div className="flex space-x-2">
            {hasScreenshot && (
              <Button
                variant={activeView === 'screenshot' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setActiveView('screenshot')}
                className="flex items-center space-x-1"
              >
                <Image className="w-4 h-4" />
                <span>Screenshot</span>
              </Button>
            )}
            {hasMarkdown && (
              <Button
                variant={activeView === 'markdown' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setActiveView('markdown')}
                className="flex items-center space-x-1"
              >
                <FileText className="w-4 h-4" />
                <span>Markdown</span>
              </Button>
            )}
          </div>
        </div>
        <p className="text-sm text-slate-600">
          Side-by-side view of the webpage and its markdown conversion
        </p>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 h-[600px]">
          {/* Left Pane - Screenshot */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-medium text-slate-900 flex items-center space-x-2">
                <Image className="w-4 h-4" />
                <span>Visual Representation</span>
              </h4>
              <Badge variant="secondary" className="text-xs">
                Live Screenshot
              </Badge>
            </div>
            <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50 h-full">
              {hasScreenshot ? (
                <div className="h-full flex items-center justify-center p-4">
                  <img
                    src={report.screenshotData || ''}
                    alt={`Screenshot of ${report.url}`}
                    className="max-w-full max-h-full object-contain rounded border border-slate-200 shadow-sm"
                    style={{ maxHeight: 'calc(100% - 2rem)' }}
                  />
                </div>
              ) : (
                <div className="h-full flex items-center justify-center text-slate-500">
                  <div className="text-center">
                    <Image className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                    <p className="text-sm">Screenshot not available</p>
                    <p className="text-xs text-slate-400 mt-1">
                      Screenshot capture may have failed during analysis
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Pane - Markdown Content */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-medium text-slate-900 flex items-center space-x-2">
                <FileText className="w-4 h-4" />
                <span>Markdown Content</span>
              </h4>
              <Badge variant="secondary" className="text-xs">
                AI Processed
              </Badge>
            </div>
            <div className="border border-slate-200 rounded-lg overflow-hidden bg-white h-full">
              {hasMarkdown ? (
                <div className="h-full overflow-y-auto p-4">
                  <div className="prose prose-sm max-w-none">
                    <pre className="whitespace-pre-wrap text-sm text-slate-700 leading-relaxed font-mono">
                      {report.markdownContent || ''}
                    </pre>
                  </div>
                </div>
              ) : (
                <div className="h-full flex items-center justify-center text-slate-500">
                  <div className="text-center">
                    <FileText className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                    <p className="text-sm">Markdown content not available</p>
                    <p className="text-xs text-slate-400 mt-1">
                      Content conversion may have failed during analysis
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Quick Info */}
        <div className="mt-6 p-4 bg-slate-50 rounded-lg">
          <h5 className="font-medium text-slate-900 mb-2">AI View Information</h5>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-slate-600">
            <div>
              <span className="font-medium">Screenshot Status:</span>{' '}
              {hasScreenshot ? (
                <span className="text-emerald-600">Available</span>
              ) : (
                <span className="text-red-600">Not captured</span>
              )}
            </div>
            <div>
              <span className="font-medium">Markdown Content:</span>{' '}
              {hasMarkdown ? (
                <span className="text-emerald-600">
                  {(report.markdownContent || '').length.toLocaleString()} characters
                </span>
              ) : (
                <span className="text-red-600">Not available</span>
              )}
            </div>
          </div>
          <p className="text-xs text-slate-500 mt-3">
            This AI View shows how the webpage appears visually alongside its structured markdown representation, 
            helping you understand both the visual presentation and the underlying content structure that AI systems process.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}