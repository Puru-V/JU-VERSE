import { describe, expect, it } from 'vitest';
import type { CompareRow, RecentInvestigationItem } from '@/lib/apiClient';
import {
  filterNonEmptyCompareRows,
  formatCategoryPlural,
  getEligibleRecentItems,
  getSelectedAnchorCategory,
  isItemCategoryAvailable,
  pickInitialSameCategoryPair,
} from '@/lib/compareUtils';

const SAMPLE_RECENT: RecentInvestigationItem[] = [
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
    investigation_id: 'prt-1',
    marketplace: 'flipkart',
    listing_id: 'ITMPRT1',
    canonical_url: 'https://www.flipkart.com/epson-l3250/p/itmprt1',
    title: 'Epson L3250 Ink Tank Printer',
    brand: 'Epson',
    category: 'printers',
    category_available: true,
    price_available: true,
    cost_basis_note: null,
    upfront_price_inr: 14528,
    year_3_tco_inr: 20908,
    spec_verdict: 'verified',
    completed_at: '2026-11-30T13:50:00Z',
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
    investigation_id: 'unk-1',
    marketplace: 'amazon_in',
    listing_id: 'B0UNK1',
    canonical_url: 'https://www.amazon.in/dp/B0UNK1',
    title: 'Mystery Accessory Pack',
    brand: 'Generic',
    category: 'other',
    category_available: false,
    price_available: true,
    cost_basis_note: null,
    upfront_price_inr: 1999,
    year_3_tco_inr: 2500,
    spec_verdict: 'unavailable',
    completed_at: '2026-11-30T13:30:00Z',
  },
];

describe('compareUtils category filtering & missing-row cleanup', () => {
  it('excludes unknown-category products from eligible Compare items', () => {
    expect(isItemCategoryAvailable(SAMPLE_RECENT[0])).toBe(true);
    expect(isItemCategoryAvailable(SAMPLE_RECENT[3])).toBe(false);

    const { eligible, unavailable } = getEligibleRecentItems(SAMPLE_RECENT, null);
    expect(eligible.map((i) => i.investigation_id)).toEqual([
      'lap-1',
      'prt-1',
      'lap-2',
    ]);
    expect(unavailable.map((i) => i.investigation_id)).toEqual(['unk-1']);
  });

  it('locks category to the first selected product and restores all categories on clear', () => {
    const anchor = getSelectedAnchorCategory(SAMPLE_RECENT, ['lap-1']);
    expect(anchor).toBe('laptops');
    expect(formatCategoryPlural(anchor!)).toBe('laptops');

    const locked = getEligibleRecentItems(SAMPLE_RECENT, anchor);
    expect(locked.eligible.map((i) => i.investigation_id)).toEqual([
      'lap-1',
      'lap-2',
    ]);
    expect(locked.unavailable).toEqual([]);

    // Clearing selection (anchor=null) reveals all categories again
    const cleared = getEligibleRecentItems(SAMPLE_RECENT, null);
    expect(cleared.eligible.map((i) => i.investigation_id)).toEqual([
      'lap-1',
      'prt-1',
      'lap-2',
    ]);
  });

  it('auto-selects a valid same-category pair instead of laptop + printer', () => {
    expect(pickInitialSameCategoryPair(SAMPLE_RECENT)).toEqual([
      'lap-1',
      'lap-2',
    ]);
    // When no category has 2 items, returns empty list
    expect(
      pickInitialSameCategoryPair([SAMPLE_RECENT[0], SAMPLE_RECENT[1], SAMPLE_RECENT[3]]),
    ).toEqual([]);
  });

  it('hides comparison rows where every value is missing', () => {
    const rows: CompareRow[] = [
      {
        metric: 'CPU',
        values: { 'lap-1': 'Intel Core 3 100U', 'lap-2': 'AMD Athlon 7120U' },
        winner_id: null,
      },
      {
        metric: 'Duplex Printing',
        values: { 'lap-1': '—', 'lap-2': '—' },
        winner_id: null,
      },
      {
        metric: 'Notes',
        values: { 'lap-1': '', 'lap-2': 'n/a' },
        winner_id: null,
      },
    ];
    expect(filterNonEmptyCompareRows(rows).map((r) => r.metric)).toEqual(['CPU']);
  });
});
