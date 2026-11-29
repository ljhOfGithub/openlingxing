import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { api, injectQuery, onUnauthorized } from '../api/client.ts';
import { hasAnyPermission, permissionMatches } from '@shared/permissions';
import { isPagesDemo } from '../demo/client.ts';

export interface Me {
  id: number;
  username: string;
  name: string;
  email: string;
  title: string | null;
  dept_id: number | null;
  role_id: number;
  role_code: string;
  role_name: string;
  permissions: string[];
  data_scope: Record<string, unknown>;
  is_admin: boolean;
  unread: number;
}

interface AuthState {
  user: Me | null;
  loaded: boolean;
  fetchMe: () => Promise<Me | null>;
  login: (username: string, password: string) => Promise<Me>;
  logout: () => Promise<void>;
  hasPerm: (code: string) => boolean;
  can: (prefix: string) => boolean;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  loaded: false,
  fetchMe: async () => {
    try {
      const me = await api.get<Me>('/api/auth/me');
      set({ user: me, loaded: true });
      return me;
    } catch {
      set({ user: null, loaded: true });
      return null;
    }
  },
  login: async (username, password) => {
    const user = await api.post<Me>('/api/auth/login', { username, password });
    const me = await get().fetchMe();
    set({ user: me ?? user, loaded: true });
    return me ?? user;
  },
  logout: async () => {
    try {
      await api.post('/api/auth/logout');
    } catch {
      /* ignore */
    }
    set({ user: null });
  },
  hasPerm: (code) => {
    const user = get().user;
    return !!user && permissionMatches(user.permissions, code);
  },
  can: (prefix) => {
    const user = get().user;
    return !!user && hasAnyPermission(user.permissions, prefix);
  },
}));

interface UiState {
  storeId: number | null;
  setStoreId: (id: number | null) => void;
  collapsed: boolean;
  setCollapsed: (v: boolean) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  density: 'compact' | 'comfortable';
  setDensity: (d: 'compact' | 'comfortable') => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      storeId: null,
      setStoreId: (id) => set({ storeId: id }),
      collapsed: false,
      setCollapsed: (v) => set({ collapsed: v }),
      theme: 'light',
      toggleTheme: () => set((s) => ({ theme: s.theme === 'light' ? 'dark' : 'light' })),
      density: 'compact',
      setDensity: (d) => set({ density: d }),
    }),
    { name: 'olx-ui' },
  ),
);

// every list request carries the globally selected store unless the page sets its own store_id
injectQuery(() => {
  const id = useUiStore.getState().storeId;
  return id ? { store_id: String(id) } : {};
});

let redirecting = false;
onUnauthorized(() => {
  useAuthStore.setState({ user: null, loaded: true });
  if (isPagesDemo) {
    if (redirecting || window.location.hash.startsWith('#/login')) return;
    redirecting=true;
    window.location.href=`${import.meta.env.BASE_URL}#/login?next=${encodeURIComponent(window.location.hash.slice(1)||'/')}`;
    return;
  }
  if (redirecting || window.location.pathname.startsWith('/login')) return;
  redirecting = true;
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.href = `/login?next=${next}`;
});
