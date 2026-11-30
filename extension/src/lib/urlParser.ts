export type Marketplace = 'amazon_in' | 'flipkart';

export interface ParsedProductUrl {
  supported: true;
  marketplace: Marketplace;
  marketplaceLabel: string;
  productId: string;
  canonicalUrl: string;
  originalUrl: string;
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

const AMAZON_PRODUCT_REGEX = /(?:^|\/)(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:\/|$)/i;
const FLIPKART_PRODUCT_REGEX = /^(?:\/[^/]+)?\/p\/([a-zA-Z0-9]{6,64})(?:\/|$)/;

/**
 * Strictly validate supported Amazon India and Flipkart product-detail URLs.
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
    };
  }

  return {
    supported: false,
    reason: 'unsupported_domain',
    message: 'Only Amazon India (amazon.in) and Flipkart (flipkart.com) product pages are supported.',
    originalUrl: url,
  };
}
