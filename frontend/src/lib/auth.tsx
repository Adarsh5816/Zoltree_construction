import React, { createContext, useContext } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { OrgRole } from '@zoltree/shared';
import { api } from './api';

export interface AuthContextData {
  userId: string;
  email: string;
  fullName: string;
  organizationId: string | null;
  orgRole: OrgRole | null;
  isPlatformAdmin: boolean;
  assignedProjectIds: string[] | 'ALL';
  timezone: string;
  currency: string;
  minorUnitExponent: number;
}

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  logoStorageKey?: string | null;
  currency: string;
  minorUnitExponent: number;
  timezone: string;
  gstin?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  invoicePrefix?: string;
  defaultGstBps?: number;
  defaultServiceChargeBps?: number;
  bankName?: string | null;
  bankAccountMasked?: string | null;
  bankIfsc?: string | null;
  invoiceTerms?: string | null;
  revenueRecognitionMethod?: string;
  budgetAlertThresholdPct?: number;
}

interface MeResponse {
  context: AuthContextData;
  organization: OrganizationSummary | null;
  telegramLinks: Array<{ id: string; telegramUsername: string | null; firstName: string | null; linkedAt: string }>;
}

interface AuthState {
  loading: boolean;
  me: MeResponse | null;
  refreshMe: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthCtx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const { data, isLoading, refetch } = useQuery<MeResponse | null>({
    queryKey: ['auth', 'me'],
    queryFn: async () => {
      try {
        return await api.get<MeResponse>('/auth/me');
      } catch {
        return null;
      }
    },
    retry: false,
  });

  const refreshMe = async () => {
    await refetch();
  };

  const logout = async () => {
    await api.post('/auth/logout');
    qc.setQueryData(['auth', 'me'], null);
    qc.clear();
  };

  return (
    <AuthCtx.Provider value={{ loading: isLoading, me: data ?? null, refreshMe, logout }}>
      {children}
    </AuthCtx.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
