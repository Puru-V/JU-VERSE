import type { Marketplace } from './urlParser';

export interface HealthResponse {
  status: 'ok';
  service: string;
  version: string;
  timestamp: string;
}

export interface SystemStatusResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  environment: string;
  phase: string;
  database: {
    configured: boolean;
    status: 'not_configured' | 'connected' | 'error';
    detail: string | null;
  };
  scrapingdog: {
    configured: boolean;
    base_url: string;
  };
  timestamp: string;
}

export interface ProductValidateResponse {
  supported: true;
  marketplace: Marketplace;
  product_id: string;
  canonical_url: string;
  phase: string;
  message: string;
}

export class ApiClientError extends Error {
  statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'ApiClientError';
    this.statusCode = statusCode;
  }
}

async function requestJson<T>(
  baseUrl: string,
  path: string,
  init?: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const url = `${baseUrl.replace(/\/+$/, '')}${path}`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new ApiClientError(
      `Unable to reach backend at ${baseUrl}. Confirm FastAPI is running locally.`,
    );
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // Non-JSON response handled below
  }

  if (!response.ok) {
    const detail =
      typeof data === 'object' && data !== null && 'message' in data
        ? String((data as { message: unknown }).message)
        : `Backend returned HTTP ${response.status}.`;
    throw new ApiClientError(detail, response.status);
  }

  return data as T;
}

export function fetchHealth(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<HealthResponse> {
  return requestJson<HealthResponse>(baseUrl, '/health', { method: 'GET' }, fetchImpl);
}

export function fetchSystemStatus(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SystemStatusResponse> {
  return requestJson<SystemStatusResponse>(
    baseUrl,
    '/api/v1/status',
    { method: 'GET' },
    fetchImpl,
  );
}

export function validateProductOnBackend(
  baseUrl: string,
  productUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ProductValidateResponse> {
  return requestJson<ProductValidateResponse>(
    baseUrl,
    '/api/v1/products/validate',
    {
      method: 'POST',
      body: JSON.stringify({ url: productUrl }),
    },
    fetchImpl,
  );
}
