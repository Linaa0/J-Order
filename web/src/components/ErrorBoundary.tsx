import { Component, type ErrorInfo, type ReactNode } from 'react';
import { t } from '../lib/i18n';

interface State {
  error: Error | null;
}

/** Shows a recoverable message instead of a blank page if a screen crashes. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Screen crashed', error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    // Navigating to another page clears the error.
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid min-h-[60vh] place-items-center px-4">
        <div className="max-w-md text-center">
          <p className="text-base font-semibold text-ink-900">{t('Something went wrong on this screen')}</p>
          <p className="mt-1 text-sm text-ink-500">{t('The problem has been logged. Reload the page, or go back to the home screen.')}</p>
          <div className="mt-4 flex justify-center gap-2">
            <button className="focus-ring rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white" onClick={() => window.location.reload()}>{t('Reload')}</button>
            <a href="/" className="focus-ring rounded-lg border border-ink-200 px-4 py-2 text-sm font-medium text-ink-700">{t('Home')}</a>
          </div>
        </div>
      </div>
    );
  }
}
