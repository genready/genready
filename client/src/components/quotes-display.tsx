import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Quote,
  User,
  Calendar,
  Tag,
  MessageCircle,
  Sparkles,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Lightbulb,
  CheckCircle2,
} from 'lucide-react';

interface QuoteItem {
  text?: string;
  quote?: string;
  quote_text?: string; // Added for compatibility
  content?: string;
  author?: string;
  attributed_to?: string | null; // Added for compatibility
  source?: string;
  context?: string;
  relevance?: string;
  category?: string;
  type?: string;
  date?: string;
  location?: string;
  page?: string;
  section?: string;
}

interface QuotesDisplayProps {
  data: string | { quotes?: QuoteItem[] } | any;
}

export function QuotesDisplay({ data }: QuotesDisplayProps) {
  const [expandedQuotes, setExpandedQuotes] = useState<Set<number>>(new Set());
  const [showTips, setShowTips] = useState(false);

  // Parse the data - handle multiple possible formats
  let quotes: QuoteItem[] = [];
  const rawData = data;

  try {
    // If data is a string, try to parse it
    if (typeof data === 'string') {
      // Clean the string and remove escape characters
      const cleanedData = data.trim();

      // First, try to parse as JSON
      try {
        const parsed = JSON.parse(cleanedData);
        if (parsed.quotes && Array.isArray(parsed.quotes)) {
          quotes = parsed.quotes;
        } else if (Array.isArray(parsed)) {
          quotes = parsed;
        } else if (typeof parsed === 'object') {
          // If it's a single object with quote-like properties
          if (parsed.text || parsed.quote || parsed.content || parsed.quote_text) {
            quotes = [parsed];
          }
        }
      } catch (jsonError) {
        // If JSON parsing fails, check if it's a formatted string with quotes
        // Look for patterns like "1. " or "- " that indicate a list
        const lines = cleanedData.split('\n').filter((line) => line.trim());
        const quotePatternsFound = lines.filter(
          (line) =>
            line.includes('"') ||
            line.includes('"') ||
            line.includes('"') ||
            line.match(/^\d+\./) ||
            line.match(/^[-•*]/) ||
            line.toLowerCase().includes('quote'),
        );

        if (quotePatternsFound.length > 0) {
          quotes = quotePatternsFound.map((line) => {
            // Clean up the line and extract the quote
            const cleanedLine = line
              .replace(/^\d+\.\s*/, '') // Remove numbering
              .replace(/^[-•*]\s*/, '') // Remove bullet points
              .trim();

            // Try to extract quote and author if present
            const quoteMatch = cleanedLine.match(/[""]([^""]+)[""]/);
            const authorMatch = cleanedLine.match(/[-–-]\s*(.+)$/);

            return {
              text: quoteMatch ? quoteMatch[1] : cleanedLine,
              author: authorMatch ? authorMatch[1] : undefined,
            };
          });
        } else if (cleanedData.includes('{') || cleanedData.includes('[')) {
          // Try to extract JSON from within the string
          const jsonMatch = cleanedData.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
          if (jsonMatch) {
            try {
              const extracted = JSON.parse(jsonMatch[1]);
              if (extracted.quotes) {
                quotes = extracted.quotes;
              } else if (Array.isArray(extracted)) {
                quotes = extracted;
              }
            } catch {
              // Failed to extract JSON from string
            }
          }
        }
      }
    } else if (data && typeof data === 'object') {
      // Handle object data
      if (data.quotes && Array.isArray(data.quotes)) {
        quotes = data.quotes;
      } else if (Array.isArray(data)) {
        quotes = data;
      } else if (data.text || data.quote || data.content) {
        // Single quote object
        quotes = [data];
      }
    }

    // Filter out empty quotes
    quotes = quotes.filter((q: any) => {
      if (typeof q === 'string') return q.trim().length > 0;
      return q && (q.text || q.quote || q.content || q.quote_text);
    });
  } catch {
    // Error processing quotes data
  }

  // If still no quotes found, show a helpful empty state with educational content
  if (!quotes || quotes.length === 0) {
    return (
      <div className="space-y-4">
        <div className="bg-gradient-to-br from-amber-50 to-orange-50 border border-amber-200 rounded-xl p-6">
          <div className="flex items-start space-x-4">
            <div className="flex-shrink-0 w-12 h-12 bg-amber-100 rounded-full flex items-center justify-center">
              <AlertTriangle className="w-6 h-6 text-amber-600" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-semibold text-slate-800 mb-2">No Quotes Detected</p>
              <p className="text-sm text-slate-600 mb-4">
                If your page contains quotes that aren't showing here, it likely means they're not
                visible to AI search engines either. When AI crawlers convert your page to text,
                they use similar content extraction methods.
              </p>

              <div className="bg-white/70 rounded-lg p-4 border border-amber-100">
                <div className="flex items-center space-x-2 mb-3">
                  <Lightbulb className="w-4 h-4 text-amber-600" />
                  <p className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                    Why This Happens
                  </p>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Content extraction algorithms prioritize the main article content and may filter
                  out elements they consider non-essential, such as quotes embedded in sidebars,
                  complex layouts, or dynamically loaded content.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-200 rounded-xl p-6">
          <div className="flex items-center space-x-2 mb-4">
            <CheckCircle2 className="w-5 h-5 text-blue-600" />
            <p className="text-sm font-semibold text-slate-800">How to Fix This</p>
          </div>

          <div className="space-y-3">
            <div className="flex items-start space-x-3">
              <div className="flex-shrink-0 w-6 h-6 bg-blue-100 rounded-full flex items-center justify-center text-xs font-bold text-blue-700">
                1
              </div>
              <div>
                <p className="text-sm font-medium text-slate-700">Use semantic HTML tags</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Wrap quotes in{' '}
                  <code className="bg-slate-100 px-1 py-0.5 rounded text-blue-700">
                    &lt;blockquote&gt;
                  </code>{' '}
                  or{' '}
                  <code className="bg-slate-100 px-1 py-0.5 rounded text-blue-700">&lt;q&gt;</code>{' '}
                  tags within your main article content, not in sidebars or separate sections.
                </p>
              </div>
            </div>

            <div className="flex items-start space-x-3">
              <div className="flex-shrink-0 w-6 h-6 bg-blue-100 rounded-full flex items-center justify-center text-xs font-bold text-blue-700">
                2
              </div>
              <div>
                <p className="text-sm font-medium text-slate-700">
                  Place quotes in the main content flow
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Ensure quotes appear within the main{' '}
                  <code className="bg-slate-100 px-1 py-0.5 rounded text-blue-700">
                    &lt;article&gt;
                  </code>{' '}
                  or content area, not in floating elements, modals, or dynamically injected
                  containers.
                </p>
              </div>
            </div>

            <div className="flex items-start space-x-3">
              <div className="flex-shrink-0 w-6 h-6 bg-blue-100 rounded-full flex items-center justify-center text-xs font-bold text-blue-700">
                3
              </div>
              <div>
                <p className="text-sm font-medium text-slate-700">Include attribution nearby</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Use{' '}
                  <code className="bg-slate-100 px-1 py-0.5 rounded text-blue-700">
                    &lt;cite&gt;
                  </code>{' '}
                  or{' '}
                  <code className="bg-slate-100 px-1 py-0.5 rounded text-blue-700">
                    &lt;figcaption&gt;
                  </code>{' '}
                  immediately after the quote to help AI systems understand the source and context.
                </p>
              </div>
            </div>

            <div className="flex items-start space-x-3">
              <div className="flex-shrink-0 w-6 h-6 bg-blue-100 rounded-full flex items-center justify-center text-xs font-bold text-blue-700">
                4
              </div>
              <div>
                <p className="text-sm font-medium text-slate-700">
                  Avoid JavaScript-dependent rendering
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Some AI crawlers don't execute JavaScript. Ensure quotes are part of the
                  server-rendered HTML, not loaded dynamically via APIs or lazy loading.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const toggleExpanded = (index: number) => {
    setExpandedQuotes((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(index)) {
        newSet.delete(index);
      } else {
        newSet.add(index);
      }
      return newSet;
    });
  };

  const truncateText = (text: string, maxLength: number = 150) => {
    if (text.length <= maxLength) return { text, isTruncated: false };
    return { text: text.substring(0, maxLength) + '...', isTruncated: true };
  };

  return (
    <div className="space-y-4">
      {/* Enhanced quote count header with better UX */}
      <div className="flex items-center justify-between p-3 bg-gradient-to-r from-blue-50 to-indigo-50 rounded-lg border border-blue-100">
        <div className="flex items-center space-x-3">
          <div className="p-2 bg-white rounded-lg shadow-sm">
            <MessageCircle className="w-5 h-5 text-blue-600" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-800">
              {quotes.length} {quotes.length === 1 ? 'Quote' : 'Quotes'} Extracted
            </p>
            <p className="text-xs text-slate-500">Key insights from the content</p>
          </div>
        </div>
        <Sparkles className="w-4 h-4 text-indigo-400" />
      </div>

      {/* Quotes Grid - 3 columns */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {quotes.map((quote, index) => {
          // Handle different possible data structures
          let quoteText = '';
          let author = '';
          let context = '';
          let category = '';
          let location = '';

          // If quote is just a string, use it as the text
          if (typeof quote === 'string') {
            quoteText = quote;
          } else {
            // Extract quote text (try multiple possible field names)
            quoteText = quote.text || quote.quote || quote.content || quote.quote_text || '';
            author = quote.author || quote.source || quote.attributed_to || '';
            context = quote.context || quote.relevance || '';
            category = quote.category || quote.type || '';
            location = quote.location || quote.page || quote.section || '';
          }

          if (!quoteText || !quoteText.trim()) return null;

          const isExpanded = expandedQuotes.has(index);
          const { text: displayText, isTruncated } = isExpanded
            ? { text: quoteText, isTruncated: false }
            : truncateText(quoteText);

          return (
            <Card
              key={index}
              className="group hover:shadow-lg transition-all duration-300 border-0 bg-white overflow-hidden h-full flex flex-col"
            >
              {/* Decorative gradient bar */}
              <div className="h-1 bg-gradient-to-r from-blue-400 via-indigo-400 to-purple-400" />

              <CardContent className="p-6 flex-1 flex flex-col">
                <div className="flex-1 space-y-4">
                  {/* Quote Icon and Text */}
                  <div className="relative">
                    <Quote className="absolute -top-2 -left-2 w-8 h-8 text-blue-200 opacity-50" />
                    <blockquote className="pl-6 text-slate-700 text-sm lg:text-base leading-relaxed font-medium">
                      {displayText}
                    </blockquote>
                    {!isTruncated && !isExpanded && (
                      <Quote className="absolute -bottom-2 -right-2 w-8 h-8 text-blue-200 opacity-50 rotate-180" />
                    )}
                  </div>

                  {/* Show more/less button */}
                  {(isTruncated || (isExpanded && quoteText.length > 150)) && (
                    <div className="pl-6">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => toggleExpanded(index)}
                        className="text-blue-600 hover:text-blue-700 p-0 h-auto font-normal text-xs"
                      >
                        {isExpanded ? (
                          <>
                            Show less <ChevronUp className="w-3 h-3 ml-1" />
                          </>
                        ) : (
                          <>
                            Show more <ChevronDown className="w-3 h-3 ml-1" />
                          </>
                        )}
                      </Button>
                    </div>
                  )}

                  {/* Context Section - Show when expanded */}
                  {context && isExpanded && (
                    <div className="mt-4 p-4 bg-gradient-to-br from-slate-50 to-blue-50 rounded-lg border border-slate-200">
                      <div className="flex items-start space-x-2">
                        <div className="mt-0.5">
                          <div className="w-2 h-2 bg-blue-400 rounded-full" />
                        </div>
                        <div className="flex-1">
                          <p className="text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1">
                            Context
                          </p>
                          <p className="text-sm text-slate-700 leading-relaxed">{context}</p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Author and Metadata - Always at bottom */}
                {(author || category || location) && (
                  <div className="pt-4 mt-4 border-t border-slate-100">
                    <div className="flex flex-wrap items-center gap-3">
                      {author && (
                        <div className="flex items-center space-x-2 text-sm">
                          <User className="w-4 h-4 text-slate-400" />
                          <span className="font-medium text-slate-700">- {author}</span>
                        </div>
                      )}

                      {category && (
                        <span className="px-3 py-1 bg-gradient-to-r from-blue-50 to-indigo-50 text-blue-700 rounded-full text-xs font-medium border border-blue-100">
                          {category}
                        </span>
                      )}

                      {typeof quote !== 'string' && quote.date && (
                        <div className="flex items-center space-x-1 text-sm text-slate-500">
                          <Calendar className="w-3 h-3" />
                          <span>{quote.date}</span>
                        </div>
                      )}

                      {location && (
                        <span className="text-xs text-slate-400 italic">{location}</span>
                      )}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Educational tip for when few quotes are found */}
      {quotes.length > 0 && quotes.length <= 2 && (
        <div className="bg-gradient-to-br from-amber-50/50 to-orange-50/50 border border-amber-200/50 rounded-lg p-4">
          <button
            onClick={() => setShowTips(!showTips)}
            className="w-full flex items-center justify-between text-left"
            data-testid="button-toggle-quote-tips"
          >
            <div className="flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              <span className="text-sm font-medium text-slate-700">
                Expecting more quotes? They may not be visible to AI crawlers.
              </span>
            </div>
            {showTips ? (
              <ChevronUp className="w-4 h-4 text-slate-500" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500" />
            )}
          </button>

          {showTips && (
            <div className="mt-4 space-y-3 text-sm">
              <p className="text-slate-600">
                If your page has quotes that aren't appearing here, AI search engines likely can't
                see them either. Content extraction algorithms prioritize main article content and
                may filter out:
              </p>
              <ul className="list-disc list-inside text-slate-600 space-y-1 ml-2">
                <li>Quotes in sidebars or separate containers</li>
                <li>Dynamically loaded content via JavaScript</li>
                <li>Elements outside the main article flow</li>
              </ul>
              <div className="bg-white/70 rounded p-3 border border-amber-100 mt-3">
                <p className="text-xs font-semibold text-slate-700 mb-2">Quick fixes:</p>
                <ul className="text-xs text-slate-600 space-y-1">
                  <li>
                    • Use{' '}
                    <code className="bg-slate-100 px-1 rounded text-blue-700">
                      &lt;blockquote&gt;
                    </code>{' '}
                    tags within your main content
                  </li>
                  <li>
                    • Place quotes inside your{' '}
                    <code className="bg-slate-100 px-1 rounded text-blue-700">&lt;article&gt;</code>{' '}
                    element
                  </li>
                  <li>
                    • Add{' '}
                    <code className="bg-slate-100 px-1 rounded text-blue-700">&lt;cite&gt;</code>{' '}
                    for attribution
                  </li>
                  <li>• Ensure quotes are server-rendered, not loaded via APIs</li>
                </ul>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
