import { useEffect, useState } from 'react';
import DOMPurify from 'dompurify';

interface SchemaRecommendationDisplayProps {
  recommendation: string;
}

export function SchemaRecommendationDisplay({ recommendation }: SchemaRecommendationDisplayProps) {
  const [formattedContent, setFormattedContent] = useState<JSX.Element[]>([]);

  useEffect(() => {
    const formatRecommendation = (text: string) => {
      const lines = text.split('\n');
      const elements: JSX.Element[] = [];
      let codeBlock: string[] = [];
      let inCodeBlock = false;
      let blockIndex = 0;

      lines.forEach((line, index) => {
        // Handle code blocks
        if (line.startsWith('```')) {
          if (inCodeBlock) {
            // End of code block
            elements.push(
              <div key={`code-${blockIndex++}`} className="my-3 relative">
                <pre className="bg-slate-900 text-slate-100 p-4 rounded-lg overflow-x-auto text-xs">
                  <code>{codeBlock.join('\n')}</code>
                </pre>
                <button
                  className="absolute top-2 right-2 px-2 py-1 bg-slate-700 hover:bg-slate-600 text-slate-100 text-xs rounded transition-colors"
                  onClick={() => {
                    navigator.clipboard.writeText(codeBlock.join('\n'));
                  }}
                  data-testid="button-copy-code"
                >
                  Copy
                </button>
              </div>
            );
            codeBlock = [];
            inCodeBlock = false;
          } else {
            // Start of code block
            inCodeBlock = true;
          }
          return;
        }

        if (inCodeBlock) {
          codeBlock.push(line);
          return;
        }

        // Handle bold headers (lines starting with emoji and containing **)
        if (line.match(/^[🏠📝🛍️📄🔴⚠️✅]/)) {
          const boldPattern = /\*\*(.*?)\*\*/g;
          const formattedLine = line.replace(boldPattern, '<strong>$1</strong>');
          elements.push(
            <div 
              key={`header-${index}`} 
              className="font-semibold text-sm text-slate-900 mt-4 mb-2"
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(formattedLine) }}
            />
          );
          return;
        }

        // Handle section headers with **
        if (line.includes('**') && !line.startsWith('•') && !line.startsWith('→')) {
          const boldPattern = /\*\*(.*?)\*\*/g;
          const formattedLine = line.replace(boldPattern, '<strong>$1</strong>');
          elements.push(
            <div 
              key={`section-${index}`} 
              className="text-sm text-slate-800 mt-3 mb-1"
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(formattedLine) }}
            />
          );
          return;
        }

        // Handle bullet points
        if (line.startsWith('•')) {
          elements.push(
            <div key={`bullet-${index}`} className="text-sm text-slate-600 ml-4 mb-1">
              {line}
            </div>
          );
          return;
        }

        // Handle numbered lists
        if (line.match(/^\d+\./)) {
          elements.push(
            <div key={`number-${index}`} className="text-sm text-slate-600 ml-4 mb-1">
              {line}
            </div>
          );
          return;
        }

        // Handle fix suggestions (lines starting with →)
        if (line.includes('→ Fix:')) {
          elements.push(
            <div key={`fix-${index}`} className="text-sm text-blue-600 ml-8 mb-1 italic">
              {line}
            </div>
          );
          return;
        }

        // Handle inline code (text between backticks)
        if (line.includes('`') && !line.includes('```')) {
          const codePattern = /`([^`]+)`/g;
          const parts = line.split(codePattern);
          const formattedParts = parts.map((part, i) => {
            if (i % 2 === 1) {
              // This is code
              return (
                <code key={`inline-${index}-${i}`} className="bg-slate-100 px-1 py-0.5 rounded text-sm font-mono">
                  {part}
                </code>
              );
            }
            return part;
          });
          elements.push(
            <div key={`inline-code-${index}`} className="text-sm text-slate-600 mb-1">
              {formattedParts}
            </div>
          );
          return;
        }

        // Regular text
        if (line.trim()) {
          elements.push(
            <div key={`text-${index}`} className="text-sm text-slate-600 mb-1">
              {line}
            </div>
          );
        }
      });

      return elements;
    };

    setFormattedContent(formatRecommendation(recommendation));
  }, [recommendation]);

  return (
    <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
      <div className="text-sm font-semibold text-slate-700 mb-2">📋 Actionable Recommendations:</div>
      <div className="space-y-1">
        {formattedContent}
      </div>
    </div>
  );
}