import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AuthGuard } from '@/components/auth-guard';
import { useAuth, useLogout } from '@/hooks/use-auth';
import { ApiError, apiRequest, fetchWithCsrf } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  Settings,
  User,
  Bot,
  FileText,
  Trash2,
  Plus,
  LogOut,
  CheckCircle,
  XCircle,
  ArrowLeft,
  Image as ImageIcon,
  Upload,
  Edit,
  Eye,
  RefreshCw,
  Save,
  Globe,
  BookOpen,
  HelpCircle,
  Search,
  Tags,
  X,
} from 'lucide-react';
import { Link } from 'wouter';
import { Footer } from '@/components/footer';
import { DomainAnalysisReset } from '@/components/admin/domain-analysis-reset';
import { RateLimitReset } from '@/components/admin/rate-limit-reset';
import { HelpInsightsCard } from '@/components/admin/help-insights-card';
import { ClientErrorsCard } from '@/components/admin/client-errors-card';
import { RichTextEditor } from '@/components/rich-text-editor';
import { HELP_CATEGORIES } from '@shared/helpCategories';
import { ARTICLE_LIST_LIMIT } from '@shared/articleList';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip as RechartsTooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
} from 'recharts';

interface Article {
  id: string;
  title: string;
  slug: string;
  content: string;
  excerpt: string | null;
  category: 'blog' | 'help';
  subcategoryId: string | null;
  helpCategory: string | null;
  helpOrder: number;
  status: 'draft' | 'published';
  authorId: string | null;
  featuredImage: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * The editor holds "none" as '' so selects stay controlled; the API stores it
 * as null. Only fields present in a partial update are mapped.
 */
function toArticlePayload<T extends { subcategoryId?: string; helpCategory?: string }>(data: T) {
  return {
    ...data,
    ...('subcategoryId' in data ? { subcategoryId: data.subcategoryId || null } : {}),
    ...('helpCategory' in data ? { helpCategory: data.helpCategory || null } : {}),
  };
}

interface BlogSubcategory {
  id: string;
  name: string;
  slug: string;
  color: string;
  description: string | null;
  sortOrder: number;
}

interface SubcategoriesResponse {
  subcategories: BlogSubcategory[];
}

// URL/query-safe slug: lowercase, alphanumeric, single hyphens.
function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Chip color tokens offered in the subcategory manager (match blog-list COLOR_CLASSES).
const SUBCATEGORY_COLORS = ['slate', 'violet', 'cyan', 'amber', 'emerald', 'blue', 'pink'] as const;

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
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [articleSearchQuery, setArticleSearchQuery] = useState('');

  const [articleFormData, setArticleFormData] = useState({
    title: '',
    slug: '',
    content: '',
    excerpt: '',
    category: 'blog' as 'blog' | 'help',
    subcategoryId: '' as string, // '' = no topic; mapped to null on submit
    helpCategory: '' as string, // '' = none ("More articles" on /help); mapped to null on submit
    helpOrder: 0,
    status: 'draft' as 'draft' | 'published',
    featuredImage: '',
    metaTitle: '',
    metaDescription: '',
  });

  // Subcategory (blog topic) management state
  const [newSubcategory, setNewSubcategory] = useState({ name: '', slug: '', color: 'slate' });
  const [editingSubcategoryId, setEditingSubcategoryId] = useState<string | null>(null);
  const [editedSubcategory, setEditedSubcategory] = useState({
    name: '',
    slug: '',
    color: 'slate',
  });

  const [currentConfig, setCurrentConfig] = useState({
    provider: 'mock' as string,
    model: '',
    temperature: 0.3,
    maxTokens: 2000,
  });

  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [testText, setTestText] = useState(
    'This is a sample website about professional services and consulting.',
  );
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);

  // AI Prompts state
  const [newPrompt, setNewPrompt] = useState({
    name: '',
    description: '',
    prompt: '',
    isActive: true as boolean,
  });
  const [editingPrompt, setEditingPrompt] = useState<string | null>(null);
  const [editedPrompts, setEditedPrompts] = useState<Record<string, any>>({});
  const [testSemanticText, setTestSemanticText] = useState('');
  const [testSemanticResult, setTestSemanticResult] = useState('');
  const [testMode, setTestMode] = useState<'raw' | 'analyzed'>('raw');
  const [selectedAnalysisId, setSelectedAnalysisId] = useState('');
  const [selectedPromptName, setSelectedPromptName] = useState('semantic_summary');

  // Fetch articles for CMS
  const { data: articlesData, isLoading: articlesLoading } = useQuery<ArticlesResponse>({
    queryKey: ['/api/cms/articles', categoryFilter],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (categoryFilter !== 'all') params.append('category', categoryFilter);
      params.append('limit', String(ARTICLE_LIST_LIMIT));
      const response = await fetch(`/api/cms/articles?${params.toString()}`, {
        credentials: 'include',
      });
      if (!response.ok) throw new Error('Failed to fetch articles');
      return response.json();
    },
  });

  const filteredArticles =
    articlesData?.articles.filter(
      (article) =>
        article.title.toLowerCase().includes(articleSearchQuery.toLowerCase()) ||
        article.slug.toLowerCase().includes(articleSearchQuery.toLowerCase()),
    ) || [];

  // Blog subcategories (topics) for the article dropdown + management panel
  const { data: subcategoriesData } = useQuery<SubcategoriesResponse>({
    queryKey: ['/api/blog-subcategories'],
    queryFn: async () => {
      const response = await fetch('/api/blog-subcategories', { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch subcategories');
      return response.json();
    },
  });
  const subcategories = subcategoriesData?.subcategories ?? [];

  const invalidateSubcategories = () => {
    queryClient.invalidateQueries({ queryKey: ['/api/blog-subcategories'] });
  };

  const createSubcategoryMutation = useMutation({
    mutationFn: (data: typeof newSubcategory) =>
      apiRequest('/api/cms/blog-subcategories', 'POST', data),
    onSuccess: () => {
      invalidateSubcategories();
      setNewSubcategory({ name: '', slug: '', color: 'slate' });
      toast({ title: 'Success', description: 'Subcategory created' });
    },
    onError: (error: any) => {
      toast({
        title: 'Error',
        description: error.message || 'Failed to create subcategory',
        variant: 'destructive',
      });
    },
  });

  const updateSubcategoryMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: typeof editedSubcategory }) =>
      apiRequest(`/api/cms/blog-subcategories/${id}`, 'PATCH', data),
    onSuccess: () => {
      invalidateSubcategories();
      setEditingSubcategoryId(null);
      toast({ title: 'Success', description: 'Subcategory updated' });
    },
    onError: (error: any) => {
      toast({
        title: 'Error',
        description: error.message || 'Failed to update subcategory',
        variant: 'destructive',
      });
    },
  });

  const deleteSubcategoryMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/cms/blog-subcategories/${id}`, 'DELETE'),
    onSuccess: () => {
      invalidateSubcategories();
      queryClient.invalidateQueries({ queryKey: ['/api/cms/articles'] });
      toast({ title: 'Success', description: 'Subcategory deleted' });
    },
    onError: (error: any) => {
      toast({
        title: 'Error',
        description: error.message || 'Failed to delete subcategory',
        variant: 'destructive',
      });
    },
  });

  // Auto-slug the new-subcategory name unless the user typed a slug themselves.
  const handleNewSubcategoryName = (name: string) => {
    setNewSubcategory((prev) => ({
      ...prev,
      name,
      slug: prev.slug === '' || prev.slug === slugify(prev.name) ? slugify(name) : prev.slug,
    }));
  };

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

  const { data: publicSettings } = useQuery<{ upgradeNudgeEnabled: boolean }>({
    queryKey: ['/api/public-settings'],
  });

  const upgradeNudgeMutation = useMutation({
    mutationFn: (enabled: boolean) =>
      apiRequest('/api/admin/settings', 'POST', {
        id: 'upgrade_nudge_enabled',
        value: enabled ? 'true' : 'false',
        description: 'Show the free-plan upgrade nudge (header pill and profile badge)',
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/public-settings'] });
      toast({ title: 'Upgrade nudge setting updated' });
    },
    onError: (error: Error) => {
      toast({
        title: 'Failed to update setting',
        description: error.message,
        variant: 'destructive',
      });
    },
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
        maxTokens: aiData.current.maxTokens || 2000,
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
      const response = await apiRequest('/api/cms/articles/generate-slug', 'POST', { title });
      return response.json() as Promise<{ slug: string }>;
    },
    onSuccess: (data) => {
      setArticleFormData((prev) => ({ ...prev, slug: data.slug }));
    },
    onError: () => {
      toast({
        title: 'Error',
        description: 'Failed to generate slug',
        variant: 'destructive',
      });
    },
  });

  const createArticleMutation = useMutation({
    mutationFn: async (data: typeof articleFormData) => {
      const payload = toArticlePayload(data);
      return apiRequest('/api/cms/articles', 'POST', payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/cms/articles'] });
      toast({
        title: 'Success',
        description: 'Article created successfully',
      });
      resetArticleForm();
      setIsCreatingArticle(false);
    },
    onError: (error: any) => {
      toast({
        title: 'Error',
        description: error.message || 'Failed to create article',
        variant: 'destructive',
      });
    },
  });

  const updateArticleMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<typeof articleFormData> }) => {
      const payload = toArticlePayload(data);
      return apiRequest(`/api/cms/articles/${id}`, 'PATCH', payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/cms/articles'] });
      toast({
        title: 'Success',
        description: 'Article updated successfully',
      });
      setIsEditingArticle(false);
      setSelectedArticle(null);
    },
    onError: (error: any) => {
      toast({
        title: 'Error',
        description: error.message || 'Failed to update article',
        variant: 'destructive',
      });
    },
  });

  const deleteArticleMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest(`/api/cms/articles/${id}`, 'DELETE');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/cms/articles'] });
      toast({
        title: 'Success',
        description: 'Article deleted successfully',
      });
      setSelectedArticle(null);
    },
    onError: (error: any) => {
      toast({
        title: 'Error',
        description: error.message || 'Failed to delete article',
        variant: 'destructive',
      });
    },
  });

  // AI configuration mutations
  const updateAIConfigMutation = useMutation({
    mutationFn: (config: {
      provider: string;
      model?: string;
      temperature?: number;
      maxTokens?: number;
    }) => apiRequest('/api/ai/providers/config', 'POST', config),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/ai/providers'] });
      toast({ title: 'AI configuration updated successfully' });
    },
    onError: (error: Error) => {
      toast({
        title: 'Failed to update AI configuration',
        description: error.message,
        variant: 'destructive',
      });
    },
  });

  const testAIMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest('/api/ai/test', 'POST', { text: testText });
      return response.json();
    },
    onSuccess: (data) => {
      toast({
        title: 'AI Test Successful',
        description: `Analysis completed using ${data.provider}`,
      });
    },
    onError: (error: Error) => {
      toast({
        title: 'AI Test Failed',
        description: error.message,
        variant: 'destructive',
      });
    },
  });

  // AI Prompts mutations
  const createPromptMutation = useMutation({
    mutationFn: (data: typeof newPrompt) => apiRequest('/api/admin/prompts', 'POST', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/prompts'] });
      setNewPrompt({ name: '', description: '', prompt: '', isActive: true as boolean });
      toast({ title: 'Prompt created successfully' });
    },
    onError: (error: Error) => {
      toast({
        title: 'Failed to create prompt',
        description: error.message,
        variant: 'destructive',
      });
    },
  });

  const updatePromptMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) =>
      apiRequest(`/api/admin/prompts/${id}`, 'PUT', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/prompts'] });
      setEditingPrompt(null);
      setEditedPrompts({});
      toast({ title: 'Prompt updated successfully' });
    },
    onError: (error: Error) => {
      toast({
        title: 'Failed to update prompt',
        description: error.message,
        variant: 'destructive',
      });
    },
  });

  const deletePromptMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/admin/prompts/${id}`, 'DELETE'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/prompts'] });
      toast({ title: 'Prompt deleted successfully' });
    },
    onError: (error: Error) => {
      toast({
        title: 'Failed to delete prompt',
        description: error.message,
        variant: 'destructive',
      });
    },
  });

  const testSemanticMutation = useMutation({
    mutationFn: async () => {
      const requestBody =
        testMode === 'raw'
          ? { content: testSemanticText, promptName: selectedPromptName }
          : { jobId: selectedAnalysisId, promptName: selectedPromptName };

      const response = await apiRequest('/api/analyze/semantic', 'POST', requestBody);
      return response.json();
    },
    onSuccess: (data) => {
      setTestSemanticResult(data.analysis || 'No result');
      toast({
        title: 'Semantic analysis completed',
        description: `Using ${data.promptUsed} prompt on ${data.sourceType === 'analyzed_url' ? 'analyzed URL' : 'raw content'}`,
      });
    },
    onError: (error: Error) => {
      toast({
        title: 'Semantic analysis failed',
        description: error.message,
        variant: 'destructive',
      });
    },
  });

  // Upload logo mutation
  const uploadLogoMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('image', file);

      const response = await fetchWithCsrf('/api/admin/logo/upload', {
        method: 'POST',
        body: formData,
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
        title: 'Logo Updated',
        description: 'Your logo has been uploaded successfully',
      });
    },
    onError: (error) => {
      toast({
        title: 'Upload Failed',
        description: error instanceof Error ? error.message : 'Failed to upload logo',
        variant: 'destructive',
      });
    },
  });

  const resetArticleForm = () => {
    setArticleFormData({
      title: '',
      slug: '',
      content: '',
      excerpt: '',
      category: 'blog',
      subcategoryId: '',
      helpCategory: '',
      helpOrder: 0,
      status: 'draft',
      featuredImage: '',
      metaTitle: '',
      metaDescription: '',
    });
  };

  const handleEditArticle = (article: Article) => {
    setArticleFormData({
      title: article.title,
      slug: article.slug,
      content: article.content,
      excerpt: article.excerpt || '',
      category: article.category,
      subcategoryId: article.subcategoryId || '',
      helpCategory: article.helpCategory || '',
      helpOrder: article.helpOrder ?? 0,
      status: article.status,
      featuredImage: article.featuredImage || '',
      metaTitle: article.metaTitle || '',
      metaDescription: article.metaDescription || '',
    });
    setSelectedArticle(article);
    setIsEditingArticle(true);
  };

  const handleArticleTitleChange = (title: string) => {
    setArticleFormData((prev) => ({ ...prev, title }));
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
        title: 'Validation Error',
        description: 'Title, slug, and content are required',
        variant: 'destructive',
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
    setCurrentConfig((prev) => ({
      ...prev,
      [field]: value,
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
      maxTokens: currentConfig.maxTokens,
    });
  };

  const handleTestProvider = () => {
    if (!testText.trim()) {
      toast({ title: 'Please enter test text', variant: 'destructive' });
      return;
    }
    testAIMutation.mutate();
  };

  // AI Prompts handlers
  const handleCreatePrompt = () => {
    if (!newPrompt.name || !newPrompt.description || !newPrompt.prompt) {
      toast({ title: 'Please fill in all fields', variant: 'destructive' });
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
    if (confirm('Are you sure you want to delete this prompt?')) {
      deletePromptMutation.mutate(id);
    }
  };

  const handleTestSemanticAnalysis = () => {
    if (testMode === 'raw' && !testSemanticText.trim()) {
      toast({ title: 'Please enter content to test', variant: 'destructive' });
      return;
    }
    if (testMode === 'analyzed' && !selectedAnalysisId) {
      toast({ title: 'Please select an analyzed URL', variant: 'destructive' });
      return;
    }
    if (!selectedPromptName) {
      toast({ title: 'Please select a prompt', variant: 'destructive' });
      return;
    }
    testSemanticMutation.mutate();
  };

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.type.startsWith('image/')) {
        toast({
          title: 'Invalid File',
          description: 'Please select an image file',
          variant: 'destructive',
        });
        return;
      }

      if (file.size > 5 * 1024 * 1024) {
        toast({
          title: 'File Too Large',
          description: 'Logo must be less than 5MB',
          variant: 'destructive',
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
              <Button variant="ghost" size="sm" asChild>
                <Link href="/">
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Back to Home
                </Link>
              </Button>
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
        <Tabs defaultValue={isAdmin ? 'ai-settings' : 'content-management'} className="space-y-6">
          <TabsList className={`grid w-full ${isAdmin ? 'grid-cols-6' : 'grid-cols-1'}`}>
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
            {isAdmin && (
              <TabsTrigger value="users-credits" className="flex items-center space-x-2">
                <User className="w-4 h-4" />
                <span>Users & Credits</span>
              </TabsTrigger>
            )}
            {isAdmin && (
              <TabsTrigger value="analytics" className="flex items-center space-x-2">
                <Globe className="w-4 h-4" />
                <span>Analytics</span>
              </TabsTrigger>
            )}
            {isAdmin && (
              <TabsTrigger value="domain-reset" className="flex items-center space-x-2">
                <RefreshCw className="w-4 h-4" />
                <span>Resets</span>
              </TabsTrigger>
            )}
          </TabsList>

          {/* AI Settings Tab */}
          <TabsContent value="ai-settings" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>AI Provider Configuration</CardTitle>
                <CardDescription>Manage AI provider settings for content analysis</CardDescription>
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
                            {
                              aiData?.available?.find((p) => p.type === currentConfig.provider)
                                ?.name
                            }{' '}
                            Settings
                          </h3>
                          <Badge
                            variant={
                              aiData?.available?.find((p) => p.type === currentConfig.provider)
                                ?.configured
                                ? 'default'
                                : 'destructive'
                            }
                          >
                            {aiData?.available?.find((p) => p.type === currentConfig.provider)
                              ?.configured
                              ? 'Configured'
                              : 'Not Configured'}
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
                                <SelectValue
                                  placeholder={modelsLoading ? 'Loading models...' : 'Select model'}
                                />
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
                              onChange={(e) =>
                                handleConfigChange('temperature', parseFloat(e.target.value))
                              }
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
                              onChange={(e) =>
                                handleConfigChange('maxTokens', parseInt(e.target.value))
                              }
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
                        {updateAIConfigMutation.isPending ? 'Updating...' : 'Update Configuration'}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={handleTestProvider}
                        disabled={testAIMutation.isPending}
                        className="flex-1"
                      >
                        {testAIMutation.isPending ? 'Testing...' : 'Test Provider'}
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
                          Status:{' '}
                          {aiData?.hasRealProvider ? 'Real AI Available' : 'Mock Provider Only'}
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
                <CardDescription>Upload a custom logo for your application</CardDescription>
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
                        <div className="text-sm text-slate-600">Active logo</div>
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
                        <div className="text-sm text-slate-600">{logoFile?.name}</div>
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

            <Card>
              <CardHeader>
                <CardTitle>Upgrade Nudge</CardTitle>
                <CardDescription>
                  Show the upgrade prompt (header pill and profile badge) to free-plan users. Turn
                  off to run free-only until paid plans are ready. This persists across restarts.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex items-center justify-between">
                  <Label htmlFor="upgrade-nudge-switch">Show upgrade nudge</Label>
                  <Switch
                    id="upgrade-nudge-switch"
                    checked={publicSettings?.upgradeNudgeEnabled ?? false}
                    disabled={upgradeNudgeMutation.isPending}
                    onCheckedChange={(checked) => upgradeNudgeMutation.mutate(checked)}
                    data-testid="switch-upgrade-nudge"
                  />
                </div>
              </CardContent>
            </Card>

            <DevToolsCard />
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
                        onChange={(e) =>
                          setNewPrompt({ ...newPrompt, description: e.target.value })
                        }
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
                    <p className="text-xs text-slate-500">
                      Use {'{{content}}'} where the webpage content should be inserted
                    </p>
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <input
                        type="checkbox"
                        id="prompt-active"
                        checked={newPrompt.isActive === true}
                        onChange={(e) => setNewPrompt({ ...newPrompt, isActive: e.target.checked })}
                        className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      <Label htmlFor="prompt-active">Active</Label>
                    </div>
                    <Button onClick={handleCreatePrompt} disabled={createPromptMutation.isPending}>
                      {createPromptMutation.isPending ? 'Creating...' : 'Create Prompt'}
                    </Button>
                  </div>
                </div>

                {/* Existing Prompts List */}
                <div className="space-y-4">
                  <h3 className="font-medium text-slate-900">Existing Prompts</h3>
                  {promptsLoading ? (
                    <div className="text-center py-8 text-slate-500">Loading prompts...</div>
                  ) : promptsData?.length === 0 ? (
                    <div className="text-center py-8 text-slate-500">
                      No prompts found. Create your first prompt above.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {promptsData?.map((prompt) => (
                        <div
                          key={prompt.id}
                          className="p-4 border border-slate-200 rounded-lg space-y-3"
                        >
                          <div className="flex items-center justify-between">
                            <div>
                              <h4 className="font-medium text-slate-900">{prompt.name}</h4>
                              <p className="text-sm text-slate-600">{prompt.description}</p>
                            </div>
                            <div className="flex items-center space-x-2">
                              <Badge variant={prompt.isActive ? 'default' : 'secondary'}>
                                {prompt.isActive ? 'Active' : 'Inactive'}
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
                                      [prompt.id]: { ...prompt },
                                    });
                                  }
                                }}
                                disabled={updatePromptMutation.isPending}
                              >
                                {editingPrompt === prompt.id ? 'Save' : 'Edit'}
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
                                  value={editedPrompts[prompt.id]?.description || ''}
                                  onChange={(e) =>
                                    setEditedPrompts({
                                      ...editedPrompts,
                                      [prompt.id]: {
                                        ...editedPrompts[prompt.id],
                                        description: e.target.value,
                                      },
                                    })
                                  }
                                />
                              </div>
                              <div className="space-y-2">
                                <Label>Prompt Template</Label>
                                <Textarea
                                  value={editedPrompts[prompt.id]?.prompt || ''}
                                  onChange={(e) =>
                                    setEditedPrompts({
                                      ...editedPrompts,
                                      [prompt.id]: {
                                        ...editedPrompts[prompt.id],
                                        prompt: e.target.value,
                                      },
                                    })
                                  }
                                  rows={6}
                                  className="font-mono text-sm"
                                />
                              </div>
                              <div className="flex items-center space-x-2">
                                <input
                                  type="checkbox"
                                  id={`prompt-active-${prompt.id}`}
                                  checked={editedPrompts[prompt.id]?.isActive === true}
                                  onChange={(e) =>
                                    setEditedPrompts({
                                      ...editedPrompts,
                                      [prompt.id]: {
                                        ...editedPrompts[prompt.id],
                                        isActive: e.target.checked,
                                      },
                                    })
                                  }
                                  className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                />
                                <Label htmlFor={`prompt-active-${prompt.id}`}>Active</Label>
                              </div>
                            </div>
                          ) : (
                            <div className="bg-slate-50 p-3 rounded-md">
                              <pre className="text-sm text-slate-700 whitespace-pre-wrap font-mono">
                                {prompt.prompt}
                              </pre>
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
                      onValueChange={(value: 'raw' | 'analyzed') => setTestMode(value)}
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
                    <Select value={selectedPromptName} onValueChange={setSelectedPromptName}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {promptsData
                          ?.filter((p) => p.isActive)
                          .map((prompt) => (
                            <SelectItem key={prompt.name} value={prompt.name}>
                              {prompt.name} - {prompt.description}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Content Input - Raw Text */}
                  {testMode === 'raw' && (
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
                  {testMode === 'analyzed' && (
                    <div className="space-y-2">
                      <Label>Select Analyzed URL</Label>
                      {recentAnalysesLoading ? (
                        <div className="text-sm text-slate-500">Loading recent analyses...</div>
                      ) : recentAnalysesData?.length === 0 ? (
                        <div className="text-sm text-slate-500">
                          No analyzed URLs available. Analyze some URLs first.
                        </div>
                      ) : (
                        <Select value={selectedAnalysisId} onValueChange={setSelectedAnalysisId}>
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
                    disabled={
                      testSemanticMutation.isPending ||
                      (testMode === 'raw' && !testSemanticText.trim()) ||
                      (testMode === 'analyzed' && !selectedAnalysisId)
                    }
                    className="w-full"
                  >
                    {testSemanticMutation.isPending ? 'Testing...' : 'Test AI Prompt'}
                  </Button>

                  {testSemanticResult && (
                    <div className="p-3 bg-white rounded-md">
                      <p className="text-sm font-medium text-slate-700">Result:</p>
                      <p className="text-sm text-slate-600 mt-1 whitespace-pre-wrap">
                        {testSemanticResult}
                      </p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Articles Tab */}
          <TabsContent value="content-management" className="space-y-6">
            {isEditingArticle || isCreatingArticle ? (
              <ArticleEditor
                formData={articleFormData}
                setFormData={setArticleFormData}
                subcategories={subcategories}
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
                    <p className="text-slate-600">Manage your blog posts and help articles</p>
                  </div>
                  <Button
                    onClick={() => {
                      resetArticleForm();
                      setIsCreatingArticle(true);
                    }}
                  >
                    <Plus className="w-4 h-4 mr-2" />
                    New Article
                  </Button>
                </div>

                <HelpInsightsCard />

                {/* ── Blog topics (subcategories) manager ─────────────────────── */}
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <Tags className="w-4 h-4" />
                      Blog Topics
                    </CardTitle>
                    <CardDescription>
                      Categories used to organize blog posts. Assign one to a post in its editor.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {subcategories.length === 0 && (
                      <p className="text-sm text-slate-500">No topics yet. Add your first below.</p>
                    )}

                    {subcategories.map((s) =>
                      editingSubcategoryId === s.id ? (
                        <div key={s.id} className="flex flex-wrap items-center gap-2">
                          <Input
                            className="w-40"
                            value={editedSubcategory.name}
                            onChange={(e) =>
                              setEditedSubcategory((prev) => ({ ...prev, name: e.target.value }))
                            }
                            placeholder="Name"
                          />
                          <Input
                            className="w-40"
                            value={editedSubcategory.slug}
                            onChange={(e) =>
                              setEditedSubcategory((prev) => ({ ...prev, slug: e.target.value }))
                            }
                            placeholder="slug"
                          />
                          <Select
                            value={editedSubcategory.color}
                            onValueChange={(value: string) =>
                              setEditedSubcategory((prev) => ({ ...prev, color: value }))
                            }
                          >
                            <SelectTrigger className="w-28">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {SUBCATEGORY_COLORS.map((c) => (
                                <SelectItem key={c} value={c}>
                                  {c}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Button
                            size="sm"
                            onClick={() =>
                              updateSubcategoryMutation.mutate({
                                id: s.id,
                                data: editedSubcategory,
                              })
                            }
                            disabled={updateSubcategoryMutation.isPending}
                          >
                            <Save className="w-4 h-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditingSubcategoryId(null)}
                          >
                            <X className="w-4 h-4" />
                          </Button>
                        </div>
                      ) : (
                        <div key={s.id} className="flex items-center gap-3">
                          <Badge variant="secondary" className="min-w-[7rem] justify-center">
                            {s.name}
                          </Badge>
                          <span className="text-xs text-slate-500 flex-1">/{s.slug}</span>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setEditingSubcategoryId(s.id);
                              setEditedSubcategory({ name: s.name, slug: s.slug, color: s.color });
                            }}
                          >
                            <Edit className="w-4 h-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Delete "${s.name}"? Posts using it will become uncategorized.`,
                                )
                              ) {
                                deleteSubcategoryMutation.mutate(s.id);
                              }
                            }}
                            disabled={deleteSubcategoryMutation.isPending}
                          >
                            <Trash2 className="w-4 h-4 text-red-600" />
                          </Button>
                        </div>
                      ),
                    )}

                    {/* Add new topic */}
                    <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                      <Input
                        className="w-40"
                        value={newSubcategory.name}
                        onChange={(e) => handleNewSubcategoryName(e.target.value)}
                        placeholder="New topic name"
                      />
                      <Input
                        className="w-40"
                        value={newSubcategory.slug}
                        onChange={(e) =>
                          setNewSubcategory((prev) => ({ ...prev, slug: e.target.value }))
                        }
                        placeholder="slug"
                      />
                      <Select
                        value={newSubcategory.color}
                        onValueChange={(value: string) =>
                          setNewSubcategory((prev) => ({ ...prev, color: value }))
                        }
                      >
                        <SelectTrigger className="w-28">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {SUBCATEGORY_COLORS.map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        size="sm"
                        onClick={() => createSubcategoryMutation.mutate(newSubcategory)}
                        disabled={
                          createSubcategoryMutation.isPending ||
                          !newSubcategory.name ||
                          !newSubcategory.slug
                        }
                      >
                        <Plus className="w-4 h-4 mr-1" />
                        Add
                      </Button>
                    </div>
                  </CardContent>
                </Card>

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
                </div>

                <Tabs defaultValue="published" className="space-y-4">
                  <TabsList className="grid w-full max-w-xs grid-cols-2">
                    <TabsTrigger value="published" className="flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5" />
                      Published
                      {!articlesLoading && (
                        <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-xs">
                          {filteredArticles.filter((a) => a.status === 'published').length}
                        </Badge>
                      )}
                    </TabsTrigger>
                    <TabsTrigger value="drafts" className="flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5" />
                      Drafts
                      {!articlesLoading && (
                        <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-xs">
                          {filteredArticles.filter((a) => a.status === 'draft').length}
                        </Badge>
                      )}
                    </TabsTrigger>
                  </TabsList>

                  {(['published', 'drafts'] as const).map((tab) => {
                    const statusValue = tab === 'drafts' ? 'draft' : 'published';
                    const tabArticles = filteredArticles.filter((a) => a.status === statusValue);

                    return (
                      <TabsContent key={tab} value={tab} className="mt-4">
                        {articlesLoading ? (
                          <div className="text-center py-12 text-slate-600">
                            Loading articles...
                          </div>
                        ) : tabArticles.length === 0 ? (
                          <Card>
                            <CardContent className="text-center py-12">
                              <FileText className="w-12 h-12 text-slate-400 mx-auto mb-4" />
                              <h3 className="text-lg font-medium text-slate-900 mb-2">
                                No {tab === 'drafts' ? 'draft' : 'published'} articles
                              </h3>
                              <p className="text-slate-600 mb-4">
                                {articleSearchQuery
                                  ? 'Try a different search term'
                                  : tab === 'drafts'
                                    ? 'Articles saved as drafts will appear here'
                                    : 'Publish an article to see it here'}
                              </p>
                              {!articleSearchQuery && (
                                <Button
                                  onClick={() => {
                                    resetArticleForm();
                                    setIsCreatingArticle(true);
                                  }}
                                >
                                  <Plus className="w-4 h-4 mr-2" />
                                  Create Article
                                </Button>
                              )}
                            </CardContent>
                          </Card>
                        ) : (
                          <div className="grid gap-4">
                            {tabArticles.map((article) => (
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
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            className="text-red-600 hover:text-red-700"
                                          >
                                            <Trash2 className="w-4 h-4" />
                                          </Button>
                                        </AlertDialogTrigger>
                                        <AlertDialogContent>
                                          <AlertDialogHeader>
                                            <AlertDialogTitle>Delete Article</AlertDialogTitle>
                                            <AlertDialogDescription>
                                              Are you sure you want to delete "{article.title}"?
                                              This action cannot be undone.
                                            </AlertDialogDescription>
                                          </AlertDialogHeader>
                                          <AlertDialogFooter>
                                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                                            <AlertDialogAction
                                              onClick={() =>
                                                deleteArticleMutation.mutate(article.id)
                                              }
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
                      </TabsContent>
                    );
                  })}
                </Tabs>
              </div>
            )}
          </TabsContent>

          {/* Users & Credits Tab */}
          {isAdmin && (
            <TabsContent value="users-credits" className="space-y-6">
              <UsersCreditsTab />
            </TabsContent>
          )}

          {isAdmin && (
            <TabsContent value="analytics" className="space-y-6">
              <AnalyticsTab />
            </TabsContent>
          )}

          {isAdmin && (
            <TabsContent value="domain-reset" className="space-y-6">
              <RateLimitReset />
              <DomainAnalysisReset />
            </TabsContent>
          )}
        </Tabs>
      </div>

      <Footer />
    </div>
  );
}

// ── Users & Credits Tab Component ─────────────────────────────────────────────

function UsersCreditsTab() {
  const { toast } = useToast();
  const [searchEmail, setSearchEmail] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);

  // Set limit dialog state
  const [limitDialog, setLimitDialog] = useState<{
    open: boolean;
    userId: string;
    email: string;
    currentLimit: number | null;
  }>({ open: false, userId: '', email: '', currentLimit: null });
  const [newLimit, setNewLimit] = useState('');

  // Delete user dialog state
  const [deleteDialog, setDeleteDialog] = useState<{
    open: boolean;
    userId: string;
    email: string;
  }>({ open: false, userId: '', email: '' });
  const [confirmEmail, setConfirmEmail] = useState('');
  // Set when the server refused because a paid subscription still renews; the
  // dialog then offers to cancel it as part of the delete.
  const [paidSubscription, setPaidSubscription] = useState(false);

  const searchUsers = async () => {
    if (!searchEmail.trim()) return;
    setSearching(true);
    try {
      const res = await apiRequest(
        `/api/admin/users/search?q=${encodeURIComponent(searchEmail.trim())}`,
        'GET',
      );
      const data = await res.json();
      setSearchResults(data.users || []);
    } catch {
      toast({ variant: 'destructive', description: 'Failed to search users' });
    } finally {
      setSearching(false);
    }
  };

  const limitMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest(`/api/admin/users/${limitDialog.userId}/scan-limit`, 'PATCH', {
        monthlyScanLimit: parseInt(newLimit),
      });
      return res.json();
    },
    onSuccess: (data) => {
      toast({ description: data.message });
      setLimitDialog({ open: false, userId: '', email: '', currentLimit: null });
      setNewLimit('');
      // Refresh search results
      searchUsers();
    },
    onError: () => {
      toast({ variant: 'destructive', description: 'Failed to set scan limit' });
    },
  });

  // The target is passed as mutation variables, not read from deleteDialog:
  // the dialog's state is reset when it closes, which can happen before the
  // request goes out, and that used to send DELETE /api/admin/users/ (no id).
  const deleteMutation = useMutation({
    mutationFn: async (vars: {
      userId: string;
      confirmEmail: string;
      cancelSubscription: boolean;
    }) => {
      const res = await apiRequest(`/api/admin/users/${vars.userId}`, 'DELETE', {
        confirmEmail: vars.confirmEmail,
        cancelSubscription: vars.cancelSubscription,
      });
      return res.json();
    },
    onSuccess: (data, vars) => {
      toast({ description: data.message });
      setSearchResults((prev) => prev.filter((u) => u.id !== vars.userId));
      setDeleteDialog({ open: false, userId: '', email: '' });
      setConfirmEmail('');
      setPaidSubscription(false);
    },
    onError: (error: any) => {
      if (error instanceof ApiError && error.body.code === 'SUBSCRIPTION_ACTIVE') {
        setPaidSubscription(true);
        return;
      }
      toast({
        variant: 'destructive',
        description: error?.message || 'Failed to delete user',
      });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Users</CardTitle>
        <CardDescription>Search users and manage their daily scan limit</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Search */}
        <div className="flex gap-2">
          <Input
            placeholder="Search by email..."
            value={searchEmail}
            onChange={(e) => setSearchEmail(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && searchUsers()}
            className="max-w-md"
          />
          <Button onClick={searchUsers} disabled={searching}>
            <Search className="w-4 h-4 mr-2" />
            {searching ? 'Searching...' : 'Search'}
          </Button>
        </div>

        {/* Results */}
        {searchResults.length > 0 && (
          <div className="border rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b">
                <tr>
                  <th className="text-left p-3 font-medium">Email</th>
                  <th className="text-left p-3 font-medium">Name</th>
                  <th className="text-left p-3 font-medium">Plan</th>
                  <th className="text-left p-3 font-medium">Monthly Limit</th>
                  <th className="text-left p-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {searchResults.map((u: any) => (
                  <tr key={u.id} className="border-b last:border-0">
                    <td className="p-3">{u.email}</td>
                    <td className="p-3">{u.name}</td>
                    <td className="p-3">
                      <Badge variant={u.plan === 'internal' ? 'default' : 'secondary'}>
                        {u.plan}
                      </Badge>
                    </td>
                    <td className="p-3">
                      {u.monthlyScanLimit === -1 ? 'Unlimited' : (u.monthlyScanLimit ?? 10)}
                    </td>
                    <td className="p-3">
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setLimitDialog({
                              open: true,
                              userId: u.id,
                              email: u.email,
                              currentLimit: u.monthlyScanLimit,
                            });
                            setNewLimit(String(u.monthlyScanLimit ?? 10));
                          }}
                        >
                          Set Limit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-red-600 hover:text-red-700"
                          disabled={u.role === 'admin'}
                          title={
                            u.role === 'admin' ? "Admin accounts can't be deleted here" : undefined
                          }
                          onClick={() => {
                            setDeleteDialog({ open: true, userId: u.id, email: u.email });
                            setConfirmEmail('');
                            setPaidSubscription(false);
                          }}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Set Limit Dialog */}
        <AlertDialog
          open={limitDialog.open}
          onOpenChange={(open) =>
            !open && setLimitDialog({ open: false, userId: '', email: '', currentLimit: null })
          }
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Set Monthly Scan Limit</AlertDialogTitle>
              <AlertDialogDescription>
                Set the monthly scan limit for {limitDialog.email}. Use -1 for unlimited.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-4 py-2">
              <div>
                <Label>New limit (-1 for unlimited)</Label>
                <Input
                  type="number"
                  min="-1"
                  value={newLimit}
                  onChange={(e) => setNewLimit(e.target.value)}
                />
              </div>
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => limitMutation.mutate()}
                disabled={newLimit === '' || limitMutation.isPending}
              >
                {limitMutation.isPending ? 'Saving...' : 'Save'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Delete User Dialog */}
        <AlertDialog
          open={deleteDialog.open}
          onOpenChange={(open) => {
            if (deleteMutation.isPending) return;
            if (!open) {
              setDeleteDialog({ open: false, userId: '', email: '' });
              setConfirmEmail('');
              setPaidSubscription(false);
            }
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this user for good?</AlertDialogTitle>
              <AlertDialogDescription>
                Permanently deletes {deleteDialog.email}'s profile, every page and site report,
                monitored sites and their history, scheduled scans, API keys, webhooks and connected
                apps. This can't be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-2 py-2">
              <Label htmlFor="admin-delete-confirm-email">
                Type <span className="font-medium text-slate-900">{deleteDialog.email}</span> to
                confirm
              </Label>
              <Input
                id="admin-delete-confirm-email"
                type="email"
                autoComplete="off"
                value={confirmEmail}
                onChange={(e) => setConfirmEmail(e.target.value)}
              />
            </div>
            {paidSubscription && (
              <div
                role="alert"
                className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
              >
                <p className="font-medium">This user has a paid subscription that still renews.</p>
                <p className="mt-1">
                  Deleting will cancel it in Polar right away, so they won't be charged again. No
                  refund is issued. If one is owed, refund the last order in Polar.
                </p>
              </div>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={(e) => {
                  // Keep the dialog open while deleting; onSuccess closes it.
                  e.preventDefault();
                  deleteMutation.mutate({
                    userId: deleteDialog.userId,
                    confirmEmail,
                    cancelSubscription: paidSubscription,
                  });
                }}
                disabled={
                  confirmEmail.trim().toLowerCase() !== deleteDialog.email.trim().toLowerCase() ||
                  deleteMutation.isPending
                }
                className="bg-red-600 hover:bg-red-700"
              >
                {deleteMutation.isPending
                  ? 'Deleting...'
                  : paidSubscription
                    ? 'Cancel subscription & delete'
                    : 'Delete user'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}

// ── Dev Tools Card ────────────────────────────────────────────────────────────

function DevToolsCard() {
  const { toast } = useToast();
  const [lastResult, setLastResult] = useState<string | null>(null);

  const resetMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('/api/admin/reset-ip-counts', 'POST', {});
      return res.json();
    },
    onSuccess: (data: any) => {
      const msg = `Reset counts for ${data.ipAddress} - rows deleted: ${data.anonymousScansDeleted}, limiters cleared: ${data.rateLimitersCleared}`;
      setLastResult(msg);
      toast({ description: msg });
    },
    onError: (err: any) => {
      const msg = err?.message || 'Failed to reset IP counts';
      setLastResult(`Error: ${msg}`);
      toast({ variant: 'destructive', description: msg });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Dev Tools</CardTitle>
        <CardDescription>
          Admin-only maintenance actions. Resetting IP counts clears the anonymous monthly scan
          tally and in-memory rate-limit buckets for your current IP so you can test freely.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button
          onClick={() => resetMutation.mutate()}
          disabled={resetMutation.isPending}
          variant="outline"
        >
          <RefreshCw className={`w-4 h-4 mr-2 ${resetMutation.isPending ? 'animate-spin' : ''}`} />
          {resetMutation.isPending ? 'Resetting...' : 'Reset My IP Counts'}
        </Button>
        {lastResult && <p className="text-sm text-slate-500">{lastResult}</p>}
      </CardContent>
    </Card>
  );
}

interface ArticleEditorProps {
  formData: {
    title: string;
    slug: string;
    content: string;
    excerpt: string;
    category: 'blog' | 'help';
    subcategoryId: string;
    helpCategory: string;
    helpOrder: number;
    status: 'draft' | 'published';
    featuredImage: string;
    metaTitle: string;
    metaDescription: string;
  };
  setFormData: (data: any) => void;
  subcategories: BlogSubcategory[];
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
  subcategories,
  onTitleChange,
  onGenerateSlug,
  onSubmit,
  onCancel,
  isLoading,
  isGeneratingSlug,
  isNew,
}: ArticleEditorProps) {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">
            {isNew ? 'Create New Article' : 'Edit Article'}
          </h2>
          <p className="text-slate-600">
            Fill in the details below to {isNew ? 'create' : 'update'} your article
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
                          onChange={(e) =>
                            setFormData((prev: any) => ({ ...prev, slug: e.target.value }))
                          }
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
                      onValueChange={(value: 'draft' | 'published') =>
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
                      onValueChange={(value: 'blog' | 'help') =>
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

                  {formData.category === 'blog' && (
                    <div>
                      <Label htmlFor="subcategory">Topic</Label>
                      <Select
                        value={formData.subcategoryId || 'none'}
                        onValueChange={(value: string) =>
                          setFormData((prev: any) => ({
                            ...prev,
                            subcategoryId: value === 'none' ? '' : value,
                          }))
                        }
                      >
                        <SelectTrigger className="mt-1">
                          <SelectValue placeholder="No topic" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">No topic</SelectItem>
                          {subcategories.map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              {s.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {formData.category === 'help' && (
                    <div className="grid grid-cols-[1fr_5rem] gap-2">
                      <div>
                        <Label htmlFor="help-category">Help section</Label>
                        <Select
                          value={formData.helpCategory || 'none'}
                          onValueChange={(value: string) =>
                            setFormData((prev: any) => ({
                              ...prev,
                              helpCategory: value === 'none' ? '' : value,
                            }))
                          }
                        >
                          <SelectTrigger id="help-category" className="mt-1">
                            <SelectValue placeholder="More articles" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">None (More articles)</SelectItem>
                            {HELP_CATEGORIES.map((c) => (
                              <SelectItem key={c.id} value={c.id}>
                                {c.title}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="help-order">Order</Label>
                        <Input
                          id="help-order"
                          type="number"
                          min={0}
                          step={10}
                          className="mt-1"
                          value={formData.helpOrder}
                          onChange={(e) =>
                            setFormData((prev: any) => ({
                              ...prev,
                              helpOrder: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                            }))
                          }
                        />
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Excerpt</CardTitle>
                  <CardDescription>A short summary displayed in article listings</CardDescription>
                </CardHeader>
                <CardContent>
                  <Textarea
                    value={formData.excerpt}
                    onChange={(e) =>
                      setFormData((prev: any) => ({ ...prev, excerpt: e.target.value }))
                    }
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
                    onChange={(e) =>
                      setFormData((prev: any) => ({ ...prev, featuredImage: e.target.value }))
                    }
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
                  onChange={(e) =>
                    setFormData((prev: any) => ({ ...prev, metaTitle: e.target.value }))
                  }
                  placeholder={formData.title || 'Article title'}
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
                  onChange={(e) =>
                    setFormData((prev: any) => ({ ...prev, metaDescription: e.target.value }))
                  }
                  placeholder={formData.excerpt || 'Brief description for search engines...'}
                  rows={3}
                  className="mt-1"
                />
                <p className="text-xs text-slate-500 mt-1">
                  {formData.metaDescription.length || formData.excerpt.length}/160 characters
                </p>
              </div>

              <div className="bg-slate-100 rounded-lg p-4">
                <p className="text-sm font-medium text-blue-600 mb-1">
                  {formData.metaTitle || formData.title || 'Article Title'}
                </p>
                <p className="text-xs text-green-700 mb-1">
                  yoursite.com/{formData.category}/{formData.slug || 'url-slug'}
                </p>
                <p className="text-xs text-slate-600 line-clamp-2">
                  {formData.metaDescription ||
                    formData.excerpt ||
                    'No description available. Add a meta description to improve your search results appearance.'}
                </p>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
function AnalyticsTab() {
  const { data: overview } = useQuery<any>({ queryKey: ['/api/admin/analytics/overview'] });
  const { data: signupsSeries = [] } = useQuery<any[]>({
    queryKey: ['/api/admin/analytics/timeseries', 'signups'],
    queryFn: async () => {
      const res = await fetch('/api/admin/analytics/timeseries?metric=signups&period=day&days=30', {
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Failed to load signups timeseries');
      return res.json();
    },
  });
  const { data: reportsSeries = [] } = useQuery<any[]>({
    queryKey: ['/api/admin/analytics/timeseries', 'reports'],
    queryFn: async () => {
      const res = await fetch('/api/admin/analytics/timeseries?metric=reports&period=day&days=30', {
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Failed to load reports timeseries');
      return res.json();
    },
  });
  const { data: funnel } = useQuery<any>({ queryKey: ['/api/admin/analytics/funnel'] });
  const { data: referrers = [] } = useQuery<any[]>({
    queryKey: ['/api/admin/analytics/referrers'],
  });
  const { data: powerUsers = [] } = useQuery<any[]>({
    queryKey: ['/api/admin/analytics/power-users'],
  });
  const { data: recentReports = [], isLoading: reportsLoading } = useQuery<any[]>({
    queryKey: ['/api/admin/analytics/recent-reports'],
    queryFn: async () => {
      const res = await fetch('/api/admin/analytics/recent-reports?limit=50', {
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Failed to load recent reports');
      return res.json();
    },
  });

  const pieData = overview
    ? Object.entries(overview.planDistribution || {}).map(([name, value]) => ({ name, value }))
    : [];
  const domainData = overview?.topDomains || [];

  return (
    <div className="space-y-6">
      <ClientErrorsCard />
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <Card>
          <CardHeader>
            <CardDescription>Total Users</CardDescription>
            <CardTitle>{overview?.totalUsers ?? '-'}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-slate-500">
            Daily change: {overview?.usersDailyChange ?? 0}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Total Reports</CardDescription>
            <CardTitle>{overview?.totalReports ?? '-'}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-slate-500">
            Daily change: {overview?.reportsDailyChange ?? 0}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Active Users Today</CardDescription>
            <CardTitle>{overview?.activeUsersToday ?? '-'}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Scan Success Rate</CardDescription>
            <CardTitle>{overview?.scanSuccessRate ?? 0}%</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Signups (30d)</CardTitle>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={signupsSeries}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" />
                <YAxis />
                <RechartsTooltip />
                <Line
                  type="monotone"
                  dataKey="value"
                  stroke="#2563eb"
                  strokeWidth={2}
                  label={{ position: 'top', fill: '#2563eb', fontSize: 12 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Reports (30d)</CardTitle>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={reportsSeries}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" />
                <YAxis />
                <RechartsTooltip />
                <Line
                  type="monotone"
                  dataKey="value"
                  stroke="#16a34a"
                  strokeWidth={2}
                  label={{ position: 'top', fill: '#16a34a', fontSize: 12 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Plan Distribution</CardTitle>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  dataKey="value"
                  nameKey="name"
                  outerRadius={100}
                  label={({ name, value }: { name: string; value: number }) => `${name}: ${value}`}
                >
                  {pieData.map((_: any, i: number) => (
                    <Cell key={i} fill={['#94a3b8', '#60a5fa', '#34d399', '#f59e0b'][i % 4]} />
                  ))}
                </Pie>
                <RechartsTooltip />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Top Domains</CardTitle>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={domainData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="domain" hide />
                <YAxis />
                <RechartsTooltip />
                <Bar
                  dataKey="count"
                  fill="#8b5cf6"
                  label={{ position: 'top', fill: '#8b5cf6', fontSize: 12 }}
                />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Conversion Funnel</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {['visitors', 'signups', 'firstScan', 'repeatScan', 'paidUsers'].map((key) => {
              const max = Math.max(1, funnel?.visitors || 1);
              const value = funnel?.[key] || 0;
              return (
                <div key={key}>
                  <div className="flex justify-between text-sm">
                    <span>{key}</span>
                    <span>{value}</span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded">
                    <div
                      className="h-2 bg-blue-500 rounded"
                      style={{ width: String((value / max) * 100) + '%' }}
                    />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Top Referrers</CardTitle>
          </CardHeader>
          <CardContent>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="text-left">Source</th>
                  <th className="text-right">Count</th>
                </tr>
              </thead>
              <tbody>
                {referrers.map((r: any, i: number) => (
                  <tr key={i} className="border-t">
                    <td className="py-2">{r.source}</td>
                    <td className="text-right">{r.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Power Users</CardTitle>
        </CardHeader>
        <CardContent>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="text-left pr-4">Email</th>
                <th className="text-left pr-4">Plan</th>
                <th className="text-left pr-4">Signup Date</th>
                <th className="text-right pr-6">Total Scans</th>
                <th className="text-left">Last Active</th>
              </tr>
            </thead>
            <tbody>
              {powerUsers.map((u: any) => (
                <tr key={u.id} className="border-t">
                  <td className="py-2 pr-4">{u.email}</td>
                  <td className="pr-4">{u.plan}</td>
                  <td className="pr-4">
                    {u.signupDate ? new Date(u.signupDate).toLocaleDateString() : '-'}
                  </td>
                  <td className="text-right pr-6">{u.totalScans}</td>
                  <td>{u.lastActive ? new Date(u.lastActive).toLocaleDateString() : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent Reports</CardTitle>
          <CardDescription>Latest analysis reports with target URLs and results</CardDescription>
        </CardHeader>
        <CardContent>
          {reportsLoading ? (
            <div className="text-center py-8 text-slate-500">Loading...</div>
          ) : recentReports.length === 0 ? (
            <div className="text-center py-8 text-slate-500">No reports yet</div>
          ) : (
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-white">
                  <tr>
                    <th className="text-left p-2 font-medium">URL</th>
                    <th className="text-left p-2 font-medium">User</th>
                    <th className="text-left p-2 font-medium">Score</th>
                    <th className="text-left p-2 font-medium">Status</th>
                    <th className="text-left p-2 font-medium">Date</th>
                    <th className="text-left p-2 font-medium">View</th>
                  </tr>
                </thead>
                <tbody>
                  {recentReports.map((r: any) => (
                    <tr key={r.id} className="border-t hover:bg-slate-50">
                      <td className="p-2 max-w-xs truncate" title={r.url}>
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-600 hover:underline"
                        >
                          {r.url.replace(/^https?:\/\//, '').slice(0, 50)}
                          {r.url.replace(/^https?:\/\//, '').length > 50 ? '...' : ''}
                        </a>
                      </td>
                      <td className="p-2 text-slate-600">
                        {r.userEmail ||
                          (r.sessionId ? `Session: ${r.sessionId.slice(0, 8)}...` : '\u2014')}
                      </td>
                      <td className="p-2 font-medium">
                        {r.overallScore != null ? `${r.overallScore}/100` : '\u2014'}
                      </td>
                      <td className="p-2">
                        <Badge
                          variant={
                            r.status === 'completed'
                              ? 'default'
                              : r.status === 'failed'
                                ? 'destructive'
                                : 'secondary'
                          }
                        >
                          {r.status}
                        </Badge>
                      </td>
                      <td className="p-2 text-slate-500">
                        {new Date(r.createdAt).toLocaleString()}
                      </td>
                      <td className="p-2">
                        <a href={`/report/${r.id}`} target="_blank" rel="noopener noreferrer">
                          <Button variant="ghost" size="sm">
                            <Eye className="w-4 h-4" />
                          </Button>
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
