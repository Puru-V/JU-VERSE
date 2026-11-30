import { create } from 'zustand';
import {
  ApiClientError,
  fetchSystemStatus,
  validateProductOnBackend,
  type ProductValidateResponse,
  type SystemStatusResponse,
} from '@/lib/apiClient';
import {
  DEFAULT_BACKEND_URL,
  getBackendUrl,
  setBackendUrl as persistBackendUrl,
} from '@/lib/storage';
import { parseProductUrl, type UrlParseResult } from '@/lib/urlParser';

export type NavSection = 'overview' | 'specs' | 'costs' | 'compare' | 'sources';

interface AppState {
  backendUrl: string;
  settingsOpen: boolean;

  activeTabUrl: string;
  activeTabTitle: string;
  parsedUrl: UrlParseResult;

  activeSection: NavSection;

  backendState: 'idle' | 'checking' | 'online' | 'offline';
  systemStatus: SystemStatusResponse | null;
  backendError: string | null;

  investigationState: 'idle' | 'loading' | 'validated' | 'error';
  validationResult: ProductValidateResponse | null;
  investigationError: string | null;

  init: () => Promise<void>;
  setActiveTab: (url: string, title?: string) => void;
  setActiveSection: (section: NavSection) => void;
  setSettingsOpen: (open: boolean) => void;
  updateBackendUrl: (url: string) => Promise<void>;
  checkBackendStatus: () => Promise<void>;
  investigateCurrentProduct: () => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  backendUrl: DEFAULT_BACKEND_URL,
  settingsOpen: false,

  activeTabUrl: '',
  activeTabTitle: '',
  parsedUrl: parseProductUrl(''),

  activeSection: 'overview',

  backendState: 'idle',
  systemStatus: null,
  backendError: null,

  investigationState: 'idle',
  validationResult: null,
  investigationError: null,

  init: async () => {
    const savedUrl = await getBackendUrl();
    set({ backendUrl: savedUrl });
    await get().checkBackendStatus();
  },

  setActiveTab: (url: string, title = '') => {
    const prevUrl = get().activeTabUrl;
    const parsedUrl = parseProductUrl(url);
    if (prevUrl === url) {
      set({ activeTabTitle: title, parsedUrl });
      return;
    }
    set({
      activeTabUrl: url,
      activeTabTitle: title,
      parsedUrl,
      investigationState: 'idle',
      validationResult: null,
      investigationError: null,
    });
  },

  setActiveSection: (section: NavSection) => set({ activeSection: section }),
  setSettingsOpen: (open: boolean) => set({ settingsOpen: open }),

  updateBackendUrl: async (url: string) => {
    const normalized = await persistBackendUrl(url);
    set({ backendUrl: normalized, settingsOpen: false });
    await get().checkBackendStatus();
  },

  checkBackendStatus: async () => {
    const { backendUrl } = get();
    set({ backendState: 'checking', backendError: null });
    try {
      const status = await fetchSystemStatus(backendUrl);
      set({
        backendState: 'online',
        systemStatus: status,
        backendError: null,
      });
    } catch (err) {
      const message =
        err instanceof ApiClientError ? err.message : 'Unable to connect to backend.';
      set({
        backendState: 'offline',
        systemStatus: null,
        backendError: message,
      });
    }
  },

  investigateCurrentProduct: async () => {
    const { parsedUrl, backendUrl } = get();
    if (!parsedUrl.supported) {
      set({
        investigationState: 'error',
        investigationError: parsedUrl.message,
      });
      return;
    }

    set({
      investigationState: 'loading',
      validationResult: null,
      investigationError: null,
    });

    try {
      const result = await validateProductOnBackend(backendUrl, parsedUrl.originalUrl);
      set({
        investigationState: 'validated',
        validationResult: result,
        investigationError: null,
        backendState: 'online',
      });
    } catch (err) {
      const message =
        err instanceof ApiClientError
          ? err.message
          : 'Failed to communicate with backend.';
      set({
        investigationState: 'error',
        validationResult: null,
        investigationError: message,
      });
    }
  },
}));
