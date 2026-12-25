import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Permission, RoleCode } from '@jgo/shared';
import { api } from './api';
import { getLang, type Lang } from './i18n';

export interface Me {
  id: number;
  email: string;
  fullName: string;
  phone: string | null;
  roleCode: RoleCode;
  roleName: string;
  isStaff: boolean;
  mustChangePassword: boolean;
  emailVerified: boolean;
  language?: Lang;
  permissions: Permission[];
  customerId: number | null;
  driverId: number | null;
  customer: { id: number; displayName: string; customerType: string; verificationStatus: string } | null;
}

interface AuthState {
  user: Me | null;
  loading: boolean;
  can: (p: Permission) => boolean;
  refresh: () => Promise<unknown>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

/** Set for a moment after "Sign out" so guarded pages send people to the home page, not back to a sign-in prompt. */
let signedOutAt = 0;
export const justSignedOut = () => Date.now() - signedOutAt < 3000;

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['me'], queryFn: () => api.get<{ user: Me | null }>('/auth/me'), staleTime: 60_000 });
  const user = q.data?.user ?? null;

  // The language chosen on this device is the one the person uses now:
  // keep their account in step so their messages arrive in it.
  useEffect(() => {
    if (user && user.language && user.language !== getLang()) {
      api.put('/auth/language', { language: getLang() }).catch(() => undefined);
    }
  }, [user?.id, user?.language]);

  // If a later request reports the session expired, drop cached data.
  useEffect(() => {
    const onExpired = () => {
      qc.setQueryData(['me'], { user: null });
    };
    window.addEventListener('jgo:session-expired', onExpired);
    return () => window.removeEventListener('jgo:session-expired', onExpired);
  }, [qc]);

  const value: AuthState = {
    user,
    loading: q.isLoading,
    can: (p) => !!user?.permissions.includes(p),
    refresh: () => q.refetch(),
    logout: async () => {
      await api.post('/auth/logout').catch(() => undefined);
      // Stop in-flight requests, mark the user signed out (guarded pages unmount
      // and redirect), and only then drop cached data. Clearing everything first
      // made the still-visible page refetch with the ended session and show an error.
      await qc.cancelQueries();
      signedOutAt = Date.now();
      qc.setQueryData(['me'], { user: null });
      setTimeout(() => qc.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' }), 0);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}

/** Where a user lands after signing in. */
export function homeFor(user: Me | null): string {
  if (!user) return '/login';
  if (user.roleCode === 'CUSTOMER') return '/app';
  return '/admin';
}
