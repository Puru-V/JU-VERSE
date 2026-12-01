export type Marketplace = 'amazon_in' | 'flipkart' | 'instamart' | 'blinkit';

export interface ParsedProductUrl {
  supported: true;
  marketplace: Marketplace;
  marketplaceLabel: string;
  productId: string;
  canonicalUrl: string;
  originalUrl: string;
  requiresPincode: boolean;
}

export interface UnsupportedProductUrl {
  supported: false;
  reason: 'empty' | 'invalid_url' | 'not_product_page' | 'unsupported_domain';
  marketplaceHint?: Marketplace;
  message: string;
  originalUrl: string;
}

export type UrlParseResult = ParsedProductUrl | UnsupportedProductUrl;

const AMAZON_IN_HOSTS = new Set(['amazon.in', 'www.amazon.in', 'm.amazon.in']);
const FLIPKART_HOSTS = new Set(['flipkart.com', 'www.flipkart.com', 'dl.flipkart.com']);
const SWIGGY_HOSTS = new Set(['swiggy.com', 'www.swiggy.com', 'm.swiggy.com']);
const INSTAMART_HOSTS = new Set(['instamart.in', 'www.instamart.in']);
const BLINKIT_HOSTS = new Set(['blinkit.com', 'www.blinkit.com', 'm.blinkit.com']);

const AMAZON_PRODUCT_REGEX = /(?:^|\/)(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:\/|$)/i;
const FLIPKART_PRODUCT_REGEX = /^(?:\/[^/]+)?\/p\/([a-zA-Z0-9]{6,64})(?:\/|$)/;
const INSTAMART_SWIGGY_REGEX =
  /^\/(?:stores\/)?instamart\/(?:item\/|p\/(?:[^/]+\/|[^/]+-))([A-Z0-9]{8,20})(?:\/|$)/i;
const INSTAMART_APEX_REGEX =
  /^\/(?:item\/|p\/(?:[^/]+\/|[^/]+-))([A-Z0-9]{8,20})(?:\/|$)/i;
const BLINKIT_PRODUCT_REGEX = /^(?:\/prn\/[^/]+)?\/prid\/(\d{3,16})(?:\/|$)/;
const SPIN_ID_REGEX = /^[A-Za-z0-9]{6,32}$/;
const PINCODE_REGEX = /^[1-9]\d{5}$/;

export function isValidPincode(pincode: string | null | undefined): boolean {
  return PINCODE_REGEX.test((pincode ?? '').trim());
}

/**
 * Strictly validate supported Amazon India, Flipkart, Swiggy Instamart,
 * and Blinkit individual product-detail URLs.
 * Mirrors backend/app/services/url_validator.py.
 */
export function parseProductUrl(rawUrl: string | undefined | null): UrlParseResult {
  const url = (rawUrl ?? '').trim();
  if (!url) {
    return {
      supported: false,
      reason: 'empty',
      message: 'No active page URL detected.',
      originalUrl: '',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return {
      supported: false,
      reason: 'invalid_url',
      message: 'Active tab is not a standard web page.',
      originalUrl: url,
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      supported: false,
      reason: 'invalid_url',
      message: 'Only standard http/https product pages are supported.',
      originalUrl: url,
    };
  }

  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname || '/';

  if (AMAZON_IN_HOSTS.has(host)) {
    const match = AMAZON_PRODUCT_REGEX.exec(path);
    if (!match) {
      return {
        supported: false,
        reason: 'not_product_page',
        marketplaceHint: 'amazon_in',
        message: 'Open a specific Amazon India product listing to investigate.',
        originalUrl: url,
      };
    }

    const asin = match[1].toUpperCase();
    return {
      supported: true,
      marketplace: 'amazon_in',
      marketplaceLabel: 'Amazon India',
      productId: asin,
      canonicalUrl: `https://www.amazon.in/dp/${asin}`,
      originalUrl: url,
      requiresPincode: false,
    };
  }

  if (FLIPKART_HOSTS.has(host)) {
    const match = FLIPKART_PRODUCT_REGEX.exec(path);
    if (!match) {
      return {
        supported: false,
        reason: 'not_product_page',
        marketplaceHint: 'flipkart',
        message: 'Open a specific Flipkart product listing to investigate.',
        originalUrl: url,
      };
    }

    const itemId = match[1];
    const pid = parsed.searchParams.get('pid')?.trim() || null;
    const cleanPath = path.replace(/\/+$/, '');
    const canonicalUrl = pid
      ? `https://www.flipkart.com${cleanPath}?pid=${encodeURIComponent(pid)}`
      : `https://www.flipkart.com${cleanPath}`;

    return {
      supported: true,
      marketplace: 'flipkart',
      marketplaceLabel: 'Flipkart',
      productId: pid || itemId,
      canonicalUrl,
      originalUrl: url,
      requiresPincode: false,
    };
  }

  if (SWIGGY_HOSTS.has(host)) {
    if (!path.startsWith('/instamart') && !path.startsWith('/stores/instamart')) {
      return {
        supported: false,
        reason: 'not_product_page',
        marketplaceHint: 'instamart',
        message: 'Open a specific Swiggy Instamart product page to investigate.',
        originalUrl: url,
      };
    }
    const match = INSTAMART_SWIGGY_REGEX.exec(path);
    if (!match) {
      return {
        supported: false,
        reason: 'not_product_page',
        marketplaceHint: 'instamart',
        message: 'Open an individual Instamart product page to investigate.',
        originalUrl: url,
      };
    }
    const spinParam = parsed.searchParams.get('spin_id')?.trim() || '';
    const spinId = SPIN_ID_REGEX.test(spinParam) ? spinParam : match[1];
    return {
      supported: true,
      marketplace: 'instamart',
      marketplaceLabel: 'Instamart',
      productId: spinId,
      canonicalUrl: `https://www.swiggy.com/instamart/item/${spinId}`,
      originalUrl: url,
      requiresPincode: true,
    };
  }

  if (INSTAMART_HOSTS.has(host)) {
    const match = INSTAMART_APEX_REGEX.exec(path);
    if (!match) {
      return {
        supported: false,
        reason: 'not_product_page',
        marketplaceHint: 'instamart',
        message: 'Open an individual Instamart product page to investigate.',
        originalUrl: url,
      };
    }
    const spinParam = parsed.searchParams.get('spin_id')?.trim() || '';
    const spinId = SPIN_ID_REGEX.test(spinParam) ? spinParam : match[1];
    return {
      supported: true,
      marketplace: 'instamart',
      marketplaceLabel: 'Instamart',
      productId: spinId,
      canonicalUrl: `https://www.swiggy.com/instamart/item/${spinId}`,
      originalUrl: url,
      requiresPincode: true,
    };
  }

  if (BLINKIT_HOSTS.has(host)) {
    const match = BLINKIT_PRODUCT_REGEX.exec(path);
    if (!match) {
      return {
        supported: false,
        reason: 'not_product_page',
        marketplaceHint: 'blinkit',
        message: 'Open an individual Blinkit product page (/prn/.../prid/...) to investigate.',
        originalUrl: url,
      };
    }
    const prid = match[1];
    const cleanPath = path.replace(/\/+$/, '');
    return {
      supported: true,
      marketplace: 'blinkit',
      marketplaceLabel: 'Blinkit',
      productId: prid,
      canonicalUrl: `https://blinkit.com${cleanPath}`,
      originalUrl: url,
      requiresPincode: true,
    };
  }

  return {
    supported: false,
    reason: 'unsupported_domain',
    message:
      'Only Amazon India, Flipkart, Swiggy Instamart, and Blinkit product pages are supported.',
    originalUrl: url,
  };
}
