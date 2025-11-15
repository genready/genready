interface TurnstileVerificationResponse {
  success: boolean;
  'error-codes'?: string[];
  challenge_ts?: string;
  hostname?: string;
}

export async function verifyTurnstileToken(token: string): Promise<boolean> {
  const secretKey = process.env.TURNSTILE_SECRET_KEY;
  
  // Validate token format - reject empty strings, placeholders, or invalid formats
  if (!token || typeof token !== 'string' || token.trim().length === 0) {
    console.error('Invalid Turnstile token: empty or invalid format');
    return false;
  }
  
  // Reject common placeholder values that should never be accepted
  const invalidPlaceholders = ['bypass', 'dev-bypass', 'test', 'placeholder', 'undefined', 'null'];
  if (invalidPlaceholders.includes(token.toLowerCase())) {
    console.error('Invalid Turnstile token: placeholder value detected');
    return false;
  }
  
  if (!secretKey) {
    // In development mode, bypass Turnstile verification
    if (process.env.NODE_ENV === 'development') {
      console.warn('⚠️  TURNSTILE_SECRET_KEY not configured - bypassing verification in development mode');
      return true;
    }
    console.error('TURNSTILE_SECRET_KEY not configured');
    return false;
  }

  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        secret: secretKey,
        response: token,
      }),
    });

    const data: TurnstileVerificationResponse = await response.json();
    
    if (!data.success) {
      console.error('Turnstile verification failed:', data['error-codes']);
      return false;
    }

    return true;
  } catch (error) {
    console.error('Error verifying Turnstile token:', error);
    return false;
  }
}
