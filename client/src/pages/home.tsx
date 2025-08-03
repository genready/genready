import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { UrlInputForm } from "@/components/url-input-form";
import { useToast } from "@/hooks/use-toast";
import { analyzeUrl } from "@/lib/api";
import { usePageContent } from "@/hooks/use-content";

export default function Home() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [initialUrl, setInitialUrl] = useState("");
  const { get: getContent } = usePageContent("home");

  // Check for URL parameter on component mount
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const urlParam = urlParams.get('url');
    if (urlParam) {
      setInitialUrl(decodeURIComponent(urlParam));
    }
  }, []);

  const handleAnalyze = async (url: string) => {
    setIsAnalyzing(true);
    
    try {
      const response = await analyzeUrl(url);
      toast({
        title: "Analysis Started",
        description: `Job created with ID: ${response.jobId}`,
      });
      setLocation(`/report/${response.jobId}`);
    } catch (error) {
      toast({
        title: "Analysis Failed",
        description: "Failed to start analysis. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-white shadow-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center space-x-3">
              <div className="w-8 h-8 bg-gradient-to-br from-primary to-violet-600 rounded-lg flex items-center justify-center">
                <i className="fas fa-brain text-white text-sm"></i>
              </div>
              <div>
                <h1 className="text-xl font-bold text-slate-900">
                  {getContent("header.title", "Generative Readiness")}
                </h1>
                <p className="text-xs text-slate-500">
                  {getContent("header.subtitle", "AI Website Analysis Tool")}
                </p>
              </div>
            </div>
            <nav className="hidden md:flex items-center space-x-6">
              <a href="#" className="text-slate-600 hover:text-slate-900 font-medium">Analyze</a>
              <a href="/settings" className="text-slate-600 hover:text-slate-900 font-medium">AI Settings</a>
              <a href="/admin" className="text-slate-600 hover:text-slate-900 font-medium">Admin</a>
              <a href="#" className="text-slate-600 hover:text-slate-900 font-medium">Documentation</a>
              <a href="#" className="text-slate-600 hover:text-slate-900 font-medium">API</a>
            </nav>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="max-w-2xl mx-auto">
          <div className="text-center mb-8">
            <h2 className="text-3xl font-bold text-slate-900 mb-4">
              {getContent("hero.title", "Analyze Your Website's AI Readiness")}
            </h2>
            <p className="text-lg text-slate-600 mb-8">
              {getContent("hero.description", "Get comprehensive insights into your website's technical foundation, content quality, and AI optimization potential.")}
            </p>
          </div>

          <UrlInputForm onSubmit={handleAnalyze} isLoading={isAnalyzing} initialUrl={initialUrl} />

          {/* Feature Preview */}
          <div className="mt-12 grid md:grid-cols-3 gap-6">
            <div className="text-center p-6">
              <div className="w-12 h-12 bg-emerald-100 rounded-lg mx-auto mb-4 flex items-center justify-center">
                <svg className="w-6 h-6 text-emerald-600" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" clipRule="evenodd" />
                </svg>
              </div>
              <h3 className="font-semibold text-slate-900 mb-2">
                {getContent("features.speed.title", "Lightning Fast")}
              </h3>
              <p className="text-sm text-slate-600">
                {getContent("features.speed.description", "Get immediate feedback with asynchronous processing")}
              </p>
            </div>
            <div className="text-center p-6">
              <div className="w-12 h-12 bg-violet-100 rounded-lg mx-auto mb-4 flex items-center justify-center">
                <svg className="w-6 h-6 text-violet-600" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M18 8a6 6 0 01-7.743 5.743L10 14l-1 1-1 1H6v2H2v-4l4.257-4.257A6 6 0 1118 8zm-6-4a1 1 0 100 2 2 2 0 012 2 1 1 0 102 0 4 4 0 00-4-4z" clipRule="evenodd" />
                </svg>
              </div>
              <h3 className="font-semibold text-slate-900 mb-2">
                {getContent("features.ai.title", "AI-Powered")}
              </h3>
              <p className="text-sm text-slate-600">
                {getContent("features.ai.description", "Advanced AI analysis for content quality and optimization")}
              </p>
            </div>
            <div className="text-center p-6">
              <div className="w-12 h-12 bg-primary-100 rounded-lg mx-auto mb-4 flex items-center justify-center">
                <svg className="w-6 h-6 text-primary-600" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M3 3a1 1 0 000 2v8a2 2 0 002 2h2.586l-1.293 1.293a1 1 0 101.414 1.414L10 15.414l2.293 2.293a1 1 0 001.414-1.414L12.414 15H15a2 2 0 002-2V5a1 1 0 100-2H3zm11.707 4.707a1 1 0 00-1.414-1.414L10 9.586 8.707 8.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
              </div>
              <h3 className="font-semibold text-slate-900 mb-2">
                {getContent("features.comprehensive.title", "Comprehensive")}
              </h3>
              <p className="text-sm text-slate-600">
                {getContent("features.comprehensive.description", "Technical, content, and SEO analysis in one report")}
              </p>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-slate-200 mt-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <div className="w-6 h-6 bg-gradient-to-br from-primary to-violet-600 rounded"></div>
              <span className="text-slate-600 text-sm">
                {getContent("footer.copyright", "Generative Readiness © 2024")}
              </span>
            </div>
            <div className="flex items-center space-x-6 text-sm text-slate-500">
              <a href="#" className="hover:text-slate-700">Privacy</a>
              <a href="#" className="hover:text-slate-700">Terms</a>
              <a href="#" className="hover:text-slate-700">Support</a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
