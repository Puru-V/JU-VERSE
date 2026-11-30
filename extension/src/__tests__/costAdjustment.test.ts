import { describe, expect, it } from 'vitest';
import type { AfterBuyResult } from '@/lib/apiClient';
import {
  computeAdjustedCostResult,
  findAdjustableAdapterLine,
} from '@/lib/costAdjustment';
import { useAppStore } from '@/store/useAppStore';

function makeSmartphoneCostResult(overrides: Partial<AfterBuyResult> = {}): AfterBuyResult {
  return {
    category: 'smartphones',
    currency: 'INR',
    selected_preset: 'moderate',
    available_presets: [
      { id: 'light', label: 'Light', description: 'Light use', parameters: {} },
      { id: 'moderate', label: 'Moderate', description: 'Daily use', parameters: {} },
      { id: 'heavy', label: 'Heavy', description: 'Heavy use', parameters: {} },
    ],
    upfront_price_inr: 59900,
    missing_essentials_inr: 2400, // Includes ₹1,900 adapter + ₹500 other essential
    year_1_total_inr: 62500,
    year_3_total_inr: 65540,
    year_5_total_inr: 68200,
    ongoing_3yr_inr: 5640,
    ongoing_5yr_inr: 8300,
    monthly_effective_3yr_inr: 1820.56,
    cost_driver_summary: 'Includes ₹1,900 missing charger and estimated battery upkeep.',
    breakdown: [
      {
        category: 'upfront',
        label: 'Marketplace Purchase Price',
        year_1_inr: 59900,
        year_3_inr: 59900,
        year_5_inr: 59900,
        source_type: 'listing_price',
        note: 'Extracted from listing.',
      },
      {
        category: 'accessories',
        label: 'USB-C Power Adapter (Not in Box)',
        year_1_inr: 1900,
        year_3_inr: 1900,
        year_5_inr: 1900,
        source_type: 'specpolice_finding',
        note: 'Official box excludes wall charger.',
      },
      {
        category: 'accessories',
        label: 'Protective Case & Screen Guard',
        year_1_inr: 500,
        year_3_inr: 500,
        year_5_inr: 500,
        source_type: 'india_benchmark',
        note: 'Basic protection.',
      },
      {
        category: 'maintenance',
        label: 'Battery & Charging Electricity',
        year_1_inr: 200,
        year_3_inr: 3240,
        year_5_inr: 5900,
        source_type: 'india_benchmark',
        note: 'India tariff + battery swap estimate.',
      },
    ],
    yearly_projection: [
      { year: 1, label: 'Year 1', upfront_inr: 59900, ongoing_inr: 2600, cumulative_inr: 62500 },
      { year: 2, label: 'Year 2', upfront_inr: 59900, ongoing_inr: 4120, cumulative_inr: 64020 },
      { year: 3, label: 'Year 3', upfront_inr: 59900, ongoing_inr: 5640, cumulative_inr: 65540 },
      { year: 4, label: 'Year 4', upfront_inr: 59900, ongoing_inr: 6970, cumulative_inr: 66870 },
      { year: 5, label: 'Year 5', upfront_inr: 59900, ongoing_inr: 8300, cumulative_inr: 68200 },
    ],
    assumptions: [],
    computed_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

describe('costAdjustment (personal adapter estimate)', () => {
  it('subtracts only the identifiable adapter line once per period without mutating base or subtracting full missing_essentials', () => {
    const base = makeSmartphoneCostResult();
    const baseSnapshot = JSON.stringify(base);

    const unadjusted = computeAdjustedCostResult(base, false);
    expect(unadjusted?.isAdjusted).toBe(false);
    expect(unadjusted?.adapterLine?.label).toBe('USB-C Power Adapter (Not in Box)');
    expect(unadjusted?.effective.year_3_total_inr).toBe(65540);
    expect(unadjusted?.barSegments).toEqual({
      upfrontInr: 59900,
      adapterInr: 1900,
      otherInr: 3740,
    });

    // Toggle ON
    const adjusted = computeAdjustedCostResult(base, true);
    expect(adjusted?.isAdjusted).toBe(true);
    expect(adjusted?.excluded3YrInr).toBe(1900);
    expect(adjusted?.effective.year_1_total_inr).toBe(60600);
    expect(adjusted?.effective.year_3_total_inr).toBe(63640);
    expect(adjusted?.effective.year_5_total_inr).toBe(66300);
    expect(adjusted?.effective.ongoing_3yr_inr).toBe(3740);
    expect(adjusted?.effective.ongoing_5yr_inr).toBe(6400);
    // Only the ₹1,900 adapter was subtracted from missing_essentials (₹2,400 -> ₹500), never the whole bucket
    expect(adjusted?.effective.missing_essentials_inr).toBe(500);
    expect(adjusted?.effective.breakdown[1].year_3_inr).toBe(0);
    expect(adjusted?.effective.breakdown[2].year_3_inr).toBe(500);
    expect(adjusted?.effective.yearly_projection[2].cumulative_inr).toBe(63640);
    expect(adjusted?.barSegments).toEqual({
      upfrontInr: 59900,
      adapterInr: 0,
      otherInr: 3740,
    });

    // Base saved object must remain untouched
    expect(JSON.stringify(base)).toBe(baseSnapshot);

    // Toggle OFF again -> exact base values restored
    const toggledBack = computeAdjustedCostResult(base, false);
    expect(toggledBack?.effective.year_3_total_inr).toBe(65540);
    expect(toggledBack?.barSegments.adapterInr).toBe(1900);
  });

  it('recomputes cleanly when switching usage presets', () => {
    const heavyPreset = makeSmartphoneCostResult({
      selected_preset: 'heavy',
      year_1_total_inr: 63100,
      year_3_total_inr: 68900,
      year_5_total_inr: 73500,
      ongoing_3yr_inr: 9000,
      ongoing_5yr_inr: 13600,
    });

    const adjustedHeavy = computeAdjustedCostResult(heavyPreset, true);
    expect(adjustedHeavy?.effective.year_3_total_inr).toBe(67000);
    expect(adjustedHeavy?.effective.ongoing_3yr_inr).toBe(7100);
    expect(adjustedHeavy?.effective.year_5_total_inr).toBe(71600);
  });

  it('hides the toggle when adapter is bundled, ambiguous, or absent (e.g. printer cable)', () => {
    const printerCost = makeSmartphoneCostResult({
      category: 'printers',
      breakdown: [
        {
          category: 'accessories',
          label: 'USB Printer Cable (Sold Separately)',
          year_1_inr: 350,
          year_3_inr: 350,
          year_5_inr: 350,
          source_type: 'specpolice_finding',
          note: 'Printer cable not included.',
        },
      ],
    });
    expect(findAdjustableAdapterLine(printerCost)).toBeNull();

    const bundledCost = makeSmartphoneCostResult({
      breakdown: [
        {
          category: 'accessories',
          label: 'Power Adapter Included in Box',
          year_1_inr: 1900,
          year_3_inr: 1900,
          year_5_inr: 1900,
          source_type: 'india_benchmark',
          note: 'Adapter included in box.',
        },
      ],
    });
    expect(findAdjustableAdapterLine(bundledCost)).toBeNull();

    const ambiguousBundle = makeSmartphoneCostResult({
      breakdown: [
        {
          category: 'accessories',
          label: 'Power Adapter & Case Bundle Kit',
          year_1_inr: 2800,
          year_3_inr: 2800,
          year_5_inr: 2800,
          source_type: 'india_benchmark',
          note: 'Combined bundle.',
        },
      ],
    });
    expect(findAdjustableAdapterLine(ambiguousBundle)).toBeNull();
    expect(findAdjustableAdapterLine(null)).toBeNull();
  });

  it('scopes the personal adapter choice to a specific investigation ID in Zustand store', () => {
    useAppStore.setState({ ownedAdapterByInvestigationId: {} });
    useAppStore.getState().setOwnedAdapter('inv-iphone', true);

    expect(useAppStore.getState().ownedAdapterByInvestigationId['inv-iphone']).toBe(true);
    expect(useAppStore.getState().ownedAdapterByInvestigationId['inv-printer']).toBeUndefined();

    useAppStore.getState().setOwnedAdapter('inv-iphone', false);
    expect(useAppStore.getState().ownedAdapterByInvestigationId['inv-iphone']).toBe(false);
  });
});
