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
import { Settings, User, Bot, FileText, Trash2, Plus, LogOut, CheckCircle, XCircle } from "lucide-react";

interface ContentConfig {
  id: string;
  pageName: string;
  elementKey: string;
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
    elementKey: '',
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

  // Fetch content configurations
  const { data: contentConfigs = [], isLoading: contentLoading } = useQuery<ContentConfig[]>({
    queryKey: ['/api/admin/content'],
  });

  // Fetch AI providers
  const { data: aiData, isLoading: aiLoading } = useQuery<AIProvidersResponse>({
    queryKey: ['/api/ai/providers'],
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
    mutationFn: (data: typeof newContent) => apiRequest('/api/admin/content', 'POST', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/content'] });
      setNewContent({ pageName: '', elementKey: '', content: '', contentType: 'text' });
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

  const handleCreateContent = () => {
    if (!newContent.pageName || !newContent.elementKey || !newContent.content) {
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

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center space-x-4">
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
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <Tabs defaultValue="ai-settings" className="space-y-6">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="ai-settings" className="flex items-center space-x-2">
              <Bot className="w-4 h-4" />
              <span>AI Settings</span>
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
                      value={newContent.elementKey}
                      onChange={(e) => setNewContent({ ...newContent, elementKey: e.target.value })}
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
                              <Badge variant="secondary">{config.elementKey}</Badge>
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
    </div>
  );
}