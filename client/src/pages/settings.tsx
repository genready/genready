import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Settings as SettingsIcon, Brain, TestTube, CheckCircle, XCircle, ArrowLeft, Shield, Image as ImageIcon, Upload } from "lucide-react";
import { Link } from "wouter";
import { Footer } from "@/components/footer";

interface AIProvider {
  type: string;
  name: string;
  configured: boolean;
}

interface AIProviderStatus {
  available: AIProvider[];
  current: {
    provider: string;
    model?: string;
    temperature?: number;
    maxTokens?: number;
  };
  currentProviderName: string;
  hasRealProvider: boolean;
}

interface AIProviderConfig {
  provider: 'openai' | 'anthropic' | 'gemini' | 'groq' | 'mock';
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

import { AuthGuard } from "@/components/auth-guard";

export default function Settings() {
  return (
    <AuthGuard requireAdmin>
      <SettingsContent />
    </AuthGuard>
  );
}

function SettingsContent() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  
  const [config, setConfig] = useState<AIProviderConfig>({
    provider: 'mock',
    model: '',
    temperature: 0.3,
    maxTokens: 2000
  });

  const [testText, setTestText] = useState("This is a sample website about professional services. We provide expert consulting to help businesses grow and succeed. Our team has over 10 years of experience in the industry.");
  
  const [authorityScoresEnabled, setAuthorityScoresEnabled] = useState(false);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);

  // Fetch AI provider status
  const { data: providerStatus, isLoading } = useQuery<AIProviderStatus>({
    queryKey: ['/api/ai/providers'],
    refetchInterval: 30000 // Refetch every 30 seconds
  });

  // Fetch authority scores setting
  const { data: settings } = useQuery<any[]>({
    queryKey: ['/api/admin/settings'],
  });

  // Fetch current logo
  const { data: logoData } = useQuery<{ logoUrl: string | null }>({
    queryKey: ['/api/logo'],
  });

  // Initialize authority scores toggle from database
  useEffect(() => {
    if (settings) {
      const authoritySetting = settings.find(s => s.id === 'authority_scores_enabled');
      if (authoritySetting) {
        setAuthorityScoresEnabled(authoritySetting.value === 'true');
      }
    }
  }, [settings]);

  // Update provider config mutation
  const updateConfigMutation = useMutation({
    mutationFn: async (newConfig: AIProviderConfig) => {
      const response = await fetch('/api/ai/providers/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newConfig)
      });
      if (!response.ok) {
        throw new Error('Failed to update configuration');
      }
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: "Configuration Updated",
        description: "AI provider settings have been saved successfully."
      });
      queryClient.invalidateQueries({ queryKey: ['/api/ai/providers'] });
    },
    onError: (error) => {
      toast({
        title: "Update Failed",
        description: error instanceof Error ? error.message : "Failed to update configuration",
        variant: "destructive"
      });
    }
  });

  // Test AI provider mutation
  const testProviderMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: testText })
      });
      if (!response.ok) {
        throw new Error('Test failed');
      }
      return response.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Test Successful",
        description: `AI analysis completed with ${data.provider}`
      });
    },
    onError: (error) => {
      toast({
        title: "Test Failed",
        description: error instanceof Error ? error.message : "AI provider test failed",
        variant: "destructive"
      });
    }
  });

  // Update authority scores setting mutation
  const updateAuthorityScoresMutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      const response = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          id: 'authority_scores_enabled',
          value: enabled.toString(),
          description: 'Enable or disable Domain/Page Authority score fetching during analysis'
        })
      });
      if (!response.ok) {
        throw new Error('Failed to update setting');
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/settings'] });
      toast({
        title: "Setting Updated",
        description: `Authority scores have been ${authorityScoresEnabled ? 'enabled' : 'disabled'}`
      });
    },
    onError: (error) => {
      toast({
        title: "Update Failed",
        description: error instanceof Error ? error.message : "Failed to update setting",
        variant: "destructive"
      });
    }
  });

  // Upload logo mutation
  const uploadLogoMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('image', file);

      const response = await fetch('/api/admin/logo/upload', {
        method: 'POST',
        body: formData
      });

      if (!response.ok) {
        throw new Error('Failed to upload logo');
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/logo'] });
      setLogoFile(null);
      setLogoPreview(null);
      toast({
        title: "Logo Updated",
        description: "Your logo has been uploaded successfully"
      });
    },
    onError: (error) => {
      toast({
        title: "Upload Failed",
        description: error instanceof Error ? error.message : "Failed to upload logo",
        variant: "destructive"
      });
    }
  });

  // Initialize config from current provider status
  useEffect(() => {
    if (providerStatus?.current) {
      setConfig({
        provider: providerStatus.current.provider as any,
        model: providerStatus.current.model || '',
        temperature: providerStatus.current.temperature || 0.3,
        maxTokens: providerStatus.current.maxTokens || 2000
      });
    }
  }, [providerStatus]);

  const handleUpdateConfig = () => {
    updateConfigMutation.mutate(config);
  };

  const handleTestProvider = () => {
    testProviderMutation.mutate();
  };

  const handleAuthorityScoresToggle = (checked: boolean) => {
    setAuthorityScoresEnabled(checked);
    updateAuthorityScoresMutation.mutate(checked);
  };

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.type.startsWith('image/')) {
        toast({
          title: "Invalid File",
          description: "Please select an image file",
          variant: "destructive"
        });
        return;
      }
      
      if (file.size > 5 * 1024 * 1024) {
        toast({
          title: "File Too Large",
          description: "Logo must be less than 5MB",
          variant: "destructive"
        });
        return;
      }

      setLogoFile(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setLogoPreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleLogoUpload = () => {
    if (logoFile) {
      uploadLogoMutation.mutate(logoFile);
    }
  };

  const getModelOptions = (provider: string) => {
    switch (provider) {
      case 'openai':
        return ['gpt-4o', 'gpt-4', 'gpt-3.5-turbo'];
      case 'anthropic':
        return ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-20250219', 'claude-3-5-sonnet-20241022'];
      case 'gemini':
        return ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-1.5-pro'];
      case 'groq':
        return [
          'llama-3.1-70b-versatile',
          'llama-3.1-8b-instant', 
          'llama-3.2-90b-text-preview',
          'llama-3.2-11b-text-preview',
          'mixtral-8x7b-32768',
          'gemma-7b-it',
          'gemma2-9b-it'
        ];
      default:
        return [];
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center">
          <SettingsIcon className="mx-auto h-8 w-8 animate-spin text-slate-600 mb-4" />
          <p className="text-slate-600">Loading settings...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-white shadow-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center space-x-3">
              <Link href="/admin">
                <Button variant="ghost" size="sm">
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Back to Admin
                </Button>
              </Link>
              <div className="w-8 h-8 bg-gradient-to-br from-primary to-violet-600 rounded-lg flex items-center justify-center">
                <Brain className="text-white w-4 h-4" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-slate-900">AI Provider Settings</h1>
                <p className="text-xs text-slate-500">Configure your AI analysis providers</p>
              </div>
            </div>
            <nav className="hidden md:flex items-center space-x-6">
              <a href="/" className="text-slate-600 hover:text-slate-900 font-medium">New Analysis</a>
              <a href="#" className="text-slate-600 hover:text-slate-900 font-medium">Documentation</a>
              <a href="#" className="text-slate-600 hover:text-slate-900 font-medium">API</a>
            </nav>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="space-y-6">
          
          {/* Current Status */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Brain className="w-5 h-5" />
                Current AI Provider Status
              </CardTitle>
              <CardDescription>
                Overview of your AI provider configuration and availability
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="font-medium">Active Provider:</span>
                  <Badge variant="secondary">{providerStatus?.currentProviderName || 'Unknown'}</Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-medium">Real AI Available:</span>
                  {providerStatus?.hasRealProvider ? (
                    <CheckCircle className="w-5 h-5 text-green-600" />
                  ) : (
                    <XCircle className="w-5 h-5 text-red-600" />
                  )}
                </div>
                
                <Separator />
                
                <div>
                  <h4 className="font-medium mb-2">Available Providers:</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {providerStatus?.available.map((provider) => (
                      <div key={provider.type} className="flex items-center justify-between p-3 bg-slate-50 rounded-lg">
                        <span className="font-medium">{provider.name}</span>
                        {provider.configured ? (
                          <CheckCircle className="w-4 h-4 text-green-600" />
                        ) : (
                          <XCircle className="w-4 h-4 text-red-600" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Configuration */}
          <Card>
            <CardHeader>
              <CardTitle>AI Provider Configuration</CardTitle>
              <CardDescription>
                Configure which AI provider to use for website analysis
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-6">
                <div>
                  <Label htmlFor="provider">AI Provider</Label>
                  <Select 
                    value={config.provider} 
                    onValueChange={(value) => setConfig({...config, provider: value as any})}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select AI provider" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="mock">Mock Provider (For Testing)</SelectItem>
                      <SelectItem value="openai">OpenAI GPT</SelectItem>
                      <SelectItem value="anthropic">Anthropic Claude</SelectItem>
                      <SelectItem value="gemini">Google Gemini</SelectItem>
                      <SelectItem value="groq">Groq</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {config.provider !== 'mock' && (
                  <>
                    <div>
                      <Label htmlFor="model">Model</Label>
                      <Select 
                        value={config.model || ''} 
                        onValueChange={(value) => setConfig({...config, model: value})}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select model" />
                        </SelectTrigger>
                        <SelectContent>
                          {getModelOptions(config.provider).map((model) => (
                            <SelectItem key={model} value={model}>{model}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="temperature">Temperature</Label>
                        <Input
                          id="temperature"
                          type="number"
                          min="0"
                          max="2"
                          step="0.1"
                          value={config.temperature}
                          onChange={(e) => setConfig({...config, temperature: parseFloat(e.target.value)})}
                        />
                      </div>
                      <div>
                        <Label htmlFor="maxTokens">Max Tokens</Label>
                        <Input
                          id="maxTokens"
                          type="number"
                          min="100"
                          max="4000"
                          value={config.maxTokens}
                          onChange={(e) => setConfig({...config, maxTokens: parseInt(e.target.value)})}
                        />
                      </div>
                    </div>
                  </>
                )}

                <Button 
                  onClick={handleUpdateConfig}
                  disabled={updateConfigMutation.isPending}
                  className="w-full"
                >
                  {updateConfigMutation.isPending ? 'Updating...' : 'Update Configuration'}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Authority Scores Feature Toggle */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Shield className="w-5 h-5" />
                Authority Scores
              </CardTitle>
              <CardDescription>
                Enable or disable Domain Authority and Page Authority score fetching
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <Label htmlFor="authority-scores" className="text-base font-medium">
                    Enable Authority Scores
                  </Label>
                  <p className="text-sm text-slate-500">
                    Fetch Domain Authority (DA) and Page Authority (PA) scores during analysis. 
                    Requires SEO_REVIEW_TOOLS_API_KEY environment variable.
                  </p>
                </div>
                <Switch
                  id="authority-scores"
                  checked={authorityScoresEnabled}
                  onCheckedChange={handleAuthorityScoresToggle}
                  disabled={updateAuthorityScoresMutation.isPending}
                  data-testid="switch-authority-scores"
                />
              </div>
              {authorityScoresEnabled && (
                <div className="mt-4 p-3 bg-amber-50 border border-amber-200 rounded-md">
                  <p className="text-sm text-amber-800">
                    <strong>Note:</strong> Enabling authority scores will add ~10 seconds to each analysis. 
                    Make sure SEO_REVIEW_TOOLS_API_KEY is configured in your environment.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Logo Upload */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ImageIcon className="w-5 h-5" />
                Custom Logo
              </CardTitle>
              <CardDescription>
                Upload a custom logo for your application
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {/* Current Logo Preview */}
                {logoData?.logoUrl && !logoPreview && (
                  <div className="space-y-2">
                    <Label>Current Logo</Label>
                    <div className="flex items-center gap-4 p-4 border border-slate-200 rounded-md bg-slate-50">
                      <img 
                        src={logoData.logoUrl} 
                        alt="Current logo" 
                        className="h-16 w-16 object-contain"
                      />
                      <div className="text-sm text-slate-600">
                        Active logo
                      </div>
                    </div>
                  </div>
                )}

                {/* New Logo Preview */}
                {logoPreview && (
                  <div className="space-y-2">
                    <Label>New Logo Preview</Label>
                    <div className="flex items-center gap-4 p-4 border border-slate-200 rounded-md bg-slate-50">
                      <img 
                        src={logoPreview} 
                        alt="Logo preview" 
                        className="h-16 w-16 object-contain"
                      />
                      <div className="text-sm text-slate-600">
                        {logoFile?.name}
                      </div>
                    </div>
                  </div>
                )}

                {/* File Upload */}
                <div className="space-y-2">
                  <Label htmlFor="logo-upload">
                    {logoPreview ? 'Change Logo' : 'Upload Logo'}
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="logo-upload"
                      type="file"
                      accept="image/*"
                      onChange={handleLogoFileChange}
                      className="flex-1"
                      data-testid="input-logo-upload"
                    />
                    {logoFile && (
                      <Button
                        onClick={handleLogoUpload}
                        disabled={uploadLogoMutation.isPending}
                        data-testid="button-upload-logo"
                      >
                        <Upload className="w-4 h-4 mr-2" />
                        {uploadLogoMutation.isPending ? 'Uploading...' : 'Upload'}
                      </Button>
                    )}
                  </div>
                  <p className="text-sm text-slate-500">
                    Recommended: Square image, PNG or JPG, max 5MB
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Test AI Provider */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TestTube className="w-5 h-5" />
                Test AI Provider
              </CardTitle>
              <CardDescription>
                Test your current AI provider configuration with sample text
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div>
                  <Label htmlFor="testText">Sample Text for Testing</Label>
                  <textarea
                    id="testText"
                    className="w-full h-32 p-3 border border-slate-300 rounded-md resize-none"
                    value={testText}
                    onChange={(e) => setTestText(e.target.value)}
                    placeholder="Enter some sample website content to test AI analysis..."
                  />
                </div>
                <Button 
                  onClick={handleTestProvider}
                  disabled={testProviderMutation.isPending || !testText.trim()}
                  variant="outline"
                  className="w-full"
                >
                  {testProviderMutation.isPending ? 'Testing...' : 'Test AI Analysis'}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Instructions */}
          <Card>
            <CardHeader>
              <CardTitle>Setup Instructions</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3 text-sm text-slate-600">
                <p><strong>OpenAI:</strong> Requires OPENAI_API_KEY environment variable</p>
                <p><strong>Anthropic:</strong> Requires ANTHROPIC_API_KEY environment variable</p>
                <p><strong>Google Gemini:</strong> Requires GEMINI_API_KEY environment variable</p>
                <p><strong>Groq:</strong> Requires GROQ_API_KEY environment variable</p>
                <p><strong>Mock Provider:</strong> No setup required, provides simulated results for testing</p>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>

      <Footer />
    </div>
  );
}