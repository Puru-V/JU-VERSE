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
import { getCuratedDemoListing } from '@/lib/demoListings';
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
const productRequestTokens = new Map<string, number>();

function nextProductRequestToken(productKey: string): number {
  const next = (productRequestTokens.get(productKey) ?? 0) + 1;
  productRequestTokens.set(productKey, next);
  return next;
}

function getProductRequestToken(productKey: string): number {
  return productRequestTokens.get(productKey) ?? 0;
}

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
    getCuratedDemoListing(parsedUrl, investigation?.listing_id) !== null ||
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
  submittingByKey: Record<string, boolean>;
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
  const rememberInvestigation = (
    productKey: string,
    inv: InvestigationResponse,
  ) => {
    if (!productKey) return;
    const prev = get().investigationCache;
    if (inv.status === 'completed' || isActiveStatus(inv.status)) {
      const nextRaw = { ...prev };
      delete nextRaw[productKey];
      nextRaw[productKey] = inv;
      const next = pruneInvestigationCache(nextRaw);
      set({ investigationCache: next });
      void saveSessionInvestigationCache(next);
      return;
    }
    if (inv.status === 'failed' && prev[productKey] && isActiveStatus(prev[productKey].status)) {
      const nextRaw = { ...prev };
      delete nextRaw[productKey];
      set({ investigationCache: nextRaw });
      void saveSessionInvestigationCache(nextRaw);
    }
  };

  const setKeySubmitting = (productKey: string, submitting: boolean) => {
    if (!productKey) return;
    set((state) => {
      const next = { ...state.submittingByKey };
      if (submitting) {
        next[productKey] = true;
      } else {
        delete next[productKey];
      }
      return { submittingByKey: next };
    });
  };

  const startPolling = (
    investigationId: string,
    expectedProductKey: string,
    expectedInvToken: number,
    attempt = 0,
    immediate = false,
  ) => {
    stopPolling();
    const token = pollToken;
    const expectedKeyToken = getProductRequestToken(expectedProductKey);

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
        // Always persist latest status for this product even if user switched tabs mid-poll
        if (expectedKeyToken === getProductRequestToken(expectedProductKey)) {
          rememberInvestigation(expectedProductKey, latest);
        }
        if (isStalePoll()) return;

        const resolvedPin = latest.listing?.pincode ?? '';
        if (resolvedPin && isValidPincode(resolvedPin) && !get().deliveryPincode) {
          void get().autoFillDeliveryPincode(resolvedPin);
        }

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
    }, immediate ? 0 : POLL_INTERVAL_MS);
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
    submittingByKey: {},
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
      const isCuratedDemo =
        getCuratedDemoListing(
          currentState.parsedUrl,
          restoredInvestigation?.listing_id,
        ) !== null;
      const nextActiveSection: NavSection =
        isCuratedDemo &&
        (currentState.activeSection === 'costs' ||
          currentState.activeSection === 'compare')
          ? 'lab'
          : currentState.activeSection;
      set({
        backendUrl: savedUrl,
        deliveryPincode: savedPincode,
        investigationCache: mergedCache,
        investigation: restoredInvestigation,
        activeSection: nextActiveSection,
      });
      if (
        restoredInvestigation &&
        currentState.investigation === null &&
        isActiveStatus(restoredInvestigation.status)
      ) {
        startPolling(
          restoredInvestigation.id,
          currentKey,
          investigationRequestToken,
          0,
          true,
        );
      }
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
      const cachedInvestigation = parsedUrl.supported
        ? prevState.investigationCache[nextKey] ?? null
        : null;
      const demoListing = getCuratedDemoListing(
        parsedUrl,
        cachedInvestigation?.listing_id,
      );
      const isQuickCommerce =
        parsedUrl.supported && parsedUrl.requiresPincode;
      const isCachedFood =
        cachedInvestigation?.spec_result?.identity?.category === 'packaged_food' ||
        Boolean(cachedInvestigation?.spec_result?.food_check);
      const hasLabTab = Boolean(demoListing) || isQuickCommerce || isCachedFood;
      let nextSection: NavSection = currentSection;
      if (demoListing) {
        if (currentSection === 'costs' || currentSection === 'compare') {
          nextSection = 'lab';
        }
      } else if (
        (hasLabTab && currentSection === 'costs') ||
        (!hasLabTab && currentSection === 'lab')
      ) {
        nextSection = 'overview';
      }
      const prevDomain = getDomainModeForContext(
        prevState.parsedUrl,
        prevState.investigation,
      );
      const nextDomain = getDomainModeForContext(parsedUrl, cachedInvestigation);
      const domainChanged =
        prevDomain !== 'all' && nextDomain !== 'all' && prevDomain !== nextDomain;
      const shouldClearCompare = domainChanged || Boolean(demoListing);
      if (shouldClearCompare) {
        invalidateCompareRequests();
      }
      const isNextSubmitting = Boolean(
        parsedUrl.supported && prevState.submittingByKey[nextKey],
      );
      set({
        activeTabUrl: url,
        activeTabTitle: title,
        parsedUrl,
        activeSection: nextSection,
        detectedLat: null,
        detectedLng: null,
        investigation: cachedInvestigation,
        isSubmitting: isNextSubmitting,
        isRecalculatingCosts: false,
        investigationError: null,
        ...(shouldClearCompare
          ? {
              selectedCompareIds: [],
              compareResult: null,
              isLoadingCompare: false,
              compareError: null,
            }
          : {}),
      });
      if (cachedInvestigation && isActiveStatus(cachedInvestigation.status)) {
        startPolling(
          cachedInvestigation.id,
          nextKey,
          investigationRequestToken,
          0,
          true,
        );
      }
    },

    setActiveSection: (section: NavSection) => {
      const state = get();
      const isCuratedDemo =
        getCuratedDemoListing(state.parsedUrl, state.investigation?.listing_id) !==
        null;
      let normalized: NavSection = section === 'specs' ? 'overview' : section;
      if (isCuratedDemo && (normalized === 'costs' || normalized === 'compare')) {
        normalized = 'lab';
      }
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
        activeTabTitle,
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
      const reqProductKey = getProductKey(parsedUrl, activeTabUrl);
      const reqKeyToken = nextProductRequestToken(reqProductKey);
      setKeySubmitting(reqProductKey, true);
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
          activeTabTitle || null,
        );
        if (reqKeyToken !== getProductRequestToken(reqProductKey)) {
          return;
        }
        setKeySubmitting(reqProductKey, false);
        // Save in-progress OR completed result to per-product cache even if the user switched tabs
        rememberInvestigation(reqProductKey, result);

        const resolvedPin = result.listing?.pincode ?? '';
        if (resolvedPin && isValidPincode(resolvedPin) && !get().deliveryPincode) {
          void get().autoFillDeliveryPincode(resolvedPin);
        }

        // Only update visible UI and start polling if the user is currently viewing this product
        if (
          getProductKey(get().parsedUrl, get().activeTabUrl) !== reqProductKey
        ) {
          return;
        }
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
          startPolling(result.id, reqProductKey, investigationRequestToken);
        }
      } catch (err) {
        if (reqKeyToken !== getProductRequestToken(reqProductKey)) {
          return;
        }
        setKeySubmitting(reqProductKey, false);
        if (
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
      const reqProductKey = getProductKey(parsedUrl, activeTabUrl);
      const reqKeyToken = nextProductRequestToken(reqProductKey);
      setKeySubmitting(reqProductKey, true);
      set({
        isSubmitting: true,
        isRecalculatingCosts: false,
        investigationError: null,
      });

      try {
        const result = await retryInvestigation(backendUrl, investigation.id);
        if (reqKeyToken !== getProductRequestToken(reqProductKey)) {
          return;
        }
        setKeySubmitting(reqProductKey, false);
        rememberInvestigation(reqProductKey, result);
        if (
          getProductKey(get().parsedUrl, get().activeTabUrl) !== reqProductKey
        ) {
          return;
        }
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
          startPolling(result.id, reqProductKey, investigationRequestToken);
        }
      } catch (err) {
        if (reqKeyToken !== getProductRequestToken(reqProductKey)) {
          return;
        }
        setKeySubmitting(reqProductKey, false);
        if (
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
        rememberInvestigation(reqProductKey, updated);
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
