import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Link } from "wouter";
import { ArrowLeft, Calendar, BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Footer } from "@/components/footer";

interface Article {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  category: 'blog' | 'help';
  status: 'draft' | 'published';
  featuredImage: string | null;
  publishedAt: string | null;
  createdAt: string;
}

interface ArticlesResponse {
  articles: Article[];
  total: number;
}

export default function BlogList() {
  const { data, isLoading } = useQuery<ArticlesResponse>({
    queryKey: ['/api/articles', 'blog'],
    queryFn: async () => {
      const response = await fetch('/api/articles?category=blog');
      if (!response.ok) throw new Error('Failed to fetch articles');
      return response.json();
    }
  });

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <header className="bg-white dark:bg-slate-800 shadow-sm border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center h-16">
            <Link href="/">
              <Button variant="ghost" size="sm">
                <ArrowLeft className="w-4 h-4 mr-2" />
                Home
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="text-center mb-12">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-blue-100 dark:bg-blue-900 rounded-full mb-4">
            <BookOpen className="w-8 h-8 text-blue-600 dark:text-blue-400" />
          </div>
          <h1 className="text-4xl font-bold text-slate-900 dark:text-slate-100 mb-4">
            Blog
          </h1>
          <p className="text-lg text-slate-600 dark:text-slate-400 max-w-2xl mx-auto">
            Stay updated with the latest news, tips, and insights
          </p>
        </div>

        {isLoading ? (
          <div className="text-center py-12 text-slate-600 dark:text-slate-400">
            Loading articles...
          </div>
        ) : !data?.articles.length ? (
          <Card>
            <CardContent className="text-center py-12">
              <BookOpen className="w-12 h-12 text-slate-400 mx-auto mb-4" />
              <h3 className="text-lg font-medium text-slate-900 dark:text-slate-100 mb-2">
                No blog posts yet
              </h3>
              <p className="text-slate-600 dark:text-slate-400">
                Check back soon for new content
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-6">
            {data.articles.map((article) => (
              <Link key={article.id} href={`/blog/${article.slug}`}>
                <Card className="hover:shadow-lg transition-shadow cursor-pointer">
                  {article.featuredImage && (
                    <div className="aspect-video overflow-hidden rounded-t-lg">
                      <img 
                        src={article.featuredImage} 
                        alt={article.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <CardHeader>
                    <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 mb-2">
                      <Calendar className="w-4 h-4" />
                      {article.publishedAt 
                        ? new Date(article.publishedAt).toLocaleDateString('en-US', { 
                            year: 'numeric', 
                            month: 'long', 
                            day: 'numeric' 
                          })
                        : new Date(article.createdAt).toLocaleDateString('en-US', { 
                            year: 'numeric', 
                            month: 'long', 
                            day: 'numeric' 
                          })
                      }
                    </div>
                    <CardTitle className="text-xl hover:text-primary transition-colors">
                      {article.title}
                    </CardTitle>
                    {article.excerpt && (
                      <CardDescription className="text-base">
                        {article.excerpt}
                      </CardDescription>
                    )}
                  </CardHeader>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
}
