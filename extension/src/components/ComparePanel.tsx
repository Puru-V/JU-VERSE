import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  RefreshCw,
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
import { formatInrCurrency, formatMarketplaceName } from '@/lib/formatters';
import { useAppStore } from '@/store/useAppStore';

export interface PersonalEstimateNote {
  investigationId: string;
  productTitle: string;
  excludedAmountLabel: string;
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
      <table className="w-full table-fixed border-collapse text-[12px]">
        <thead>
          <tr className="border-b border-[#DFD4C7] bg-[#F3E8DC]">
            <th className="w-[30%] px-2.5 py-2 text-left font-medium text-[#5C554E]">
              {metricHeader}
            </th>
            {items.map((item) => (
              <th
                key={item.investigation_id}
                className="px-2.5 py-2 text-left font-semibold text-[#222729] break-words"
              >
                {item.short_label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E6DCD0]">
          {rows.map((row) => (
            <tr key={row.metric}>
              <td className="px-2.5 py-2 align-top text-[#5C554E] break-words">
                {row.metric}
              </td>
              {items.map((item) => {
                const isWinner = row.winner_id === item.investigation_id;
                return (
                  <td
                    key={item.investigation_id}
                    className={`px-2.5 py-2 align-top break-words ${
                      isWinner
                        ? 'bg-[#E4F2EC] font-semibold text-[#084D36]'
                        : 'text-[#222729]'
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

export function ComparePanel({
  personalEstimateNote = null,
  onAdjustEstimate,
}: {
  personalEstimateNote?: PersonalEstimateNote | null;
  onAdjustEstimate?: () => void;
}) {
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false);

  const recentInvestigations = useAppStore((s) => s.recentInvestigations);
  const selectedCompareIds = useAppStore((s) => s.selectedCompareIds);
  const comparePreset = useAppStore((s) => s.comparePreset);
  const compareResult = useAppStore((s) => s.compareResult);
  const isLoadingCompare = useAppStore((s) => s.isLoadingCompare);
  const compareError = useAppStore((s) => s.compareError);
  const loadRecentInvestigations = useAppStore(
    (s) => s.loadRecentInvestigations,
  );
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
    <div className="space-y-2.5 text-[13px]">
      {compareError && (
        <ErrorPanel
          title="Comparison error"
          message={compareError}
          onRetry={() => void loadRecentInvestigations()}
        />
      )}

      {/* Personal Estimate Notice */}
      {personalEstimateNote && !isFoodCompare && (
        <div className="rounded-[12px] border border-[#0B5E42]/30 bg-[#E4F2EC] p-3.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="jv-meta text-[#0B5E42] font-semibold">
              Standard totals shown
            </span>
            <Badge variant="accent">Personal estimate active</Badge>
          </div>
          <p className="text-[12px] leading-snug text-[#222729]">
            Your local personal estimate excludes a{' '}
            <strong>{personalEstimateNote.excludedAmountLabel}</strong> adapter
            on <span>{personalEstimateNote.productTitle}</span>. Comparison
            totals below use saved standard estimates.
          </p>
          {onAdjustEstimate && (
            <button
              type="button"
              onClick={onAdjustEstimate}
              className="text-[12px] font-semibold text-[#0B5E42] underline underline-offset-3 hover:text-[#084631]"
            >
              Adjust adapter assumption
            </button>
          )}
        </div>
      )}

      {/* Checked Products Picker */}
      <div className="jv-box space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="jv-meta block">
              Checked products ({selectedCompareIds.length}/3)
            </span>
            <h2 className="text-[16px] font-semibold text-[#222729] leading-snug">
              Compare products
            </h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {selectedCompareIds.length > 0 && (
              <button
                type="button"
                onClick={clearCompareSelection}
                className="rounded-full px-2.5 py-1 text-[11px] font-semibold text-[#EA3D12] hover:bg-[#FDECE7]"
              >
                Clear
              </button>
            )}
            <Button
              variant="ghost"
              size="icon"
              aria-label="Refresh checked products"
              title="Refresh checked products"
              onClick={() => void loadRecentInvestigations()}
            >
              <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {anchorCategory && (
          <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#DFD4C7] bg-[#FAF3EB] px-2.5 py-1.5 text-[12px] text-[#5C554E]">
            <span>
              Category:{' '}
              <strong className="font-semibold text-[#222729]">
                {formatCategoryPlural(anchorCategory)}
              </strong>
            </span>
            <button
              type="button"
              onClick={clearCompareSelection}
              className="text-[11px] font-semibold text-[#0B5E42] underline underline-offset-2 hover:text-[#084631]"
            >
              All categories
            </button>
          </div>
        )}

        {recentInvestigations.length === 0 ? (
          <EmptyPanel
            title="Check at least 2 products"
            message="Run checks on 2 or more product pages in the same category to compare them side by side."
          />
        ) : eligible.length === 0 && unavailable.length === 0 ? (
          <EmptyPanel
            title="No comparable products yet"
            message="Check at least 2 products in the same category to compare them."
          />
        ) : (
          <>
            <div className="max-h-44 overflow-y-auto divide-y divide-[#E6DCD0] rounded-[10px] border border-[#DFD4C7] bg-[#FAF3EB]">
              {eligible.map((item) => {
                const selected = selectedCompareIds.includes(
                  item.investigation_id,
                );
                return (
                  <button
                    key={item.investigation_id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleCompareId(item.investigation_id)}
                    className={`flex w-full items-start gap-2.5 px-2.5 py-2 text-left transition-colors ${
                      selected
                        ? 'bg-[#E4F2EC]/80'
                        : 'bg-white/70 hover:bg-[#F3E8DC]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border ${
                        selected
                          ? 'border-[#0B5E42] bg-[#0B5E42] text-white'
                          : 'border-[#C9BBA9] bg-white'
                      }`}
                    >
                      {selected && <Check className="h-3 w-3 stroke-[2.5]" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-semibold text-[#222729]">
                        {item.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#5C554E]">
                        <span>{formatMarketplaceName(item.marketplace)}</span>
                        {!anchorCategory && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{formatCategorySingular(item.category)}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {item.upfront_price_inr !== null
                            ? formatInrCurrency(item.upfront_price_inr)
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
                  className="flex w-full items-start gap-2 bg-[#FAF3EB] px-2.5 py-2 text-left opacity-65"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] font-medium text-[#5C554E]">
                      {item.title}
                    </p>
                    <div className="flex items-center gap-1.5 text-[11px] text-[#5C554E]">
                      <span>{formatMarketplaceName(item.marketplace)}</span>
                      <span aria-hidden="true">·</span>
                      <Badge variant="secondary" className="text-[10px]">
                        Category unavailable
                      </Badge>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {anchorCategory && eligible.length < 2 && (
              <p className="text-[12px] text-[#5C554E]">
                Only 1 checked product in {formatCategoryPlural(anchorCategory)}.
                Check another or clear selection to view other categories.
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              {!isFoodCompare ? (
                <div className="flex gap-1" role="group" aria-label="Usage preset">
                  {PRESETS.map((p) => {
                    const active = comparePreset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          if (selectedCompareIds.length >= 2) {
                            void runComparison(p.id);
                          } else {
                            setComparePreset(p.id);
                          }
                        }}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-[#222729] bg-[#222729] text-[#FAF3EB] font-semibold'
                            : 'border-[#D8CBBE] bg-[#FAF3EB] text-[#5C554E] hover:text-[#222729]'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="text-[11px] text-[#5C554E]">
                  Nutrition, pack size &amp; lab reports
                </span>
              )}

              <Button
                size="sm"
                disabled={selectedCompareIds.length < 2 || isLoadingCompare}
                onClick={() => void runComparison()}
              >
                {isLoadingCompare ? (
                  <>
                    <Loader2
                      aria-hidden="true"
                      className="h-3.5 w-3.5 animate-spin"
                    />
                    Comparing...
                  </>
                ) : (
                  'Compare products'
                )}
              </Button>
            </div>
          </>
        )}
      </div>

      {/* Comparison Results */}
      {compareResult && (
        <>
          <div
            className={`rounded-[12px] border p-4 space-y-1.5 ${
              !isFoodCompare && hasSoleCostWinner
                ? 'border-[#0B5E42] bg-[#0B5E42] text-[#FAF3EB]'
                : 'border-[#DFD4C7] bg-white text-[#222729]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`jv-meta font-semibold ${
                  !isFoodCompare && hasSoleCostWinner
                    ? 'text-[#CFE6DC]'
                    : 'text-[#0B5E42]'
                }`}
              >
                Takeaway
              </span>
              <Badge
                variant={
                  !isFoodCompare && hasSoleCostWinner ? 'default' : 'secondary'
                }
              >
                {isFoodCompare
                  ? 'Nutrition & value'
                  : `${PRESET_LABEL[compareResult.preset]} usage`}
              </Badge>
            </div>
            <p className="text-[13px] leading-snug">{compareResult.takeaway}</p>
          </div>

          {!isFoodCompare && unpricedItems.length > 0 && (
            <div className="rounded-[12px] border border-[#C5946F] bg-[#FDF3E3] px-3.5 py-2.5 text-[12px] text-[#5C3D18]">
              <strong>Price unavailable · Running costs only:</strong>{' '}
              {unpricedItems.map((i) => i.short_label).join(', ')} excluded from
              total ownership cost rankings and savings claims.
            </div>
          )}

          {/* Product Summary Cards */}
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
              const highlighted = isBest3Yr || isBestProteinValue;
              return (
                <div
                  key={item.investigation_id}
                  className={`min-w-0 rounded-[12px] border p-3.5 space-y-2.5 ${
                    highlighted
                      ? 'border-[#0B5E42] bg-[#E4F2EC]/65'
                      : 'border-[#DFD4C7] bg-white'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="jv-meta text-[10px]">
                        {formatMarketplaceName(item.marketplace)}
                      </span>
                      {isBest3Yr && <Badge variant="accent">Lowest 3Y</Badge>}
                      {isBestProteinValue ? (
                        <Badge variant="accent">Best ₹/g</Badge>
                      ) : isBestProtein ? (
                        <Badge variant="accent">Higher protein</Badge>
                      ) : null}
                    </div>
                    <p
                      title={item.title}
                      className="line-clamp-2 text-[13px] font-semibold leading-snug text-[#222729]"
                    >
                      {item.title}
                    </p>
                  </div>

                  {isFoodCompare ? (
                    <div className="space-y-1.5 border-t border-[#DFD4C7] pt-2 text-[12px]">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[#5C554E]">Price</span>
                        <span className="font-semibold tabular-nums text-[#222729]">
                          {item.price_available
                            ? formatInrCurrency(item.upfront_price_inr)
                            : 'Unavailable'}
                        </span>
                      </div>
                      {proteinRow && (
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-[#5C554E]">Protein</span>
                          <span className="font-bold text-[#0B5E42]">
                            {proteinRow.values[item.investigation_id] ?? '—'}
                          </span>
                        </div>
                      )}
                      {packSizeRow && (
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-[#5C554E]">Pack</span>
                          <span className="text-[#222729]">
                            {packSizeRow.values[item.investigation_id] ?? '—'}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1.5 border-t border-[#DFD4C7] pt-2 text-[12px]">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[#5C554E]">Upfront</span>
                        <span className="font-medium tabular-nums text-[#222729]">
                          {item.price_available
                            ? formatInrCurrency(item.upfront_price_inr)
                            : 'Unavailable'}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[#5C554E]">Est. 3-yr</span>
                        <span className="text-[14px] font-bold tabular-nums text-[#EA3D12]">
                          {item.price_available
                            ? formatInrCurrency(item.year_3_tco_inr)
                            : `${formatInrCurrency(item.ongoing_3yr_inr)} running`}
                        </span>
                      </div>
                      {!item.price_available && (
                        <p className="text-[10px] text-[#7A4A18]">
                          Price unavailable · Running costs only
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Key Specs / Nutrition Comparison */}
          {keySpecRows.length > 0 && (
            <div className="rounded-[12px] border border-[#DFD4C7] bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#DFD4C7] px-3.5 py-2.5">
                <span className="text-[13px] font-semibold text-[#222729]">
                  {isFoodCompare ? 'Nutrition & pack comparison' : 'Key specs'}
                </span>
                {compareCategoryLabel && (
                  <span className="jv-meta text-[10px]">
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

          {/* Collapsible More Details */}
          <div className="rounded-[12px] border border-[#DFD4C7] bg-white overflow-hidden">
            <button
              type="button"
              aria-expanded={moreDetailsOpen}
              onClick={() => setMoreDetailsOpen((open) => !open)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left hover:bg-[#FAF3EB]"
            >
              <div className="min-w-0">
                <span className="block text-[13px] font-semibold text-[#222729]">
                  More details
                </span>
                <span className="block truncate text-[11px] text-[#5C554E]">
                  {isFoodCompare
                    ? 'Label check, lab batch details & sources'
                    : '5-year totals, monthly estimates, full specs & sources'}
                </span>
              </div>
              {moreDetailsOpen ? (
                <ChevronUp
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-[#5C554E]"
                />
              ) : (
                <ChevronDown
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-[#5C554E]"
                />
              )}
            </button>

            {moreDetailsOpen && (
              <div className="border-t border-[#DFD4C7] divide-y divide-[#DFD4C7]">
                {detailRows.length > 0 && (
                  <div>
                    <div className="bg-[#FAF3EB] px-3.5 py-1.5 jv-meta text-[10px]">
                      {isFoodCompare
                        ? 'Label & lab details'
                        : '5-year, monthly & verification'}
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
                    <div className="bg-[#FAF3EB] px-3.5 py-1.5 jv-meta text-[10px]">
                      {isFoodCompare ? 'All product details' : 'Full spec table'}
                    </div>
                    <CompareTable
                      rows={fullSpecRows}
                      items={compareResult.items}
                      metricHeader={isFoodCompare ? 'Attribute' : 'Spec'}
                    />
                  </div>
                )}

                {hasSources && (
                  <div className="p-3.5 space-y-2.5">
                    <div className="jv-meta text-[10px]">Sources</div>
                    {compareResult.items.map((item) => {
                      const links = item.sources ?? [];
                      if (links.length === 0) return null;
                      return (
                        <div key={item.investigation_id} className="space-y-1">
                          <p className="text-[11px] font-semibold text-[#222729]">
                            {item.short_label}
                          </p>
                          <ul className="space-y-1">
                            {links.map((src) => (
                              <li key={`${item.investigation_id}-${src.url}`}>
                                <a
                                  href={src.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex max-w-full items-center gap-1 text-[12px] font-medium text-[#0B5E42] underline underline-offset-3 hover:text-[#084631]"
                                >
                                  <span className="truncate">{src.title}</span>
                                  <ExternalLink
                                    aria-hidden="true"
                                    className="h-3 w-3 shrink-0"
                                  />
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
