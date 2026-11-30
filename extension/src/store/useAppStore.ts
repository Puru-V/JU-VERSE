import { create } from 'zustand';
import {
  ApiClientError,
  compareInvestigations,
  createInvestigation,
  fetchRecentInvestigations,
  fetchSystemStatus,
  getInvestigation,
  recalculateInvestigationCosts,
  retryInvestigation,
  type CompareResponse,
  type InvestigationResponse,
  type RecentInvestigationItem,
  type SystemStatusResponse,
  type UsagePresetId,
} from '@/lib/apiClient';
import {
  DEFAULT_BACKEND_URL,
  getBackendUrl,
  setBackendUrl as persistBackendUrl,
} from '@/lib/storage';
import {
  getSelectedAnchorCategory,
  isItemCategoryAvailable,
  pickInitialSameCategoryPair,
} from '@/lib/compareUtils';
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

  recentInvestigations: RecentInvestigationItem[];
  selectedCompareIds: string[];
  comparePreset: UsagePresetId;
  compareResult: CompareResponse | null;
  isLoadingCompare: boolean;
  compareError: string | null;

  init: () => Promise<void>;
  setActiveTab: (url: string, title?: string) => void;
  setActiveSection: (section: NavSection) => void;
  setSettingsOpen: (open: boolean) => void;
  updateBackendUrl: (url: string) => Promise<void>;
  checkBackendStatus: () => Promise<void>;
  investigateCurrentProduct: (forceRefresh?: boolean) => Promise<void>;
  retryCurrentInvestigation: () => Promise<void>;
  selectUsagePreset: (preset: UsagePresetId) => Promise<void>;
  loadRecentInvestigations: () => Promise<void>;
  toggleCompareId: (investigationId: string) => void;
  clearCompareSelection: () => void;
  runComparison: (presetOverride?: UsagePresetId) => Promise<void>;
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

    recentInvestigations: [],
    selectedCompareIds: [],
    comparePreset: 'moderate',
    compareResult: null,
    isLoadingCompare: false,
    compareError: null,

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

    setActiveSection: (section: NavSection) => {
      set({ activeSection: section });
      if (section === 'compare') {
        void get().loadRecentInvestigations();
      }
    },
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

    loadRecentInvestigations: async () => {
      const { backendUrl, selectedCompareIds } = get();
      set({ compareError: null });
      try {
        const recent = await fetchRecentInvestigations(backendUrl);
        const byId = new Map(recent.map((r) => [r.investigation_id, r]));

        // Keep only existing comparable items that match the first selected item's category
        let nextSelected = selectedCompareIds.filter((id) => {
          const item = byId.get(id);
          return item !== undefined && isItemCategoryAvailable(item);
        });
        if (nextSelected.length > 0) {
          const anchor = byId.get(nextSelected[0])?.category;
          if (anchor) {
            nextSelected = nextSelected.filter(
              (id) => byId.get(id)?.category === anchor,
            );
          }
        }

        // Pre-select up to 2 recent products from the SAME category if nothing selected yet
        if (nextSelected.length === 0) {
          nextSelected = pickInitialSameCategoryPair(recent);
        }

        set({
          recentInvestigations: recent,
          selectedCompareIds: nextSelected,
          compareResult:
            nextSelected.length < 2 ? null : get().compareResult,
        });
        if (nextSelected.length >= 2 && get().compareResult === null) {
          await get().runComparison();
        }
      } catch (err) {
        const message =
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load investigated products.';
        set({ compareError: message });
      }
    },

    toggleCompareId: (investigationId: string) => {
      const { selectedCompareIds: current, recentInvestigations: recent } = get();
      if (current.includes(investigationId)) {
        const next = current.filter((id) => id !== investigationId);
        set({
          selectedCompareIds: next,
          compareResult: next.length < 2 ? null : get().compareResult,
          compareError: null,
        });
        return;
      }

      const target = recent.find((r) => r.investigation_id === investigationId);
      if (!target || !isItemCategoryAvailable(target)) {
        return;
      }

      const anchorCategory = getSelectedAnchorCategory(recent, current);
      if (anchorCategory && target.category !== anchorCategory) {
        set({
          compareError: 'Only products in the same category can be compared.',
        });
        return;
      }

      if (current.length >= 3) {
        set({ compareError: 'You can compare up to 3 products at once.' });
        return;
      }
      set({
        selectedCompareIds: [...current, investigationId],
        compareError: null,
      });
    },

    clearCompareSelection: () => {
      set({
        selectedCompareIds: [],
        compareResult: null,
        compareError: null,
      });
    },

    runComparison: async (presetOverride?: UsagePresetId) => {
      const {
        backendUrl,
        selectedCompareIds,
        comparePreset,
        recentInvestigations,
      } = get();
      const preset = presetOverride ?? comparePreset;
      if (selectedCompareIds.length < 2) {
        set({
          compareError: 'Select at least 2 products in the same category to compare.',
        });
        return;
      }

      const selectedItems = selectedCompareIds
        .map((id) => recentInvestigations.find((r) => r.investigation_id === id))
        .filter((item): item is RecentInvestigationItem => item !== undefined);
      if (selectedItems.some((item) => !isItemCategoryAvailable(item))) {
        set({
          compareError: 'Category unavailable: cannot compare products without a category.',
        });
        return;
      }
      const distinctCategories = new Set(selectedItems.map((i) => i.category));
      if (distinctCategories.size > 1) {
        set({
          compareError: 'Only products in the same category can be compared.',
        });
        return;
      }

      set({
        isLoadingCompare: true,
        compareError: null,
        comparePreset: preset,
      });
      try {
        const result = await compareInvestigations(
          backendUrl,
          selectedCompareIds,
          preset,
        );
        set({
          compareResult: result,
          isLoadingCompare: false,
        });
      } catch (err) {
        const message =
          err instanceof ApiClientError
            ? err.message
            : 'Failed to compare selected products.';
        set({
          isLoadingCompare: false,
          compareError: message,
        });
      }
    },
  };
});
