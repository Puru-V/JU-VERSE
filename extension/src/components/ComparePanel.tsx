import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  RefreshCw,
  Scale,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyPanel, ErrorPanel } from '@/components/StatePanels';
import type { CompareRow, UsagePresetId } from '@/lib/apiClient';
import {
  filterNonEmptyCompareRows,
  formatCategoryPlural,
  formatCategorySingular,
  getEligibleRecentItems,
  getSelectedAnchorCategory,
} from '@/lib/compareUtils';
import { useAppStore } from '@/store/useAppStore';

function formatInr(amount: number | null): string {
  if (amount === null || Number.isNaN(amount)) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatMarketplace(mp: string): string {
  switch (mp) {
    case 'amazon_in':
      return 'Amazon IN';
    case 'flipkart':
      return 'Flipkart';
    case 'instamart':
      return 'Instamart';
    case 'blinkit':
      return 'Blinkit';
    default:
      return mp;
  }
}

const PRESETS: { id: UsagePresetId; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'moderate', label: 'Moderate' },
  { id: 'heavy', label: 'Heavy' },
];

const PRESET_LABEL: Record<UsagePresetId, string> = {
  light: 'Light',
  moderate: 'Moderate',
  heavy: 'Heavy',
};

function CompareTable({
  rows,
  items,
  metricHeader = 'Spec',
}: {
  rows: CompareRow[];
  items: { investigation_id: string; short_label: string }[];
  metricHeader?: string;
}) {
  if (rows.length === 0) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed border-collapse text-[11px]">
        <thead>
          <tr className="border-b border-zinc-200 bg-zinc-50">
            <th className="w-[30%] px-2 py-1.5 text-left font-semibold text-zinc-600">
              {metricHeader}
            </th>
            {items.map((item) => (
              <th
                key={item.investigation_id}
                className="px-2 py-1.5 text-left font-semibold text-zinc-900 break-words"
              >
                {item.short_label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {rows.map((row) => (
            <tr key={row.metric}>
              <td className="px-2 py-1.5 align-top font-medium text-zinc-600 break-words">
                {row.metric}
              </td>
              {items.map((item) => {
                const isWinner = row.winner_id === item.investigation_id;
                return (
                  <td
                    key={item.investigation_id}
                    className={`px-2 py-1.5 align-top break-words ${
                      isWinner
                        ? 'bg-emerald-50 font-semibold text-emerald-900'
                        : 'text-zinc-900'
                    }`}
                  >
                    {row.values[item.investigation_id] ?? '—'}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ComparePanel() {
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false);

  const recentInvestigations = useAppStore((s) => s.recentInvestigations);
  const selectedCompareIds = useAppStore((s) => s.selectedCompareIds);
  const comparePreset = useAppStore((s) => s.comparePreset);
  const compareResult = useAppStore((s) => s.compareResult);
  const isLoadingCompare = useAppStore((s) => s.isLoadingCompare);
  const compareError = useAppStore((s) => s.compareError);
  const loadRecentInvestigations = useAppStore((s) => s.loadRecentInvestigations);
  const toggleCompareId = useAppStore((s) => s.toggleCompareId);
  const clearCompareSelection = useAppStore((s) => s.clearCompareSelection);
  const setComparePreset = useAppStore((s) => s.setComparePreset);
  const runComparison = useAppStore((s) => s.runComparison);

  const anchorCategory = getSelectedAnchorCategory(
    recentInvestigations,
    selectedCompareIds,
  );
  const { eligible, unavailable } = getEligibleRecentItems(
    recentInvestigations,
    anchorCategory,
  );

  const keySpecRows = filterNonEmptyCompareRows(
    compareResult?.key_spec_rows ?? [],
  );
  const detailRows = filterNonEmptyCompareRows(
    compareResult?.detail_rows ??
      (compareResult?.rows ?? []).filter(
        (r) => r.metric !== 'Upfront Price' && r.metric !== '3-Year TCO',
      ),
  );
  const fullSpecRows = filterNonEmptyCompareRows(
    compareResult?.full_spec_rows ?? [],
  );
  const unpricedItems =
    compareResult?.items.filter((item) => !item.price_available) ?? [];
  const hasSources =
    compareResult?.items.some((item) => (item.sources?.length ?? 0) > 0) ??
    false;

  const hasSoleCostWinner = Boolean(compareResult?.lowest_3yr_tco_id);
  const isFoodCompare =
    compareResult?.category === 'packaged_food' ||
    anchorCategory === 'packaged_food';
  const compareCategoryLabel = compareResult?.category
    ? formatCategoryPlural(compareResult.category)
    : anchorCategory
      ? formatCategoryPlural(anchorCategory)
      : null;

  const proteinRow = keySpecRows.find((r) => r.metric === 'Protein');
  const packSizeRow = keySpecRows.find((r) => r.metric === 'Pack Size');
  const costPerGramRow = keySpecRows.find(
    (r) => r.metric === 'Cost / g Protein',
  );

  return (
    <div className="space-y-2.5 text-xs">
      {compareError && (
        <ErrorPanel
          title="Comparison error"
          message={compareError}
          onRetry={() => void loadRecentInvestigations()}
        />
      )}

      {/* Investigated Products Selector */}
      <div className="rounded-md border border-zinc-200 bg-white p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Scale className="h-3.5 w-3.5 shrink-0 text-zinc-900" />
            <span className="font-semibold text-zinc-900 truncate">
              Select 2–3 Products ({selectedCompareIds.length}/3)
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {selectedCompareIds.length > 0 && (
              <button
                type="button"
                onClick={clearCompareSelection}
                className="rounded px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
              >
                Clear
              </button>
            )}
            <Button
              variant="ghost"
              size="icon"
              title="Refresh investigated products"
              onClick={() => void loadRecentInvestigations()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {anchorCategory && (
          <div className="flex items-center justify-between gap-2 rounded bg-zinc-50 border border-zinc-200 px-2 py-1 text-[11px] text-zinc-700">
            <span>
              Comparing{' '}
              <strong className="font-semibold text-zinc-900">
                {formatCategoryPlural(anchorCategory)}
              </strong>
              .
            </span>
            <button
              type="button"
              onClick={clearCompareSelection}
              className="text-[10px] font-medium text-zinc-600 underline hover:text-zinc-900 cursor-pointer"
            >
              All categories
            </button>
          </div>
        )}

        {recentInvestigations.length === 0 ? (
          <EmptyPanel
            title="Investigate at least 2 products"
            message="Run investigations on 2 or more Amazon India / Flipkart product pages in the same category to compare them side by side."
          />
        ) : eligible.length === 0 && unavailable.length === 0 ? (
          <EmptyPanel
            title="No comparable products yet"
            message="Investigate at least 2 products in the same category to compare them."
          />
        ) : (
          <>
            <div className="max-h-40 overflow-y-auto divide-y divide-zinc-100 border border-zinc-200 rounded">
              {eligible.map((item) => {
                const selected = selectedCompareIds.includes(
                  item.investigation_id,
                );
                return (
                  <button
                    key={item.investigation_id}
                    type="button"
                    onClick={() => toggleCompareId(item.investigation_id)}
                    className={`flex w-full items-start gap-2 px-2 py-1.5 text-left transition-colors cursor-pointer ${
                      selected ? 'bg-zinc-100' : 'bg-white hover:bg-zinc-50'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                        selected
                          ? 'border-zinc-900 bg-zinc-900 text-white'
                          : 'border-zinc-300 bg-white'
                      }`}
                    >
                      {selected && <Check className="h-2.5 w-2.5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-medium text-zinc-900">
                        {item.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-zinc-500">
                        <span>{formatMarketplace(item.marketplace)}</span>
                        {!anchorCategory && (
                          <>
                            <span>•</span>
                            <span className="text-zinc-600">
                              {formatCategorySingular(item.category)}
                            </span>
                          </>
                        )}
                        <span>•</span>
                        <span>
                          {item.upfront_price_inr !== null
                            ? formatInr(item.upfront_price_inr)
                            : item.category === 'packaged_food'
                              ? 'Price unavailable'
                              : 'Price unavailable · Running costs only'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}

              {unavailable.map((item) => (
                <div
                  key={item.investigation_id}
                  aria-disabled="true"
                  className="flex w-full items-start gap-2 bg-zinc-50/70 px-2 py-1.5 text-left opacity-70"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-medium text-zinc-600">
                      {item.title}
                    </p>
                    <div className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                      <span>{formatMarketplace(item.marketplace)}</span>
                      <span>•</span>
                      <span className="rounded bg-zinc-200/80 px-1 py-0.2 text-[9px] font-medium text-zinc-700">
                        Category unavailable
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {anchorCategory && eligible.length < 2 && (
              <p className="text-[11px] text-zinc-500">
                Only 1 product investigated in{' '}
                {formatCategoryPlural(anchorCategory)}. Clear selection to view
                other categories.
              </p>
            )}

            <div className="flex items-center justify-between gap-2 pt-0.5">
              {!isFoodCompare ? (
                <div className="flex gap-1" role="group" aria-label="Usage preset">
                  {PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        if (selectedCompareIds.length >= 2) {
                          void runComparison(p.id);
                        } else {
                          setComparePreset(p.id);
                        }
                      }}
                      className={`rounded border px-2 py-1 text-[10px] font-medium cursor-pointer ${
                        comparePreset === p.id
                          ? 'border-zinc-900 bg-zinc-900 text-white'
                          : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="text-[10px] text-zinc-500">
                  Compares nutrition, pack size &amp; lab reports
                </span>
              )}

              <Button
                size="sm"
                disabled={selectedCompareIds.length < 2 || isLoadingCompare}
                onClick={() => void runComparison()}
              >
                {isLoadingCompare ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Comparing...
                  </>
                ) : (
                  'Compare'
                )}
              </Button>
            </div>
          </>
        )}
      </div>

      {/* Buying Decision First */}
      {compareResult && (
        <>
          {/* One-line Takeaway */}
          <div
            className={`rounded-md border p-2.5 space-y-1 ${
              !isFoodCompare && hasSoleCostWinner
                ? 'border-emerald-200 bg-emerald-50'
                : 'border-zinc-200 bg-zinc-50'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-[11px] font-semibold ${
                  !isFoodCompare && hasSoleCostWinner
                    ? 'text-emerald-950'
                    : 'text-zinc-900'
                }`}
              >
                Takeaway
              </span>
              <Badge
                variant={
                  !isFoodCompare && hasSoleCostWinner ? 'success' : 'secondary'
                }
              >
                {isFoodCompare
                  ? 'Nutrition & value'
                  : `${PRESET_LABEL[compareResult.preset]} usage`}
              </Badge>
            </div>
            <p
              className={`text-[11px] leading-snug ${
                !isFoodCompare && hasSoleCostWinner
                  ? 'text-emerald-900'
                  : 'text-zinc-700'
              }`}
            >
              {compareResult.takeaway}
            </p>
          </div>

          {!isFoodCompare && unpricedItems.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-950">
              <strong>Price unavailable · Running costs only:</strong>{' '}
              {unpricedItems.map((i) => i.short_label).join(', ')} excluded from
              total ownership cost rankings and savings claims.
            </div>
          )}

          {/* Product Buying Decision Cards */}
          <div
            className={`grid gap-2 ${
              compareResult.items.length === 2 ? 'grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {compareResult.items.map((item) => {
              const isBest3Yr =
                !isFoodCompare &&
                compareResult.lowest_3yr_tco_id === item.investigation_id;
              const isBestProtein =
                isFoodCompare &&
                proteinRow?.winner_id === item.investigation_id;
              const isBestProteinValue =
                isFoodCompare &&
                costPerGramRow?.winner_id === item.investigation_id;
              const cardHighlighted = isBest3Yr || isBestProteinValue;
              return (
                <div
                  key={item.investigation_id}
                  className={`min-w-0 rounded-md border p-2.5 space-y-2 ${
                    cardHighlighted
                      ? 'border-emerald-300 bg-emerald-50/40'
                      : 'border-zinc-200 bg-white'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-medium text-zinc-500">
                        {formatMarketplace(item.marketplace)}
                      </span>
                      {isBest3Yr && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-900">
                          Lowest 3Y
                        </span>
                      )}
                      {isBestProteinValue ? (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-900">
                          Best ₹/g
                        </span>
                      ) : isBestProtein ? (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-900">
                          Higher protein
                        </span>
                      ) : null}
                    </div>
                    <p
                      title={item.title}
                      className="line-clamp-2 text-[11px] font-semibold leading-snug text-zinc-900"
                    >
                      {item.title}
                    </p>
                  </div>

                  {isFoodCompare ? (
                    <div className="space-y-1 border-t border-zinc-100 pt-1.5">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[10px] text-zinc-500">Price</span>
                        <span className="text-right text-[11px] font-medium text-zinc-900">
                          {item.price_available
                            ? formatInr(item.upfront_price_inr)
                            : 'Unavailable'}
                        </span>
                      </div>
                      {proteinRow && (
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-[10px] text-zinc-500">
                            Protein
                          </span>
                          <span className="text-right text-[11px] font-bold text-zinc-900">
                            {proteinRow.values[item.investigation_id] ?? '—'}
                          </span>
                        </div>
                      )}
                      {packSizeRow && (
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-[10px] text-zinc-500">Pack</span>
                          <span className="text-right text-[11px] text-zinc-700">
                            {packSizeRow.values[item.investigation_id] ?? '—'}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1 border-t border-zinc-100 pt-1.5">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[10px] text-zinc-500">Upfront</span>
                        <span className="text-right text-[11px] font-medium text-zinc-900">
                          {item.price_available
                            ? formatInr(item.upfront_price_inr)
                            : 'Unavailable'}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[10px] text-zinc-500">
                          Est. 3-yr
                        </span>
                        <span
                          className={`text-right text-[12px] font-bold ${
                            isBest3Yr ? 'text-emerald-800' : 'text-zinc-900'
                          }`}
                        >
                          {item.price_available
                            ? formatInr(item.year_3_tco_inr)
                            : `${formatInr(item.ongoing_3yr_inr)} running`}
                        </span>
                      </div>
                      {!item.price_available && (
                        <p className="text-[10px] text-amber-800">
                          Price unavailable · Running costs only
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Key Specs / Nutrition & Pack Comparison */}
          {keySpecRows.length > 0 && (
            <div className="rounded-md border border-zinc-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-zinc-100 px-2.5 py-1.5">
                <span className="text-[11px] font-semibold text-zinc-900">
                  {isFoodCompare ? 'Nutrition & Pack Comparison' : 'Key specs'}
                </span>
                {compareCategoryLabel && (
                  <span className="text-[10px] capitalize text-zinc-500">
                    {compareCategoryLabel}
                  </span>
                )}
              </div>
              <CompareTable
                rows={keySpecRows}
                items={compareResult.items}
                metricHeader={isFoodCompare ? 'Metric' : 'Spec'}
              />
            </div>
          )}

          {/* Collapsed More Details Section */}
          <div className="rounded-md border border-zinc-200 bg-white overflow-hidden">
            <button
              type="button"
              aria-expanded={moreDetailsOpen}
              onClick={() => setMoreDetailsOpen((open) => !open)}
              className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left hover:bg-zinc-50 cursor-pointer"
            >
              <div className="min-w-0">
                <span className="block text-[11px] font-semibold text-zinc-900">
                  More details
                </span>
                <span className="block truncate text-[10px] text-zinc-500">
                  {isFoodCompare
                    ? 'Label check, lab batch details & sources'
                    : '5-year totals, monthly estimates, full specs & sources'}
                </span>
              </div>
              {moreDetailsOpen ? (
                <ChevronUp className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              )}
            </button>

            {moreDetailsOpen && (
              <div className="border-t border-zinc-200 divide-y divide-zinc-200">
                {detailRows.length > 0 && (
                  <div>
                    <div className="bg-zinc-50/70 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                      {isFoodCompare
                        ? 'Label & Lab Details'
                        : '5-Year, Monthly & Verification'}
                    </div>
                    <CompareTable
                      rows={detailRows}
                      items={compareResult.items}
                      metricHeader="Metric"
                    />
                  </div>
                )}

                {fullSpecRows.length > 0 && (
                  <div>
                    <div className="bg-zinc-50/70 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                      {isFoodCompare ? 'All Product Details' : 'Full Spec Table'}
                    </div>
                    <CompareTable
                      rows={fullSpecRows}
                      items={compareResult.items}
                      metricHeader={isFoodCompare ? 'Attribute' : 'Spec'}
                    />
                  </div>
                )}

                {hasSources && (
                  <div className="p-2.5 space-y-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                      Sources
                    </div>
                    {compareResult.items.map((item) => {
                      const links = item.sources ?? [];
                      if (links.length === 0) return null;
                      return (
                        <div key={item.investigation_id} className="space-y-1">
                          <p className="text-[10px] font-semibold text-zinc-700">
                            {item.short_label}
                          </p>
                          <ul className="space-y-1">
                            {links.map((src) => (
                              <li key={`${item.investigation_id}-${src.url}`}>
                                <a
                                  href={src.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex max-w-full items-center gap-1 text-[11px] text-zinc-700 underline decoration-zinc-300 hover:text-zinc-950"
                                >
                                  <span className="truncate">{src.title}</span>
                                  <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                                </a>
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
