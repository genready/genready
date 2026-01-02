import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { UrlInputForm } from "@/components/url-input-form";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { useToast } from "@/hooks/use-toast";
import { analyzeUrl } from "@/lib/api";
import { useContent } from "@/hooks/use-content";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

export default function Home() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [initialUrl, setInitialUrl] = useState("");
  const { getContent } = useContent("home");

  // Check for URL parameter on component mount
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const urlParam = urlParams.get("url");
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
    <div className="flex flex-col min-h-screen bg-slate-50">
      <Header />

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="w-full sm:max-w-2xl mx-auto">
          <div className="text-center mb-8">
            <h2 className="text-3xl font-bold text-slate-900 mb-4">
              {getContent("hero.title", "Analyze Your Website's AI Readiness")}
            </h2>
            <p className="text-lg text-slate-600 mb-8">
              {getContent(
                "hero.description",
                "Get comprehensive insights into your website's technical foundation, content quality, and AI optimization potential.",
              )}
            </p>
          </div>

          <UrlInputForm
            onSubmit={handleAnalyze}
            isLoading={isAnalyzing}
            initialUrl={initialUrl}
          />

          {/* Feature Preview */}
          <div className="mt-12 grid md:grid-cols-3 gap-6">
            <div className="text-center p-6">
              <div className="w-12 h-12 bg-emerald-100 rounded-lg mx-auto mb-4 flex items-center justify-center">
                <svg
                  className="w-6 h-6 text-emerald-600"
                  fill="currentColor"
                  viewBox="0 0 20 20"
                >
                  <path
                    fillRule="evenodd"
                    d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z"
                    clipRule="evenodd"
                  />
                </svg>
              </div>
              <h3 className="font-semibold text-slate-900 mb-2">
                {getContent("features.speed.title", "Lightning Fast")}
              </h3>
              <p className="text-sm text-slate-600">
                {getContent(
                  "features.speed.description",
                  "Get immediate feedback with asynchronous processing",
                )}
              </p>
            </div>
            <div className="text-center p-6">
              <div className="w-12 h-12 bg-violet-100 rounded-lg mx-auto mb-4 flex items-center justify-center">
                <svg
                  className="w-6 h-6 text-violet-600"
                  fill="currentColor"
                  viewBox="0 0 20 20"
                >
                  <path
                    fillRule="evenodd"
                    d="M18 8a6 6 0 01-7.743 5.743L10 14l-1 1-1 1H6v2H2v-4l4.257-4.257A6 6 0 1118 8zm-6-4a1 1 0 100 2 2 2 0 012 2 1 1 0 102 0 4 4 0 00-4-4z"
                    clipRule="evenodd"
                  />
                </svg>
              </div>
              <h3 className="font-semibold text-slate-900 mb-2">
                {getContent("features.ai.title", "AI-Powered")}
              </h3>
              <p className="text-sm text-slate-600">
                {getContent(
                  "features.ai.description",
                  "Advanced AI analysis for content quality and optimization",
                )}
              </p>
            </div>
            <div className="text-center p-6">
              <div className="w-12 h-12 bg-primary-100 rounded-lg mx-auto mb-4 flex items-center justify-center">
                <svg
                  className="w-6 h-6 text-primary-600"
                  fill="currentColor"
                  viewBox="0 0 20 20"
                >
                  <path
                    fillRule="evenodd"
                    d="M3 3a1 1 0 000 2v8a2 2 0 002 2h2.586l-1.293 1.293a1 1 0 101.414 1.414L10 15.414l2.293 2.293a1 1 0 001.414-1.414L12.414 15H15a2 2 0 002-2V5a1 1 0 100-2H3zm11.707 4.707a1 1 0 00-1.414-1.414L10 9.586 8.707 8.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                    clipRule="evenodd"
                  />
                </svg>
              </div>
              <h3 className="font-semibold text-slate-900 mb-2">
                {getContent("features.comprehensive.title", "Comprehensive")}
              </h3>
              <p className="text-sm text-slate-600">
                {getContent(
                  "features.comprehensive.description",
                  "Technical, content, and SEO analysis in one report",
                )}
              </p>
            </div>
          </div>

          {/* How it works Section */}
          <div className="mt-16">
            <h2 className="text-2xl font-bold text-slate-900 text-center mb-4">
              How it works?
            </h2>
            <p className="text-center text-slate-600 mb-10 max-w-2xl mx-auto">
              When you submit a URL, our AI-powered tool performs a
              comprehensive analysis to assess how well your website is
              optimized for AI search engines and language models.
            </p>

            <div className="space-y-8">
              {/* Technical Foundation */}
              <div className="bg-white rounded-lg p-6 shadow-sm border border-slate-200">
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center flex-shrink-0">
                    <svg
                      className="w-5 h-5 text-blue-600"
                      fill="currentColor"
                      viewBox="0 0 20 20"
                    >
                      <path
                        fillRule="evenodd"
                        d="M12.316 3.051a1 1 0 01.633 1.265l-4 12a1 1 0 11-1.898-.632l4-12a1 1 0 011.265-.633zM5.707 6.293a1 1 0 010 1.414L3.414 10l2.293 2.293a1 1 0 11-1.414 1.414l-3-3a1 1 0 010-1.414l3-3a1 1 0 011.414 0zm8.586 0a1 1 0 011.414 0l3 3a1 1 0 010 1.414l-3 3a1 1 0 11-1.414-1.414L16.586 10l-2.293-2.293a1 1 0 010-1.414z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-lg font-semibold text-slate-900 mb-2">
                      Technical Foundation
                    </h3>
                    <p className="text-slate-600 mb-3">
                      We examine the technical aspects that make your site
                      accessible to AI crawlers:
                    </p>
                    <ul className="space-y-2 text-sm text-slate-600">
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Robots.txt compliance</strong> - Checks if
                          your site allows AI crawlers
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Sitemap availability</strong> - Ensures AI can
                          discover all your pages
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Structured data (Schema.org)</strong> -
                          Validates JSON-LD markup for better AI understanding
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Meta tags</strong> - Reviews title,
                          description, and Open Graph tags
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Content Quality */}
              <div className="bg-white rounded-lg p-6 shadow-sm border border-slate-200">
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 bg-violet-100 rounded-lg flex items-center justify-center flex-shrink-0">
                    <svg
                      className="w-5 h-5 text-violet-600"
                      fill="currentColor"
                      viewBox="0 0 20 20"
                    >
                      <path
                        fillRule="evenodd"
                        d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-lg font-semibold text-slate-900 mb-2">
                      Content Quality & AI Understanding
                    </h3>
                    <p className="text-slate-600 mb-3">
                      Our AI evaluates how effectively your content can be
                      understood and cited:
                    </p>
                    <ul className="space-y-2 text-sm text-slate-600">
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Semantic clarity</strong> - Measures how
                          clearly your content communicates its topic
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Statistics & data</strong> - Identifies
                          quantifiable claims that AI can reference
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Expert quotes</strong> - Finds authoritative
                          statements and attributions
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Tone & style</strong> - Analyzes if your
                          writing is professional, accessible, and trustworthy
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Content depth</strong> - Evaluates
                          comprehensiveness and usefulness
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Authority & Trust */}
              <div className="bg-white rounded-lg p-6 shadow-sm border border-slate-200">
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center flex-shrink-0">
                    <svg
                      className="w-5 h-5 text-emerald-600"
                      fill="currentColor"
                      viewBox="0 0 20 20"
                    >
                      <path
                        fillRule="evenodd"
                        d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-lg font-semibold text-slate-900 mb-2">
                      Authority & Trustworthiness
                    </h3>
                    <p className="text-slate-600 mb-3">
                      We assess signals that indicate your site is a credible
                      source:
                    </p>
                    <ul className="space-y-2 text-sm text-slate-600">
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Author information</strong> - Checks for clear
                          attribution and expertise
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Publication dates</strong> - Verifies content
                          freshness and recency
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Citations & sources</strong> - Evaluates
                          reference quality and credibility
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <svg
                          className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span>
                          <strong>Domain authority signals</strong> - Analyzes
                          overall site credibility indicators
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* AI Optimization Score */}
              <div className="bg-gradient-to-br from-blue-50 to-violet-50 rounded-lg p-6 border border-blue-200">
                <div className="text-center">
                  <h3 className="text-lg font-semibold text-slate-900 mb-2">
                    Your Complete AI Readiness Score
                  </h3>
                  <p className="text-slate-600 text-sm max-w-2xl mx-auto">
                    After analyzing all these factors, we generate a
                    comprehensive score showing how well your website is
                    optimized for AI search engines like ChatGPT, Perplexity,
                    and Google AI Overviews. You'll receive actionable
                    recommendations to improve your visibility in AI-generated
                    results.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* FAQ Section */}
          <div className="mt-16">
            <h2 className="text-2xl font-bold text-slate-900 text-center mb-4">
              Frequently Asked Questions
            </h2>
            <p className="text-center text-slate-600 mb-10 max-w-2xl mx-auto">
              Everything you need to know about optimizing your website for AI
              search engines and getting cited in AI-generated results.
            </p>

            <div className="bg-white rounded-lg shadow-sm border border-slate-200">
              <Accordion type="single" collapsible className="w-full">
                <AccordionItem
                  value="item-1"
                  className="border-b border-slate-200 px-6"
                  data-testid="faq-item-1"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-5"
                    data-testid="faq-trigger-1"
                  >
                    How do I get cited as a source in Perplexity or ChatGPT?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-5"
                    data-testid="faq-content-1"
                  >
                    <p className="mb-3" data-testid="faq-answer-intro-1">
                      To increase your chances of being cited by AI search
                      engines like Perplexity or ChatGPT, you need to focus on
                      three key areas. But first, understand that traditional
                      SEO practices serve as the foundation — if your site isn't
                      well-optimized for search engines, AI crawlers will
                      struggle to find and understand your content too.
                    </p>
                    <ul
                      className="list-disc pl-5 space-y-2"
                      data-testid="faq-answer-list-1"
                    >
                      <li>
                        <strong>Build on strong SEO fundamentals</strong> —
                        Solid technical SEO (page speed, mobile-friendliness,
                        clean URLs, proper heading structure) is the foundation
                        that makes everything else work. AI search builds on top
                        of these same principles.
                      </li>
                      <li>
                        <strong>
                          Create authoritative, well-researched content
                        </strong>{" "}
                        — AI models prioritize sources that demonstrate
                        expertise, include citations, statistics, and quotes
                        from credible experts.
                      </li>
                      <li>
                        <strong>
                          Ensure your site is technically accessible
                        </strong>{" "}
                        — Make sure AI crawlers can access your content by
                        checking your robots.txt settings and having a proper
                        sitemap.
                      </li>
                      <li>
                        <strong>Use structured data</strong> — Implement
                        Schema.org markup so AI can easily understand the
                        context, authorship, and topic of your content.
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-1">
                      Our analysis tool evaluates all these factors and gives
                      you specific recommendations to improve your citation
                      potential.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-2"
                  className="border-b border-slate-200 px-6"
                  data-testid="faq-item-2"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-5"
                    data-testid="faq-trigger-2"
                  >
                    Does Schema Markup actually help AI understand my site?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-5"
                    data-testid="faq-content-2"
                  >
                    <p className="mb-3" data-testid="faq-answer-intro-2">
                      Yes, Schema Markup (structured data) significantly helps
                      AI systems understand your content. Here's why it matters:
                    </p>
                    <ul
                      className="list-disc pl-5 space-y-2"
                      data-testid="faq-answer-list-2"
                    >
                      <li>
                        <strong>It provides explicit context</strong> — Schema
                        tells AI exactly what your content is about, whether
                        it's an article, product, recipe, FAQ, or other content
                        type.
                      </li>
                      <li>
                        <strong>It identifies key entities</strong> — Author
                        information, organization details, and publication dates
                        help AI assess your content's credibility and freshness.
                      </li>
                      <li>
                        <strong>It structures relationships</strong> — AI can
                        better understand how different pieces of information on
                        your page relate to each other.
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-2">
                      Our tool checks whether you have Schema Markup implemented
                      and validates that it's correctly formatted. We'll tell
                      you exactly which Schema types are most valuable for your
                      content.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-3"
                  className="border-b border-slate-200 px-6"
                  data-testid="faq-item-3"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-5"
                    data-testid="faq-trigger-3"
                  >
                    Should I block AI bots in my robots.txt or allow them?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-5"
                    data-testid="faq-content-3"
                  >
                    <p className="mb-3" data-testid="faq-answer-intro-3">
                      This depends on your goals. If you want your content to
                      appear in AI search results and be cited by tools like
                      ChatGPT and Perplexity, you should <strong>allow</strong>{" "}
                      AI crawlers.
                    </p>
                    <p className="mb-3" data-testid="faq-answer-subheading-3">
                      Common AI crawler user-agents include:
                    </p>
                    <ul
                      className="list-disc pl-5 space-y-1 mb-3"
                      data-testid="faq-answer-list-3"
                    >
                      <li>GPTBot (OpenAI/ChatGPT)</li>
                      <li>PerplexityBot (Perplexity AI)</li>
                      <li>ClaudeBot (Anthropic)</li>
                      <li>Google-Extended (Google AI)</li>
                    </ul>
                    <p data-testid="faq-answer-summary-3">
                      Our analysis checks your robots.txt file and tells you
                      exactly which AI crawlers are currently allowed or
                      blocked. If you're blocking bots unintentionally, we'll
                      flag it and show you how to fix it.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-4"
                  className="border-b border-slate-200 px-6"
                  data-testid="faq-item-4"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-5"
                    data-testid="faq-trigger-4"
                  >
                    How do I track my "ranking" in AI search results?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-5"
                    data-testid="faq-content-4"
                  >
                    <p className="mb-3" data-testid="faq-answer-intro-4">
                      Unlike traditional search engines, AI search doesn't work
                      on a fixed ranking system. Instead, AI models decide which
                      sources to cite based on the context of each query. This
                      makes tracking more nuanced.
                    </p>
                    <p className="mb-3" data-testid="faq-answer-subheading-4">
                      Here's what you can do:
                    </p>
                    <ul
                      className="list-disc pl-5 space-y-2"
                      data-testid="faq-answer-list-4"
                    >
                      <li>
                        <strong>Monitor referral traffic</strong> — Check your
                        analytics for traffic from domains like perplexity.ai,
                        chatgpt.com, and other AI platforms.
                      </li>
                      <li>
                        <strong>Test specific queries</strong> — Regularly ask
                        AI tools questions related to your expertise and see if
                        your site gets cited.
                      </li>
                      <li>
                        <strong>Track your AI readiness score</strong> — Use our
                        tool periodically to monitor improvements in your
                        technical setup and content quality.
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-4">
                      Focus on creating the best possible content rather than
                      chasing a specific "rank" — AI will naturally cite you
                      more as your authority grows.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-5"
                  className="border-b border-slate-200 px-6"
                  data-testid="faq-item-5"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-5"
                    data-testid="faq-trigger-5"
                  >
                    I can't measure this in Google Analytics easily. How do I
                    know it's working?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-5"
                    data-testid="faq-content-5"
                  >
                    <p data-testid="faq-answer-summary-5">
                      While it's harder to track than traditional SEO,
                      consistent improvements in your technical setup and
                      content quality will lead to more AI citations over time.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-6"
                  className="border-b border-slate-200 px-6"
                  data-testid="faq-item-6"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-5"
                    data-testid="faq-trigger-6"
                  >
                    How are the results analyzed?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-5"
                    data-testid="faq-content-6"
                  >
                    <p className="mb-3" data-testid="faq-answer-intro-6">
                      Our analysis combines automated technical checks with AI
                      content evaluation:
                    </p>
                    <ul
                      className="list-disc pl-5 space-y-2"
                      data-testid="faq-answer-list-6"
                    >
                      <li>
                        <strong>Technical analysis</strong> — We scan your
                        robots.txt, sitemap, Schema markup, meta tags, and page
                        structure to assess accessibility for AI crawlers.
                      </li>
                      <li>
                        <strong>Content evaluation</strong> — AI models analyze
                        your content for clarity, depth, statistics, quotes,
                        authorship signals, and overall quality.
                      </li>
                      <li>
                        <strong>Authority assessment</strong> — We look for
                        trust signals like author credentials, publication
                        dates, citations, and domain credibility indicators.
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-6">
                      Each factor is scored, and you receive an overall AI
                      Readiness Score along with specific breakdowns for each
                      category. This helps you understand exactly where to focus
                      your optimization efforts.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-7"
                  className="border-b border-slate-200 px-6"
                  data-testid="faq-item-7"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-5"
                    data-testid="faq-trigger-7"
                  >
                    Will I get actionable insights from the analysis?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-5"
                    data-testid="faq-content-7"
                  >
                    <p className="mb-3" data-testid="faq-answer-intro-7">
                      Absolutely. Our reports are designed to be practical, not
                      just informational. For every issue we identify, you'll
                      receive:
                    </p>
                    <ul
                      className="list-disc pl-5 space-y-2"
                      data-testid="faq-answer-list-7"
                    >
                      <li>
                        <strong>Clear explanations</strong> — We tell you
                        exactly what's working and what needs improvement in
                        plain language.
                      </li>
                      <li>
                        <strong>Priority rankings</strong> — Issues are
                        organized by impact so you know what to fix first.
                      </li>
                      <li>
                        <strong>Specific recommendations</strong> — Not just
                        "add Schema Markup" but which types of Schema would
                        benefit your specific content.
                      </li>
                      <li>
                        <strong>Before/after guidance</strong> — Understand what
                        a good implementation looks like compared to your
                        current state.
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-7">
                      Whether you're making changes yourself or working with a
                      developer, the report gives you everything you need to
                      improve your AI visibility.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-8"
                  className="border-b border-slate-200 px-6"
                  data-testid="faq-item-8"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-5"
                    data-testid="faq-trigger-8"
                  >
                    Which AI search engines are supported?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-5"
                    data-testid="faq-content-8"
                  >
                    <p className="mb-3" data-testid="faq-answer-intro-8">
                      Our analysis helps you optimize for all major AI search
                      platforms, including:
                    </p>
                    <ul
                      className="list-disc pl-5 space-y-1 mb-3"
                      data-testid="faq-answer-list-8"
                    >
                      <li>
                        <strong>ChatGPT Search</strong> — OpenAI's browsing and
                        search capabilities
                      </li>
                      <li>
                        <strong>Perplexity AI</strong> — Real-time AI-powered
                        search with citations
                      </li>
                      <li>
                        <strong>Google AI Overviews</strong> — AI-generated
                        summaries in Google Search
                      </li>
                      <li>
                        <strong>Claude</strong> — Anthropic's AI assistant with
                        web browsing
                      </li>
                      <li>
                        <strong>Microsoft Copilot</strong> — Bing-powered AI
                        search
                      </li>
                    </ul>
                    <p data-testid="faq-answer-summary-8">
                      While each platform has slight differences, the core
                      principles of good content, technical accessibility, and
                      authority signals apply across all of them. Optimizing for
                      one generally improves your visibility across all AI
                      search tools.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-9"
                  className="border-b border-slate-200 px-6"
                  data-testid="faq-item-9"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-5"
                    data-testid="faq-trigger-9"
                  >
                    Can AI bots index websites that rely mostly on JavaScript
                    rendering?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-5"
                    data-testid="faq-content-9"
                  >
                    <p className="mb-3" data-testid="faq-answer-intro-9">
                      This is a critical consideration. Most AI crawlers don't
                      have <strong> JavaScript rendering capabilities</strong>.
                      Only Google, which means:
                    </p>
                    <ul
                      className="list-disc pl-5 space-y-2"
                      data-testid="faq-answer-list-9"
                    >
                      <li>
                        <strong>Server-side rendered content</strong> is
                        typically indexed well
                      </li>
                      <li>
                        <strong>Client-side only content</strong> (React, Vue,
                        Angular SPAs without SSR) may be partially or completely
                        invisible to AI crawlers
                      </li>
                      <li>
                        <strong>Dynamic content</strong> loaded after page load
                        might not be captured
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-9">
                      While Google and Bing have the resources to render
                      JavaScript, many AI-specific crawlers (like those from
                      OpenAI and Anthropic) prefer "Raw HTML." If your site
                      relies on JS to display text, you risk being invisible to
                      the LLMs that power AI search results. We recommend using
                      Server-Side Rendering (SSR) or Static Site Generation
                      (SSG) to ensure your content is "AI-readable" from the
                      millisecond a bot lands on your page.
                    </p>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem
                  value="item-10"
                  className="px-6"
                  data-testid="faq-item-10"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-5"
                    data-testid="faq-trigger-10"
                  >
                    Can your tool detect if my page uses JavaScript rendering?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-5"
                    data-testid="faq-content-10"
                  >
                    <p className="mb-3" data-testid="faq-answer-intro-10">
                      Yes! Our analysis includes JavaScript rendering detection.
                      We compare:
                    </p>
                    <ul
                      className="list-disc pl-5 space-y-2"
                      data-testid="faq-answer-list-10"
                    >
                      <li>
                        <strong>Raw HTML response</strong> — What a basic
                        crawler (or AI bot) sees without executing JavaScript
                      </li>
                      <li>
                        <strong>Fully rendered page</strong> — What a browser
                        sees after JavaScript executes
                      </li>
                    </ul>
                    <p className="mt-3" data-testid="faq-answer-summary-10">
                      If there's a significant difference between these two,
                      we'll flag it in your report and explain which content
                      might be invisible to AI crawlers. This helps you identify
                      pages that need server-side rendering or other solutions
                      to ensure AI can access your full content.
                    </p>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
