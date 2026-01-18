import { useState, useEffect, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AuthGuard } from "@/components/auth-guard";
import { useAuth, useLogout } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FileText, Plus, Trash2, Edit, Eye, ArrowLeft, LogOut, Save, RefreshCw, Globe, BookOpen, HelpCircle, Search } from "lucide-react";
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

export default function CmsPage() {
  return (
    <AuthGuard requireCmsAccess>
      <CmsContent />
    </AuthGuard>
  );
}

function CmsContent() {
  const { user } = useAuth();
  const logout = useLogout();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [selectedArticle, setSelectedArticle] = useState<Article | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [formData, setFormData] = useState({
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

  const { data: articlesData, isLoading } = useQuery<ArticlesResponse>({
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
    article.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
    article.slug.toLowerCase().includes(searchQuery.toLowerCase())
  ) || [];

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
      setFormData(prev => ({ ...prev, slug: data.slug }));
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
    mutationFn: async (data: typeof formData) => {
      return apiRequest('/api/cms/articles', 'POST', data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/cms/articles'] });
      toast({
        title: "Success",
        description: "Article created successfully"
      });
      resetForm();
      setIsCreating(false);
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
    mutationFn: async ({ id, data }: { id: string; data: Partial<typeof formData> }) => {
      return apiRequest(`/api/cms/articles/${id}`, 'PATCH', data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/cms/articles'] });
      toast({
        title: "Success",
        description: "Article updated successfully"
      });
      setIsEditing(false);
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

  const resetForm = () => {
    setFormData({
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
    setFormData({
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
    setIsEditing(true);
  };

  const handleTitleChange = (title: string) => {
    setFormData(prev => ({ ...prev, title }));
    if (isCreating && !formData.slug) {
      generateSlugMutation.mutate(title);
    }
  };

  const handleGenerateSlug = () => {
    if (formData.title) {
      generateSlugMutation.mutate(formData.title);
    }
  };

  const handleSubmit = () => {
    if (!formData.title || !formData.slug || !formData.content) {
      toast({
        title: "Validation Error",
        description: "Title, slug, and content are required",
        variant: "destructive"
      });
      return;
    }

    if (isCreating) {
      createArticleMutation.mutate(formData);
    } else if (selectedArticle) {
      updateArticleMutation.mutate({ id: selectedArticle.id, data: formData });
    }
  };

  const getArticleUrl = (article: Article) => {
    return `/${article.category}/${article.slug}`;
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <header className="bg-white dark:bg-slate-800 shadow-sm border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center gap-4">
              <Link href="/">
                <Button variant="ghost" size="sm">
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Back
                </Button>
              </Link>
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-primary" />
                <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Content Management</h1>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <span className="text-sm text-slate-600 dark:text-slate-400">
                {user?.name || user?.email}
              </span>
              <Badge variant="outline" className="capitalize">
                {user?.role}
              </Badge>
              <Button 
                variant="ghost" 
                size="sm" 
                onClick={() => logout.mutate()}
                disabled={logout.isPending}
              >
                <LogOut className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {(isEditing || isCreating) ? (
          <ArticleEditor
            formData={formData}
            setFormData={setFormData}
            onTitleChange={handleTitleChange}
            onGenerateSlug={handleGenerateSlug}
            onSubmit={handleSubmit}
            onCancel={() => {
              setIsEditing(false);
              setIsCreating(false);
              setSelectedArticle(null);
              resetForm();
            }}
            isLoading={createArticleMutation.isPending || updateArticleMutation.isPending}
            isGeneratingSlug={generateSlugMutation.isPending}
            isNew={isCreating}
          />
        ) : (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
              <div>
                <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Articles</h2>
                <p className="text-slate-600 dark:text-slate-400">
                  Manage your blog posts and help articles
                </p>
              </div>
              <Button onClick={() => { resetForm(); setIsCreating(true); }}>
                <Plus className="w-4 h-4 mr-2" />
                New Article
              </Button>
            </div>

            <div className="flex flex-col sm:flex-row gap-4">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <Input
                  placeholder="Search articles..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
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

            {isLoading ? (
              <div className="text-center py-12 text-slate-600 dark:text-slate-400">
                Loading articles...
              </div>
            ) : filteredArticles.length === 0 ? (
              <Card>
                <CardContent className="text-center py-12">
                  <FileText className="w-12 h-12 text-slate-400 mx-auto mb-4" />
                  <h3 className="text-lg font-medium text-slate-900 dark:text-slate-100 mb-2">
                    No articles found
                  </h3>
                  <p className="text-slate-600 dark:text-slate-400 mb-4">
                    {searchQuery ? "Try a different search term" : "Get started by creating your first article"}
                  </p>
                  {!searchQuery && (
                    <Button onClick={() => { resetForm(); setIsCreating(true); }}>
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
                          <h3 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {article.title}
                          </h3>
                          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                            /{article.category}/{article.slug}
                          </p>
                          {article.excerpt && (
                            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 line-clamp-2">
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
      </main>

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
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            {isNew ? "Create New Article" : "Edit Article"}
          </h2>
          <p className="text-slate-600 dark:text-slate-400">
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

              <div className="bg-slate-100 dark:bg-slate-800 rounded-lg p-4">
                <p className="text-sm font-medium text-blue-600 dark:text-blue-400 mb-1">
                  {formData.metaTitle || formData.title || "Article Title"}
                </p>
                <p className="text-xs text-green-700 dark:text-green-400 mb-1">
                  yoursite.com/{formData.category}/{formData.slug || "url-slug"}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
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
