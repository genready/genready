import { Router } from 'express';

const router = Router();

// Simple endpoint to get robots.txt URL for any domain
router.get('/robots-url', (req, res) => {
  const { url } = req.query;
  
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ 
      error: 'URL parameter is required',
      example: '/api/robots-url?url=https://example.com'
    });
  }

  try {
    const urlObj = new URL(url);
    const robotsUrl = `${urlObj.protocol}//${urlObj.host}/robots.txt`;
    
    res.json({
      domain: `${urlObj.protocol}//${urlObj.host}`,
      robotsUrl: robotsUrl,
      message: 'Direct link to robots.txt file'
    });
  } catch (error) {
    res.status(400).json({ 
      error: 'Invalid URL format',
      provided: url
    });
  }
});

export default router;