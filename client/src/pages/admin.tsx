import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Trash2, Save, Plus, Settings, FileText } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";

interface ContentConfig {
  id: string;
  pageName: string;
  sectionKey: string;
  content: string;
  contentType: string;
  updatedAt: string;
}

interface AIProviderConfig {
  provider: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

interface AIProviderStatus {
  available: Array<{
    type: string;
    name: string;
    available: boolean;
    models?: string[];
  }>;
  current: AIProviderConfig;
  currentProviderName: string;
  hasRealProvider: boolean;
}

export default function Admin() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  
  // Content Management State
  const [selectedPage, setSelectedPage] = useState<string>("");
  const [newContent, setNewContent] = useState({
    id: "",
    pageName: "",
    sectionKey: "",
    content: "",
    contentType: "text"
  });

  // AI Configuration State
  const [aiConfig, setAiConfig] = useState<AIProviderConfig>({
    provider: 'mock',
    model: '',
    temperature: 0.3,
    maxTokens: 2000
  });

  // Fetch content configurations
  const { data: contentConfigs, isLoading: isLoadingContent } = useQuery<ContentConfig[]>({
    queryKey: ['/api/admin/content'],
  });

  // Fetch AI provider status
  const { data: providerStatus, isLoading: isLoadingProviders } = useQuery<AIProviderStatus>({
    queryKey: ['/api/ai/providers'],
    refetchInterval: 30000, // Refresh every 30 seconds
  });

  // Update AI config when provider status changes
  useEffect(() => {
    if (providerStatus?.current) {
      setAiConfig({
        provider: providerStatus.current.provider,
        model: providerStatus.current.model || '',
        temperature: providerStatus.current.temperature || 0.3,
        maxTokens: providerStatus.current.maxTokens || 2000
      });
    }
  }, [providerStatus]);

  // Mutations
  const saveContentMutation = useMutation({
    mutationFn: (content: typeof newContent) => 
      apiRequest('/api/admin/content', 'POST', content),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/content'] });
      toast({
        title: "Content Updated",
        description: "Content configuration saved successfully."
      });
      setNewContent({
        id: "",
        pageName: "",
        sectionKey: "",
        content: "",
        contentType: "text"
      });
    },
    onError: () => {
      toast({
        title: "Save Failed",
        description: "Failed to save content configuration.",
        variant: "destructive"
      });
    }
  });

  const deleteContentMutation = useMutation({
    mutationFn: (id: string) => 
      apiRequest(`/api/admin/content/${id}`, 'DELETE'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/content'] });
      toast({
        title: "Content Deleted",
        description: "Content configuration deleted successfully."
      });
    },
    onError: () => {
      toast({
        title: "Delete Failed",
        description: "Failed to delete content configuration.",
        variant: "destructive"
      });
    }
  });

  const updateAiConfigMutation = useMutation({
    mutationFn: (config: AIProviderConfig) => 
      apiRequest('/api/ai/providers/config', 'POST', config),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/ai/providers'] });
      toast({
        title: "AI Configuration Updated",
        description: "AI provider configuration updated successfully."
      });
    },
    onError: () => {
      toast({
        title: "Update Failed",
        description: "Failed to update AI configuration.",
        variant: "destructive"
      });
    }
  });

  // Helper functions
  const getModelOptions = (provider: string): string[] => {
    const providerData = providerStatus?.available.find(p => p.type === provider);
    return providerData?.models || [];
  };

  const handleSaveContent = () => {
    if (!newContent.id || !newContent.pageName || !newContent.sectionKey || !newContent.content) {
      toast({
        title: "Validation Error",
        description: "Please fill in all required fields.",
        variant: "destructive"
      });
      return;
    }
    saveContentMutation.mutate(newContent);
  };

  const handleUpdateAiConfig = () => {
    updateAiConfigMutation.mutate(aiConfig);
  };

  const editContent = (content: ContentConfig) => {
    setNewContent({
      id: content.id,
      pageName: content.pageName,
      sectionKey: content.sectionKey,
      content: content.content,
      contentType: content.contentType
    });
  };

  const filteredContent = selectedPage 
    ? contentConfigs?.filter(c => c.pageName === selectedPage) 
    : contentConfigs;

  const uniquePages = Array.from(new Set(contentConfigs?.map(c => c.pageName) || []));

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-white shadow-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center space-x-3">
              <div className="w-8 h-8 bg-gradient-to-br from-violet-600 to-purple-600 rounded-lg flex items-center justify-center">
                <Settings className="text-white w-4 h-4" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-slate-900">Admin Panel</h1>
                <p className="text-xs text-slate-500">Manage AI Settings & Content</p>
              </div>
            </div>
            <nav className="flex items-center space-x-6">
              <a href="/" className="text-slate-600 hover:text-slate-900 font-medium">← Back to App</a>
            </nav>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <Tabs defaultValue="ai-settings" className="space-y-6">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="ai-settings" className="flex items-center gap-2">
              <Settings className="w-4 h-4" />
              AI Settings
            </TabsTrigger>
            <TabsTrigger value="content-management" className="flex items-center gap-2">
              <FileText className="w-4 h-4" />
              Content Management
            </TabsTrigger>
          </TabsList>

          {/* AI Settings Tab */}
          <TabsContent value="ai-settings" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>AI Provider Configuration</CardTitle>
                <CardDescription>
                  Configure AI models and parameters for website analysis
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {isLoadingProviders ? (
                  <div className="flex items-center justify-center py-8">
                    <div className="text-slate-500">Loading AI providers...</div>
                  </div>
                ) : (
                  <>
                    {/* Provider Status */}
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <Label className="text-base font-medium">Current Provider</Label>
                        <Badge variant={providerStatus?.hasRealProvider ? "default" : "secondary"}>
                          {providerStatus?.currentProviderName || 'Not configured'}
                        </Badge>
                      </div>
                      
                      {!providerStatus?.hasRealProvider && (
                        <Alert>
                          <AlertDescription>
                            Currently using mock AI provider. Configure a real AI provider for production use.
                          </AlertDescription>
                        </Alert>
                      )}
                    </div>

                    <Separator />

                    {/* Provider Selection */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-4">
                        <div>
                          <Label htmlFor="provider">AI Provider</Label>
                          <Select 
                            value={aiConfig.provider} 
                            onValueChange={(value) => setAiConfig({...aiConfig, provider: value})}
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

                        {aiConfig.provider !== 'mock' && (
                          <div>
                            <Label htmlFor="model">Model</Label>
                            <Select 
                              value={aiConfig.model || ''} 
                              onValueChange={(value) => setAiConfig({...aiConfig, model: value})}
                            >
                              <SelectTrigger>
                                <SelectValue placeholder="Select model" />
                              </SelectTrigger>
                              <SelectContent>
                                {getModelOptions(aiConfig.provider).map((model) => (
                                  <SelectItem key={model} value={model}>{model}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}
                      </div>

                      {aiConfig.provider !== 'mock' && (
                        <div className="space-y-4">
                          <div>
                            <Label htmlFor="temperature">Temperature</Label>
                            <Input
                              id="temperature"
                              type="number"
                              min="0"
                              max="2"
                              step="0.1"
                              value={aiConfig.temperature}
                              onChange={(e) => setAiConfig({...aiConfig, temperature: parseFloat(e.target.value)})}
                            />
                          </div>
                          <div>
                            <Label htmlFor="maxTokens">Max Tokens</Label>
                            <Input
                              id="maxTokens"
                              type="number"
                              min="100"
                              max="4000"
                              value={aiConfig.maxTokens}
                              onChange={(e) => setAiConfig({...aiConfig, maxTokens: parseInt(e.target.value)})}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <Button 
                      onClick={handleUpdateAiConfig}
                      disabled={updateAiConfigMutation.isPending}
                      className="w-full md:w-auto"
                    >
                      {updateAiConfigMutation.isPending ? 'Updating...' : 'Update AI Configuration'}
                    </Button>
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Content Management Tab */}
          <TabsContent value="content-management" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Content Editor */}
              <Card>
                <CardHeader>
                  <CardTitle>Edit Content</CardTitle>
                  <CardDescription>
                    Add or edit page content and headings
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="contentId">Content ID *</Label>
                      <Input
                        id="contentId"
                        placeholder="e.g., home.main.title"
                        value={newContent.id}
                        onChange={(e) => setNewContent({...newContent, id: e.target.value})}
                      />
                    </div>
                    <div>
                      <Label htmlFor="pageName">Page Name *</Label>
                      <Input
                        id="pageName"
                        placeholder="e.g., home, settings"
                        value={newContent.pageName}
                        onChange={(e) => setNewContent({...newContent, pageName: e.target.value})}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="sectionKey">Section Key *</Label>
                      <Input
                        id="sectionKey"
                        placeholder="e.g., main.title, hero.subtitle"
                        value={newContent.sectionKey}
                        onChange={(e) => setNewContent({...newContent, sectionKey: e.target.value})}
                      />
                    </div>
                    <div>
                      <Label htmlFor="contentType">Content Type</Label>
                      <Select 
                        value={newContent.contentType} 
                        onValueChange={(value) => setNewContent({...newContent, contentType: value})}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="text">Text</SelectItem>
                          <SelectItem value="heading">Heading</SelectItem>
                          <SelectItem value="subheading">Subheading</SelectItem>
                          <SelectItem value="description">Description</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="content">Content *</Label>
                    <Textarea
                      id="content"
                      placeholder="Enter the content text..."
                      rows={4}
                      value={newContent.content}
                      onChange={(e) => setNewContent({...newContent, content: e.target.value})}
                    />
                  </div>

                  <Button 
                    onClick={handleSaveContent}
                    disabled={saveContentMutation.isPending}
                    className="w-full"
                  >
                    <Save className="w-4 h-4 mr-2" />
                    {saveContentMutation.isPending ? 'Saving...' : 'Save Content'}
                  </Button>
                </CardContent>
              </Card>

              {/* Content List */}
              <Card>
                <CardHeader>
                  <CardTitle>Existing Content</CardTitle>
                  <CardDescription>
                    View and manage existing content configurations
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {isLoadingContent ? (
                    <div className="flex items-center justify-center py-8">
                      <div className="text-slate-500">Loading content...</div>
                    </div>
                  ) : (
                    <>
                      {/* Page Filter */}
                      <div>
                        <Label htmlFor="pageFilter">Filter by Page</Label>
                        <Select 
                          value={selectedPage} 
                          onValueChange={setSelectedPage}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="All pages" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="">All pages</SelectItem>
                            {uniquePages.map((page) => (
                              <SelectItem key={page} value={page}>{page}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      {/* Content Items */}
                      <div className="space-y-3 max-h-96 overflow-y-auto">
                        {filteredContent?.length === 0 ? (
                          <div className="text-center py-8 text-slate-500">
                            No content configurations found
                          </div>
                        ) : (
                          filteredContent?.map((content) => (
                            <div key={content.id} className="border rounded-lg p-3 space-y-2">
                              <div className="flex items-center justify-between">
                                <div className="font-medium text-sm">{content.id}</div>
                                <div className="flex items-center gap-2">
                                  <Badge variant="outline" className="text-xs">
                                    {content.contentType}
                                  </Badge>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => editContent(content)}
                                  >
                                    Edit
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => deleteContentMutation.mutate(content.id)}
                                    disabled={deleteContentMutation.isPending}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </Button>
                                </div>
                              </div>
                              <div className="text-xs text-slate-600">
                                {content.pageName} → {content.sectionKey}
                              </div>
                              <div className="text-sm text-slate-800 truncate">
                                {content.content}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}