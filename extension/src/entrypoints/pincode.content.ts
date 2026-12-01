import { defineContentScript } from 'wxt/sandbox';

const PINCODE_REGEX = /\b([1-9]\d{5})\b/g;

// Only inspect non-sensitive location keys in localStorage — never auth/session/token keys.
const SAFE_LOCATION_KEY_REGEX =
  /(location|address|geo|pincode|postal|lat|lng|lon|city|delivery)/i;
const SENSITIVE_KEY_REGEX =
  /(token|auth|session|cookie|jwt|password|secret|apikey|api_key|email|phone|mobile|otp|csrf)/i;

interface DetectedPageLocation {
  pincode: string | null;
  lat: number | null;
  lng: number | null;
}

function isIndiaLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 6 &&
    lat <= 38 &&
    lng >= 68 &&
    lng <= 98
  );
}

function extractVisiblePincode(): string | null {
  // Prioritize header / location / address elements so we never pick up unrelated numbers
  const selectors = [
    'header',
    'nav',
    '[data-testid*="location" i]',
    '[data-testid*="address" i]',
    '[class*="location" i]',
    '[class*="address" i]',
    '[class*="pincode" i]',
    '[aria-label*="location" i]',
    '[aria-label*="address" i]',
  ];

  for (const selector of selectors) {
    const nodes = document.querySelectorAll(selector);
    for (const node of nodes) {
      const text = (node.textContent ?? '').trim();
      if (!text || text.length > 400) continue;
      PINCODE_REGEX.lastIndex = 0;
      const match = PINCODE_REGEX.exec(text);
      if (match) {
        return match[1];
      }
    }
  }

  return null;
}

function extractLocationFromObject(
  value: unknown,
  depth = 0,
): DetectedPageLocation {
  const result: DetectedPageLocation = { pincode: null, lat: null, lng: null };
  if (depth > 4 || !value || typeof value !== 'object') {
    return result;
  }

  if (Array.isArray(value)) {
    for (const item of value.slice(0, 6)) {
      const nested = extractLocationFromObject(item, depth + 1);
      if (!result.pincode && nested.pincode) result.pincode = nested.pincode;
      if (result.lat === null && nested.lat !== null && nested.lng !== null) {
        result.lat = nested.lat;
        result.lng = nested.lng;
      }
      if (result.pincode && result.lat !== null && result.lng !== null) break;
    }
    return result;
  }

  const record = value as Record<string, unknown>;
  let candidateLat: number | null = null;
  let candidateLng: number | null = null;

  for (const [key, val] of Object.entries(record)) {
    const lower = key.toLowerCase();
    if (SENSITIVE_KEY_REGEX.test(lower)) continue;

    if (
      (lower === 'pincode' ||
        lower === 'postalcode' ||
        lower === 'postal_code' ||
        lower === 'zip' ||
        lower === 'zipcode') &&
      (typeof val === 'string' || typeof val === 'number')
    ) {
      const text = String(val).trim();
      if (/^[1-9]\d{5}$/.test(text)) {
        result.pincode = text;
      }
    } else if (
      (lower === 'address' ||
        lower === 'formatted_address' ||
        lower === 'display_address' ||
        lower === 'annotation') &&
      typeof val === 'string' &&
      !result.pincode
    ) {
      PINCODE_REGEX.lastIndex = 0;
      const m = PINCODE_REGEX.exec(val);
      if (m) result.pincode = m[1];
    } else if (
      (lower === 'lat' || lower === 'latitude') &&
      (typeof val === 'number' || typeof val === 'string')
    ) {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) candidateLat = parsed;
    } else if (
      (lower === 'lng' || lower === 'lon' || lower === 'longitude') &&
      (typeof val === 'number' || typeof val === 'string')
    ) {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) candidateLng = parsed;
    }
  }

  if (
    candidateLat !== null &&
    candidateLng !== null &&
    isIndiaLatLng(candidateLat, candidateLng)
  ) {
    result.lat = Number(candidateLat.toFixed(6));
    result.lng = Number(candidateLng.toFixed(6));
  }

  if (!result.pincode || result.lat === null || result.lng === null) {
    for (const [key, val] of Object.entries(record)) {
      if (SENSITIVE_KEY_REGEX.test(key)) continue;
      if (val && typeof val === 'object') {
        const nested = extractLocationFromObject(val, depth + 1);
        if (!result.pincode && nested.pincode) result.pincode = nested.pincode;
        if (result.lat === null && nested.lat !== null && nested.lng !== null) {
          result.lat = nested.lat;
          result.lng = nested.lng;
        }
      }
    }
  }

  return result;
}

function extractLocationFromStorage(): DetectedPageLocation {
  const result: DetectedPageLocation = { pincode: null, lat: null, lng: null };
  try {
    const storage = window.localStorage;
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key) continue;
      if (SENSITIVE_KEY_REGEX.test(key) || !SAFE_LOCATION_KEY_REGEX.test(key)) {
        continue;
      }
      const raw = storage.getItem(key);
      if (!raw || raw.length > 15_000) continue;

      if (/^[1-9]\d{5}$/.test(raw.trim()) && !result.pincode) {
        result.pincode = raw.trim();
        continue;
      }

      if (raw.startsWith('{') || raw.startsWith('[')) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          const nested = extractLocationFromObject(parsed);
          if (!result.pincode && nested.pincode) result.pincode = nested.pincode;
          if (
            result.lat === null &&
            nested.lat !== null &&
            nested.lng !== null
          ) {
            result.lat = nested.lat;
            result.lng = nested.lng;
          }
        } catch {
          // Ignore non-JSON values
        }
      }
      if (result.pincode && result.lat !== null && result.lng !== null) {
        break;
      }
    }
  } catch {
    // Storage access blocked in restricted contexts
  }
  return result;
}

function extractPageLocation(): DetectedPageLocation {
  const domPincode = extractVisiblePincode();
  const storageLoc = extractLocationFromStorage();
  return {
    pincode: domPincode ?? storageLoc.pincode,
    lat: storageLoc.lat,
    lng: storageLoc.lng,
  };
}

export default defineContentScript({
  matches: [
    '*://*.swiggy.com/instamart/*',
    '*://*.swiggy.com/stores/instamart/*',
    '*://*.instamart.in/*',
    '*://*.blinkit.com/*',
  ],
  runAt: 'document_idle',
  main() {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === 'GET_VISIBLE_LOCATION') {
        sendResponse(extractPageLocation());
        return true;
      }
      if (message?.type === 'GET_VISIBLE_PINCODE') {
        const loc = extractPageLocation();
        sendResponse({ pincode: loc.pincode });
        return true;
      }
      return false;
    });
  },
});
