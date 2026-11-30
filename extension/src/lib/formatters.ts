export function formatInrCurrency(
  amount: number | null | undefined,
  fallback = '—',
): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) {
    return fallback;
  }
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatListingPrice(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount) || amount <= 0) {
    return 'Price unavailable';
  }
  return formatInrCurrency(amount);
}

export function formatCompactInr(value: number): string {
  if (value >= 100000) return `₹${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `₹${Math.round(value / 1000)}k`;
  return `₹${Math.round(value)}`;
}

export function formatMarketplaceName(marketplace: string): string {
  switch (marketplace) {
    case 'amazon_in':
      return 'Amazon India';
    case 'flipkart':
      return 'Flipkart';
    case 'instamart':
      return 'Instamart';
    case 'blinkit':
      return 'Blinkit';
    default:
      return marketplace;
  }
}

export function formatShortTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
