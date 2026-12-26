import { selfHost } from '@/lib/self-host';
import { usePublicSettings } from './use-public-settings';

export interface SignUp {
  /** False until the server of a self-hosted copy has answered. */
  known: boolean;
  /** The server did not say if sign-up is open, so do not call it closed. */
  failed: boolean;
  /** A visitor can create an account. */
  open: boolean;
  /** A self-hosted copy without an account: the next person becomes its admin. */
  first: boolean;
  /** "Sign in with Google" works. */
  google: boolean;
}

const CLOUD: SignUp = { known: true, failed: false, open: true, first: false, google: true };

/** Who can create an account. The cloud needs no request for it: everybody can. */
export function useSignUp(): SignUp {
  const own = selfHost() !== null;
  const { data, isPending } = usePublicSettings({ enabled: own });
  if (!own) return CLOUD;
  return {
    known: !isPending,
    failed: !isPending && typeof data?.signupOpen !== 'boolean',
    open: data?.signupOpen === true,
    first: data?.firstAccount === true,
    google: data?.googleSignIn === true,
  };
}
