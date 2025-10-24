import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { storage } from '../storage';

export interface AuthorityScores {
  domain_authority: number | null;
  page_authority: number | null;
  spam_score: number | null;
  error?: string;
}

export async function fetchAuthorityScores(url: string): Promise<AuthorityScores> {
  // Check if authority scores are enabled in admin settings
  const setting = await storage.getAppSetting('authority_scores_enabled');
  const isEnabled = setting?.value === 'true';
  
  if (!isEnabled) {
    return {
      domain_authority: null,
      page_authority: null,
      spam_score: null,
    };
  }

  const apiKey = process.env.SEO_REVIEW_TOOLS_API_KEY;
  
  if (!apiKey) {
    console.warn('SEO Review Tools API key not configured.');
    return {
      domain_authority: null,
      page_authority: null,
      spam_score: null,
    };
  }

  try {
    // Clean the URL for API request
    const cleanUrl = encodeURIComponent(url);
    const endpoint = `https://api.seoreviewtools.com/authority-score/?url=${cleanUrl}&metrics=pa|da|spam&key=${apiKey}`;
    
    const response = await fetchWithTimeout(endpoint, {
      method: 'GET',
      headers: {
        'Accept': 'application/json',
      },
    }, 10000);

    if (!response.ok) {
      if (response.status === 401) {
        throw new Error('Invalid API key');
      }
      if (response.status === 429) {
        throw new Error('API rate limit exceeded');
      }
      throw new Error(`API request failed with status ${response.status}`);
    }

    const data = await response.json();
    
    // Extract scores from the response
    return {
      domain_authority: data.domain_authority || null,
      page_authority: data.page_authority || null,
      spam_score: data.spam_score || null,
    };
  } catch (error) {
    console.error('Error fetching authority scores:', error);
    
    // Return partial data with error message
    return {
      domain_authority: null,
      page_authority: null,
      spam_score: null,
      error: error instanceof Error ? error.message : 'Failed to fetch authority scores',
    };
  }
}

// Wrapper function - simply returns the authority scores
export async function fetchAuthorityScoresWithFallback(url: string): Promise<AuthorityScores> {
  return await fetchAuthorityScores(url);
}