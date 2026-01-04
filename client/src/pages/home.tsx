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
import { motion } from "framer-motion";

export default function Home() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [initialUrl, setInitialUrl] = useState("");
  const { getContent } = useContent("home");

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

  const fadeInUp = {
    initial: { opacity: 0, y: 20 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.5 }
  };

  const staggerContainer = {
    animate: {
      transition: {
        staggerChildren: 0.1
      }
    }
  };

  return (
    <div className="flex flex-col min-h-screen bg-slate-50">
      <Header />

      <main className="flex-1">
        {/* Hero Section */}
        <section className="relative overflow-hidden bg-gradient-to-br from-slate-50 via-blue-50/50 to-violet-50/30 py-20 md:py-28">
          {/* Subtle gradient overlay */}
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_var(--tw-gradient-stops))] from-blue-100/40 via-transparent to-transparent" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_left,_var(--tw-gradient-stops))] from-violet-100/30 via-transparent to-transparent" />
          
          <div className="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div 
              className="text-center mb-10"
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
            >
              <h1 className="text-4xl md:text-5xl lg:text-6xl font-bold text-slate-900 mb-6 tracking-tight">
                {getContent("hero.title", "Analyze Your Website's AI Readiness")}
              </h1>
              <p className="text-lg md:text-xl text-slate-600 max-w-2xl mx-auto leading-relaxed">
                {getContent(
                  "hero.description",
                  "Get comprehensive insights into your website's technical foundation, content quality, and AI optimization potential.",
                )}
              </p>
            </motion.div>

            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.2 }}
            >
              <UrlInputForm
                onSubmit={handleAnalyze}
                isLoading={isAnalyzing}
                initialUrl={initialUrl}
              />
            </motion.div>
          </div>
        </section>

        {/* Feature Preview Section */}
        <section className="py-20 md:py-28 bg-white">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div 
              className="grid md:grid-cols-3 gap-8"
              variants={staggerContainer}
              initial="initial"
              whileInView="animate"
              viewport={{ once: true, margin: "-100px" }}
            >
              {/* Lightning Fast */}
              <motion.div 
                className="group relative bg-slate-50 rounded-2xl p-8 text-center transition-all duration-300 hover:bg-white hover:shadow-xl hover:shadow-slate-200/50 hover:-translate-y-1 border border-slate-100"
                variants={fadeInUp}
              >
                <div className="w-14 h-14 bg-gradient-to-br from-emerald-400 to-emerald-600 rounded-xl mx-auto mb-5 flex items-center justify-center shadow-lg shadow-emerald-500/30 group-hover:scale-110 transition-transform duration-300">
                  <svg
                    className="w-7 h-7 text-white"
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
                <h3 className="font-semibold text-lg text-slate-900 mb-3">
                  {getContent("features.speed.title", "Lightning Fast")}
                </h3>
                <p className="text-slate-600 leading-relaxed">
                  {getContent(
                    "features.speed.description",
                    "Get immediate feedback with asynchronous processing",
                  )}
                </p>
              </motion.div>

              {/* AI-Powered */}
              <motion.div 
                className="group relative bg-slate-50 rounded-2xl p-8 text-center transition-all duration-300 hover:bg-white hover:shadow-xl hover:shadow-slate-200/50 hover:-translate-y-1 border border-slate-100"
                variants={fadeInUp}
              >
                <div className="w-14 h-14 bg-gradient-to-br from-violet-400 to-violet-600 rounded-xl mx-auto mb-5 flex items-center justify-center shadow-lg shadow-violet-500/30 group-hover:scale-110 transition-transform duration-300">
                  <svg
                    className="w-7 h-7 text-white"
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
                <h3 className="font-semibold text-lg text-slate-900 mb-3">
                  {getContent("features.ai.title", "AI-Powered")}
                </h3>
                <p className="text-slate-600 leading-relaxed">
                  {getContent(
                    "features.ai.description",
                    "Advanced AI analysis for content quality and optimization",
                  )}
                </p>
              </motion.div>

              {/* Comprehensive */}
              <motion.div 
                className="group relative bg-slate-50 rounded-2xl p-8 text-center transition-all duration-300 hover:bg-white hover:shadow-xl hover:shadow-slate-200/50 hover:-translate-y-1 border border-slate-100"
                variants={fadeInUp}
              >
                <div className="w-14 h-14 bg-gradient-to-br from-blue-400 to-blue-600 rounded-xl mx-auto mb-5 flex items-center justify-center shadow-lg shadow-blue-500/30 group-hover:scale-110 transition-transform duration-300">
                  <svg
                    className="w-7 h-7 text-white"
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
                <h3 className="font-semibold text-lg text-slate-900 mb-3">
                  {getContent("features.comprehensive.title", "Comprehensive")}
                </h3>
                <p className="text-slate-600 leading-relaxed">
                  {getContent(
                    "features.comprehensive.description",
                    "Technical, content, and SEO analysis in one report",
                  )}
                </p>
              </motion.div>
            </motion.div>
          </div>
        </section>

        {/* Benefits Section */}
        <section className="py-20 md:py-28 bg-gradient-to-br from-slate-50 via-blue-50/30 to-violet-50/20">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div 
              className="text-center mb-16"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5 }}
            >
              <h2 className="text-3xl md:text-4xl font-bold text-slate-900 mb-4">
                Why Analyze Your AI Readiness?
              </h2>
              <p className="text-lg text-slate-600 max-w-2xl mx-auto leading-relaxed">
                Get discovered by AI search engines and maximize your visibility in the age of conversational search.
              </p>
            </motion.div>

            <motion.div 
              className="space-y-6"
              variants={staggerContainer}
              initial="initial"
              whileInView="animate"
              viewport={{ once: true, margin: "-50px" }}
            >
              {/* Benefit 1 */}
              <motion.div 
                className="group bg-white rounded-2xl p-6 md:p-8 shadow-sm border border-slate-100 hover:shadow-xl hover:shadow-slate-200/50 transition-all duration-300 hover:-translate-y-1"
                variants={fadeInUp}
                data-testid="benefit-visibility"
              >
                <div className="flex items-start gap-5">
                  <div className="w-14 h-14 bg-gradient-to-br from-blue-400 to-blue-600 rounded-xl flex-shrink-0 flex items-center justify-center shadow-lg shadow-blue-500/30 group-hover:scale-110 transition-transform duration-300">
                    <svg className="w-7 h-7 text-white" fill="currentColor" viewBox="0 0 20 20">
                      <path d="M10 12a2 2 0 100-4 2 2 0 000 4z" />
                      <path fillRule="evenodd" d="M.458 10C1.732 5.943 5.522 3 10 3s8.268 2.943 9.542 7c-1.274 4.057-5.064 7-9.542 7S1.732 14.057.458 10zM14 10a4 4 0 11-8 0 4 4 0 018 0z" clipRule="evenodd" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-xl font-bold text-slate-900 mb-2">Increase AI Search Visibility</h3>
                    <p className="text-slate-600 leading-relaxed">
                      Get cited as a source in ChatGPT, Perplexity, and other AI search engines. Our analysis identifies exactly what's preventing AI from understanding and referencing your content.
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* Benefit 2 */}
              <motion.div 
                className="group bg-white rounded-2xl p-6 md:p-8 shadow-sm border border-slate-100 hover:shadow-xl hover:shadow-slate-200/50 transition-all duration-300 hover:-translate-y-1"
                variants={fadeInUp}
                data-testid="benefit-traffic"
              >
                <div className="flex items-start gap-5">
                  <div className="w-14 h-14 bg-gradient-to-br from-emerald-400 to-emerald-600 rounded-xl flex-shrink-0 flex items-center justify-center shadow-lg shadow-emerald-500/30 group-hover:scale-110 transition-transform duration-300">
                    <svg className="w-7 h-7 text-white" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M12 7a1 1 0 110-2h5a1 1 0 011 1v5a1 1 0 11-2 0V8.414l-4.293 4.293a1 1 0 01-1.414 0L8 10.414l-4.293 4.293a1 1 0 01-1.414-1.414l5-5a1 1 0 011.414 0L11 10.586 14.586 7H12z" clipRule="evenodd" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-xl font-bold text-slate-900 mb-2">Drive High-Intent Traffic</h3>
                    <p className="text-slate-600 leading-relaxed">
                      Users asking AI for recommendations are ready to take action. When AI cites your website, you capture visitors at the moment they're making decisions—leading to higher conversion rates.
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* Benefit 3 */}
              <motion.div 
                className="group bg-white rounded-2xl p-6 md:p-8 shadow-sm border border-slate-100 hover:shadow-xl hover:shadow-slate-200/50 transition-all duration-300 hover:-translate-y-1"
                variants={fadeInUp}
                data-testid="benefit-competitive"
              >
                <div className="flex items-start gap-5">
                  <div className="w-14 h-14 bg-gradient-to-br from-violet-400 to-violet-600 rounded-xl flex-shrink-0 flex items-center justify-center shadow-lg shadow-violet-500/30 group-hover:scale-110 transition-transform duration-300">
                    <svg className="w-7 h-7 text-white" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-xl font-bold text-slate-900 mb-2">Stay Ahead of Competitors</h3>
                    <p className="text-slate-600 leading-relaxed">
                      Most websites aren't optimized for AI search yet. Get a first-mover advantage by implementing our actionable recommendations before your competitors catch on.
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* Benefit 4 */}
              <motion.div 
                className="group bg-white rounded-2xl p-6 md:p-8 shadow-sm border border-slate-100 hover:shadow-xl hover:shadow-slate-200/50 transition-all duration-300 hover:-translate-y-1"
                variants={fadeInUp}
                data-testid="benefit-actionable"
              >
                <div className="flex items-start gap-5">
                  <div className="w-14 h-14 bg-gradient-to-br from-amber-400 to-orange-500 rounded-xl flex-shrink-0 flex items-center justify-center shadow-lg shadow-amber-500/30 group-hover:scale-110 transition-transform duration-300">
                    <svg className="w-7 h-7 text-white" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M6 2a2 2 0 00-2 2v12a2 2 0 002 2h8a2 2 0 002-2V7.414A2 2 0 0015.414 6L12 2.586A2 2 0 0010.586 2H6zm5 6a1 1 0 10-2 0v2H7a1 1 0 100 2h2v2a1 1 0 102 0v-2h2a1 1 0 100-2h-2V8z" clipRule="evenodd" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-xl font-bold text-slate-900 mb-2">Get Actionable Recommendations</h3>
                    <p className="text-slate-600 leading-relaxed">
                      No vague advice—receive specific, prioritized improvements you can implement today. Each recommendation comes with clear explanations and step-by-step guidance.
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* Benefit 5 */}
              <motion.div 
                className="group bg-white rounded-2xl p-6 md:p-8 shadow-sm border border-slate-100 hover:shadow-xl hover:shadow-slate-200/50 transition-all duration-300 hover:-translate-y-1"
                variants={fadeInUp}
                data-testid="benefit-future"
              >
                <div className="flex items-start gap-5">
                  <div className="w-14 h-14 bg-gradient-to-br from-pink-400 to-rose-500 rounded-xl flex-shrink-0 flex items-center justify-center shadow-lg shadow-pink-500/30 group-hover:scale-110 transition-transform duration-300">
                    <svg className="w-7 h-7 text-white" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" clipRule="evenodd" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-xl font-bold text-slate-900 mb-2">Future-Proof Your SEO Strategy</h3>
                    <p className="text-slate-600 leading-relaxed">
                      As more users turn to AI for answers, traditional SEO alone won't cut it. Prepare your website for the future of search where AI assistants become the primary discovery channel.
                    </p>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          </div>
        </section>

        {/* How it works Section */}
        <section className="py-20 md:py-28 bg-slate-50">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div 
              className="text-center mb-16"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5 }}
            >
              <h2 className="text-3xl md:text-4xl font-bold text-slate-900 mb-4">
                How it works?
              </h2>
              <p className="text-lg text-slate-600 max-w-2xl mx-auto leading-relaxed">
                When you submit a URL, our AI-powered tool performs a
                comprehensive analysis to assess how well your website is
                optimized for AI search engines and language models.
              </p>
            </motion.div>

            <div className="space-y-12 md:space-y-16">
              {/* Technical Foundation - Content Left, Image Right */}
              <motion.div 
                className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
                initial={{ opacity: 0, y: 30 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-50px" }}
                transition={{ duration: 0.5 }}
              >
                <div className="grid md:grid-cols-2 gap-0">
                  <div className="p-8 md:p-10 lg:p-12 flex flex-col justify-center">
                    <div className="flex items-center gap-4 mb-5">
                      <div className="w-12 h-12 bg-gradient-to-br from-blue-400 to-blue-600 rounded-xl flex items-center justify-center shadow-lg shadow-blue-500/30">
                        <svg
                          className="w-6 h-6 text-white"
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
                      <h3 className="text-xl md:text-2xl font-bold text-slate-900">
                        Technical Foundation
                      </h3>
                    </div>
                    <p className="text-slate-600 mb-5 leading-relaxed">
                      We examine the technical aspects that make your site
                      accessible to AI crawlers:
                    </p>
                    <ul className="space-y-3 text-slate-600">
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Robots.txt compliance</strong> - Checks if
                          your site allows AI crawlers
                        </span>
                      </li>
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Sitemap availability</strong> - Ensures AI can
                          discover all your pages
                        </span>
                      </li>
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Structured data (Schema.org)</strong> -
                          Validates JSON-LD markup for better AI understanding
                        </span>
                      </li>
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Meta tags</strong> - Reviews title,
                          description, and Open Graph tags
                        </span>
                      </li>
                    </ul>
                  </div>
                  <div className="bg-gradient-to-br from-slate-100 to-slate-200 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0">
                    <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-6 border border-slate-200">
                      <div className="flex items-center gap-2 mb-4">
                        <div className="w-3 h-3 rounded-full bg-red-400"></div>
                        <div className="w-3 h-3 rounded-full bg-yellow-400"></div>
                        <div className="w-3 h-3 rounded-full bg-green-400"></div>
                      </div>
                      <div className="space-y-3">
                        <div className="h-3 bg-slate-200 rounded w-3/4"></div>
                        <div className="h-3 bg-blue-200 rounded w-full"></div>
                        <div className="h-3 bg-slate-200 rounded w-5/6"></div>
                        <div className="h-8 bg-gradient-to-r from-blue-500 to-blue-600 rounded-lg mt-4 flex items-center justify-center">
                          <span className="text-white text-xs font-medium">Technical Score: 85%</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>

              {/* Content Quality - Image Left, Content Right */}
              <motion.div 
                className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
                initial={{ opacity: 0, y: 30 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-50px" }}
                transition={{ duration: 0.5 }}
              >
                <div className="grid md:grid-cols-2 gap-0">
                  <div className="bg-gradient-to-br from-violet-50 to-violet-100 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0 order-2 md:order-1">
                    <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-6 border border-slate-200">
                      <div className="flex items-center gap-2 mb-4">
                        <div className="w-3 h-3 rounded-full bg-red-400"></div>
                        <div className="w-3 h-3 rounded-full bg-yellow-400"></div>
                        <div className="w-3 h-3 rounded-full bg-green-400"></div>
                      </div>
                      <div className="space-y-3">
                        <div className="h-3 bg-violet-200 rounded w-full"></div>
                        <div className="h-3 bg-slate-200 rounded w-4/5"></div>
                        <div className="h-3 bg-violet-200 rounded w-2/3"></div>
                        <div className="h-8 bg-gradient-to-r from-violet-500 to-violet-600 rounded-lg mt-4 flex items-center justify-center">
                          <span className="text-white text-xs font-medium">Content Score: 92%</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="p-8 md:p-10 lg:p-12 flex flex-col justify-center order-1 md:order-2">
                    <div className="flex items-center gap-4 mb-5">
                      <div className="w-12 h-12 bg-gradient-to-br from-violet-400 to-violet-600 rounded-xl flex items-center justify-center shadow-lg shadow-violet-500/30">
                        <svg
                          className="w-6 h-6 text-white"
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
                      <h3 className="text-xl md:text-2xl font-bold text-slate-900">
                        Content Quality & AI Understanding
                      </h3>
                    </div>
                    <p className="text-slate-600 mb-5 leading-relaxed">
                      Our AI evaluates how effectively your content can be
                      understood and cited:
                    </p>
                    <ul className="space-y-3 text-slate-600">
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Semantic clarity</strong> - Measures how
                          clearly your content communicates its topic
                        </span>
                      </li>
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Statistics & data</strong> - Identifies
                          quantifiable claims that AI can reference
                        </span>
                      </li>
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Expert quotes</strong> - Finds authoritative
                          statements and attributions
                        </span>
                      </li>
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Tone & style</strong> - Analyzes if your
                          writing is professional, accessible, and trustworthy
                        </span>
                      </li>
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Content depth</strong> - Evaluates
                          comprehensiveness and usefulness
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>
              </motion.div>

              {/* Authority & Trust - Content Left, Image Right */}
              <motion.div 
                className="bg-white rounded-3xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
                initial={{ opacity: 0, y: 30 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-50px" }}
                transition={{ duration: 0.5 }}
              >
                <div className="grid md:grid-cols-2 gap-0">
                  <div className="p-8 md:p-10 lg:p-12 flex flex-col justify-center">
                    <div className="flex items-center gap-4 mb-5">
                      <div className="w-12 h-12 bg-gradient-to-br from-emerald-400 to-emerald-600 rounded-xl flex items-center justify-center shadow-lg shadow-emerald-500/30">
                        <svg
                          className="w-6 h-6 text-white"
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
                      <h3 className="text-xl md:text-2xl font-bold text-slate-900">
                        Authority & Trustworthiness
                      </h3>
                    </div>
                    <p className="text-slate-600 mb-5 leading-relaxed">
                      We assess signals that indicate your site is a credible
                      source:
                    </p>
                    <ul className="space-y-3 text-slate-600">
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Author information</strong> - Checks for clear
                          attribution and expertise
                        </span>
                      </li>
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Publication dates</strong> - Verifies content
                          freshness and recency
                        </span>
                      </li>
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Citations & sources</strong> - Evaluates
                          reference quality and credibility
                        </span>
                      </li>
                      <li className="flex items-start gap-3">
                        <svg
                          className="w-5 h-5 text-emerald-500 mt-0.5 flex-shrink-0"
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
                          <strong className="text-slate-800">Domain authority signals</strong> - Analyzes
                          overall site credibility indicators
                        </span>
                      </li>
                    </ul>
                  </div>
                  <div className="bg-gradient-to-br from-emerald-50 to-emerald-100 flex items-center justify-center p-8 md:p-10 min-h-[300px] md:min-h-0">
                    <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-6 border border-slate-200">
                      <div className="flex items-center gap-2 mb-4">
                        <div className="w-3 h-3 rounded-full bg-red-400"></div>
                        <div className="w-3 h-3 rounded-full bg-yellow-400"></div>
                        <div className="w-3 h-3 rounded-full bg-green-400"></div>
                      </div>
                      <div className="space-y-3">
                        <div className="h-3 bg-emerald-200 rounded w-full"></div>
                        <div className="h-3 bg-slate-200 rounded w-3/4"></div>
                        <div className="h-3 bg-emerald-200 rounded w-5/6"></div>
                        <div className="h-8 bg-gradient-to-r from-emerald-500 to-emerald-600 rounded-lg mt-4 flex items-center justify-center">
                          <span className="text-white text-xs font-medium">Authority Score: 78%</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>

              {/* AI Optimization Score */}
              <motion.div 
                className="bg-gradient-to-br from-blue-600 via-violet-600 to-purple-700 rounded-3xl p-8 md:p-12 text-center shadow-xl shadow-violet-500/20"
                initial={{ opacity: 0, y: 30 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-50px" }}
                transition={{ duration: 0.5 }}
              >
                <h3 className="text-2xl md:text-3xl font-bold text-white mb-4">
                  Your Complete AI Readiness Score
                </h3>
                <p className="text-blue-100 text-lg max-w-3xl mx-auto leading-relaxed">
                  After analyzing all these factors, we generate a
                  comprehensive score showing how well your website is
                  optimized for AI search engines like ChatGPT, Perplexity,
                  and Google AI Overviews. You'll receive actionable
                  recommendations to improve your visibility in AI-generated
                  results.
                </p>
              </motion.div>
            </div>
          </div>
        </section>

        {/* FAQ Section */}
        <section className="py-20 md:py-28 bg-white">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div 
              className="text-center mb-12"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5 }}
            >
              <h2 className="text-3xl md:text-4xl font-bold text-slate-900 mb-4">
                Frequently Asked Questions
              </h2>
              <p className="text-lg text-slate-600 max-w-2xl mx-auto leading-relaxed">
                Everything you need to know about optimizing your website for AI
                search engines and getting cited in AI-generated results.
              </p>
            </motion.div>

            <motion.div 
              className="bg-white rounded-2xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: 0.1 }}
            >
              <Accordion type="single" collapsible className="w-full">
                <AccordionItem
                  value="item-1"
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-1"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-1"
                  >
                    How do I get cited as a source in Perplexity or ChatGPT?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-6"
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
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-2"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-2"
                  >
                    Does Schema Markup actually help AI understand my site?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-6"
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
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-3"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-3"
                  >
                    Should I block AI bots in my robots.txt or allow them?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-6"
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
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-4"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-4"
                  >
                    How do I track my "ranking" in AI search results?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-6"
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
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-5"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-5"
                  >
                    I can't measure this in Google Analytics easily. How do I
                    know it's working?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-6"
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
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-6"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-6"
                  >
                    How are the results analyzed?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-6"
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
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-7"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-7"
                  >
                    Will I get actionable insights from the analysis?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-6"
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
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-8"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-8"
                  >
                    Which AI search engines are supported?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-6"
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
                  className="border-b border-slate-100 px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-9"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-9"
                  >
                    Can AI bots index websites that rely mostly on JavaScript
                    rendering?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-6"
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
                  className="px-6 transition-colors hover:bg-slate-50/50"
                  data-testid="faq-item-10"
                >
                  <AccordionTrigger
                    className="text-left text-slate-900 hover:no-underline py-6 font-medium"
                    data-testid="faq-trigger-10"
                  >
                    Can your tool detect if my page uses JavaScript rendering?
                  </AccordionTrigger>
                  <AccordionContent
                    className="text-slate-600 pb-6"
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
                      If there's a significant difference, we'll flag it and
                      explain what content might be invisible to AI crawlers.
                      This helps you understand if you need to implement SSR or
                      make other changes to improve AI visibility.
                    </p>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </motion.div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
