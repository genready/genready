export interface StatisticItem {
  statistic?: string;
  name?: string;
  label?: string;
  metric?: string;
  context?: string;
  value?: string;
  visibleToAI?: boolean;
}

export interface QuoteItem {
  quote?: string;
  text?: string;
  quote_text?: string;
  content?: string;
  author?: string;
  attributed_to?: string;
  visibleToAI?: boolean;
}

export const parseStatistics = (data: any): StatisticItem[] => {
  if (!data) return [];

  try {
    const parsed = typeof data === "string" ? JSON.parse(data) : data;
    
    if (Array.isArray(parsed)) {
      return parsed;
    }
    
    if (parsed.statistics && Array.isArray(parsed.statistics)) {
      return parsed.statistics;
    }
    
    if (parsed.stats && Array.isArray(parsed.stats)) {
      return parsed.stats;
    }
    
    return [];
  } catch (e) {
    console.error("Error parsing statistics:", e);
    return [];
  }
};

export const parseQuotes = (data: any): QuoteItem[] => {
  if (!data) return [];

  try {
    const parsed = typeof data === "string" ? JSON.parse(data) : data;
    
    if (Array.isArray(parsed)) {
      return parsed;
    }
    
    if (parsed.quotes && Array.isArray(parsed.quotes)) {
      return parsed.quotes;
    }
    
    return [];
  } catch (e) {
    console.error("Error parsing quotes:", e);
    return [];
  }
};

export const getStatisticText = (stat: StatisticItem): string => {
  return (
    stat.statistic ||
    stat.name ||
    stat.label ||
    stat.metric ||
    (typeof stat === "string" ? stat : JSON.stringify(stat))
  );
};

export const getQuoteText = (quote: QuoteItem): string => {
  return (
    quote.quote ||
    quote.text ||
    quote.quote_text ||
    quote.content ||
    (typeof quote === "string" ? quote : "")
  );
};

export const getQuoteAuthor = (quote: QuoteItem): string => {
  return quote.author || quote.attributed_to || "";
};
