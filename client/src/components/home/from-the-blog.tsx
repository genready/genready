import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { NEWEST_ARTICLES_KEY, NEWEST_ARTICLES_URL } from '@shared/articleList';
import { BlogCard, type ArticleCard } from '@/components/blog-card';
import { PublicSection } from '@/components/public/section';
import { TEXT_LINK } from '@/components/public/styles';

/** The three newest articles. Without articles, the part is not there. */
export function FromTheBlog() {
  const { data } = useQuery<{ articles: ArticleCard[] }>({
    queryKey: NEWEST_ARTICLES_KEY,
    queryFn: async () => {
      const response = await fetch(NEWEST_ARTICLES_URL);
      if (!response.ok) throw new Error(`articles ${response.status}`);
      return response.json();
    },
  });
  const articles = data?.articles ?? [];
  if (articles.length === 0) return null;
  return (
    <PublicSection id="blog" title="From the blog">
      <div className="mt-8 grid gap-6 md:grid-cols-3">
        {articles.map((article) => (
          <BlogCard key={article.id} article={article} />
        ))}
      </div>
      <p className="mt-8">
        <Link href="/blog" className={TEXT_LINK}>
          All articles
        </Link>
      </p>
    </PublicSection>
  );
}
