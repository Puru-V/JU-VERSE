const STORAGE_KEY_BACKEND_URL = 'ju_verse_backend_url';
const STORAGE_KEY_DELIVERY_PINCODE = 'ju_verse_delivery_pincode';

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
