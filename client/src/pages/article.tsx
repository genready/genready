import { useQuery } from "@tanstack/react-query";
import { useParams, useLocation, Link } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Calendar, User, BookOpen, HelpCircle } from "lucide-react";
import { Footer } from "@/components/footer";
import { useEffect } from "react";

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

function ArticleJsonLd({ article }: { article: Article }) {
  const schemaData = article.category === 'blog' ? {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    "headline": article.metaTitle || article.title,
    "description": article.metaDescription || article.excerpt || "",
    "image": article.featuredImage || undefined,
    "datePublished": article.publishedAt || article.createdAt,
    "dateModified": article.updatedAt,
    "author": {
      "@type": "Organization",
      "name": "Site Name"
    },
    "publisher": {
      "@type": "Organization",
      "name": "Site Name"
    },
    "mainEntityOfPage": {
      "@type": "WebPage",
      "@id": window.location.href
    }
  } : {
    "@context": "https://schema.org",
    "@type": "Article",
    "headline": article.metaTitle || article.title,
    "description": article.metaDescription || article.excerpt || "",
    "datePublished": article.publishedAt || article.createdAt,
    "dateModified": article.updatedAt,
    "author": {
      "@type": "Organization",
      "name": "Site Name"
    },
    "mainEntityOfPage": {
      "@type": "WebPage",
      "@id": window.location.href
    }
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schemaData) }}
    />
  );
}

function ArticleMeta({ article }: { article: Article }) {
  useEffect(() => {
    const metaTitle = article.metaTitle || article.title;
    const metaDescription = article.metaDescription || article.excerpt || "";
    
    document.title = metaTitle;
    
    const updateOrCreateMeta = (name: string, content: string, isProperty = false) => {
      const attr = isProperty ? 'property' : 'name';
      let meta = document.querySelector(`meta[${attr}="${name}"]`) as HTMLMetaElement;
      if (!meta) {
        meta = document.createElement('meta');
        meta.setAttribute(attr, name);
        document.head.appendChild(meta);
      }
      meta.content = content;
    };

    updateOrCreateMeta('description', metaDescription);
    updateOrCreateMeta('og:title', metaTitle, true);
    updateOrCreateMeta('og:description', metaDescription, true);
    updateOrCreateMeta('og:type', article.category === 'blog' ? 'article' : 'website', true);
    updateOrCreateMeta('og:url', window.location.href, true);
    
    if (article.featuredImage) {
      updateOrCreateMeta('og:image', article.featuredImage, true);
    }

    updateOrCreateMeta('twitter:card', 'summary_large_image');
    updateOrCreateMeta('twitter:title', metaTitle);
    updateOrCreateMeta('twitter:description', metaDescription);
    
    if (article.featuredImage) {
      updateOrCreateMeta('twitter:image', article.featuredImage);
    }

    return () => {
      document.title = 'Site Name';
    };
  }, [article]);

  return null;
}

export default function ArticlePage() {
  const params = useParams();
  const [location] = useLocation();
  
  const slug = params.slug;
  const category = location.startsWith('/blog') ? 'blog' : 'help';

  const { data: article, isLoading, error } = useQuery<Article>({
    queryKey: ['/api/articles', category, slug],
    queryFn: async () => {
      const response = await fetch(`/api/articles/${category}/${slug}`);
      if (!response.ok) {
        if (response.status === 404) {
          throw new Error('Article not found');
        }
        throw new Error('Failed to fetch article');
      }
      return response.json();
    },
    enabled: !!slug
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center">
        <div className="text-slate-600 dark:text-slate-400">Loading article...</div>
      </div>
    );
  }

  if (error || !article) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
        <header className="bg-white dark:bg-slate-800 shadow-sm border-b border-slate-200 dark:border-slate-700">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex items-center h-16">
              <Link href={category === 'blog' ? '/blog' : '/help'}>
                <Button variant="ghost" size="sm">
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Back
                </Button>
              </Link>
            </div>
          </div>
        </header>

        <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <Card>
            <CardContent className="text-center py-12">
              <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 mb-2">
                Article Not Found
              </h1>
              <p className="text-slate-600 dark:text-slate-400 mb-4">
                The article you're looking for doesn't exist or has been removed.
              </p>
              <Link href={category === 'blog' ? '/blog' : '/help'}>
                <Button>
                  Back to {category === 'blog' ? 'Blog' : 'Help Center'}
                </Button>
              </Link>
            </CardContent>
          </Card>
        </main>

        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <ArticleMeta article={article} />
      <ArticleJsonLd article={article} />
      
      <header className="bg-white dark:bg-slate-800 shadow-sm border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center h-16">
            <Link href={category === 'blog' ? '/blog' : '/help'}>
              <Button variant="ghost" size="sm">
                <ArrowLeft className="w-4 h-4 mr-2" />
                Back to {category === 'blog' ? 'Blog' : 'Help'}
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <article className="bg-white dark:bg-slate-800 rounded-xl shadow-sm overflow-hidden">
          {article.featuredImage && (
            <div className="aspect-video overflow-hidden">
              <img 
                src={article.featuredImage} 
                alt={article.title}
                className="w-full h-full object-cover"
              />
            </div>
          )}
          
          <div className="p-8">
            <div className="flex items-center gap-4 text-sm text-slate-500 dark:text-slate-400 mb-4">
              {category === 'blog' ? (
                <BookOpen className="w-4 h-4" />
              ) : (
                <HelpCircle className="w-4 h-4" />
              )}
              <span className="capitalize">{category}</span>
              <span>•</span>
              <div className="flex items-center gap-1">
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
            </div>

            <h1 className="text-3xl md:text-4xl font-bold text-slate-900 dark:text-slate-100 mb-6">
              {article.title}
            </h1>

            {article.excerpt && (
              <p className="text-lg text-slate-600 dark:text-slate-400 mb-8 pb-8 border-b border-slate-200 dark:border-slate-700">
                {article.excerpt}
              </p>
            )}

            <div 
              className="prose prose-slate dark:prose-invert max-w-none prose-headings:font-semibold prose-a:text-primary prose-img:rounded-lg"
              dangerouslySetInnerHTML={{ __html: article.content }}
            />
          </div>
        </article>
      </main>

      <Footer />
    </div>
  );
}
