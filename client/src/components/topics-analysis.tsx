import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { 
  ChevronDown, 
  ChevronUp, 
  ChevronLeft, 
  ChevronRight,
  MessageSquare,
  Quote,
  BarChart3,
  ExternalLink,
  Lightbulb,
  ArrowUpDown
} from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface Topic {
  subject_of_topic: string;
  content_of_topic: {
    summary: string;
    full_text: string;
  };
  is_framed_as_question: string;
  statistics_or_data: string[];
  quotes_or_references: string[];
  external_links: string[];
}

interface TopicsAnalysisProps {
  topics: Topic[];
  error?: string;
}

const ITEMS_PER_PAGE = 5;

function calculateTopicScore(topic: Topic): number {
  let score = 0;
  
  // Q&A format: 45 points
  if (topic.is_framed_as_question === "yes") {
    score += 45;
  }
  
  // Quotes: 25 points with diminishing returns
  const quotesCount = topic.quotes_or_references.length;
  if (quotesCount > 0) {
    // First quote: 15 points, second: 7 points, third: 3 points
    score += Math.min(15, 15);
    if (quotesCount > 1) score += 7;
    if (quotesCount > 2) score += 3;
    // Cap at 25 points total for quotes
    const quotesScore = Math.min(25, score - (topic.is_framed_as_question === "yes" ? 45 : 0));
    score = (topic.is_framed_as_question === "yes" ? 45 : 0) + quotesScore;
  }
  
  // Statistics/Data: 15 points with diminishing returns
  const dataCount = topic.statistics_or_data.length;
  if (dataCount > 0) {
    // First data point: 8 points, second: 5 points, third: 2 points
    let dataScore = 0;
    dataScore += 8;
    if (dataCount > 1) dataScore += 5;
    if (dataCount > 2) dataScore += 2;
    score += Math.min(15, dataScore);
  }
  
  // External links: 15 points with diminishing returns (penalty for too many)
  const linksCount = topic.external_links.length;
  if (linksCount > 0) {
    let linkScore = 0;
    if (linksCount <= 3) {
      // 1-3 links: positive scoring
      linkScore = linksCount * 5; // 5, 10, or 15 points
    } else if (linksCount <= 5) {
      // 4-5 links: reduced positive scoring
      linkScore = 15 - (linksCount - 3) * 2; // 13 or 11 points
    } else {
      // More than 5 links: penalty
      linkScore = Math.max(0, 11 - (linksCount - 5) * 3);
    }
    score += linkScore;
  }
  
  return Math.min(100, Math.max(0, score));
}

function getScoreColor(score: number): string {
  if (score >= 90) return "text-emerald-600";
  if (score >= 70) return "text-green-600";
  if (score >= 50) return "text-amber-600";
  if (score >= 30) return "text-orange-600";
  return "text-red-600";
}

function getScoreBadgeColor(score: number): "default" | "destructive" | "secondary" {
  if (score >= 70) return "default";
  if (score >= 40) return "secondary";
  return "destructive";
}

export function TopicsAnalysis({ topics, error }: TopicsAnalysisProps) {
  const [expandedTopics, setExpandedTopics] = useState<Set<number>>(new Set());
  const [currentPage, setCurrentPage] = useState(1);
  const [sortBy, setSortBy] = useState<"score" | "original">("score");
  
  if (error) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lightbulb className="w-5 h-5" />
            Topics Analysis
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{error}</p>
        </CardContent>
      </Card>
    );
  }
  
  if (!topics || topics.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lightbulb className="w-5 h-5" />
            Topics Analysis
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">No topics identified in the content.</p>
        </CardContent>
      </Card>
    );
  }
  
  // Calculate scores for all topics
  const topicsWithScores = topics.map((topic, index) => ({
    ...topic,
    score: calculateTopicScore(topic),
    originalIndex: index
  }));
  
  // Sort topics based on selected option
  const sortedTopics = [...topicsWithScores].sort((a, b) => {
    if (sortBy === "score") {
      return b.score - a.score;
    }
    return a.originalIndex - b.originalIndex;
  });
  
  // Pagination
  const totalPages = Math.ceil(sortedTopics.length / ITEMS_PER_PAGE);
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const endIndex = startIndex + ITEMS_PER_PAGE;
  const currentTopics = sortedTopics.slice(startIndex, endIndex);
  
  const toggleExpanded = (index: number) => {
    const newExpanded = new Set(expandedTopics);
    if (newExpanded.has(index)) {
      newExpanded.delete(index);
    } else {
      newExpanded.add(index);
    }
    setExpandedTopics(newExpanded);
  };
  
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Lightbulb className="w-5 h-5" />
            Topics Analysis
          </CardTitle>
          <div className="flex items-center gap-2">
            <Select value={sortBy} onValueChange={(value) => setSortBy(value as "score" | "original")}>
              <SelectTrigger className="w-[140px]" data-testid="select-sort-topics">
                <ArrowUpDown className="w-4 h-4 mr-2" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="score">Sort by Score</SelectItem>
                <SelectItem value="original">Original Order</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {currentTopics.map((topic, index) => {
          const globalIndex = startIndex + index;
          const isExpanded = expandedTopics.has(globalIndex);
          
          return (
            <Collapsible
              key={globalIndex}
              open={isExpanded}
              onOpenChange={() => toggleExpanded(globalIndex)}
            >
              <CollapsibleTrigger asChild>
                <Button
                  variant="ghost"
                  className="w-full p-4 h-auto justify-between hover:bg-muted/50"
                  data-testid={`button-toggle-topic-${globalIndex}`}
                >
                  <div className="flex items-center gap-3 flex-1 text-left">
                    <div className="flex items-center gap-2">
                      <Badge 
                        variant={getScoreBadgeColor(topic.score)}
                        className="min-w-[3rem] justify-center"
                        data-testid={`badge-score-${globalIndex}`}
                      >
                        <span className={getScoreColor(topic.score)}>{topic.score}</span>
                      </Badge>
                    </div>
                    
                    <div className="flex-1">
                      <p className="font-medium text-sm line-clamp-1">
                        {topic.subject_of_topic}
                      </p>
                      <div className="flex items-center gap-4 mt-1 text-xs text-muted-foreground">
                        {topic.is_framed_as_question === "yes" && (
                          <span className="flex items-center gap-1 text-emerald-600">
                            <MessageSquare className="w-3 h-3" />
                            Q&A
                          </span>
                        )}
                        {topic.quotes_or_references.length > 0 && (
                          <span className="flex items-center gap-1">
                            <Quote className="w-3 h-3" />
                            {topic.quotes_or_references.length}
                          </span>
                        )}
                        {topic.statistics_or_data.length > 0 && (
                          <span className="flex items-center gap-1">
                            <BarChart3 className="w-3 h-3" />
                            {topic.statistics_or_data.length}
                          </span>
                        )}
                        {topic.external_links.length > 0 && (
                          <span className="flex items-center gap-1">
                            <ExternalLink className="w-3 h-3" />
                            {topic.external_links.length}
                          </span>
                        )}
                      </div>
                    </div>
                    
                    {isExpanded ? (
                      <ChevronUp className="w-4 h-4 text-muted-foreground" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-muted-foreground" />
                    )}
                  </div>
                </Button>
              </CollapsibleTrigger>
              
              <CollapsibleContent className="px-4 pb-4">
                <div className="mt-3 space-y-4 border-l-2 border-muted pl-4">
                  {/* Summary */}
                  <div>
                    <h4 className="text-sm font-semibold mb-1">Summary</h4>
                    <p className="text-sm text-muted-foreground">
                      {topic.content_of_topic.summary}
                    </p>
                  </div>
                  
                  {/* Full Text */}
                  <div>
                    <h4 className="text-sm font-semibold mb-1">Content</h4>
                    <p className="text-sm text-muted-foreground whitespace-pre-wrap">
                      {topic.content_of_topic.full_text}
                    </p>
                  </div>
                  
                  {/* Quotes */}
                  {topic.quotes_or_references.length > 0 && (
                    <div>
                      <h4 className="text-sm font-semibold mb-2 flex items-center gap-1">
                        <Quote className="w-3 h-3" />
                        Quotes & References ({topic.quotes_or_references.length})
                      </h4>
                      <ul className="space-y-2">
                        {topic.quotes_or_references.map((quote, qIndex) => (
                          <li key={qIndex} className="text-sm text-muted-foreground pl-4 border-l-2 border-muted">
                            {quote}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  
                  {/* Statistics/Data */}
                  {topic.statistics_or_data.length > 0 && (
                    <div>
                      <h4 className="text-sm font-semibold mb-2 flex items-center gap-1">
                        <BarChart3 className="w-3 h-3" />
                        Statistics & Data ({topic.statistics_or_data.length})
                      </h4>
                      <ul className="space-y-2">
                        {topic.statistics_or_data.map((data, dIndex) => (
                          <li key={dIndex} className="text-sm text-muted-foreground pl-4 border-l-2 border-muted">
                            {data}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  
                  {/* External Links */}
                  {topic.external_links.length > 0 && (
                    <div>
                      <h4 className="text-sm font-semibold mb-2 flex items-center gap-1">
                        <ExternalLink className="w-3 h-3" />
                        External Links ({topic.external_links.length})
                      </h4>
                      <ul className="space-y-2">
                        {topic.external_links.map((link, lIndex) => (
                          <li key={lIndex}>
                            <a 
                              href={link} 
                              target="_blank" 
                              rel="noopener noreferrer"
                              className="text-sm text-primary hover:underline break-all"
                              data-testid={`link-external-${globalIndex}-${lIndex}`}
                            >
                              {link}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  
                  {/* Score Breakdown */}
                  <div className="mt-4 p-3 bg-muted/30 rounded-md">
                    <h4 className="text-sm font-semibold mb-2">Score Breakdown</h4>
                    <div className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span>Q&A Format:</span>
                        <span className={topic.is_framed_as_question === "yes" ? "text-emerald-600 font-medium" : "text-muted-foreground"}>
                          {topic.is_framed_as_question === "yes" ? "+45" : "0"}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Quotes ({topic.quotes_or_references.length}):</span>
                        <span className={topic.quotes_or_references.length > 0 ? "font-medium" : "text-muted-foreground"}>
                          +{Math.min(25, topic.quotes_or_references.length > 0 ? 15 + (topic.quotes_or_references.length > 1 ? 7 : 0) + (topic.quotes_or_references.length > 2 ? 3 : 0) : 0)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Data ({topic.statistics_or_data.length}):</span>
                        <span className={topic.statistics_or_data.length > 0 ? "font-medium" : "text-muted-foreground"}>
                          +{Math.min(15, topic.statistics_or_data.length > 0 ? 8 + (topic.statistics_or_data.length > 1 ? 5 : 0) + (topic.statistics_or_data.length > 2 ? 2 : 0) : 0)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Links ({topic.external_links.length}):</span>
                        <span className={topic.external_links.length > 0 ? "font-medium" : "text-muted-foreground"}>
                          {topic.external_links.length <= 3 
                            ? `+${topic.external_links.length * 5}`
                            : topic.external_links.length <= 5
                            ? `+${15 - (topic.external_links.length - 3) * 2}`
                            : `+${Math.max(0, 11 - (topic.external_links.length - 5) * 3)}`
                          }
                        </span>
                      </div>
                      <div className="border-t pt-1 mt-1">
                        <div className="flex justify-between font-semibold">
                          <span>Total Score:</span>
                          <span className={getScoreColor(topic.score)}>{topic.score}/100</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </CollapsibleContent>
            </Collapsible>
          );
        })}
        
        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-4 border-t">
            <p className="text-sm text-muted-foreground">
              Showing {startIndex + 1}-{Math.min(endIndex, sortedTopics.length)} of {sortedTopics.length} topics
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
                data-testid="button-prev-page"
              >
                <ChevronLeft className="w-4 h-4" />
                Previous
              </Button>
              <span className="text-sm px-2">
                Page {currentPage} of {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                disabled={currentPage === totalPages}
                data-testid="button-next-page"
              >
                Next
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}