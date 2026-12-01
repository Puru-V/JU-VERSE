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
  getDeliveryPincode,
  getSessionInvestigationCache,
  pruneInvestigationCache,
  saveSessionInvestigationCache,
  setBackendUrl as persistBackendUrl,
  setDeliveryPincode as persistDeliveryPincode,
} from '@/lib/storage';
import {
  filterRecentByDomain,
  getSelectedAnchorCategory,
  isItemCategoryAvailable,
  pickInitialSameCategoryPair,
  type CompareDomainMode,
} from '@/lib/compareUtils';
import {
  isValidPincode,
  parseProductUrl,
  type UrlParseResult,
} from '@/lib/urlParser';

export type NavSection =
  | 'overview'
  | 'specs'
  | 'costs'
  | 'lab'
  | 'community'
  | 'compare'
  | 'sources';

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
let investigationRequestToken = 0;
let costRequestToken = 0;
let compareRequestToken = 0;

function stopPolling() {
  pollToken += 1;
  if (pollTimerId !== null) {
    clearTimeout(pollTimerId);
    pollTimerId = null;
  }
}

function invalidateInvestigationRequests() {
  stopPolling();
  investigationRequestToken += 1;
  costRequestToken += 1;
}

function invalidateCompareRequests() {
  compareRequestToken += 1;
}

function sameSelection(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, idx) => id === b[idx]);
}

/**
 * Stable per-product key so in-page clicks that only mutate query params,
 * tracking refs, or #hash fragments on the same product do not reset state.
 */
export function getProductKey(parsedUrl: UrlParseResult, rawUrl: string): string {
  if (parsedUrl.supported) {
    return `${parsedUrl.marketplace}:${parsedUrl.canonicalUrl}`;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

function getDomainModeForContext(
  parsedUrl: UrlParseResult,
  investigation: InvestigationResponse | null,
): CompareDomainMode {
  if (
    (parsedUrl.supported &&
      (parsedUrl.marketplace === 'instamart' ||
        parsedUrl.marketplace === 'blinkit')) ||
    investigation?.spec_result?.identity?.category === 'packaged_food' ||
    Boolean(investigation?.spec_result?.food_check)
  ) {
    return 'food';
  }
  if (parsedUrl.supported) {
    return 'tech';
  }
  return 'all';
}

interface AppState {
  backendUrl: string;
  deliveryPincode: string;
  pincodeAutoDetected: boolean;
  detectedLat: number | null;
  detectedLng: number | null;
  settingsOpen: boolean;

  activeTabUrl: string;
  activeTabTitle: string;
  parsedUrl: UrlParseResult;

  activeSection: NavSection;

  backendState: 'idle' | 'checking' | 'online' | 'offline';
  systemStatus: SystemStatusResponse | null;
  backendError: string | null;

  investigation: InvestigationResponse | null;
  investigationCache: Record<string, InvestigationResponse>;
  isSubmitting: boolean;
  isRecalculatingCosts: boolean;
  investigationError: string | null;
  ownedAdapterByInvestigationId: Record<string, boolean>;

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
  updateDeliveryPincode: (pincode: string) => Promise<void>;
  autoFillDeliveryPincode: (pincode: string) => Promise<void>;
  setDetectedLocation: (loc: {
    pincode?: string | null;
    lat?: number | null;
    lng?: number | null;
  }) => Promise<void>;
  setOwnedAdapter: (investigationId: string, owned: boolean) => void;
  checkBackendStatus: () => Promise<void>;
  investigateCurrentProduct: (forceRefresh?: boolean) => Promise<void>;
  retryCurrentInvestigation: () => Promise<void>;
  selectUsagePreset: (preset: UsagePresetId) => Promise<void>;
  loadRecentInvestigations: () => Promise<void>;
  toggleCompareId: (investigationId: string) => void;
  clearCompareSelection: () => void;
  setComparePreset: (preset: UsagePresetId) => void;
  runComparison: (presetOverride?: UsagePresetId) => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => {
  const rememberCompletedInvestigation = (
    productKey: string,
    inv: InvestigationResponse,
  ) => {
    if (!productKey || inv.status !== 'completed') return;
    const prev = get().investigationCache;
    const nextRaw = { ...prev };
    delete nextRaw[productKey];
    nextRaw[productKey] = inv;
    const next = pruneInvestigationCache(nextRaw);
    set({ investigationCache: next });
    void saveSessionInvestigationCache(next);
  };

  const startPolling = (
    investigationId: string,
    expectedProductKey: string,
    expectedInvToken: number,
    attempt = 0,
  ) => {
    stopPolling();
    const token = pollToken;

    const isStalePoll = () =>
      token !== pollToken ||
      expectedInvToken !== investigationRequestToken ||
      getProductKey(get().parsedUrl, get().activeTabUrl) !== expectedProductKey;

    const tick = async (currentAttempt: number) => {
      if (isStalePoll()) return;
      if (currentAttempt >= MAX_POLL_ATTEMPTS) {
        set({
          investigationError:
            'Polling timed out waiting for the backend. Click Retry to check again.',
        });
        return;
      }

      try {
        const latest = await getInvestigation(get().backendUrl, investigationId);
        if (isStalePoll()) return;

        const resolvedPin = latest.listing?.pincode ?? '';
        if (resolvedPin && isValidPincode(resolvedPin) && !get().deliveryPincode) {
          void get().autoFillDeliveryPincode(resolvedPin);
        }

        rememberCompletedInvestigation(expectedProductKey, latest);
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
        if (isStalePoll()) return;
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
    deliveryPincode: '',
    pincodeAutoDetected: false,
    detectedLat: null,
    detectedLng: null,
    settingsOpen: false,

    activeTabUrl: '',
    activeTabTitle: '',
    parsedUrl: parseProductUrl(''),

    activeSection: 'overview',

    backendState: 'idle',
    systemStatus: null,
    backendError: null,

    investigation: null,
    investigationCache: {},
    isSubmitting: false,
    isRecalculatingCosts: false,
    investigationError: null,
    ownedAdapterByInvestigationId: {},

    recentInvestigations: [],
    selectedCompareIds: [],
    comparePreset: 'moderate',
    compareResult: null,
    isLoadingCompare: false,
    compareError: null,

    init: async () => {
      const [savedUrl, savedPincode, sessionCache] = await Promise.all([
        getBackendUrl(),
        getDeliveryPincode(),
        getSessionInvestigationCache(),
      ]);
      const mergedCache = pruneInvestigationCache({
        ...sessionCache,
        ...get().investigationCache,
      });
      const currentState = get();
      const currentKey = getProductKey(
        currentState.parsedUrl,
        currentState.activeTabUrl,
      );
      const restoredInvestigation =
        currentState.investigation === null &&
        !currentState.isSubmitting &&
        currentState.parsedUrl.supported
          ? mergedCache[currentKey] ?? null
          : currentState.investigation;
      set({
        backendUrl: savedUrl,
        deliveryPincode: savedPincode,
        investigationCache: mergedCache,
        investigation: restoredInvestigation,
      });
      await get().checkBackendStatus();
    },

    setActiveTab: (url: string, title = '') => {
      const prevState = get();
      const prevKey = getProductKey(prevState.parsedUrl, prevState.activeTabUrl);
      const parsedUrl = parseProductUrl(url);
      const nextKey = getProductKey(parsedUrl, url);
      if (prevKey === nextKey) {
        set({
          activeTabUrl: url,
          activeTabTitle: title || prevState.activeTabTitle,
          parsedUrl,
        });
        return;
      }
      invalidateInvestigationRequests();
      const currentSection = prevState.activeSection;
      const isQuickCommerce =
        parsedUrl.supported && parsedUrl.requiresPincode;
      const nextSection: NavSection =
        (isQuickCommerce && currentSection === 'costs') ||
        (!isQuickCommerce && currentSection === 'lab')
          ? 'overview'
          : currentSection;
      const prevDomain = getDomainModeForContext(
        prevState.parsedUrl,
        prevState.investigation,
      );
      const nextDomain = getDomainModeForContext(parsedUrl, null);
      const domainChanged =
        prevDomain !== 'all' && nextDomain !== 'all' && prevDomain !== nextDomain;
      if (domainChanged) {
        invalidateCompareRequests();
      }
      const cachedInvestigation = parsedUrl.supported
        ? prevState.investigationCache[nextKey] ?? null
        : null;
      set({
        activeTabUrl: url,
        activeTabTitle: title,
        parsedUrl,
        activeSection: nextSection,
        detectedLat: null,
        detectedLng: null,
        investigation: cachedInvestigation,
        isSubmitting: false,
        isRecalculatingCosts: false,
        investigationError: null,
        ...(domainChanged
          ? {
              selectedCompareIds: [],
              compareResult: null,
              isLoadingCompare: false,
              compareError: null,
            }
          : {}),
      });
    },

    setActiveSection: (section: NavSection) => {
      const normalized: NavSection = section === 'specs' ? 'overview' : section;
      set({ activeSection: normalized });
      if (normalized === 'compare') {
        void get().loadRecentInvestigations();
      }
    },
    setSettingsOpen: (open: boolean) => set({ settingsOpen: open }),

    updateBackendUrl: async (url: string) => {
      const normalized = await persistBackendUrl(url);
      set({ backendUrl: normalized, settingsOpen: false });
      await get().checkBackendStatus();
    },

    updateDeliveryPincode: async (pincode: string) => {
      const cleaned = await persistDeliveryPincode(pincode);
      set({
        deliveryPincode: cleaned,
        pincodeAutoDetected: false,
        investigationError: null,
      });
    },

    autoFillDeliveryPincode: async (pincode: string) => {
      const { deliveryPincode, pincodeAutoDetected } = get();
      if (deliveryPincode && !pincodeAutoDetected) {
        return;
      }
      const cleaned = await persistDeliveryPincode(pincode);
      if (cleaned) {
        set({
          deliveryPincode: cleaned,
          pincodeAutoDetected: true,
          investigationError: null,
        });
      }
    },

    setDetectedLocation: async ({ pincode, lat, lng }) => {
      const hasGeo =
        typeof lat === 'number' &&
        typeof lng === 'number' &&
        Number.isFinite(lat) &&
        Number.isFinite(lng);
      if (hasGeo) {
        set({
          detectedLat: lat,
          detectedLng: lng,
          investigationError: null,
        });
      }
      if (pincode && isValidPincode(pincode)) {
        await get().autoFillDeliveryPincode(pincode);
      }
    },

    setOwnedAdapter: (investigationId: string, owned: boolean) => {
      if (!investigationId) return;
      set((state) => ({
        ownedAdapterByInvestigationId: {
          ...state.ownedAdapterByInvestigationId,
          [investigationId]: owned,
        },
      }));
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
      const {
        parsedUrl,
        backendUrl,
        deliveryPincode,
        detectedLat,
        detectedLng,
        isSubmitting,
        investigation,
        activeTabUrl,
      } = get();
      if (!parsedUrl.supported) {
        set({ investigationError: parsedUrl.message });
        return;
      }
      const hasValidPin = isValidPincode(deliveryPincode);
      const hasDetectedGeo = detectedLat !== null && detectedLng !== null;
      if (parsedUrl.requiresPincode && !hasValidPin && !hasDetectedGeo) {
        set({
          investigationError:
            'No delivery location detected from this page. Enter a 6-digit Indian PIN code (e.g., 560001).',
        });
        return;
      }
      if (isSubmitting) return;
      if (!forceRefresh && investigation && isActiveStatus(investigation.status)) {
        return;
      }

      invalidateInvestigationRequests();
      const reqToken = investigationRequestToken;
      const reqProductKey = getProductKey(parsedUrl, activeTabUrl);
      set({
        isSubmitting: true,
        isRecalculatingCosts: false,
        investigationError: null,
      });

      try {
        const result = await createInvestigation(
          backendUrl,
          parsedUrl.originalUrl,
          forceRefresh,
          fetch,
          parsedUrl.requiresPincode && hasValidPin
            ? deliveryPincode.trim()
            : null,
          parsedUrl.requiresPincode && !hasValidPin ? detectedLat : null,
          parsedUrl.requiresPincode && !hasValidPin ? detectedLng : null,
        );
        if (
          reqToken !== investigationRequestToken ||
          getProductKey(get().parsedUrl, get().activeTabUrl) !== reqProductKey
        ) {
          return;
        }
        const resolvedPin = result.listing?.pincode ?? '';
        if (resolvedPin && isValidPincode(resolvedPin) && !get().deliveryPincode) {
          void get().autoFillDeliveryPincode(resolvedPin);
        }
        rememberCompletedInvestigation(reqProductKey, result);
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
          startPolling(result.id, reqProductKey, reqToken);
        }
      } catch (err) {
        if (
          reqToken !== investigationRequestToken ||
          getProductKey(get().parsedUrl, get().activeTabUrl) !== reqProductKey
        ) {
          return;
        }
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
      const { investigation, backendUrl, isSubmitting, activeTabUrl, parsedUrl } =
        get();
      if (isSubmitting) return;
      if (!investigation) {
        await get().investigateCurrentProduct(true);
        return;
      }

      invalidateInvestigationRequests();
      const reqToken = investigationRequestToken;
      const reqProductKey = getProductKey(parsedUrl, activeTabUrl);
      set({
        isSubmitting: true,
        isRecalculatingCosts: false,
        investigationError: null,
      });

      try {
        const result = await retryInvestigation(backendUrl, investigation.id);
        if (
          reqToken !== investigationRequestToken ||
          getProductKey(get().parsedUrl, get().activeTabUrl) !== reqProductKey
        ) {
          return;
        }
        rememberCompletedInvestigation(reqProductKey, result);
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
          startPolling(result.id, reqProductKey, reqToken);
        }
      } catch (err) {
        if (
          reqToken !== investigationRequestToken ||
          getProductKey(get().parsedUrl, get().activeTabUrl) !== reqProductKey
        ) {
          return;
        }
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
      const {
        investigation,
        backendUrl,
        isRecalculatingCosts,
        activeTabUrl,
        parsedUrl,
      } = get();
      if (!investigation || isRecalculatingCosts) return;
      if (investigation.cost_result?.selected_preset === preset) return;

      costRequestToken += 1;
      const reqCostToken = costRequestToken;
      const reqInvToken = investigationRequestToken;
      const reqProductKey = getProductKey(parsedUrl, activeTabUrl);
      const reqInvestigationId = investigation.id;

      set({ isRecalculatingCosts: true, investigationError: null });
      try {
        const updated = await recalculateInvestigationCosts(
          backendUrl,
          reqInvestigationId,
          preset,
        );
        if (
          reqCostToken !== costRequestToken ||
          reqInvToken !== investigationRequestToken ||
          getProductKey(get().parsedUrl, get().activeTabUrl) !== reqProductKey ||
          get().investigation?.id !== reqInvestigationId
        ) {
          return;
        }
        rememberCompletedInvestigation(reqProductKey, updated);
        set({
          investigation: updated,
          isRecalculatingCosts: false,
        });
      } catch (err) {
        if (
          reqCostToken !== costRequestToken ||
          reqInvToken !== investigationRequestToken ||
          getProductKey(get().parsedUrl, get().activeTabUrl) !== reqProductKey ||
          get().investigation?.id !== reqInvestigationId
        ) {
          return;
        }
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
      const { backendUrl, parsedUrl, investigation } = get();
      const domainMode = getDomainModeForContext(parsedUrl, investigation);
      const activeCategory =
        investigation?.spec_result?.identity?.category ?? null;
      set({ compareError: null });
      try {
        const rawRecent = await fetchRecentInvestigations(backendUrl);
        const recent = filterRecentByDomain(rawRecent, domainMode);
        const byId = new Map(recent.map((r) => [r.investigation_id, r]));
        const currentSelected = get().selectedCompareIds;

        // Keep only existing comparable items within the active domain (tech vs food)
        // that match the first selected item's category
        let nextSelected = currentSelected.filter((id) => {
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

        // Pre-select up to 2 recent products from the SAME category (preferring current product's category)
        if (nextSelected.length === 0) {
          nextSelected = pickInitialSameCategoryPair(recent, activeCategory);
        }

        const selectionChanged = !sameSelection(currentSelected, nextSelected);
        if (selectionChanged) {
          invalidateCompareRequests();
        }

        set({
          recentInvestigations: recent,
          selectedCompareIds: nextSelected,
          isLoadingCompare: selectionChanged ? false : get().isLoadingCompare,
          compareResult:
            nextSelected.length < 2 || selectionChanged
              ? null
              : get().compareResult,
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
        invalidateCompareRequests();
        set({
          selectedCompareIds: next,
          compareResult: null,
          isLoadingCompare: false,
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
      invalidateCompareRequests();
      set({
        selectedCompareIds: [...current, investigationId],
        compareResult: null,
        isLoadingCompare: false,
        compareError: null,
      });
    },

    clearCompareSelection: () => {
      invalidateCompareRequests();
      set({
        selectedCompareIds: [],
        compareResult: null,
        isLoadingCompare: false,
        compareError: null,
      });
    },

    setComparePreset: (preset: UsagePresetId) => {
      invalidateCompareRequests();
      set({
        comparePreset: preset,
        isLoadingCompare: false,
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
      const requestIds = [...selectedCompareIds];
      if (requestIds.length < 2) {
        invalidateCompareRequests();
        set({
          isLoadingCompare: false,
          compareError: 'Select at least 2 products in the same category to compare.',
        });
        return;
      }

      const selectedItems = requestIds
        .map((id) => recentInvestigations.find((r) => r.investigation_id === id))
        .filter((item): item is RecentInvestigationItem => item !== undefined);
      if (selectedItems.some((item) => !isItemCategoryAvailable(item))) {
        invalidateCompareRequests();
        set({
          isLoadingCompare: false,
          compareError: 'Category unavailable: cannot compare products without a category.',
        });
        return;
      }
      const distinctCategories = new Set(selectedItems.map((i) => i.category));
      if (distinctCategories.size > 1) {
        invalidateCompareRequests();
        set({
          isLoadingCompare: false,
          compareError: 'Only products in the same category can be compared.',
        });
        return;
      }

      invalidateCompareRequests();
      const reqCompareToken = compareRequestToken;
      set({
        isLoadingCompare: true,
        compareError: null,
        comparePreset: preset,
      });
      try {
        const result = await compareInvestigations(
          backendUrl,
          requestIds,
          preset,
        );
        if (
          reqCompareToken !== compareRequestToken ||
          !sameSelection(get().selectedCompareIds, requestIds) ||
          get().comparePreset !== preset
        ) {
          return;
        }
        set({
          compareResult: result,
          isLoadingCompare: false,
        });
      } catch (err) {
        if (
          reqCompareToken !== compareRequestToken ||
          !sameSelection(get().selectedCompareIds, requestIds) ||
          get().comparePreset !== preset
        ) {
          return;
        }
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
