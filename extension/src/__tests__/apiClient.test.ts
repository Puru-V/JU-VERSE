import { describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  compareInvestigations,
  createInvestigation,
  fetchHealth,
  fetchRecentInvestigations,
  fetchSystemStatus,
  getInvestigation,
  recalculateInvestigationCosts,
  retryInvestigation,
  validateProductOnBackend,
} from '@/lib/apiClient';

describe('apiClient', () => {
  it('fetches health response', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'ok',
          service: 'Parakh360 API',
          version: '0.1.0',
          timestamp: '2026-11-30T10:00:00Z',
        }),
        { status: 200 },
      ),
    );

    const result = await fetchHealth('http://localhost:8000', mockFetch);
    expect(result.status).toBe('ok');
  });

  it('fetches system status response', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'ok',
          service: 'Parakh360 API',
          version: '0.1.0',
          environment: 'development',
          phase: 'phase-1-foundation',
          database: { configured: false, status: 'not_configured', detail: null },
          scrapingdog: { configured: false, base_url: 'https://api.scrapingdog.com' },
          timestamp: '2026-11-30T10:00:00Z',
        }),
        { status: 200 },
      ),
    );

    const status = await fetchSystemStatus('http://localhost:8000/', mockFetch);
    expect(status.database.status).toBe('not_configured');
  });

  it('posts product url for backend validation and surfaces HTTP errors', async () => {
    const okFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          supported: true,
          marketplace: 'amazon_in',
          product_id: 'B0CHX2F5QT',
          canonical_url: 'https://www.amazon.in/dp/B0CHX2F5QT',
          phase: 'phase-1-foundation',
          message: 'Product URL verified by backend.',
        }),
        { status: 200 },
      ),
    );

    const validated = await validateProductOnBackend(
      'http://localhost:8000',
      'https://www.amazon.in/dp/B0CHX2F5QT',
      okFetch,
    );
    expect(validated.product_id).toBe('B0CHX2F5QT');

    const failFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Not a product page.' }), {
        status: 422,
      }),
    );

    await expect(
      validateProductOnBackend(
        'http://localhost:8000',
        'https://www.amazon.in/s?k=phone',
        failFetch,
      ),
    ).rejects.toThrow(ApiClientError);
  });

  it('creates, polls, and retries investigations', async () => {
    const payload = {
      id: 'inv-123',
      marketplace: 'amazon_in',
      listing_id: 'B0CHX2F5QT',
      canonical_url: 'https://www.amazon.in/dp/B0CHX2F5QT',
      status: 'completed',
      progress_pct: 100,
      reused: false,
      deduplicated: false,
      storage_backend: 'memory',
      listing: {
        marketplace: 'amazon_in',
        listing_id: 'B0CHX2F5QT',
        canonical_url: 'https://www.amazon.in/dp/B0CHX2F5QT',
        title: 'Apple iPhone 15 (128 GB) - Black',
        brand: 'Apple',
        model_number: 'MTP03HN/A',
        price_inr: 59900,
        currency: 'INR',
        image_url: null,
        specs: { Brand: 'Apple' },
        highlights: ['48MP camera'],
        fetched_at: '2026-11-30T11:30:00Z',
      },
      spec_result: {
        identity: {
          brand: 'Apple',
          model: 'iPhone 15',
          model_number: 'MTP03HN/A',
          regional_variant: 'India (HN/A)',
          category: 'smartphones',
          variant_match_status: 'exact',
          variant_warning: null,
        },
        verdict: 'verified',
        summary: 'Verified 1 claim against Apple India specs.',
        counts: { matched: 1, contradiction: 0, ambiguous: 0, unverified: 0 },
        claims: [
          {
            attribute: 'Storage',
            marketplace_value: '128 GB',
            official_value: '128 GB, 256 GB, 512 GB',
            status: 'Matched',
            severity: 'info',
            explanation: 'Marketplace storage matches official Apple specs.',
            evidence_url: 'https://www.apple.com/in/iphone-15/specs/',
            evidence_snippet: 'Capacity: 128 GB, 256 GB, 512 GB',
            retrieved_at: '2026-11-30T11:30:01Z',
          },
        ],
        internal_contradictions: [],
        hidden_limitations: [],
        manufacturer_cache_hit: false,
        llm_provider_used: null,
        verified_at: '2026-11-30T11:30:01Z',
      },
      cost_result: null,
      sources: [
        {
          title: 'Amazon India Listing',
          url: 'https://www.amazon.in/dp/B0CHX2F5QT',
          source_type: 'marketplace_listing',
          marketplace: 'amazon_in',
          fetched_at: '2026-11-30T11:30:00Z',
        },
      ],
      error_code: null,
      error_message: null,
      created_at: '2026-11-30T11:30:00Z',
      updated_at: '2026-11-30T11:30:01Z',
      completed_at: '2026-11-30T11:30:01Z',
      expires_at: '2026-12-01T11:30:01Z',
    };

    const mockFetch = vi.fn().mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify(payload), { status: 200 })),
    );

    const created = await createInvestigation(
      'http://localhost:8000',
      'https://www.amazon.in/dp/B0CHX2F5QT',
      false,
      mockFetch,
    );
    expect(created.id).toBe('inv-123');
    expect(created.spec_result?.verdict).toBe('verified');
    expect(created.spec_result?.claims[0].status).toBe('Matched');
    expect(created.cost_result).toBeNull();

    const polled = await getInvestigation(
      'http://localhost:8000',
      'inv-123',
      mockFetch,
    );
    expect(polled.listing?.price_inr).toBe(59900);

    const retried = await retryInvestigation(
      'http://localhost:8000',
      'inv-123',
      mockFetch,
    );
    expect(retried.status).toBe('completed');

    const recalc = await recalculateInvestigationCosts(
      'http://localhost:8000',
      'inv-123',
      'heavy',
      mockFetch,
    );
    expect(recalc.id).toBe('inv-123');
    expect(mockFetch).toHaveBeenLastCalledWith(
      'http://localhost:8000/api/v1/investigations/inv-123/costs',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ preset: 'heavy' }),
      }),
    );

    const recentFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([]), { status: 200 }),
    );
    const recent = await fetchRecentInvestigations('http://localhost:8000', 10, recentFetch);
    expect(recent).toEqual([]);

    const compareFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          preset: 'moderate',
          currency: 'INR',
          items: [],
          rows: [],
          lowest_upfront_id: null,
          lowest_3yr_tco_id: null,
          most_verified_id: null,
          takeaway: 'ok',
        }),
        { status: 200 },
      ),
    );
    const comp = await compareInvestigations(
      'http://localhost:8000',
      ['a', 'b'],
      'moderate',
      compareFetch,
    );
    expect(comp.takeaway).toBe('ok');
  });

  it('sends lat/lng location when pincode is omitted for quick-commerce listings', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'inv-geo', status: 'queued' }), {
        status: 200,
      }),
    );

    await createInvestigation(
      'http://localhost:8000',
      'https://instamart.in/p/amul-high-protein-blueberry-shake-20g-protein-FRD68HUW2P',
      false,
      mockFetch,
      null,
      24.598284,
      73.724249,
    );

    expect(mockFetch).toHaveBeenCalledWith(
      'http://localhost:8000/api/v1/investigations',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          url: 'https://instamart.in/p/amul-high-protein-blueberry-shake-20g-protein-FRD68HUW2P',
          force_refresh: false,
          lat: 24.598284,
          lng: 73.724249,
        }),
      }),
    );
  });
});
