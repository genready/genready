// Augment Express.User so that req.user matches the app's User type
// This resolves type incompatibilities between ApiKeyAuthenticatedRequest and Express Request

declare namespace Express {
  interface User {
    id: string;
    name: string;
    username: string | null;
    password: string | null;
    googleId: string | null;
    email: string;
    avatar: string | null;
    role: string;
    plan: string;
    brandName: string | null;
    brandLogo: string | null;
    brandColor: string | null;
    monthlyScanLimit: number | null;
    trialApiCredits: number;
    lastShareRewardAt: Date | null;
    createdVia: string | null;
    claimedAt: Date | null;
    marketingConsentAt: Date | null;
    marketingConsentText: string | null;
    regressionEmails: boolean;
    sitePick: string[] | null;
    trialEndsAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }

  interface Request {
    /** Who the data of the request belongs to. Set by every authentication middleware. */
    account?: import('../ee/account').Account;
  }
}
