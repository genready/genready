import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { STALE_BUNDLE_RELOAD_GUARD_KEY, isStaleBundleError } from '@/lib/stale-bundle';
import { isLeavingPage, LEAVING_MS } from '@/lib/leaving-page';
import { reportClientError } from '@/lib/client-errors';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  /** The browser leaves this page, so a script that did not load means nothing. */
  leaving: boolean;
}

/**
 * Root error boundary. Without one, any render-time throw (or a stale-bundle
 * chunk-load failure) unmounts the entire React tree and leaves a blank,
 * unrecoverable page - the user cannot even navigate away or log out.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, error: null, leaving: false };

  private timer?: ReturnType<typeof setTimeout>;

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error, leaving: isStaleBundleError(error) && isLeavingPage() };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (this.state.leaving) {
      // A reload now would cancel the way to the next page. After this time the
      // page stays, so the error is a real one.
      this.timer = setTimeout(() => {
        this.setState({ leaving: false });
        this.handleError(error, info);
      }, LEAVING_MS);
      return;
    }
    this.handleError(error, info);
  }

  componentWillUnmount(): void {
    clearTimeout(this.timer);
  }

  private handleError(error: Error, info: ErrorInfo): void {
    // Stale-bundle errors are self-healing: reload once to fetch the new build.
    // Guard with sessionStorage so a genuinely broken deploy can't reload-loop.
    if (isStaleBundleError(error) && !sessionStorage.getItem(STALE_BUNDLE_RELOAD_GUARD_KEY)) {
      sessionStorage.setItem(STALE_BUNDLE_RELOAD_GUARD_KEY, '1');
      window.location.reload();
      return;
    }
    console.error('Unhandled render error:', error, info.componentStack);
    reportClientError('render', error);
  }

  private handleReload = (): void => {
    // A manual reload is a deliberate fresh start; clear the auto-reload guard.
    sessionStorage.removeItem(STALE_BUNDLE_RELOAD_GUARD_KEY);
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    // The same as while the page loads.
    if (this.state.leaving) return <div />;

    const stale = isStaleBundleError(this.state.error);

    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-4 text-center">
        <div className="max-w-md">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100">
            <AlertTriangle className="h-6 w-6 text-amber-600" />
          </div>
          <h1 className="text-xl font-semibold text-slate-900">
            {stale ? 'A new version is available' : 'Something went wrong'}
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            {stale
              ? 'Reload to get the latest version of GenReady.'
              : 'This page hit an unexpected error. Reloading usually fixes it.'}
          </p>
          <button
            onClick={this.handleReload}
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800"
            data-testid="error-boundary-reload"
          >
            <RefreshCw className="h-4 w-4" />
            Reload
          </button>
          <p className="mt-4 text-xs text-slate-400">
            Still stuck? Try a hard refresh (Ctrl/Cmd + Shift + R) or{' '}
            <a href="/" className="underline hover:text-slate-600">
              go to the homepage
            </a>
            .
          </p>
        </div>
      </div>
    );
  }
}
