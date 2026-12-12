import type { TelegramUser } from '@shared/types';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { getTelegramUser } from '@/services/telegram';

interface AuthState {
  user: TelegramUser | null;
  sessionToken: string | null;
  lastSyncedAt: number | null;

  setSession: (user: TelegramUser, token?: string | null) => void;
  setLastSyncedAt: (ts: number) => void;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: typeof window !== 'undefined' ? getTelegramUser() : null,
      sessionToken: null,
      lastSyncedAt: null,

      setSession: (user, token = null) => set({ user, sessionToken: token }),
      setLastSyncedAt: (ts) => set({ lastSyncedAt: ts }),
      logout: () => set({ user: null, sessionToken: null, lastSyncedAt: null }),
    }),
    {
      name: 'songdrop_auth_v2',
    },
  ),
);
