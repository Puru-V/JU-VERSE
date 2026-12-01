import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CompareResponse,
  InvestigationResponse,
  RecentInvestigationItem,
} from '@/lib/apiClient';
import { useAppStore } from '@/store/useAppStore';

const URL_A = 'https://www.amazon.in/dp/B0PRODA001';
const URL_B = 'https://www.amazon.in/dp/B0PRODB002';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeInvestigation(
  id: string,
  url: string,
  listingId: string,
  status: InvestigationResponse['status'] = 'completed',
  preset: 'light' | 'moderate' | 'heavy' = 'moderate',
): InvestigationResponse {
  return {
    id,
    marketplace: 'amazon_in',
    listing_id: listingId,
    canonical_url: url,
    status,
    progress_pct: status === 'completed' ? 100 : 25,
    reused: false,
    deduplicated: false,
    storage_backend: 'memory',
    listing: {
      marketplace: 'amazon_in',
      listing_id: listingId,
      canonical_url: url,
      title: `Product ${listingId}`,
      brand: 'TestBrand',
      model_number: listingId,
      price_inr: 50000,
      currency: 'INR',
      image_url: null,
      specs: {},
      highlights: [],
      fetched_at: '2026-11-30T12:00:00Z',
    },
    spec_result: null,
    cost_result: {
      category: 'laptops',
      currency: 'INR',
      selected_preset: preset,
      available_presets: [],
      upfront_price_inr: 50000,
      missing_essentials_inr: 0,
      year_1_total_inr: 52000,
      year_3_total_inr: 56000,
      year_5_total_inr: 60000,
      ongoing_3yr_inr: 6000,
      ongoing_5yr_inr: 10000,
      monthly_effective_3yr_inr: 1556,
      cost_driver_summary: 'summary',
      breakdown: [],
      yearly_projection: [],
      assumptions: [],
      computed_at: '2026-11-30T12:00:00Z',
    },
    sources: [],
    error_code: null,
    error_message: null,
    created_at: '2026-11-30T12:00:00Z',
    updated_at: '2026-11-30T12:00:00Z',
    completed_at: status === 'completed' ? '2026-11-30T12:00:10Z' : null,
    expires_at: null,
  };
}

const RECENT_LAPTOPS: RecentInvestigationItem[] = [
  {
    investigation_id: 'lap-1',
    marketplace: 'amazon_in',
    listing_id: 'B0LAP1',
    canonical_url: 'https://www.amazon.in/dp/B0LAP1',
    title: 'HP Professional 15',
    brand: 'HP',
    category: 'laptops',
    category_available: true,
    price_available: true,
    cost_basis_note: null,
    upfront_price_inr: 47600,
    year_3_tco_inr: 55719,
    spec_verdict: 'partial',
    completed_at: '2026-11-30T14:00:00Z',
  },
  {
    investigation_id: 'lap-2',
    marketplace: 'amazon_in',
    listing_id: 'B0LAP2',
    canonical_url: 'https://www.amazon.in/dp/B0LAP2',
    title: 'Lenovo V15 G4',
    brand: 'Lenovo',
    category: 'laptops',
    category_available: true,
    price_available: true,
    cost_basis_note: null,
    upfront_price_inr: 50590,
    year_3_tco_inr: 58709,
    spec_verdict: 'partial',
    completed_at: '2026-11-30T13:40:00Z',
  },
  {
    investigation_id: 'lap-3',
    marketplace: 'amazon_in',
    listing_id: 'B0LAP3',
    canonical_url: 'https://www.amazon.in/dp/B0LAP3',
    title: 'Dell Inspiron 15',
    brand: 'Dell',
    category: 'laptops',
    category_available: true,
    price_available: true,
    cost_basis_note: null,
    upfront_price_inr: 52000,
    year_3_tco_inr: 60119,
    spec_verdict: 'verified',
    completed_at: '2026-11-30T13:30:00Z',
  },
];

function makeCompareResponse(
  ids: string[],
  preset: 'light' | 'moderate' | 'heavy' = 'moderate',
): CompareResponse {
  return {
    preset,
    category: 'laptops',
    currency: 'INR',
    items: ids.map((id) => ({
      investigation_id: id,
      short_label: `${id} (AMZ)`,
      marketplace: 'amazon_in',
      listing_id: id,
      canonical_url: `https://www.amazon.in/dp/${id}`,
      title: `Laptop ${id}`,
      brand: 'Brand',
      category: 'laptops',
      price_available: true,
      cost_basis_note: null,
      upfront_price_inr: 50000,
      year_1_tco_inr: 52000,
      year_3_tco_inr: 56000,
      year_5_tco_inr: 60000,
      ongoing_3yr_inr: 6000,
      monthly_effective_3yr_inr: 1556,
      spec_verdict: 'partial',
      matched_claims: 1,
      contradiction_claims: 0,
      hidden_limitations_count: 0,
      sources: [],
    })),
    rows: [],
    key_spec_rows: [],
    detail_rows: [],
    full_spec_rows: [],
    lowest_upfront_id: ids[0] ?? null,
    lowest_3yr_tco_id: ids[0] ?? null,
    most_verified_id: null,
    takeaway: `Takeaway for ${ids.join('+')} (${preset})`,
  };
}

function resetStore() {
  useAppStore.getState().setActiveTab('', '');
  useAppStore.setState({
    backendUrl: 'http://localhost:8000',
    activeTabUrl: '',
    activeTabTitle: '',
    investigation: null,
    investigationCache: {},
    submittingByKey: {},
    isSubmitting: false,
    isRecalculatingCosts: false,
    investigationError: null,
    recentInvestigations: [],
    selectedCompareIds: [],
    comparePreset: 'moderate',
    compareResult: null,
    isLoadingCompare: false,
    compareError: null,
  });
}

describe('stale investigation & compare response guards', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetStore();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    resetStore();
  });

  it('discards delayed Investigate success from product A after switching to product B and never restarts polling for A', async () => {
    const deferredA = createDeferred<Response>();
    const fetchSpy = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/investigations')) {
        return deferredA.promise;
      }
      return Promise.resolve(
        makeJsonResponse(makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'completed')),
      );
    });
    vi.stubGlobal('fetch', fetchSpy);

    const store = useAppStore.getState();
    store.setActiveTab(URL_A, 'Product A');
    const reqA = useAppStore.getState().investigateCurrentProduct();
    expect(useAppStore.getState().isSubmitting).toBe(true);

    // Switch to product B before A's POST returns
    useAppStore.getState().setActiveTab(URL_B, 'Product B');
    expect(useAppStore.getState().isSubmitting).toBe(false);
    expect(useAppStore.getState().investigation).toBeNull();

    // Product A responds late with an active queued job
    deferredA.resolve(
      makeJsonResponse(makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'queued'), 202),
    );
    await reqA;

    // Product A must NOT leak into Product B or start polling
    expect(useAppStore.getState().activeTabUrl).toBe(URL_B);
    expect(useAppStore.getState().investigation).toBeNull();
    expect(useAppStore.getState().isSubmitting).toBe(false);

    await vi.advanceTimersByTimeAsync(5000);
    // Only the initial POST should have been sent; no GET polling calls for inv-a
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('discards delayed Investigate error from product A after switching to product B', async () => {
    const deferredA = createDeferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => deferredA.promise),
    );

    useAppStore.getState().setActiveTab(URL_A, 'Product A');
    const reqA = useAppStore.getState().investigateCurrentProduct();

    useAppStore.getState().setActiveTab(URL_B, 'Product B');

    deferredA.resolve(makeJsonResponse({ message: 'Upstream scrape failed for A' }, 502));
    await reqA;

    expect(useAppStore.getState().investigationError).toBeNull();
    expect(useAppStore.getState().isSubmitting).toBe(false);
  });

  it('discards delayed Retry success and error from product A after switching to product B', async () => {
    // 1. Delayed Retry success
    const deferredRetryOk = createDeferred<Response>();
    const fetchSpy = vi.fn(() => deferredRetryOk.promise);
    vi.stubGlobal('fetch', fetchSpy);

    useAppStore.getState().setActiveTab(URL_A, 'Product A');
    useAppStore.setState({
      investigation: makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'failed'),
    });

    const retryReq = useAppStore.getState().retryCurrentInvestigation();
    expect(useAppStore.getState().isSubmitting).toBe(true);

    useAppStore.getState().setActiveTab(URL_B, 'Product B');
    expect(useAppStore.getState().isSubmitting).toBe(false);

    deferredRetryOk.resolve(
      makeJsonResponse(makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'queued'), 202),
    );
    await retryReq;

    expect(useAppStore.getState().investigation).toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // 2. Delayed Retry error
    const deferredRetryErr = createDeferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => deferredRetryErr.promise),
    );

    useAppStore.getState().setActiveTab(URL_A, 'Product A');
    useAppStore.setState({
      investigation: makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'failed'),
    });
    const retryErrReq = useAppStore.getState().retryCurrentInvestigation();

    useAppStore.getState().setActiveTab(URL_B, 'Product B');
    deferredRetryErr.resolve(makeJsonResponse({ message: 'Retry failed for A' }, 500));
    await retryErrReq;

    expect(useAppStore.getState().investigationError).toBeNull();
    expect(useAppStore.getState().investigation).toBeNull();
  });

  it('clears cost loading state on tab switch and discards delayed cost recalculation success and error from product A', async () => {
    // 1. Delayed cost recalculation success
    const deferredCostOk = createDeferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => deferredCostOk.promise),
    );

    useAppStore.getState().setActiveTab(URL_A, 'Product A');
    useAppStore.setState({
      investigation: makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'completed', 'moderate'),
    });

    const costReq = useAppStore.getState().selectUsagePreset('heavy');
    expect(useAppStore.getState().isRecalculatingCosts).toBe(true);

    // Switching to product B must immediately clear isRecalculatingCosts
    useAppStore.getState().setActiveTab(URL_B, 'Product B');
    expect(useAppStore.getState().isRecalculatingCosts).toBe(false);

    deferredCostOk.resolve(
      makeJsonResponse(makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'completed', 'heavy')),
    );
    await costReq;

    expect(useAppStore.getState().investigation).toBeNull();
    expect(useAppStore.getState().isRecalculatingCosts).toBe(false);

    // 2. Delayed cost recalculation error
    const deferredCostErr = createDeferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => deferredCostErr.promise),
    );

    useAppStore.getState().setActiveTab(URL_A, 'Product A');
    useAppStore.setState({
      investigation: makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'completed', 'moderate'),
    });
    const costErrReq = useAppStore.getState().selectUsagePreset('light');

    useAppStore.getState().setActiveTab(URL_B, 'Product B');
    deferredCostErr.resolve(makeJsonResponse({ message: 'Cost error for A' }, 500));
    await costErrReq;

    expect(useAppStore.getState().investigationError).toBeNull();
    expect(useAppStore.getState().isRecalculatingCosts).toBe(false);
  });

  it('discards delayed Compare response when selection is cleared while Compare is loading', async () => {
    const deferredCompare = createDeferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => deferredCompare.promise),
    );

    useAppStore.setState({
      recentInvestigations: RECENT_LAPTOPS,
      selectedCompareIds: ['lap-1', 'lap-2'],
      comparePreset: 'moderate',
    });

    const req = useAppStore.getState().runComparison();
    expect(useAppStore.getState().isLoadingCompare).toBe(true);

    // User clears selection while Compare is still in flight
    useAppStore.getState().clearCompareSelection();
    expect(useAppStore.getState().selectedCompareIds).toEqual([]);
    expect(useAppStore.getState().isLoadingCompare).toBe(false);
    expect(useAppStore.getState().compareResult).toBeNull();

    // Delayed response arrives and must be discarded
    deferredCompare.resolve(
      makeJsonResponse(makeCompareResponse(['lap-1', 'lap-2'], 'moderate')),
    );
    await req;

    expect(useAppStore.getState().compareResult).toBeNull();
    expect(useAppStore.getState().isLoadingCompare).toBe(false);
  });

  it('discards delayed Compare response and error when selection or usage preset changes mid-flight', async () => {
    const deferredFirst = createDeferred<Response>();
    const deferredSecond = createDeferred<Response>();
    let callIdx = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        callIdx += 1;
        return callIdx === 1 ? deferredFirst.promise : deferredSecond.promise;
      }),
    );

    useAppStore.setState({
      recentInvestigations: RECENT_LAPTOPS,
      selectedCompareIds: ['lap-1', 'lap-2'],
      comparePreset: 'moderate',
    });

    // Start first Compare (lap-1 + lap-2, moderate)
    const firstReq = useAppStore.getState().runComparison('moderate');
    expect(useAppStore.getState().isLoadingCompare).toBe(true);

    // User switches preset to heavy before first finishes
    const secondReq = useAppStore.getState().runComparison('heavy');

    // Second request finishes FIRST with heavy result
    deferredSecond.resolve(
      makeJsonResponse(makeCompareResponse(['lap-1', 'lap-2'], 'heavy')),
    );
    await secondReq;
    expect(useAppStore.getState().compareResult?.preset).toBe('heavy');

    // First (stale moderate) request finishes LATE — must NOT overwrite heavy result
    deferredFirst.resolve(
      makeJsonResponse(makeCompareResponse(['lap-1', 'lap-2'], 'moderate')),
    );
    await firstReq;
    expect(useAppStore.getState().compareResult?.preset).toBe('heavy');
    expect(useAppStore.getState().compareResult?.takeaway).toContain('(heavy)');

    // Now test changing selection mid-flight while a Compare error returns late
    const deferredErr = createDeferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => deferredErr.promise),
    );
    const thirdReq = useAppStore.getState().runComparison('heavy');
    useAppStore.getState().toggleCompareId('lap-3');
    expect(useAppStore.getState().selectedCompareIds).toEqual([
      'lap-1',
      'lap-2',
      'lap-3',
    ]);
    expect(useAppStore.getState().isLoadingCompare).toBe(false);

    deferredErr.resolve(makeJsonResponse({ message: 'Old compare failed' }, 500));
    await thirdReq;
    expect(useAppStore.getState().compareError).toBeNull();
  });

  it('preserves investigation data when in-page clicks change Amazon query params, ref path, or hash on the same product', () => {
    const initialUrl =
      'https://www.amazon.in/Canon-PIXMA-E477-Inkjet-Colour/dp/B0PRODA001/?th=1';
    useAppStore.getState().setActiveTab(initialUrl, 'Canon PIXMA E477');
    const completed = makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'completed');
    useAppStore.setState({ investigation: completed });

    // Clicking reviews / specs / gallery / coupons mutates hash, query params, and /ref=...
    useAppStore
      .getState()
      .setActiveTab(
        'https://www.amazon.in/Canon-PIXMA-E477-Inkjet-Colour/dp/B0PRODA001/ref=dp_atch_dss_lol?th=1&psc=1#customerReviews',
        'Canon PIXMA E477',
      );
    expect(useAppStore.getState().investigation?.id).toBe('inv-a');

    useAppStore
      .getState()
      .setActiveTab(
        'https://www.amazon.in/gp/product/B0PRODA001?ref_=pd_rhf_dp#productDetails',
        '',
      );
    expect(useAppStore.getState().investigation?.id).toBe('inv-a');
    expect(useAppStore.getState().activeTabTitle).toBe('Canon PIXMA E477');
  });

  it('keeps in-flight investigation and polling alive when the user clicks buttons on the same product page', async () => {
    const deferredCreate = createDeferred<Response>();
    const fetchSpy = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/investigations')) {
        return deferredCreate.promise;
      }
      return Promise.resolve(
        makeJsonResponse(makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'completed')),
      );
    });
    vi.stubGlobal('fetch', fetchSpy);

    useAppStore
      .getState()
      .setActiveTab('https://www.amazon.in/Canon-E477/dp/B0PRODA001?th=1', 'Canon E477');
    const req = useAppStore.getState().investigateCurrentProduct();

    // User clicks an in-page button while request is still in flight
    useAppStore
      .getState()
      .setActiveTab(
        'https://www.amazon.in/Canon-E477/dp/B0PRODA001/ref=sr_1_1?psc=1#reviews',
        'Canon E477',
      );
    expect(useAppStore.getState().isSubmitting).toBe(true);

    deferredCreate.resolve(
      makeJsonResponse(makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'queued'), 202),
    );
    await req;
    expect(useAppStore.getState().investigation?.status).toBe('queued');

    // User clicks another button while polling
    useAppStore
      .getState()
      .setActiveTab(
        'https://www.amazon.in/Canon-E477/dp/B0PRODA001?th=1#technicalSpecifications',
        'Canon E477',
      );
    await vi.advanceTimersByTimeAsync(1100);
    expect(useAppStore.getState().investigation?.status).toBe('completed');
    expect(useAppStore.getState().investigation?.id).toBe('inv-a');
  });

  it('restores cached investigation when navigating away to another product and returning', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          makeJsonResponse(makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'completed')),
        ),
      ),
    );

    useAppStore.getState().setActiveTab(URL_A, 'Product A');
    await useAppStore.getState().investigateCurrentProduct();
    expect(useAppStore.getState().investigation?.id).toBe('inv-a');

    // Navigate to Product B -> clears active view (B not cached)
    useAppStore.getState().setActiveTab(URL_B, 'Product B');
    expect(useAppStore.getState().investigation).toBeNull();

    // Return to Product A (even with different query params) -> immediately restored
    useAppStore
      .getState()
      .setActiveTab(`${URL_A}?ref_=nav_back#top`, 'Product A');
    expect(useAppStore.getState().investigation?.id).toBe('inv-a');
  });

  it('preserves Flipkart data across tracking query changes but switches when pid changes', () => {
    const fkUrl1 =
      'https://www.flipkart.com/canon-pixma-e477/p/itm123456?pid=PRNE477BLK&lid=LST1&q=printer';
    const fkUrlSamePid =
      'https://www.flipkart.com/canon-pixma-e477/p/itm123456?pid=PRNE477BLK&otracker=reviews#reviews';
    const fkUrlOtherPid =
      'https://www.flipkart.com/canon-pixma-e477/p/itm123456?pid=PRNE477WHT&lid=LST2';

    useAppStore.getState().setActiveTab(fkUrl1, 'Canon E477 Black');
    useAppStore.setState({
      investigation: makeInvestigation('inv-fk', fkUrl1, 'PRNE477BLK', 'completed'),
    });

    useAppStore.getState().setActiveTab(fkUrlSamePid, 'Canon E477 Black');
    expect(useAppStore.getState().investigation?.id).toBe('inv-fk');

    useAppStore.getState().setActiveTab(fkUrlOtherPid, 'Canon E477 White');
    expect(useAppStore.getState().investigation).toBeNull();
  });

  it('preserves in-progress investigation across tab switches and immediately resumes polling on return', async () => {
    let pollCalls = 0;
    const fetchSpy = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/investigations')) {
        return Promise.resolve(
          makeJsonResponse(
            makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'fetching_listing'),
            202,
          ),
        );
      }
      pollCalls += 1;
      return Promise.resolve(
        makeJsonResponse(
          makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'completed'),
        ),
      );
    });
    vi.stubGlobal('fetch', fetchSpy);

    // Start checking Product A -> backend returns active fetching_listing
    useAppStore.getState().setActiveTab(URL_A, 'Product A');
    await useAppStore.getState().investigateCurrentProduct();
    expect(useAppStore.getState().investigation?.status).toBe('fetching_listing');

    // Switch away to Product B while A is still in progress
    useAppStore.getState().setActiveTab(URL_B, 'Product B');
    expect(useAppStore.getState().investigation).toBeNull();

    // No background polling for A while user is on B
    await vi.advanceTimersByTimeAsync(3000);
    expect(pollCalls).toBe(0);

    // Switch BACK to Product A -> immediately restores in-progress state & resumes polling
    useAppStore.getState().setActiveTab(URL_A, 'Product A');
    expect(useAppStore.getState().investigation?.id).toBe('inv-a');
    expect(useAppStore.getState().investigation?.status).toBe('fetching_listing');

    // Immediate resume poll runs at 0ms and fetches completed result
    await vi.advanceTimersByTimeAsync(10);
    expect(pollCalls).toBe(1);
    expect(useAppStore.getState().investigation?.status).toBe('completed');
  });

  it('preserves progress when user switches tabs while initial Check POST is still in flight', async () => {
    const deferredCreate = createDeferred<Response>();
    const fetchSpy = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/investigations')) {
        return deferredCreate.promise;
      }
      return Promise.resolve(
        makeJsonResponse(
          makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'completed'),
        ),
      );
    });
    vi.stubGlobal('fetch', fetchSpy);

    // Click Check on Product A, then immediately switch to B before POST responds
    useAppStore.getState().setActiveTab(URL_A, 'Product A');
    const reqA = useAppStore.getState().investigateCurrentProduct();
    useAppStore.getState().setActiveTab(URL_B, 'Product B');
    expect(useAppStore.getState().isSubmitting).toBe(false);

    // Switch back to A while POST is STILL in flight -> shows submitting spinner
    useAppStore.getState().setActiveTab(URL_A, 'Product A');
    expect(useAppStore.getState().isSubmitting).toBe(true);

    // Switch away to B again, and let POST resolve while on B
    useAppStore.getState().setActiveTab(URL_B, 'Product B');
    deferredCreate.resolve(
      makeJsonResponse(
        makeInvestigation('inv-a', URL_A, 'B0PRODA001', 'verifying_specs'),
        202,
      ),
    );
    await reqA;

    // Product B must remain untouched
    expect(useAppStore.getState().investigation).toBeNull();
    expect(useAppStore.getState().isSubmitting).toBe(false);

    // Return to Product A -> restores verifying_specs and immediately resumes polling to completed
    useAppStore.getState().setActiveTab(URL_A, 'Product A');
    expect(useAppStore.getState().investigation?.status).toBe('verifying_specs');
    await vi.advanceTimersByTimeAsync(10);
    expect(useAppStore.getState().investigation?.status).toBe('completed');
  });
});
