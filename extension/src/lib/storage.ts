import type { InvestigationResponse } from '@/lib/apiClient';

const STORAGE_KEY_BACKEND_URL = 'ju_verse_backend_url';
const STORAGE_KEY_DELIVERY_PINCODE = 'ju_verse_delivery_pincode';
const STORAGE_KEY_SESSION_INVESTIGATIONS = 'parakh360_session_investigations';
const MAX_CACHED_INVESTIGATIONS = 20;

export const DEFAULT_BACKEND_URL =
  (import.meta.env?.VITE_API_BASE_URL as string | undefined)?.trim() ||
  'http://localhost:8000';

export function normalizeBackendUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function getBackendUrl(): Promise<string> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    const result = await chrome.storage.local.get(STORAGE_KEY_BACKEND_URL);
    const saved = result[STORAGE_KEY_BACKEND_URL];
    if (typeof saved === 'string' && saved.trim().length > 0) {
      return normalizeBackendUrl(saved);
    }
  }
  return normalizeBackendUrl(DEFAULT_BACKEND_URL);
}

export async function setBackendUrl(url: string): Promise<string> {
  const normalized = normalizeBackendUrl(url) || normalizeBackendUrl(DEFAULT_BACKEND_URL);
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ [STORAGE_KEY_BACKEND_URL]: normalized });
  }
  return normalized;
}

export async function getDeliveryPincode(): Promise<string> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    const result = await chrome.storage.local.get(STORAGE_KEY_DELIVERY_PINCODE);
    const saved = result[STORAGE_KEY_DELIVERY_PINCODE];
    if (typeof saved === 'string') {
      return saved.trim();
    }
  }
  return '';
}

export async function setDeliveryPincode(pincode: string): Promise<string> {
  const cleaned = pincode.replace(/\D/g, '').slice(0, 6);
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ [STORAGE_KEY_DELIVERY_PINCODE]: cleaned });
  }
  return cleaned;
}

export function pruneInvestigationCache(
  cache: Record<string, InvestigationResponse>,
): Record<string, InvestigationResponse> {
  const entries = Object.entries(cache);
  if (entries.length <= MAX_CACHED_INVESTIGATIONS) {
    return cache;
  }
  return Object.fromEntries(entries.slice(entries.length - MAX_CACHED_INVESTIGATIONS));
}

export async function getSessionInvestigationCache(): Promise<
  Record<string, InvestigationResponse>
> {
  if (typeof chrome !== 'undefined' && chrome.storage?.session) {
    try {
      const result = await chrome.storage.session.get(
        STORAGE_KEY_SESSION_INVESTIGATIONS,
      );
      const saved = result[STORAGE_KEY_SESSION_INVESTIGATIONS];
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        return saved as Record<string, InvestigationResponse>;
      }
    } catch {
      // Session storage unavailable or unreadable — fall back to empty cache
    }
  }
  return {};
}

export async function saveSessionInvestigationCache(
  cache: Record<string, InvestigationResponse>,
): Promise<void> {
  if (typeof chrome !== 'undefined' && chrome.storage?.session) {
    try {
      await chrome.storage.session.set({
        [STORAGE_KEY_SESSION_INVESTIGATIONS]: pruneInvestigationCache(cache),
      });
    } catch {
      // Ignore quota/session storage write errors; in-memory cache still holds the data
    }
  }
}
