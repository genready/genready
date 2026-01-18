import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AuthGuard } from "@/components/auth-guard";
import { useAuth, useLogout } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Settings, User, Bot, FileText, Trash2, Plus, LogOut, CheckCircle, XCircle, ArrowLeft, Image as ImageIcon, Upload } from "lucide-react";
import { Link } from "wouter";
import { Footer } from "@/components/footer";

interface ContentConfig {
  id: string;
  pageName: string;
  sectionKey: string;
  content: string;
  contentType: 'text' | 'html';
  createdAt: string;
  updatedAt: string;
}

interface AIProvider {
  type: string;
  name: string;
  configured: boolean;
}

interface AIProvidersResponse {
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

interface AIProviderModels {
  provider: string;
  models: string[];
}

export default function AdminPage() {
  return (
    <AuthGuard requireAdmin>
      <AdminContent />
    </AuthGuard>
  );
}

function AdminContent() {
  const { user } = useAuth();
  const logout = useLogout();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  
  const [newContent, setNewContent] = useState({
    pageName: '',
    sectionKey: '',
    content: '',
    contentType: 'text' as 'text' | 'html'
  });

  const [currentConfig, setCurrentConfig] = useState({
    provider: 'mock' as string,
    model: '',
    temperature: 0.3,
    maxTokens: 2000
  });

  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [testText, setTestText] = useState("This is a sample website about professional services and consulting.");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);

  // AI Prompts state
  const [newPrompt, setNewPrompt] = useState({
    name: "",
    description: "",
    prompt: "",
    isActive: "true"
  });
  const [editingPrompt, setEditingPrompt] = useState<string | null>(null);
  const [editedPrompts, setEditedPrompts] = useState<Record<string, any>>({});
  const [testSemanticText, setTestSemanticText] = useState("");
  const [testSemanticResult, setTestSemanticResult] = useState("");
  const [testMode, setTestMode] = useState<"raw" | "analyzed">("raw");
  const [selectedAnalysisId, setSelectedAnalysisId] = useState("");
  const [selectedPromptName, setSelectedPromptName] = useState("semantic_summary");

  // Fetch content configurations
  const { data: contentConfigs = [], isLoading: contentLoading } = useQuery<ContentConfig[]>({
    queryKey: ['/api/admin/content'],
  });

  // Fetch AI providers
  const { data: aiData, isLoading: aiLoading } = useQuery<AIProvidersResponse>({
    queryKey: ['/api/ai/providers'],
  });

  // Fetch AI prompts
  const { data: promptsData, isLoading: promptsLoading } = useQuery<any[]>({
    queryKey: ['/api/admin/prompts'],
  });

  // Fetch recent analyses for testing
  const { data: recentAnalysesData, isLoading: recentAnalysesLoading } = useQuery<any[]>({
    queryKey: ['/api/admin/recent-analyses'],
  });

  // Fetch current logo
  const { data: logoData } = useQuery<{ logoUrl: string | null }>({
    queryKey: ['/api/logo'],
  });

  // Fetch models for current provider
  const { data: modelsData, isLoading: modelsLoading } = useQuery<AIProviderModels>({
    queryKey: ['/api/ai/models', currentConfig.provider],
    queryFn: async () => {
      if (currentConfig.provider === 'mock') return { provider: 'mock', models: [] };
      const response = await fetch(`/api/ai/models/${currentConfig.provider}`);
      if (!response.ok) throw new Error('Failed to fetch models');
      return response.json();
    },
    enabled: currentConfig.provider !== 'mock',
  });

  // Initialize config from fetched data
  React.useEffect(() => {
    if (aiData?.current) {
      setCurrentConfig({
        provider: aiData.current.provider || 'mock',
        model: aiData.current.model || '',
        temperature: aiData.current.temperature || 0.3,
        maxTokens: aiData.current.maxTokens || 2000
      });
    }
  }, [aiData]);

  // Update available models when provider changes or models are fetched
  React.useEffect(() => {
    if (modelsData?.models) {
      setAvailableModels(modelsData.models);
    } else {
      setAvailableModels([]);
    }
  }, [modelsData]);

  // Content mutations
  const createContentMutation = useMutation({
    mutationFn: (data: typeof newContent) => apiRequest('/api/admin/content', 'POST', {
      ...data,
      id: crypto.randomUUID()
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/content'] });
      setNewContent({ pageName: '', sectionKey: '', content: '', contentType: 'text' });
      toast({ title: "Content created successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to create content", description: error.message, variant: "destructive" });
    }
  });

  const deleteContentMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/admin/content/${id}`, 'DELETE'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/content'] });
      toast({ title: "Content deleted successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to delete content", description: error.message, variant: "destructive" });
    }
  });

  // AI configuration mutations
  const updateAIConfigMutation = useMutation({
    mutationFn: (config: { provider: string; model?: string; temperature?: number; maxTokens?: number }) => 
      apiRequest('/api/ai/providers/config', 'POST', config),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/ai/providers'] });
      toast({ title: "AI configuration updated successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to update AI configuration", description: error.message, variant: "destructive" });
    }
  });

  const testAIMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: testText })
      });
      if (!response.ok) throw new Error('Test failed');
      return response.json();
    },
    onSuccess: (data) => {
      toast({ 
        title: "AI Test Successful", 
        description: `Analysis completed using ${data.provider}` 
      });
    },
    onError: (error: Error) => {
      toast({ 
        title: "AI Test Failed", 
        description: error.message, 
        variant: "destructive" 
      });
    }
  });

  // AI Prompts mutations
  const createPromptMutation = useMutation({
    mutationFn: (data: typeof newPrompt) => apiRequest('/api/admin/prompts', 'POST', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/prompts'] });
      setNewPrompt({ name: "", description: "", prompt: "", isActive: "true" });
      toast({ title: "Prompt created successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to create prompt", description: error.message, variant: "destructive" });
    }
  });

  const updatePromptMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) => 
      apiRequest(`/api/admin/prompts/${id}`, 'PUT', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/prompts'] });
      setEditingPrompt(null);
      setEditedPrompts({});
      toast({ title: "Prompt updated successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to update prompt", description: error.message, variant: "destructive" });
    }
  });

  const deletePromptMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/admin/prompts/${id}`, 'DELETE'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/prompts'] });
      toast({ title: "Prompt deleted successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to delete prompt", description: error.message, variant: "destructive" });
    }
  });

  const testSemanticMutation = useMutation({
    mutationFn: async () => {
      const requestBody = testMode === "raw" 
        ? { content: testSemanticText, promptName: selectedPromptName }
        : { jobId: selectedAnalysisId, promptName: selectedPromptName };

      const response = await fetch('/api/analyze/semantic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody)
      });
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Semantic analysis failed');
      }
      return response.json();
    },
    onSuccess: (data) => {
      setTestSemanticResult(data.analysis || "No result");
      toast({ 
        title: "Semantic analysis completed",
        description: `Using ${data.promptUsed} prompt on ${data.sourceType === "analyzed_url" ? "analyzed URL" : "raw content"}`
      });
    },
    onError: (error: Error) => {
      toast({ 
        title: "Semantic analysis failed", 
        description: error.message, 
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

  const handleCreateContent = () => {
    if (!newContent.pageName || !newContent.sectionKey || !newContent.content) {
      toast({ title: "Please fill in all fields", variant: "destructive" });
      return;
    }
    createContentMutation.mutate(newContent);
  };

  const handleConfigChange = (field: string, value: string | number) => {
    setCurrentConfig(prev => ({
      ...prev,
      [field]: value
    }));

    // Update models query when provider changes
    if (field === 'provider') {
      queryClient.invalidateQueries({ queryKey: ['/api/ai/models', value] });
    }
  };

  const handleUpdateConfig = () => {
    updateAIConfigMutation.mutate({
      provider: currentConfig.provider,
      model: currentConfig.model || undefined,
      temperature: currentConfig.temperature,
      maxTokens: currentConfig.maxTokens
    });
  };

  const handleTestProvider = () => {
    if (!testText.trim()) {
      toast({ title: "Please enter test text", variant: "destructive" });
      return;
    }
    testAIMutation.mutate();
  };

  // AI Prompts handlers
  const handleCreatePrompt = () => {
    if (!newPrompt.name || !newPrompt.description || !newPrompt.prompt) {
      toast({ title: "Please fill in all fields", variant: "destructive" });
      return;
    }
    createPromptMutation.mutate(newPrompt);
  };

  const handleUpdatePrompt = (id: string) => {
    const data = editedPrompts[id];
    if (!data) return;
    updatePromptMutation.mutate({ id, data });
  };

  const handleDeletePrompt = (id: string) => {
    if (confirm("Are you sure you want to delete this prompt?")) {
      deletePromptMutation.mutate(id);
    }
  };

  const handleTestSemanticAnalysis = () => {
    if (testMode === "raw" && !testSemanticText.trim()) {
      toast({ title: "Please enter content to test", variant: "destructive" });
      return;
    }
    if (testMode === "analyzed" && !selectedAnalysisId) {
      toast({ title: "Please select an analyzed URL", variant: "destructive" });
      return;
    }
    if (!selectedPromptName) {
      toast({ title: "Please select a prompt", variant: "destructive" });
      return;
    }
    testSemanticMutation.mutate();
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

  return (
    <div className="flex flex-col min-h-screen bg-slate-50">
      {/* Header */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center space-x-4">
              <Link href="/">
                <Button variant="ghost" size="sm">
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Back to Home
                </Button>
              </Link>
              <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center">
                <Settings className="w-5 h-5 text-white" />
              </div>
              <div>
                <h1 className="text-xl font-semibold text-slate-900">Admin Panel</h1>
                <p className="text-sm text-slate-500">Generative Readiness Management</p>
              </div>
            </div>
            
            <div className="flex items-center space-x-4">
              <div className="flex items-center space-x-2">
                <User className="w-4 h-4 text-slate-400" />
                <span className="text-sm text-slate-600">{user?.name}</span>
                <Badge variant="outline" className="text-xs">
                  {user?.role}
                </Badge>
              </div>
              <Button 
                variant="outline" 
                size="sm"
                onClick={() => logout.mutate()}
                disabled={logout.isPending}
              >
                <LogOut className="w-4 h-4 mr-2" />
                Sign Out
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 w-full">
        

        <Tabs defaultValue="ai-settings" className="space-y-6">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="ai-settings" className="flex items-center space-x-2">
              <Bot className="w-4 h-4" />
              <span>AI Settings</span>
            </TabsTrigger>
            <TabsTrigger value="ai-prompts" className="flex items-center space-x-2">
              <Bot className="w-4 h-4" />
              <span>AI Prompts</span>
            </TabsTrigger>
            <TabsTrigger value="content-management" className="flex items-center space-x-2">
              <FileText className="w-4 h-4" />
              <span>Content Management</span>
            </TabsTrigger>
          </TabsList>

          {/* AI Settings Tab */}
          <TabsContent value="ai-settings" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>AI Provider Configuration</CardTitle>
                <CardDescription>
                  Manage AI provider settings for content analysis
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {aiLoading ? (
                  <div className="text-center py-8 text-slate-500">Loading AI providers...</div>
                ) : (
                  <div className="space-y-6">
                    {/* Provider Selection */}
                    <div className="space-y-2">
                      <Label>AI Provider</Label>
                      <Select
                        value={currentConfig.provider}
                        onValueChange={(value) => handleConfigChange('provider', value)}
                        disabled={updateAIConfigMutation.isPending}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {aiData?.available?.map((provider) => (
                            <SelectItem key={provider.type} value={provider.type}>
                              <div className="flex items-center space-x-2">
                                <span>{provider.name}</span>
                                {provider.configured ? (
                                  <CheckCircle className="w-4 h-4 text-green-500" />
                                ) : (
                                  <XCircle className="w-4 h-4 text-red-500" />
                                )}
                              </div>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Provider Configuration */}
                    {currentConfig.provider !== 'mock' && (
                      <div className="space-y-4 p-4 bg-slate-50 rounded-lg">
                        <div className="flex items-center justify-between">
                          <h3 className="font-medium text-slate-900">
                            {aiData?.available?.find(p => p.type === currentConfig.provider)?.name} Settings
                          </h3>
                          <Badge variant={aiData?.available?.find(p => p.type === currentConfig.provider)?.configured ? "default" : "destructive"}>
                            {aiData?.available?.find(p => p.type === currentConfig.provider)?.configured ? "Configured" : "Not Configured"}
                          </Badge>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                          {/* Model Selection */}
                          <div className="space-y-2">
                            <Label>Model</Label>
                            <Select
                              value={currentConfig.model}
                              onValueChange={(value) => handleConfigChange('model', value)}
                              disabled={modelsLoading || updateAIConfigMutation.isPending}
                            >
                              <SelectTrigger>
                                <SelectValue placeholder={modelsLoading ? "Loading models..." : "Select model"} />
                              </SelectTrigger>
                              <SelectContent>
                                {availableModels.map((model) => (
                                  <SelectItem key={model} value={model}>
                                    {model}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          {/* Temperature */}
                          <div className="space-y-2">
                            <Label>Temperature</Label>
                            <Input
                              type="number"
                              min="0"
                              max="2"
                              step="0.1"
                              value={currentConfig.temperature}
                              onChange={(e) => handleConfigChange('temperature', parseFloat(e.target.value))}
                              disabled={updateAIConfigMutation.isPending}
                            />
                          </div>

                          {/* Max Tokens */}
                          <div className="space-y-2">
                            <Label>Max Tokens</Label>
                            <Input
                              type="number"
                              min="1"
                              max="4000"
                              value={currentConfig.maxTokens}
                              onChange={(e) => handleConfigChange('maxTokens', parseInt(e.target.value))}
                              disabled={updateAIConfigMutation.isPending}
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Action Buttons */}
                    <div className="flex items-center space-x-4">
                      <Button 
                        onClick={handleUpdateConfig}
                        disabled={updateAIConfigMutation.isPending}
                        className="flex-1"
                      >
                        {updateAIConfigMutation.isPending ? "Updating..." : "Update Configuration"}
                      </Button>
                      <Button 
                        variant="outline"
                        onClick={handleTestProvider}
                        disabled={testAIMutation.isPending}
                        className="flex-1"
                      >
                        {testAIMutation.isPending ? "Testing..." : "Test Provider"}
                      </Button>
                    </div>

                    {/* Test Text Area */}
                    <div className="space-y-2">
                      <Label>Test Text</Label>
                      <Textarea
                        value={testText}
                        onChange={(e) => setTestText(e.target.value)}
                        placeholder="Enter text to test AI analysis..."
                        rows={3}
                        disabled={testAIMutation.isPending}
                      />
                    </div>

                    {/* Status Information */}
                    <div className="p-4 bg-blue-50 rounded-lg">
                      <div className="flex items-center space-x-2">
                        <Bot className="w-5 h-5 text-blue-600" />
                        <span className="font-medium text-blue-900">
                          Status: {aiData?.hasRealProvider ? 'Real AI Available' : 'Mock Provider Only'}
                        </span>
                      </div>
                      <p className="text-sm text-blue-700 mt-1">
                        Current Provider: {aiData?.currentProviderName || 'None'} 
                        {aiData?.hasRealProvider 
                          ? ' - Ready for content analysis'
                          : ' - Configure API keys for real AI analysis'}
                      </p>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Logo Upload Card */}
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
          </TabsContent>

          {/* AI Prompts Tab */}
          <TabsContent value="ai-prompts" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>AI Prompts Management</CardTitle>
                <CardDescription>
                  Manage custom AI prompts for semantic analysis and other AI-powered features
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Add New Prompt */}
                <div className="space-y-4 p-4 border border-slate-200 rounded-lg">
                  <h3 className="font-medium text-slate-900">Create New Prompt</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Prompt Name (ID)</Label>
                      <Input
                        placeholder="e.g., semantic_summary"
                        value={newPrompt.name}
                        onChange={(e) => setNewPrompt({ ...newPrompt, name: e.target.value })}
                      />
                      <p className="text-xs text-slate-500">Use lowercase with underscores</p>
                    </div>
                    <div className="space-y-2">
                      <Label>Description</Label>
                      <Input
                        placeholder="e.g., Summarizes content in one sentence"
                        value={newPrompt.description}
                        onChange={(e) => setNewPrompt({ ...newPrompt, description: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>Prompt Template</Label>
                    <Textarea
                      placeholder="Enter your prompt template. Use {{content}} as a placeholder for the input content."
                      value={newPrompt.prompt}
                      onChange={(e) => setNewPrompt({ ...newPrompt, prompt: e.target.value })}
                      rows={4}
                      className="font-mono text-sm"
                    />
                    <p className="text-xs text-slate-500">Use {"{{content}}"} where the webpage content should be inserted</p>
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <input
                        type="checkbox"
                        id="prompt-active"
                        checked={newPrompt.isActive === "true"}
                        onChange={(e) => setNewPrompt({ ...newPrompt, isActive: e.target.checked ? "true" : "false" })}
                        className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      <Label htmlFor="prompt-active">Active</Label>
                    </div>
                    <Button 
                      onClick={handleCreatePrompt}
                      disabled={createPromptMutation.isPending}
                    >
                      {createPromptMutation.isPending ? "Creating..." : "Create Prompt"}
                    </Button>
                  </div>
                </div>

                {/* Existing Prompts List */}
                <div className="space-y-4">
                  <h3 className="font-medium text-slate-900">Existing Prompts</h3>
                  {promptsLoading ? (
                    <div className="text-center py-8 text-slate-500">Loading prompts...</div>
                  ) : promptsData?.length === 0 ? (
                    <div className="text-center py-8 text-slate-500">No prompts found. Create your first prompt above.</div>
                  ) : (
                    <div className="space-y-4">
                      {promptsData?.map((prompt) => (
                        <div key={prompt.id} className="p-4 border border-slate-200 rounded-lg space-y-3">
                          <div className="flex items-center justify-between">
                            <div>
                              <h4 className="font-medium text-slate-900">{prompt.name}</h4>
                              <p className="text-sm text-slate-600">{prompt.description}</p>
                            </div>
                            <div className="flex items-center space-x-2">
                              <Badge variant={prompt.isActive === "true" ? "default" : "secondary"}>
                                {prompt.isActive === "true" ? "Active" : "Inactive"}
                              </Badge>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  if (editingPrompt === prompt.id) {
                                    handleUpdatePrompt(prompt.id);
                                  } else {
                                    setEditingPrompt(prompt.id);
                                    setEditedPrompts({
                                      ...editedPrompts,
                                      [prompt.id]: { ...prompt }
                                    });
                                  }
                                }}
                                disabled={updatePromptMutation.isPending}
                              >
                                {editingPrompt === prompt.id ? "Save" : "Edit"}
                              </Button>
                              {editingPrompt === prompt.id && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setEditingPrompt(null);
                                    const { [prompt.id]: _, ...rest } = editedPrompts;
                                    setEditedPrompts(rest);
                                  }}
                                >
                                  Cancel
                                </Button>
                              )}
                              <Button
                                variant="destructive"
                                size="sm"
                                onClick={() => handleDeletePrompt(prompt.id)}
                                disabled={deletePromptMutation.isPending}
                              >
                                Delete
                              </Button>
                            </div>
                          </div>
                          {editingPrompt === prompt.id ? (
                            <div className="space-y-3">
                              <div className="space-y-2">
                                <Label>Description</Label>
                                <Input
                                  value={editedPrompts[prompt.id]?.description || ""}
                                  onChange={(e) => setEditedPrompts({
                                    ...editedPrompts,
                                    [prompt.id]: {
                                      ...editedPrompts[prompt.id],
                                      description: e.target.value
                                    }
                                  })}
                                />
                              </div>
                              <div className="space-y-2">
                                <Label>Prompt Template</Label>
                                <Textarea
                                  value={editedPrompts[prompt.id]?.prompt || ""}
                                  onChange={(e) => setEditedPrompts({
                                    ...editedPrompts,
                                    [prompt.id]: {
                                      ...editedPrompts[prompt.id],
                                      prompt: e.target.value
                                    }
                                  })}
                                  rows={6}
                                  className="font-mono text-sm"
                                />
                              </div>
                              <div className="flex items-center space-x-2">
                                <input
                                  type="checkbox"
                                  id={`prompt-active-${prompt.id}`}
                                  checked={editedPrompts[prompt.id]?.isActive === "true"}
                                  onChange={(e) => setEditedPrompts({
                                    ...editedPrompts,
                                    [prompt.id]: {
                                      ...editedPrompts[prompt.id],
                                      isActive: e.target.checked ? "true" : "false"
                                    }
                                  })}
                                  className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                />
                                <Label htmlFor={`prompt-active-${prompt.id}`}>Active</Label>
                              </div>
                            </div>
                          ) : (
                            <div className="bg-slate-50 p-3 rounded-md">
                              <pre className="text-sm text-slate-700 whitespace-pre-wrap font-mono">{prompt.prompt}</pre>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Test Semantic Analysis */}
                <div className="space-y-4 p-4 bg-blue-50 rounded-lg">
                  <h3 className="font-medium text-blue-900">Test AI Prompts with Content</h3>
                  
                  {/* Mode Selection */}
                  <div className="space-y-2">
                    <Label>Content Source</Label>
                    <Select
                      value={testMode}
                      onValueChange={(value: "raw" | "analyzed") => setTestMode(value)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="raw">Raw Content</SelectItem>
                        <SelectItem value="analyzed">Analyzed URL</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Prompt Selection */}
                  <div className="space-y-2">
                    <Label>AI Prompt</Label>
                    <Select
                      value={selectedPromptName}
                      onValueChange={setSelectedPromptName}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {promptsData?.filter(p => p.isActive === "true").map((prompt) => (
                          <SelectItem key={prompt.name} value={prompt.name}>
                            {prompt.name} - {prompt.description}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Content Input - Raw Text */}
                  {testMode === "raw" && (
                    <div className="space-y-2">
                      <Label>Test Content</Label>
                      <Textarea
                        value={testSemanticText}
                        onChange={(e) => setTestSemanticText(e.target.value)}
                        placeholder="Enter content to test AI prompt..."
                        rows={4}
                      />
                    </div>
                  )}

                  {/* Content Input - Analyzed URL Selection */}
                  {testMode === "analyzed" && (
                    <div className="space-y-2">
                      <Label>Select Analyzed URL</Label>
                      {recentAnalysesLoading ? (
                        <div className="text-sm text-slate-500">Loading recent analyses...</div>
                      ) : recentAnalysesData?.length === 0 ? (
                        <div className="text-sm text-slate-500">No analyzed URLs available. Analyze some URLs first.</div>
                      ) : (
                        <Select
                          value={selectedAnalysisId}
                          onValueChange={setSelectedAnalysisId}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select an analyzed URL..." />
                          </SelectTrigger>
                          <SelectContent>
                            {recentAnalysesData?.map((analysis) => (
                              <SelectItem key={analysis.id} value={analysis.id}>
                                <div className="flex flex-col">
                                  <span className="font-medium">{analysis.url}</span>
                                  <span className="text-xs text-slate-500">
                                    {new Date(analysis.createdAt).toLocaleDateString()}
                                  </span>
                                </div>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </div>
                  )}

                  <Button 
                    onClick={handleTestSemanticAnalysis}
                    disabled={testSemanticMutation.isPending || (testMode === "raw" && !testSemanticText.trim()) || (testMode === "analyzed" && !selectedAnalysisId)}
                    className="w-full"
                  >
                    {testSemanticMutation.isPending ? "Testing..." : "Test AI Prompt"}
                  </Button>
                  
                  {testSemanticResult && (
                    <div className="p-3 bg-white rounded-md">
                      <p className="text-sm font-medium text-slate-700">Result:</p>
                      <p className="text-sm text-slate-600 mt-1 whitespace-pre-wrap">{testSemanticResult}</p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Content Management Tab */}
          <TabsContent value="content-management" className="space-y-6">
            {/* Add New Content */}
            <Card>
              <CardHeader>
                <CardTitle>Add New Content</CardTitle>
                <CardDescription>
                  Create editable content for different pages
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Page Name</Label>
                    <Input
                      placeholder="e.g., home, about, landing"
                      value={newContent.pageName}
                      onChange={(e) => setNewContent({ ...newContent, pageName: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Element Key</Label>
                    <Input
                      placeholder="e.g., hero-title, description, cta-text"
                      value={newContent.sectionKey}
                      onChange={(e) => setNewContent({ ...newContent, sectionKey: e.target.value })}
                    />
                  </div>
                </div>
                
                <div className="space-y-2">
                  <Label>Content Type</Label>
                  <Select
                    value={newContent.contentType}
                    onValueChange={(value: 'text' | 'html') => setNewContent({ ...newContent, contentType: value })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="text">Plain Text</SelectItem>
                      <SelectItem value="html">HTML</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>Content</Label>
                  <Textarea
                    placeholder="Enter your content here..."
                    value={newContent.content}
                    onChange={(e) => setNewContent({ ...newContent, content: e.target.value })}
                    rows={4}
                  />
                </div>

                <Button 
                  onClick={handleCreateContent}
                  disabled={createContentMutation.isPending}
                  className="w-full"
                >
                  <Plus className="w-4 h-4 mr-2" />
                  Create Content
                </Button>
              </CardContent>
            </Card>

            {/* Existing Content */}
            <Card>
              <CardHeader>
                <CardTitle>Existing Content</CardTitle>
                <CardDescription>
                  Manage and edit existing content configurations
                </CardDescription>
              </CardHeader>
              <CardContent>
                {contentLoading ? (
                  <div className="text-center py-8 text-slate-500">Loading content...</div>
                ) : contentConfigs.length === 0 ? (
                  <div className="text-center py-8 text-slate-500">
                    No content configurations found. Create your first one above.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {contentConfigs.map((config) => (
                      <div key={config.id} className="p-4 border border-slate-200 rounded-lg">
                        <div className="flex items-start justify-between">
                          <div className="flex-1">
                            <div className="flex items-center space-x-2 mb-2">
                              <Badge variant="outline">{config.pageName}</Badge>
                              <Badge variant="secondary">{config.sectionKey}</Badge>
                              <Badge variant={config.contentType === 'html' ? 'default' : 'outline'}>
                                {config.contentType}
                              </Badge>
                            </div>
                            <p className="text-sm text-slate-600 mb-2">{config.content}</p>
                            <p className="text-xs text-slate-400">
                              Updated: {new Date(config.updatedAt).toLocaleDateString()}
                            </p>
                          </div>
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button 
                                variant="outline" 
                                size="sm"
                                className="text-red-600 hover:text-red-700"
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Delete Content</AlertDialogTitle>
                                <AlertDialogDescription>
                                  Are you sure you want to delete this content configuration? This action cannot be undone.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction
                                  onClick={() => deleteContentMutation.mutate(config.id)}
                                  className="bg-red-600 hover:bg-red-700"
                                >
                                  Delete
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      <Footer />
    </div>
  );
}