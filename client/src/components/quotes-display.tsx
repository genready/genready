import { useState } from 'react';
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Quote, User, Calendar, Tag, MessageCircle, Sparkles, ChevronDown, ChevronUp } from "lucide-react";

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
  
  // Parse the data - handle multiple possible formats
  let quotes: QuoteItem[] = [];
  let rawData = data;
  
  // Add logging to debug the data
  console.log('QuotesDisplay received data:', data);
  
  try {
    // If data is a string, try to parse it
    if (typeof data === 'string') {
      // Clean the string and remove escape characters
      const cleanedData = data.trim();
      
      // First, try to parse as JSON
      try {
        const parsed = JSON.parse(cleanedData);
        console.log('Parsed JSON:', parsed);
        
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
        console.log('JSON parsing failed, trying text extraction:', jsonError);
        
        // If JSON parsing fails, check if it's a formatted string with quotes
        // Look for patterns like "1. " or "- " that indicate a list
        const lines = cleanedData.split('\n').filter(line => line.trim());
        const quotePatternsFound = lines.filter(line => 
          line.includes('"') || line.includes('"') || line.includes('"') || 
          line.match(/^\d+\./) || line.match(/^[-•*]/) || 
          line.toLowerCase().includes('quote')
        );
        
        if (quotePatternsFound.length > 0) {
          quotes = quotePatternsFound.map(line => {
            // Clean up the line and extract the quote
            let cleanedLine = line
              .replace(/^\d+\.\s*/, '') // Remove numbering
              .replace(/^[-•*]\s*/, '') // Remove bullet points
              .trim();
            
            // Try to extract quote and author if present
            const quoteMatch = cleanedLine.match(/[""]([^""]+)[""]/);
            const authorMatch = cleanedLine.match(/[-–—]\s*(.+)$/);
            
            return {
              text: quoteMatch ? quoteMatch[1] : cleanedLine,
              author: authorMatch ? authorMatch[1] : undefined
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
            } catch (e) {
              console.log('Failed to extract JSON from string:', e);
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
    
    console.log('Processed quotes:', quotes);
    
  } catch (error) {
    console.error('Error processing quotes data:', error, 'Raw data:', data);
  }

  // If still no quotes found, show a helpful empty state
  if (!quotes || quotes.length === 0) {
    return (
      <div className="bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-200 rounded-xl p-6">
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="w-12 h-12 bg-blue-100 rounded-full flex items-center justify-center">
            <MessageCircle className="w-6 h-6 text-blue-600" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-700 mb-1">Found 0 quotes</p>
            <p className="text-xs text-slate-500">Adding quotes will significantly improve your chances of being cited by AI search queries.</p>
          </div>
        </div>
      </div>
    );
  }

  const toggleExpanded = (index: number) => {
    setExpandedQuotes(prev => {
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
                          <>Show less <ChevronUp className="w-3 h-3 ml-1" /></>
                        ) : (
                          <>Show more <ChevronDown className="w-3 h-3 ml-1" /></>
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
                          <p className="text-sm text-slate-700 leading-relaxed">
                            {context}
                          </p>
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
                          <span className="font-medium text-slate-700">— {author}</span>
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
                        <span className="text-xs text-slate-400 italic">
                          {location}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}