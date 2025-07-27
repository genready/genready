import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Search, Globe } from "lucide-react";

interface UrlInputFormProps {
  onSubmit: (url: string) => void;
  isLoading?: boolean;
  initialUrl?: string;
}

export function UrlInputForm({ onSubmit, isLoading, initialUrl }: UrlInputFormProps) {
  const [url, setUrl] = useState(initialUrl || "");

  useEffect(() => {
    if (initialUrl) {
      setUrl(initialUrl);
    }
  }, [initialUrl]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!url.trim()) {
      return;
    }

    let processedUrl = url.trim();
    if (!processedUrl.startsWith('http://') && !processedUrl.startsWith('https://')) {
      processedUrl = 'https://' + processedUrl;
    }

    try {
      new URL(processedUrl);
      onSubmit(processedUrl);
    } catch {
      alert('Please enter a valid URL');
    }
  };

  return (
    <Card className="shadow-sm border border-slate-200">
      <CardContent className="p-8">
        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <Label htmlFor="url-input" className="block text-sm font-medium text-slate-700 mb-2">
              Website URL
            </Label>
            <div className="relative">
              <Input
                id="url-input"
                type="url"
                placeholder="https://example.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="pl-10 text-base h-12"
                disabled={isLoading}
              />
              <div className="absolute inset-y-0 left-0 flex items-center pl-3">
                <Globe className="h-5 w-5 text-slate-400" />
              </div>
            </div>
            <p className="mt-2 text-sm text-slate-500">Enter a valid website URL to begin analysis</p>
          </div>
          
          <Button 
            type="submit" 
            className="w-full h-12 text-base font-medium"
            disabled={isLoading || !url.trim()}
          >
            {isLoading ? (
              <>
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                <span>Starting Analysis...</span>
              </>
            ) : (
              <>
                <Search className="w-4 h-4 mr-2" />
                <span>Start Analysis</span>
              </>
            )}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
