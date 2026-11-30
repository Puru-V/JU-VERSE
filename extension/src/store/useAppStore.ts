import { create } from 'zustand';
import {
  ApiClientError,
  createInvestigation,
  fetchSystemStatus,
  getInvestigation,
  recalculateInvestigationCosts,
  retryInvestigation,
  type InvestigationResponse,
  type SystemStatusResponse,
  type UsagePresetId,
} from '@/lib/apiClient';
import {
  DEFAULT_BACKEND_URL,
  getBackendUrl,
  setBackendUrl as persistBackendUrl,
} from '@/lib/storage';
import { parseProductUrl, type UrlParseResult } from '@/lib/urlParser';

export type NavSection = 'overview' | 'specs' | 'costs' | 'compare' | 'sources';

const POLL_INTERVAL_MS = 1000;
const MAX_POLL_ATTEMPTS = 90;

function isActiveStatus(status: InvestigationResponse['status']): boolean {
  return (
    status === 'queued' ||
    status === 'fetching_listing' ||
    status === 'verifying_specs' ||
    status === 'estimating_costs'
  );
}

let pollTimerId: ReturnType<typeof setTimeout> | null = null;
let pollToken = 0;

function stopPolling() {
  pollToken += 1;
  if (pollTimerId !== null) {
    clearTimeout(pollTimerId);
    pollTimerId = null;
  }
}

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

  investigation: InvestigationResponse | null;
  isSubmitting: boolean;
  isRecalculatingCosts: boolean;
  investigationError: string | null;

  init: () => Promise<void>;
  setActiveTab: (url: string, title?: string) => void;
  setActiveSection: (section: NavSection) => void;
  setSettingsOpen: (open: boolean) => void;
  updateBackendUrl: (url: string) => Promise<void>;
  checkBackendStatus: () => Promise<void>;
  investigateCurrentProduct: (forceRefresh?: boolean) => Promise<void>;
  retryCurrentInvestigation: () => Promise<void>;
  selectUsagePreset: (preset: UsagePresetId) => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => {
  const startPolling = (investigationId: string, attempt = 0) => {
    stopPolling();
    const token = pollToken;

    const tick = async (currentAttempt: number) => {
      if (token !== pollToken) return;
      if (currentAttempt >= MAX_POLL_ATTEMPTS) {
        set({
          investigationError:
            'Polling timed out waiting for the backend. Click Retry to check again.',
        });
        return;
      }

      try {
        const latest = await getInvestigation(get().backendUrl, investigationId);
        if (token !== pollToken) return;

        set({
          investigation: latest,
          investigationError:
            latest.status === 'failed'
              ? latest.error_message || 'Investigation failed.'
              : null,
          backendState: 'online',
        });

        if (isActiveStatus(latest.status)) {
          pollTimerId = setTimeout(() => {
            void tick(currentAttempt + 1);
          }, POLL_INTERVAL_MS);
        }
      } catch (err) {
        if (token !== pollToken) return;
        const message =
          err instanceof ApiClientError
            ? err.message
            : 'Lost connection while polling investigation.';
        set({ investigationError: message });
      }
    };

    pollTimerId = setTimeout(() => {
      void tick(attempt);
    }, POLL_INTERVAL_MS);
  };

  return {
    backendUrl: DEFAULT_BACKEND_URL,
    settingsOpen: false,

    activeTabUrl: '',
    activeTabTitle: '',
    parsedUrl: parseProductUrl(''),

    activeSection: 'overview',

    backendState: 'idle',
    systemStatus: null,
    backendError: null,

    investigation: null,
    isSubmitting: false,
    isRecalculatingCosts: false,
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
      stopPolling();
      set({
        activeTabUrl: url,
        activeTabTitle: title,
        parsedUrl,
        investigation: null,
        isSubmitting: false,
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
          err instanceof ApiClientError
            ? err.message
            : 'Unable to connect to backend.';
        set({
          backendState: 'offline',
          systemStatus: null,
          backendError: message,
        });
      }
    },

    investigateCurrentProduct: async (forceRefresh = false) => {
      const { parsedUrl, backendUrl, isSubmitting, investigation } = get();
      if (!parsedUrl.supported) {
        set({ investigationError: parsedUrl.message });
        return;
      }
      if (isSubmitting) return;
      if (!forceRefresh && investigation && isActiveStatus(investigation.status)) {
        return;
      }

      stopPolling();
      set({ isSubmitting: true, investigationError: null });

      try {
        const result = await createInvestigation(
          backendUrl,
          parsedUrl.originalUrl,
          forceRefresh,
        );
        set({
          isSubmitting: false,
          investigation: result,
          investigationError:
            result.status === 'failed'
              ? result.error_message || 'Investigation failed.'
              : null,
          backendState: 'online',
        });

        if (isActiveStatus(result.status)) {
          startPolling(result.id);
        }
      } catch (err) {
        const message =
          err instanceof ApiClientError
            ? err.message
            : 'Failed to start investigation.';
        set({
          isSubmitting: false,
          investigationError: message,
        });
      }
    },

    retryCurrentInvestigation: async () => {
      const { investigation, backendUrl, isSubmitting } = get();
      if (isSubmitting) return;
      if (!investigation) {
        await get().investigateCurrentProduct(true);
        return;
      }

      stopPolling();
      set({ isSubmitting: true, investigationError: null });

      try {
        const result = await retryInvestigation(backendUrl, investigation.id);
        set({
          isSubmitting: false,
          investigation: result,
          investigationError: null,
          backendState: 'online',
        });
        if (isActiveStatus(result.status)) {
          startPolling(result.id);
        }
      } catch (err) {
        const message =
          err instanceof ApiClientError
            ? err.message
            : 'Failed to retry investigation.';
        set({
          isSubmitting: false,
          investigationError: message,
        });
      }
    },

    selectUsagePreset: async (preset: UsagePresetId) => {
      const { investigation, backendUrl, isRecalculatingCosts } = get();
      if (!investigation || isRecalculatingCosts) return;
      if (investigation.cost_result?.selected_preset === preset) return;

      set({ isRecalculatingCosts: true, investigationError: null });
      try {
        const updated = await recalculateInvestigationCosts(
          backendUrl,
          investigation.id,
          preset,
        );
        set({
          investigation: updated,
          isRecalculatingCosts: false,
        });
      } catch (err) {
        const message =
          err instanceof ApiClientError
            ? err.message
            : 'Failed to recalculate ownership costs.';
        set({
          isRecalculatingCosts: false,
          investigationError: message,
        });
      }
    },
  };
});
