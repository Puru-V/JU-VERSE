import { describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  fetchHealth,
  fetchSystemStatus,
  validateProductOnBackend,
} from '@/lib/apiClient';

describe('apiClient', () => {
  it('fetches health response', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'ok',
          service: 'JU-VERSE API',
          version: '0.1.0',
          timestamp: '2026-11-30T10:00:00Z',
        }),
        { status: 200 },
      ),
    );

    const result = await fetchHealth('http://localhost:8000', mockFetch);
    expect(result.status).toBe('ok');
    expect(mockFetch).toHaveBeenCalledWith(
      'http://localhost:8000/health',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('fetches system status response', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'ok',
          service: 'JU-VERSE API',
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
});
