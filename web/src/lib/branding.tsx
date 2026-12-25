import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DEFAULT_SETTINGS, type AllSettings } from '@jgo/shared';
import { api } from './api';
import { t } from './i18n';

export interface PublicConfig {
  depot: { lat: number; lng: number } | null;
  company: AllSettings['company'];
  branding: AllSettings['branding'];
  scheduling: AllSettings['scheduling'];
  deliveryFees: AllSettings['deliveryFees'];
  deliveryWays: AllSettings['deliveryWays'];
  orders: { maxQuantityPerLine: number; requireVerifiedCustomer: boolean };
}

const fallback: PublicConfig = {
  depot: null,
  company: DEFAULT_SETTINGS.company,
  branding: DEFAULT_SETTINGS.branding,
  scheduling: DEFAULT_SETTINGS.scheduling,
  deliveryFees: DEFAULT_SETTINGS.deliveryFees,
  deliveryWays: DEFAULT_SETTINGS.deliveryWays,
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

/**
 * Company wordmark: the uploaded logo when configured, otherwise "Jibu" with
 * the red "Gas One" pill, echoing the company's own mark.
 */
export function Wordmark({ light = false, compact = false }: { light?: boolean; compact?: boolean }) {
  const { company, branding } = useConfig();
  if (branding.logoPath) {
    return <img src={branding.logoPath} alt={company.name} className={compact ? 'h-8 w-auto' : 'h-9 w-auto'} />;
  }
  const isJibu = /^jibu gas one$/i.test(company.name.trim());
  if (!isJibu) {
    return <span className={`text-[17px] font-extrabold tracking-tight ${light ? 'text-white' : 'text-brand'}`}>{company.name}</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5 leading-none" aria-label={company.name}>
      <span className={`text-[22px] font-extrabold tracking-[-0.03em] italic ${light ? 'text-white' : 'text-brand'}`}>{t('Jibu')}</span>
      {!compact && <span className="rounded-full bg-accent px-2 py-[3px] text-[11px] font-extrabold text-white">Gas One</span>}
    </span>
  );
}
