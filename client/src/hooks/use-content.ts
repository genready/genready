import { useQuery } from "@tanstack/react-query";

interface ContentConfig {
  id: string;
  pageName: string;
  sectionKey: string;
  content: string;
  contentType: 'text' | 'html';
  createdAt: string;
  updatedAt: string;
}

export function useContent(pageName?: string, sectionKey?: string) {
  const { data: contentConfigs = [], isLoading } = useQuery<ContentConfig[]>({
    queryKey: ['/api/admin/content', pageName ? `?page=${pageName}` : ''],
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  // Helper to get specific content by key
  const getContent = (key: string, fallback = '') => {
    const config = contentConfigs.find(c => 
      c.sectionKey === key && (!pageName || c.pageName === pageName)
    );
    return config?.content || fallback;
  };

  // Helper to get content with HTML support
  const getHtmlContent = (key: string, fallback = '') => {
    const config = contentConfigs.find(c => 
      c.sectionKey === key && (!pageName || c.pageName === pageName)
    );
    
    if (!config) return fallback;
    
    return {
      content: config.content,
      isHtml: config.contentType === 'html'
    };
  };

  return {
    contentConfigs,
    isLoading,
    getContent,
    getHtmlContent
  };
}
