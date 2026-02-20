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
import { Settings, User, Bot, FileText, Trash2, Plus, LogOut, CheckCircle, XCircle, ArrowLeft, Image as ImageIcon, Upload, Edit, Eye, RefreshCw, Save, Globe, BookOpen, HelpCircle, Search } from "lucide-react";
import { Link } from "wouter";
import { Footer } from "@/components/footer";
import { RichTextEditor } from "@/components/rich-text-editor";

interface Article {
  id: string;
  title: string;
  slug: string;
  content: string;
  excerpt: string | null;
  category: 'blog' | 'help';
  status: 'draft' | 'published';
  authorId: string | null;
  featuredImage: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ArticlesResponse {
  articles: Article[];
  total: number;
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
    <AuthGuard requireCmsAccess>
      <AdminContent />
    </AuthGuard>
  );
}

function AdminContent() {
  const { user, isAdmin } = useAuth();
  const logout = useLogout();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  
  const [selectedArticle, setSelectedArticle] = useState<Article | null>(null);
  const [isEditingArticle, setIsEditingArticle] = useState(false);
  const [isCreatingArticle, setIsCreatingArticle] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [articleSearchQuery, setArticleSearchQuery] = useState("");

  const [articleFormData, setArticleFormData] = useState({
    title: "",
    slug: "",
    content: "",
    excerpt: "",
    category: "blog" as "blog" | "help",
    status: "draft" as "draft" | "published",
    featuredImage: "",
    metaTitle: "",
    metaDescription: ""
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

  // Fetch articles for CMS
  const { data: articlesData, isLoading: articlesLoading } = useQuery<ArticlesResponse>({
    queryKey: ['/api/cms/articles', categoryFilter, statusFilter],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (categoryFilter !== "all") params.append("category", categoryFilter);
      if (statusFilter !== "all") params.append("status", statusFilter);
      const response = await fetch(`/api/cms/articles?${params.toString()}`, {
        credentials: 'include'
      });
      if (!response.ok) throw new Error("Failed to fetch articles");
      return response.json();
    }
  });

  const filteredArticles = articlesData?.articles.filter(article => 
    article.title.toLowerCase().includes(articleSearchQuery.toLowerCase()) ||
    article.slug.toLowerCase().includes(articleSearchQuery.toLowerCase())
  ) || [];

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

  // Article CMS mutations
  const generateSlugMutation = useMutation({
    mutationFn: async (title: string) => {
      const response = await fetch('/api/cms/articles/generate-slug', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ title })
      });
      if (!response.ok) throw new Error('Failed to generate slug');
      return response.json() as Promise<{ slug: string }>;
    },
    onSuccess: (data) => {
      setArticleFormData(prev => ({ ...prev, slug: data.slug }));
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to generate slug",
        variant: "destructive"
      });
    }
  });

  const createArticleMutation = useMutation({
    mutationFn: async (data: typeof articleFormData) => {
      return apiRequest('/api/cms/articles', 'POST', data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/cms/articles'] });
      toast({
        title: "Success",
        description: "Article created successfully"
      });
      resetArticleForm();
      setIsCreatingArticle(false);
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to create article",
        variant: "destructive"
      });
    }
  });

  const updateArticleMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<typeof articleFormData> }) => {
      return apiRequest(`/api/cms/articles/${id}`, 'PATCH', data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/cms/articles'] });
      toast({
        title: "Success",
        description: "Article updated successfully"
      });
      setIsEditingArticle(false);
      setSelectedArticle(null);
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to update article",
        variant: "destructive"
      });
    }
  });

  const deleteArticleMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest(`/api/cms/articles/${id}`, 'DELETE');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/cms/articles'] });
      toast({
        title: "Success",
        description: "Article deleted successfully"
      });
      setSelectedArticle(null);
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to delete article",
        variant: "destructive"
      });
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
        credentials: 'include',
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

  const resetArticleForm = () => {
    setArticleFormData({
      title: "",
      slug: "",
      content: "",
      excerpt: "",
      category: "blog",
      status: "draft",
      featuredImage: "",
      metaTitle: "",
      metaDescription: ""
    });
  };

  const handleEditArticle = (article: Article) => {
    setArticleFormData({
      title: article.title,
      slug: article.slug,
      content: article.content,
      excerpt: article.excerpt || "",
      category: article.category,
      status: article.status,
      featuredImage: article.featuredImage || "",
      metaTitle: article.metaTitle || "",
      metaDescription: article.metaDescription || ""
    });
    setSelectedArticle(article);
    setIsEditingArticle(true);
  };

  const handleArticleTitleChange = (title: string) => {
    setArticleFormData(prev => ({ ...prev, title }));
    if (isCreatingArticle && !articleFormData.slug) {
      generateSlugMutation.mutate(title);
    }
  };

  const handleGenerateSlug = () => {
    if (articleFormData.title) {
      generateSlugMutation.mutate(articleFormData.title);
    }
  };

  const handleSubmitArticle = () => {
    if (!articleFormData.title || !articleFormData.slug || !articleFormData.content) {
      toast({
        title: "Validation Error",
        description: "Title, slug, and content are required",
        variant: "destructive"
      });
      return;
    }

    if (isCreatingArticle) {
      createArticleMutation.mutate(articleFormData);
    } else if (selectedArticle) {
      updateArticleMutation.mutate({ id: selectedArticle.id, data: articleFormData });
    }
  };

  const getArticleUrl = (article: Article) => {
    return `/${article.category}/${article.slug}`;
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
        

        <Tabs defaultValue={isAdmin ? "ai-settings" : "content-management"} className="space-y-6">
          <TabsList className={`grid w-full ${isAdmin ? 'grid-cols-3' : 'grid-cols-1'}`}>
            {isAdmin && (
              <TabsTrigger value="ai-settings" className="flex items-center space-x-2">
                <Bot className="w-4 h-4" />
                <span>AI Settings</span>
              </TabsTrigger>
            )}
            {isAdmin && (
              <TabsTrigger value="ai-prompts" className="flex items-center space-x-2">
                <Bot className="w-4 h-4" />
                <span>AI Prompts</span>
              </TabsTrigger>
            )}
            <TabsTrigger value="content-management" className="flex items-center space-x-2">
              <BookOpen className="w-4 h-4" />
              <span>Articles</span>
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

          {/* Articles Tab */}
          <TabsContent value="content-management" className="space-y-6">
            {(isEditingArticle || isCreatingArticle) ? (
              <ArticleEditor
                formData={articleFormData}
                setFormData={setArticleFormData}
                onTitleChange={handleArticleTitleChange}
                onGenerateSlug={handleGenerateSlug}
                onSubmit={handleSubmitArticle}
                onCancel={() => {
                  setIsEditingArticle(false);
                  setIsCreatingArticle(false);
                  setSelectedArticle(null);
                  resetArticleForm();
                }}
                isLoading={createArticleMutation.isPending || updateArticleMutation.isPending}
                isGeneratingSlug={generateSlugMutation.isPending}
                isNew={isCreatingArticle}
              />
            ) : (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
                  <div>
                    <h2 className="text-2xl font-bold text-slate-900">Articles</h2>
                    <p className="text-slate-600">
                      Manage your blog posts and help articles
                    </p>
                  </div>
                  <Button onClick={() => { resetArticleForm(); setIsCreatingArticle(true); }}>
                    <Plus className="w-4 h-4 mr-2" />
                    New Article
                  </Button>
                </div>

                <div className="flex flex-col sm:flex-row gap-4">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <Input
                      placeholder="Search articles..."
                      value={articleSearchQuery}
                      onChange={(e) => setArticleSearchQuery(e.target.value)}
                      className="pl-10"
                    />
                  </div>
                  <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                    <SelectTrigger className="w-[150px]">
                      <SelectValue placeholder="Category" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Categories</SelectItem>
                      <SelectItem value="blog">Blog</SelectItem>
                      <SelectItem value="help">Help</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-[150px]">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Status</SelectItem>
                      <SelectItem value="draft">Draft</SelectItem>
                      <SelectItem value="published">Published</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {articlesLoading ? (
                  <div className="text-center py-12 text-slate-600">
                    Loading articles...
                  </div>
                ) : filteredArticles.length === 0 ? (
                  <Card>
                    <CardContent className="text-center py-12">
                      <FileText className="w-12 h-12 text-slate-400 mx-auto mb-4" />
                      <h3 className="text-lg font-medium text-slate-900 mb-2">
                        No articles found
                      </h3>
                      <p className="text-slate-600 mb-4">
                        {articleSearchQuery ? "Try a different search term" : "Get started by creating your first article"}
                      </p>
                      {!articleSearchQuery && (
                        <Button onClick={() => { resetArticleForm(); setIsCreatingArticle(true); }}>
                          <Plus className="w-4 h-4 mr-2" />
                          Create Article
                        </Button>
                      )}
                    </CardContent>
                  </Card>
                ) : (
                  <div className="grid gap-4">
                    {filteredArticles.map((article) => (
                      <Card key={article.id} className="hover:shadow-md transition-shadow">
                        <CardContent className="p-4">
                          <div className="flex items-start justify-between gap-4">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1">
                                {article.category === 'blog' ? (
                                  <BookOpen className="w-4 h-4 text-blue-500" />
                                ) : (
                                  <HelpCircle className="w-4 h-4 text-green-500" />
                                )}
                                <Badge variant={article.status === 'published' ? 'default' : 'secondary'}>
                                  {article.status}
                                </Badge>
                                <Badge variant="outline" className="capitalize">
                                  {article.category}
                                </Badge>
                              </div>
                              <h3 className="font-semibold text-slate-900 truncate">
                                {article.title}
                              </h3>
                              <p className="text-sm text-slate-500 mt-1">
                                /{article.category}/{article.slug}
                              </p>
                              {article.excerpt && (
                                <p className="text-sm text-slate-600 mt-2 line-clamp-2">
                                  {article.excerpt}
                                </p>
                              )}
                              <p className="text-xs text-slate-400 mt-2">
                                Updated {new Date(article.updatedAt).toLocaleDateString()}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              {article.status === 'published' && (
                                <a
                                  href={getArticleUrl(article)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  <Button variant="ghost" size="sm">
                                    <Eye className="w-4 h-4" />
                                  </Button>
                                </a>
                              )}
                              <Button 
                                variant="ghost" 
                                size="sm"
                                onClick={() => handleEditArticle(article)}
                              >
                                <Edit className="w-4 h-4" />
                              </Button>
                              <AlertDialog>
                                <AlertDialogTrigger asChild>
                                  <Button variant="ghost" size="sm" className="text-red-600 hover:text-red-700">
                                    <Trash2 className="w-4 h-4" />
                                  </Button>
                                </AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader>
                                    <AlertDialogTitle>Delete Article</AlertDialogTitle>
                                    <AlertDialogDescription>
                                      Are you sure you want to delete "{article.title}"? This action cannot be undone.
                                    </AlertDialogDescription>
                                  </AlertDialogHeader>
                                  <AlertDialogFooter>
                                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                                    <AlertDialogAction 
                                      onClick={() => deleteArticleMutation.mutate(article.id)}
                                      className="bg-red-600 hover:bg-red-700"
                                    >
                                      Delete
                                    </AlertDialogAction>
                                  </AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>

      <Footer />
    </div>
  );
}

interface ArticleEditorProps {
  formData: {
    title: string;
    slug: string;
    content: string;
    excerpt: string;
    category: "blog" | "help";
    status: "draft" | "published";
    featuredImage: string;
    metaTitle: string;
    metaDescription: string;
  };
  setFormData: (data: any) => void;
  onTitleChange: (title: string) => void;
  onGenerateSlug: () => void;
  onSubmit: () => void;
  onCancel: () => void;
  isLoading: boolean;
  isGeneratingSlug: boolean;
  isNew: boolean;
}

function ArticleEditor({
  formData,
  setFormData,
  onTitleChange,
  onGenerateSlug,
  onSubmit,
  onCancel,
  isLoading,
  isGeneratingSlug,
  isNew
}: ArticleEditorProps) {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">
            {isNew ? "Create New Article" : "Edit Article"}
          </h2>
          <p className="text-slate-600">
            Fill in the details below to {isNew ? "create" : "update"} your article
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={onSubmit} disabled={isLoading}>
            {isLoading ? (
              <>
                <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <Save className="w-4 h-4 mr-2" />
                {formData.status === 'published' ? 'Publish' : 'Save Draft'}
              </>
            )}
          </Button>
        </div>
      </div>

      <Tabs defaultValue="content" className="space-y-4">
        <TabsList>
          <TabsTrigger value="content">Content</TabsTrigger>
          <TabsTrigger value="seo">SEO</TabsTrigger>
        </TabsList>

        <TabsContent value="content" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-4">
              <Card>
                <CardContent className="p-4 space-y-4">
                  <div>
                    <Label htmlFor="title">Title</Label>
                    <Input
                      id="title"
                      value={formData.title}
                      onChange={(e) => onTitleChange(e.target.value)}
                      placeholder="Enter article title"
                      className="mt-1"
                    />
                  </div>

                  <div>
                    <Label htmlFor="slug">URL Slug</Label>
                    <div className="flex gap-2 mt-1">
                      <div className="flex-1 flex items-center">
                        <span className="text-sm text-slate-500 mr-2">/{formData.category}/</span>
                        <Input
                          id="slug"
                          value={formData.slug}
                          onChange={(e) => setFormData((prev: any) => ({ ...prev, slug: e.target.value }))}
                          placeholder="url-slug"
                          className="flex-1"
                        />
                      </div>
                      <Button 
                        variant="outline" 
                        onClick={onGenerateSlug}
                        disabled={isGeneratingSlug || !formData.title}
                      >
                        {isGeneratingSlug ? (
                          <RefreshCw className="w-4 h-4 animate-spin" />
                        ) : (
                          <RefreshCw className="w-4 h-4" />
                        )}
                      </Button>
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="content">Content</Label>
                    <div className="mt-1 border rounded-md">
                      <RichTextEditor
                        content={formData.content}
                        onChange={(content) => setFormData((prev: any) => ({ ...prev, content }))}
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Publishing</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label htmlFor="status">Status</Label>
                    <Select 
                      value={formData.status} 
                      onValueChange={(value: "draft" | "published") => 
                        setFormData((prev: any) => ({ ...prev, status: value }))
                      }
                    >
                      <SelectTrigger className="mt-1">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="draft">Draft</SelectItem>
                        <SelectItem value="published">Published</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <Label htmlFor="category">Category</Label>
                    <Select 
                      value={formData.category} 
                      onValueChange={(value: "blog" | "help") => 
                        setFormData((prev: any) => ({ ...prev, category: value }))
                      }
                    >
                      <SelectTrigger className="mt-1">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="blog">Blog Post</SelectItem>
                        <SelectItem value="help">Help Article</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Excerpt</CardTitle>
                  <CardDescription>
                    A short summary displayed in article listings
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Textarea
                    value={formData.excerpt}
                    onChange={(e) => setFormData((prev: any) => ({ ...prev, excerpt: e.target.value }))}
                    placeholder="Brief description of the article..."
                    rows={3}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Featured Image</CardTitle>
                </CardHeader>
                <CardContent>
                  <Input
                    value={formData.featuredImage}
                    onChange={(e) => setFormData((prev: any) => ({ ...prev, featuredImage: e.target.value }))}
                    placeholder="Image URL"
                  />
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="seo" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Search Engine Optimization</CardTitle>
              <CardDescription>
                Customize how this article appears in search results
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label htmlFor="metaTitle">Meta Title</Label>
                <Input
                  id="metaTitle"
                  value={formData.metaTitle}
                  onChange={(e) => setFormData((prev: any) => ({ ...prev, metaTitle: e.target.value }))}
                  placeholder={formData.title || "Article title"}
                  className="mt-1"
                />
                <p className="text-xs text-slate-500 mt-1">
                  {formData.metaTitle.length || formData.title.length}/60 characters
                </p>
              </div>

              <div>
                <Label htmlFor="metaDescription">Meta Description</Label>
                <Textarea
                  id="metaDescription"
                  value={formData.metaDescription}
                  onChange={(e) => setFormData((prev: any) => ({ ...prev, metaDescription: e.target.value }))}
                  placeholder={formData.excerpt || "Brief description for search engines..."}
                  rows={3}
                  className="mt-1"
                />
                <p className="text-xs text-slate-500 mt-1">
                  {formData.metaDescription.length || formData.excerpt.length}/160 characters
                </p>
              </div>

              <div className="bg-slate-100 rounded-lg p-4">
                <p className="text-sm font-medium text-blue-600 mb-1">
                  {formData.metaTitle || formData.title || "Article Title"}
                </p>
                <p className="text-xs text-green-700 mb-1">
                  yoursite.com/{formData.category}/{formData.slug || "url-slug"}
                </p>
                <p className="text-xs text-slate-600 line-clamp-2">
                  {formData.metaDescription || formData.excerpt || "No description available. Add a meta description to improve your search results appearance."}
                </p>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}