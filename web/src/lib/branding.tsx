import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DEFAULT_SETTINGS, type AllSettings } from '@jgo/shared';
import { api } from './api';

export interface PublicConfig {
  depot: { lat: number; lng: number } | null;
  company: AllSettings['company'];
  branding: AllSettings['branding'];
  scheduling: AllSettings['scheduling'];
  deliveryFees: AllSettings['deliveryFees'];
  orders: { maxQuantityPerLine: number; requireVerifiedCustomer: boolean };
}

const fallback: PublicConfig = {
  depot: null,
  company: DEFAULT_SETTINGS.company,
  branding: DEFAULT_SETTINGS.branding,
  scheduling: DEFAULT_SETTINGS.scheduling,
  deliveryFees: DEFAULT_SETTINGS.deliveryFees,
  orders: { maxQuantityPerLine: DEFAULT_SETTINGS.orders.maxQuantityPerLine, requireVerifiedCustomer: false },
};

const Ctx = createContext<PublicConfig>(fallback);

function darken(hex: string, amount = 0.25) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * (1 - amount));
  const g = Math.round(((n >> 8) & 255) * (1 - amount));
  const b = Math.round((n & 255) * (1 - amount));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/** Loads public company configuration and applies the configured brand colours. */
export function BrandingProvider({ children }: { children: ReactNode }) {
  const q = useQuery({ queryKey: ['public-config'], queryFn: () => api.get<PublicConfig>('/public/config'), staleTime: 5 * 60_000 });
  const cfg = q.data ?? fallback;
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--brand', cfg.branding.primaryColor);
    root.style.setProperty('--brand-ink', darken(cfg.branding.primaryColor));
    root.style.setProperty('--accent', cfg.branding.accentColor);
    document.title = cfg.company.name;
  }, [cfg.branding.primaryColor, cfg.branding.accentColor, cfg.company.name]);
  return <Ctx.Provider value={cfg}>{children}</Ctx.Provider>;
}

export const useConfig = () => useContext(Ctx);

/** Company wordmark: the uploaded logo when configured, otherwise the company name in text. */
export function Wordmark({ light = false, compact = false }: { light?: boolean; compact?: boolean }) {
  const { company, branding } = useConfig();
  if (branding.logoPath) {
    return <img src={branding.logoPath} alt={company.name} className={compact ? 'h-7 w-auto' : 'h-8 w-auto'} />;
  }
  return (
    <span className={`flex items-center gap-2 font-semibold tracking-tight ${light ? 'text-white' : 'text-ink-900'}`}>
      <span className="grid size-7 place-items-center rounded-lg bg-accent text-white">
        <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
          <path d="M12 2c2.4 3.2 5 5.8 5 9.2a5 5 0 0 1-10 0c0-1.7.8-3.3 2-4.5.5 1.2 1.3 2 2.2 2.1C11 6.4 11.4 4.2 12 2z" />
        </svg>
      </span>
      {!compact && <span className="text-[15px]">{company.name}</span>}
    </span>
  );
}
