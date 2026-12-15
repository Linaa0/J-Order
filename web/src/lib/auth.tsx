import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Permission, RoleCode } from '@jgo/shared';
import { api } from './api';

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
  /** False for phone-only accounts (they have a placeholder address). */
  hasEmail: boolean;
  language: string;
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

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['me'], queryFn: () => api.get<{ user: Me | null }>('/auth/me'), staleTime: 60_000 });
  const user = q.data?.user ?? null;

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
      qc.clear();
      qc.setQueryData(['me'], { user: null });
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
  if (user.roleCode === 'DRIVER') return '/driver';
  if (user.roleCode === 'DISPATCHER') return '/admin/dispatch';
  return '/admin';
}
