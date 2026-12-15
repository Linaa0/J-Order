import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './styles.css';
import { ApiError } from './lib/api';
import { AuthProvider } from './lib/auth';
import { BrandingProvider } from './lib/branding';
import { ToastProvider } from './components/ui';
import { App } from './App';
import { I18nProvider } from './i18n';
import { LanguageGate, LanguageSync } from './components/Language';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, err) => !(err instanceof ApiError && [400, 401, 403, 404].includes(err.status)) && count < 2,
      refetchOnWindowFocus: false,
      staleTime: 15_000,
    },
  },
});

// Offline app shell + "Add to home screen" (production builds only).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <I18nProvider>
          <ToastProvider>
            <BrandingProvider>
              <LanguageGate>
                <AuthProvider>
                  <LanguageSync />
                  <App />
                </AuthProvider>
              </LanguageGate>
            </BrandingProvider>
          </ToastProvider>
        </I18nProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
