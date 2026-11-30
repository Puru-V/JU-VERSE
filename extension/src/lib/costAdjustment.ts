import type {
  AfterBuyResult,
  CostLineItem,
  YearlyCostPoint,
} from '@/lib/apiClient';

const ADAPTER_LABEL_REGEX =
  /\b(?:power\s+adapter|charging\s+adapter|wall\s+charger|usb-?c\s+(?:power\s+)?adapter|fast\s+charger|wall\s+adapter)\b/i;

const BUNDLED_OR_INCLUDED_REGEX =
  /\b(?:included\s+in\s+box|in[\s-]?box\s+(?:adapter|charger)|bundled\s+(?:adapter|charger)|free\s+charger|adapter\s+included)\b/i;

const AMBIGUOUS_BUNDLE_REGEX =
  /\b(?:kit|bundle|pack\s+of|case|screen\s+guard|earphones?|accessories\s+bucket|missing\s+essentials)\b/i;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface AdjustableAdapterMatch {
  index: number;
  line: CostLineItem;
}

export interface CostBarSegments {
  upfrontInr: number;
  adapterInr: number;
  otherInr: number;
}

export interface AdjustedCostView {
  base: AfterBuyResult;
  effective: AfterBuyResult;
  adapterLine: CostLineItem | null;
  adapterIndex: number;
  isAdjusted: boolean;
  excluded1YrInr: number;
  excluded3YrInr: number;
  excluded5YrInr: number;
  barSegments: CostBarSegments;
}

/**
 * Returns the single separately identifiable power-adapter accessory line item
 * eligible for a local personal-estimate toggle, or null when the adapter is
 * bundled, ambiguous, absent, or has no positive charge.
 */
export function findAdjustableAdapterLine(
  costResult: AfterBuyResult | null | undefined,
): AdjustableAdapterMatch | null {
  if (!costResult || !Array.isArray(costResult.breakdown)) {
    return null;
  }

  const candidates: AdjustableAdapterMatch[] = [];
  for (let index = 0; index < costResult.breakdown.length; index += 1) {
    const item = costResult.breakdown[index];
    if (item.category !== 'accessories') continue;

    const hasCharge =
      item.year_1_inr > 0 || item.year_3_inr > 0 || item.year_5_inr > 0;
    if (!hasCharge) continue;

    const label = item.label ?? '';
    const note = item.note ?? '';
    if (!ADAPTER_LABEL_REGEX.test(label)) continue;
    if (
      BUNDLED_OR_INCLUDED_REGEX.test(label) ||
      BUNDLED_OR_INCLUDED_REGEX.test(note)
    ) {
      continue;
    }
    if (AMBIGUOUS_BUNDLE_REGEX.test(label)) continue;

    candidates.push({ index, line: item });
  }

  // Only expose the toggle when a single unambiguous adapter line exists
  if (candidates.length !== 1) {
    return null;
  }

  return candidates[0];
}

function computeBarSegments(
  effective: AfterBuyResult,
  adapterLine: CostLineItem | null,
  isAdjusted: boolean,
): CostBarSegments {
  const upfrontInr =
    effective.upfront_price_inr !== null && effective.upfront_price_inr > 0
      ? effective.upfront_price_inr
      : 0;
  const adapterInr =
    !isAdjusted && adapterLine && adapterLine.year_3_inr > 0
      ? adapterLine.year_3_inr
      : 0;
  const otherInr = Math.max(0, round2(effective.ongoing_3yr_inr - adapterInr));
  return { upfrontInr, adapterInr, otherInr };
}

/**
 * Derives a local personal-estimate view from a saved AfterBuyResult without
 * mutating the base result. Subtracts only the identified adapter line's own
 * period charges (exactly once per period with an actual charge) — never the
 * entire missing_essentials_inr bucket.
 */
export function computeAdjustedCostResult(
  costResult: AfterBuyResult | null | undefined,
  excludeAdapter: boolean,
): AdjustedCostView | null {
  if (!costResult) return null;

  const match = findAdjustableAdapterLine(costResult);
  if (!match || !excludeAdapter) {
    return {
      base: costResult,
      effective: costResult,
      adapterLine: match?.line ?? null,
      adapterIndex: match?.index ?? -1,
      isAdjusted: false,
      excluded1YrInr: 0,
      excluded3YrInr: 0,
      excluded5YrInr: 0,
      barSegments: computeBarSegments(costResult, match?.line ?? null, false),
    };
  }

  const { index: adapterIndex, line: adapter } = match;
  const d1 = adapter.year_1_inr > 0 ? adapter.year_1_inr : 0;
  const d3 = adapter.year_3_inr > 0 ? adapter.year_3_inr : 0;
  const d5 = adapter.year_5_inr > 0 ? adapter.year_5_inr : 0;

  const baseUpfront =
    costResult.upfront_price_inr !== null && costResult.upfront_price_inr > 0
      ? costResult.upfront_price_inr
      : 0;

  const year1Total = round2(Math.max(0, costResult.year_1_total_inr - d1));
  const year3Total = round2(Math.max(0, costResult.year_3_total_inr - d3));
  const year5Total = round2(Math.max(0, costResult.year_5_total_inr - d5));
  const ongoing3Yr = round2(Math.max(0, costResult.ongoing_3yr_inr - d3));
  const ongoing5Yr = round2(Math.max(0, costResult.ongoing_5yr_inr - d5));
  const missingEssentials = round2(
    Math.max(0, costResult.missing_essentials_inr - d1),
  );
  const monthlyEffective3Yr = round2(year3Total / 36);

  // Recompute 5-year cumulative projection using the exact backend formula
  const ongoingYr1 = Math.max(0, year1Total - baseUpfront);
  const ongoingYr2 = ongoingYr1 + (ongoing3Yr - ongoingYr1) * 0.5;
  const ongoingYr4 = ongoing3Yr + (ongoing5Yr - ongoing3Yr) * 0.5;
  const yearlyOngoing = [
    ongoingYr1,
    ongoingYr2,
    ongoing3Yr,
    ongoingYr4,
    ongoing5Yr,
  ];

  const yearlyProjection: YearlyCostPoint[] = yearlyOngoing.map(
    (cumOngoing, idx) => {
      const existingLabel =
        costResult.yearly_projection[idx]?.label ?? `Year ${idx + 1}`;
      const ongoingRounded = round2(cumOngoing);
      return {
        year: idx + 1,
        label: existingLabel,
        upfront_inr: round2(baseUpfront),
        ongoing_inr: ongoingRounded,
        cumulative_inr: round2(baseUpfront + ongoingRounded),
      };
    },
  );

  const adjustedBreakdown: CostLineItem[] = costResult.breakdown.map(
    (item, idx) =>
      idx === adapterIndex
        ? {
            ...item,
            year_1_inr: 0,
            year_3_inr: 0,
            year_5_inr: 0,
          }
        : item,
  );

  const effective: AfterBuyResult = {
    ...costResult,
    missing_essentials_inr: missingEssentials,
    year_1_total_inr: year1Total,
    year_3_total_inr: year3Total,
    year_5_total_inr: year5Total,
    ongoing_3yr_inr: ongoing3Yr,
    ongoing_5yr_inr: ongoing5Yr,
    monthly_effective_3yr_inr: monthlyEffective3Yr,
    breakdown: adjustedBreakdown,
    yearly_projection: yearlyProjection,
  };

  return {
    base: costResult,
    effective,
    adapterLine: adapter,
    adapterIndex,
    isAdjusted: true,
    excluded1YrInr: d1,
    excluded3YrInr: d3,
    excluded5YrInr: d5,
    barSegments: computeBarSegments(effective, adapter, true),
  };
}
