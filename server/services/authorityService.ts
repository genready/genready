import { fetchWithTimeout } from '../utils/fetchWithTimeout';

export interface AuthorityScores {
  domain_authority: number | null;
  page_authority: number | null;
  spam_score: number | null;
  error?: string;
}

export async function fetchAuthorityScores(url: string): Promise<AuthorityScores> {
  const apiKey = process.env.SEO_REVIEW_TOOLS_API_KEY;
  
  if (!apiKey) {
    console.warn('SEO Review Tools API key not configured. Using mock data.');
    return getMockAuthorityScores();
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

// Mock data for development/testing when API key is not available
function getMockAuthorityScores(): AuthorityScores {
  // Generate realistic mock scores
  const mockDA = Math.floor(Math.random() * 40) + 20; // 20-60 range
  const mockPA = Math.floor(Math.random() * 35) + 15; // 15-50 range
  const mockSpam = Math.floor(Math.random() * 10); // 0-10 range
  
  return {
    domain_authority: mockDA,
    page_authority: mockPA,
    spam_score: mockSpam,
  };
}

// Alternative API providers for fallback
export async function fetchAuthorityScoresWithFallback(url: string): Promise<AuthorityScores> {
  // Try primary API first
  const primaryResult = await fetchAuthorityScores(url);
  
  // If primary API succeeded, return the result
  if (!primaryResult.error) {
    return primaryResult;
  }
  
  // If API key is not configured, use mock data
  if (!process.env.SEO_REVIEW_TOOLS_API_KEY) {
    console.log('Using mock authority scores for development');
    return getMockAuthorityScores();
  }
  
  // Return the error result if API failed
  return primaryResult;
}