import { useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { getAnalysisReport } from "@/lib/api";
import { ProgressTracker } from "@/components/progress-tracker";
import { AnalysisResults } from "@/components/analysis-results";
import { Button } from "@/components/ui/button";
import { Download, Plus } from "lucide-react";

export default function Report() {
  const { jobId } = useParams();
  
  const { data: report, isLoading, refetch } = useQuery({
    queryKey: ["/api/report", jobId],
    queryFn: () => getAnalysisReport(jobId!),
    enabled: !!jobId,
    refetchInterval: (data) => {
      // Poll every 3 seconds if still processing
      return (data && (data.status === "complete" || data.status === "failed")) ? false : 3000;
    },
  });

  useEffect(() => {
    if (report?.status === "complete") {
      // Stop polling when complete
      refetch();
    }
  }, [report?.status, refetch]);

  if (isLoading || !report) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-slate-600">Loading analysis report...</p>
        </div>
      </div>
    );
  }

  const isComplete = report.status === "complete";
  const isFailed = report.status === "failed";

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-white shadow-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center space-x-3">
              <div className="w-8 h-8 bg-gradient-to-br from-primary to-violet-600 rounded-lg flex items-center justify-center">
                <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M18 8a6 6 0 01-7.743 5.743L10 14l-1 1-1 1H6v2H2v-4l4.257-4.257A6 6 0 1118 8zm-6-4a1 1 0 100 2 2 2 0 012 2 1 1 0 102 0 4 4 0 00-4-4z" clipRule="evenodd" />
                </svg>
              </div>
              <div>
                <h1 className="text-xl font-bold text-slate-900">Generative Readiness</h1>
                <p className="text-xs text-slate-500">AI Website Analysis Tool</p>
              </div>
            </div>
            <nav className="hidden md:flex items-center space-x-6">
              <a href="/" className="text-slate-600 hover:text-slate-900 font-medium">New Analysis</a>
              <a href="#" className="text-slate-600 hover:text-slate-900 font-medium">Documentation</a>
              <a href="#" className="text-slate-600 hover:text-slate-900 font-medium">API</a>
            </nav>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {isFailed ? (
          <div className="max-w-2xl mx-auto text-center">
            <div className="bg-red-50 border border-red-200 rounded-lg p-8">
              <div className="text-red-600 mb-4">
                <svg className="w-12 h-12 mx-auto" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                </svg>
              </div>
              <h2 className="text-xl font-semibold text-red-900 mb-2">Analysis Failed</h2>
              <p className="text-red-700 mb-4">We encountered an error while analyzing your website. Please try again.</p>
              <Button asChild>
                <a href="/">Start New Analysis</a>
              </Button>
            </div>
          </div>
        ) : isComplete ? (
          <>
            {/* Results Header */}
            <div className="flex items-center justify-between mb-8">
              <div>
                <h2 className="text-2xl font-bold text-slate-900">Analysis Complete: {report.url}</h2>
                <p className="text-slate-600">
                  Generated on {report.createdAt ? new Date(report.createdAt).toLocaleDateString() : 'Unknown'} at {report.createdAt ? new Date(report.createdAt).toLocaleTimeString() : 'Unknown'}
                </p>
              </div>
              <div className="flex items-center space-x-3">
                <Button variant="outline" className="flex items-center space-x-2">
                  <Download className="w-4 h-4" />
                  <span>Export Report</span>
                </Button>
                <Button asChild className="flex items-center space-x-2">
                  <a href="/">
                    <Plus className="w-4 h-4" />
                    <span>New Analysis</span>
                  </a>
                </Button>
              </div>
            </div>

            <AnalysisResults report={report} />
          </>
        ) : (
          <>
            {/* Processing Header */}
            <div className="text-center mb-8">
              <h2 className="text-2xl font-bold text-slate-900 mb-2">Analyzing {report.url}</h2>
              <p className="text-slate-600">Job ID: <span className="font-mono text-sm">{jobId}</span></p>
            </div>

            <ProgressTracker report={report} />
          </>
        )}
      </main>
    </div>
  );
}
