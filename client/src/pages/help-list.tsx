import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Link } from "wouter";
import { ArrowLeft, HelpCircle, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Footer } from "@/components/footer";

interface Article {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  category: 'blog' | 'help';
  status: 'draft' | 'published';
  publishedAt: string | null;
  createdAt: string;
}

interface ArticlesResponse {
  articles: Article[];
  total: number;
}

export default function HelpList() {
  const { data, isLoading } = useQuery<ArticlesResponse>({
    queryKey: ['/api/articles', 'help'],
    queryFn: async () => {
      const response = await fetch('/api/articles?category=help');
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
          <div className="inline-flex items-center justify-center w-16 h-16 bg-green-100 dark:bg-green-900 rounded-full mb-4">
            <HelpCircle className="w-8 h-8 text-green-600 dark:text-green-400" />
          </div>
          <h1 className="text-4xl font-bold text-slate-900 dark:text-slate-100 mb-4">
            Help Center
          </h1>
          <p className="text-lg text-slate-600 dark:text-slate-400 max-w-2xl mx-auto">
            Find answers to common questions and learn how to use our platform
          </p>
        </div>

        {isLoading ? (
          <div className="text-center py-12 text-slate-600 dark:text-slate-400">
            Loading articles...
          </div>
        ) : !data?.articles.length ? (
          <Card>
            <CardContent className="text-center py-12">
              <HelpCircle className="w-12 h-12 text-slate-400 mx-auto mb-4" />
              <h3 className="text-lg font-medium text-slate-900 dark:text-slate-100 mb-2">
                No help articles yet
              </h3>
              <p className="text-slate-600 dark:text-slate-400">
                Check back soon for helpful guides
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3">
            {data.articles.map((article) => (
              <Link key={article.id} href={`/help/${article.slug}`}>
                <Card className="hover:shadow-md transition-shadow cursor-pointer hover:border-primary/50">
                  <CardContent className="p-4 flex items-center justify-between">
                    <div className="flex-1">
                      <h3 className="font-medium text-slate-900 dark:text-slate-100 mb-1">
                        {article.title}
                      </h3>
                      {article.excerpt && (
                        <p className="text-sm text-slate-600 dark:text-slate-400 line-clamp-1">
                          {article.excerpt}
                        </p>
                      )}
                    </div>
                    <ChevronRight className="w-5 h-5 text-slate-400 ml-4" />
                  </CardContent>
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
