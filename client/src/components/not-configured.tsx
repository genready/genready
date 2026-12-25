import { KEYS_GUIDE_URL } from '@shared/selfHost';

/** In a self-hosted copy: a feature that needs a key which the server does not have. */
export function NotConfigured() {
  return (
    <>
      Not configured.{' '}
      <a
        href={KEYS_GUIDE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-blue-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        See which key it needs
      </a>
    </>
  );
}
