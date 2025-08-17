import { Card, CardContent } from "@/components/ui/card";
import { Quote, User, Calendar, Tag } from "lucide-react";

interface QuoteItem {
  text?: string;
  quote?: string;
  content?: string;
  author?: string;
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
  // Parse the data if it's a string
  let quotes: QuoteItem[] = [];
  
  try {
    if (typeof data === 'string') {
      const parsed = JSON.parse(data);
      quotes = parsed.quotes || [];
    } else if (data?.quotes) {
      quotes = data.quotes;
    } else if (Array.isArray(data)) {
      quotes = data;
    }
  } catch (error) {
    // If parsing fails, try to extract quotes from text
    console.error('Failed to parse quotes data:', error);
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
        <p className="text-amber-800 text-sm">Unable to parse quotes data</p>
      </div>
    );
  }

  if (!quotes || quotes.length === 0) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
        <p className="text-slate-600 text-sm">No quotes found</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Quote count header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center space-x-2">
          <Quote className="w-4 h-4 text-blue-600" />
          <span className="text-sm font-medium text-slate-700">
            {quotes.length} {quotes.length === 1 ? 'quote' : 'quotes'} found
          </span>
        </div>
      </div>
      
      {quotes.map((quote, index) => {
        // Get the actual quote text (different APIs might use different field names)
        const quoteText = quote.text || quote.quote || quote.content || '';
        const author = quote.author || quote.source || '';
        const context = quote.context || quote.relevance || '';
        const category = quote.category || quote.type || '';
        const location = quote.location || quote.page || quote.section || '';
        
        if (!quoteText) return null;
        
        return (
          <Card key={index} className="border-l-4 border-blue-500 hover:shadow-md transition-shadow">
            <CardContent className="p-5">
              <div className="flex items-start space-x-3">
                <Quote className="w-5 h-5 text-blue-500 mt-1 flex-shrink-0" />
                <div className="flex-1">
                  {/* Quote Text */}
                  <blockquote className="text-slate-700 italic text-base leading-relaxed mb-3">
                    "{quoteText}"
                  </blockquote>
                  
                  {/* Metadata */}
                  <div className="flex flex-wrap gap-3 text-sm">
                    {author && (
                      <div className="flex items-center space-x-1 text-slate-600">
                        <User className="w-3 h-3" />
                        <span>{author}</span>
                      </div>
                    )}
                    
                    {category && (
                      <div className="flex items-center space-x-1 text-slate-600">
                        <Tag className="w-3 h-3" />
                        <span className="px-2 py-0.5 bg-blue-100 text-blue-700 rounded-full text-xs">
                          {category}
                        </span>
                      </div>
                    )}
                    
                    {quote.date && (
                      <div className="flex items-center space-x-1 text-slate-600">
                        <Calendar className="w-3 h-3" />
                        <span>{quote.date}</span>
                      </div>
                    )}
                    
                    {location && (
                      <div className="text-slate-500 text-xs">
                        Location: {location}
                      </div>
                    )}
                  </div>
                  
                  {/* Context or Relevance */}
                  {context && (
                    <div className="mt-3 p-3 bg-slate-50 rounded-lg">
                      <p className="text-sm text-slate-600">
                        <span className="font-medium">Context:</span> {context}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}