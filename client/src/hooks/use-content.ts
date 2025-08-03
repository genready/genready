import { useQuery } from "@tanstack/react-query";

interface ContentConfig {
  id: string;
  pageName: string;
  sectionKey: string;
  content: string;
  contentType: string;
  updatedAt: string;
}

// Hook to get content by page and section key
export function useContent(pageName: string, sectionKey: string, fallback: string = "") {
  const { data: contentConfigs } = useQuery<ContentConfig[]>({
    queryKey: ['/api/admin/content'],
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  const content = contentConfigs?.find(
    config => config.pageName === pageName && config.sectionKey === sectionKey
  );

  return content?.content || fallback;
}

// Hook to get all content for a specific page
export function usePageContent(pageName: string) {
  const { data: contentConfigs, isLoading } = useQuery<ContentConfig[]>({
    queryKey: ['/api/admin/content'],
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  const pageContent = contentConfigs?.filter(
    config => config.pageName === pageName
  ) || [];

  // Create a map for easy access by section key
  const contentMap = pageContent.reduce((acc, config) => {
    acc[config.sectionKey] = config.content;
    return acc;
  }, {} as Record<string, string>);

  return {
    content: contentMap,
    isLoading,
    get: (sectionKey: string, fallback: string = "") => contentMap[sectionKey] || fallback
  };
}

// Hook to get content by ID
export function useContentById(id: string, fallback: string = "") {
  const { data: contentConfigs } = useQuery<ContentConfig[]>({
    queryKey: ['/api/admin/content'],
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  const content = contentConfigs?.find(config => config.id === id);
  
  return content?.content || fallback;
}