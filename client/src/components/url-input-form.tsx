import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Search, Globe, AlertCircle, Shield, CheckCircle } from "lucide-react";

interface UrlInputFormProps {
  onSubmit: (url: string) => void;
  isLoading?: boolean;
  initialUrl?: string;
}

interface ValidationState {
  isValid: boolean;
  error?: string;
  warning?: string;
  info?: string;
}

export function UrlInputForm({ onSubmit, isLoading, initialUrl }: UrlInputFormProps) {
  const [url, setUrl] = useState(initialUrl || "");
  const [validation, setValidation] = useState<ValidationState>({ isValid: true });
  const [hasInteracted, setHasInteracted] = useState(false);

  useEffect(() => {
    if (initialUrl) {
      setUrl(initialUrl);
    }
  }, [initialUrl]);

  // Validate URL on change (with debounce effect)
  useEffect(() => {
    if (!hasInteracted || !url.trim()) {
      setValidation({ isValid: true });
      return;
    }

    const timer = setTimeout(() => {
      validateUrlInput(url);
    }, 500);

    return () => clearTimeout(timer);
  }, [url, hasInteracted]);

  const validateUrlInput = (inputUrl: string) => {
    const trimmedUrl = inputUrl.trim();
    
    // Check for empty input
    if (!trimmedUrl) {
      setValidation({ isValid: false, error: "Please enter a URL" });
      return;
    }

    // Add protocol if missing
    let processedUrl = trimmedUrl;
    if (!processedUrl.startsWith('http://') && !processedUrl.startsWith('https://')) {
      processedUrl = 'https://' + processedUrl;
    }

    // Try to parse the URL
    try {
      const urlObj = new URL(processedUrl);

      // Check for suspicious patterns
      if (urlObj.hostname === 'localhost' || 
          urlObj.hostname === '127.0.0.1' ||
          urlObj.hostname.startsWith('192.168.') ||
          urlObj.hostname.startsWith('10.') ||
          urlObj.hostname.startsWith('172.')) {
        setValidation({ 
          isValid: false, 
          error: "Local and private network URLs are not allowed for security reasons" 
        });
        return;
      }

      // Check for non-HTTP(S) protocols
      if (!['http:', 'https:'].includes(urlObj.protocol)) {
        setValidation({ 
          isValid: false, 
          error: `Only HTTP and HTTPS protocols are allowed. Found: ${urlObj.protocol}` 
        });
        return;
      }

      // Check URL length
      if (processedUrl.length > 2048) {
        setValidation({ 
          isValid: false, 
          error: "URL is too long (maximum 2048 characters)" 
        });
        return;
      }

      // Warn about HTTP (but allow it)
      if (urlObj.protocol === 'http:') {
        setValidation({ 
          isValid: true, 
          warning: "This site uses HTTP instead of HTTPS. The analysis will proceed, but the site may have security limitations.",
          info: "We recommend analyzing sites that use HTTPS for better security."
        });
        return;
      }

      // All checks passed
      setValidation({ 
        isValid: true,
        info: "URL looks good! Ready to analyze."
      });

    } catch {
      setValidation({ 
        isValid: false, 
        error: "Please enter a valid URL format (e.g., https://example.com)" 
      });
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!url.trim()) {
      setHasInteracted(true);
      setValidation({ isValid: false, error: "Please enter a URL" });
      return;
    }

    let processedUrl = url.trim();
    if (!processedUrl.startsWith('http://') && !processedUrl.startsWith('https://')) {
      processedUrl = 'https://' + processedUrl;
    }

    try {
      const urlObj = new URL(processedUrl);
      
      // Final security check before submission
      if (urlObj.hostname === 'localhost' || 
          urlObj.hostname === '127.0.0.1' ||
          urlObj.hostname.startsWith('192.168.') ||
          urlObj.hostname.startsWith('10.') ||
          urlObj.hostname.startsWith('172.')) {
        setValidation({ 
          isValid: false, 
          error: "Local and private network URLs are not allowed for security reasons" 
        });
        return;
      }

      onSubmit(processedUrl);
    } catch {
      setValidation({ 
        isValid: false, 
        error: "Please enter a valid URL format" 
      });
    }
  };

  return (
    <Card className="shadow-sm border border-slate-200">
      <CardContent className="p-8">
        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <Label htmlFor="url-input" className="block text-sm font-medium text-slate-700">
                Website URL
              </Label>
              <Shield className="h-4 w-4 text-slate-400" />
              <span className="text-xs text-slate-500">Secure validation</span>
            </div>
            <div className="relative">
              <Input
                id="url-input"
                type="text"
                placeholder="https://example.com"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  if (!hasInteracted) setHasInteracted(true);
                }}
                onBlur={() => {
                  if (!hasInteracted) setHasInteracted(true);
                }}
                className={`pl-10 text-base h-12 ${
                  hasInteracted && validation.error 
                    ? 'border-red-500 focus:border-red-500' 
                    : hasInteracted && validation.warning
                    ? 'border-yellow-500 focus:border-yellow-500'
                    : hasInteracted && validation.info && validation.isValid
                    ? 'border-green-500 focus:border-green-500'
                    : ''
                }`}
                disabled={isLoading}
                data-testid="input-url"
              />
              <div className="absolute inset-y-0 left-0 flex items-center pl-3">
                <Globe className="h-5 w-5 text-slate-400" />
              </div>
              {hasInteracted && (
                <div className="absolute inset-y-0 right-0 flex items-center pr-3">
                  {validation.error && (
                    <AlertCircle className="h-5 w-5 text-red-500" />
                  )}
                  {validation.warning && !validation.error && (
                    <AlertCircle className="h-5 w-5 text-yellow-500" />
                  )}
                  {validation.isValid && !validation.warning && !validation.error && url && (
                    <CheckCircle className="h-5 w-5 text-green-500" />
                  )}
                </div>
              )}
            </div>
            
            {/* Validation feedback messages */}
            {hasInteracted && validation.error && (
              <Alert className="mt-3 border-red-200 bg-red-50">
                <AlertCircle className="h-4 w-4 text-red-600" />
                <AlertDescription className="text-red-800 text-sm">
                  {validation.error}
                </AlertDescription>
              </Alert>
            )}
            
            {hasInteracted && validation.warning && !validation.error && (
              <Alert className="mt-3 border-yellow-200 bg-yellow-50">
                <AlertCircle className="h-4 w-4 text-yellow-600" />
                <AlertDescription className="text-yellow-800 text-sm">
                  {validation.warning}
                </AlertDescription>
              </Alert>
            )}
            
            {hasInteracted && validation.info && !validation.error && !validation.warning && (
              <div className="mt-2 text-sm text-green-600 flex items-center gap-2">
                <CheckCircle className="h-4 w-4" />
                {validation.info}
              </div>
            )}
            
            {!hasInteracted && (
              <p className="mt-2 text-sm text-slate-500">
                Enter a public website URL to analyze. Private IPs and local URLs are blocked for security.
              </p>
            )}
          </div>
          
          <Button 
            type="submit" 
            className="w-full h-12 text-base font-medium"
            disabled={isLoading || !url.trim() || (hasInteracted && !validation.isValid)}
            data-testid="button-analyze"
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
          
          {/* Security notice */}
          <div className="mt-4 p-3 bg-slate-50 rounded-lg border border-slate-200">
            <div className="flex items-start gap-2">
              <Shield className="h-4 w-4 text-slate-600 mt-0.5" />
              <div className="text-xs text-slate-600">
                <p className="font-medium mb-1">Security First</p>
                <p>We validate all URLs to prevent SSRF attacks and protect against malicious inputs. Only public websites accessible via HTTP/HTTPS are allowed.</p>
              </div>
            </div>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
