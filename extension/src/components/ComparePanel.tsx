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
  filterRecentByDomain,
  formatCategoryPlural,
  formatCategorySingular,
  getEligibleRecentItems,
  getSelectedAnchorCategory,
  type CompareDomainMode,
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
          <tr className="border-b border-[#DFE4EC] bg-[#EEF2F7]">
            <th className="w-[30%] px-2.5 py-2 text-left font-medium text-[#526071]">
              {metricHeader}
            </th>
            {items.map((item) => (
              <th
                key={item.investigation_id}
                className="px-2.5 py-2 text-left font-semibold text-[#0D2B4E] break-words"
              >
                {item.short_label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E6EBF2]">
          {rows.map((row) => (
            <tr key={row.metric}>
              <td className="px-2.5 py-2 align-top text-[#526071] break-words">
                {row.metric}
              </td>
              {items.map((item) => {
                const isWinner = row.winner_id === item.investigation_id;
                return (
                  <td
                    key={item.investigation_id}
                    className={`px-2.5 py-2 align-top break-words ${
                      isWinner
                        ? 'bg-[#E6EDF6] font-semibold text-[#0D2B4E]'
                        : 'text-[#111827]'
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
  domainMode = 'all',
  personalEstimateNote = null,
  onAdjustEstimate,
}: {
  domainMode?: CompareDomainMode;
  personalEstimateNote?: PersonalEstimateNote | null;
  onAdjustEstimate?: () => void;
}) {
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false);

  const rawRecentInvestigations = useAppStore((s) => s.recentInvestigations);
  const recentInvestigations = filterRecentByDomain(
    rawRecentInvestigations,
    domainMode,
  );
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
        <div className="rounded-[11px] border border-[#0D2B4E]/25 bg-[#E6EDF6] p-3.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="jv-meta font-semibold text-[#0D2B4E]">
              Standard totals shown
            </span>
            <Badge variant="accent">Personal estimate active</Badge>
          </div>
          <p className="text-[12px] leading-snug text-[#111827]">
            Your local personal estimate excludes a{' '}
            <strong>{personalEstimateNote.excludedAmountLabel}</strong> adapter
            on <span>{personalEstimateNote.productTitle}</span>. Comparison
            totals below use saved standard estimates.
          </p>
          {onAdjustEstimate && (
            <button
              type="button"
              onClick={onAdjustEstimate}
              className="text-[12px] font-semibold text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12]"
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
            <h2 className="text-[16px] font-semibold text-[#0D2B4E] leading-snug">
              Compare products
            </h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {selectedCompareIds.length > 0 && (
              <button
                type="button"
                onClick={clearCompareSelection}
                className="rounded px-2 py-1 text-[11px] font-semibold text-[#E86F12] hover:bg-[#FFF4E8]"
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
          <div className="flex items-center justify-between gap-2 rounded-[7px] border border-[#DFE4EC] bg-[#F6F7F9] px-2.5 py-1.5 text-[12px] text-[#526071]">
            <span>
              Category:{' '}
              <strong className="font-semibold text-[#0D2B4E]">
                {formatCategoryPlural(anchorCategory)}
              </strong>
            </span>
            <button
              type="button"
              onClick={clearCompareSelection}
              className="text-[11px] font-semibold text-[#0D2B4E] underline underline-offset-2 hover:text-[#E86F12]"
            >
              All categories
            </button>
          </div>
        )}

        {recentInvestigations.length === 0 ? (
          <EmptyPanel
            title="Check at least 2 products"
            message={
              domainMode === 'food'
                ? 'Run checks on 2 or more Instamart or Blinkit packaged-food listings to compare them side by side.'
                : 'Run checks on 2 or more product pages in the same category to compare them side by side.'
            }
          />
        ) : eligible.length === 0 && unavailable.length === 0 ? (
          <EmptyPanel
            title="No comparable products yet"
            message="Check at least 2 products in the same category to compare them."
          />
        ) : (
          <>
            <div className="max-h-44 overflow-y-auto divide-y divide-[#E6EBF2] rounded-[8px] border border-[#DFE4EC] bg-[#F6F7F9]">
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
                        ? 'bg-[#E6EDF6]'
                        : 'bg-white hover:bg-[#F6F7F9]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border ${
                        selected
                          ? 'border-[#0D2B4E] bg-[#0D2B4E] text-white'
                          : 'border-[#CBD5E1] bg-white'
                      }`}
                    >
                      {selected && <Check className="h-3 w-3 stroke-[2.5]" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-semibold text-[#111827]">
                        {item.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#526071]">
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
                  className="flex w-full items-start gap-2 bg-[#F6F7F9] px-2.5 py-2 text-left opacity-65"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] font-medium text-[#526071]">
                      {item.title}
                    </p>
                    <div className="flex items-center gap-1.5 text-[11px] text-[#526071]">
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
              <p className="text-[12px] text-[#526071]">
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
                        className={`rounded-[6px] border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-[#0D2B4E] bg-[#0D2B4E] text-white font-semibold'
                            : 'border-[#D8DFE9] bg-[#F6F7F9] text-[#526071] hover:text-[#0D2B4E]'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="text-[11px] text-[#526071]">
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
            className={`rounded-[11px] border p-4 space-y-1.5 ${
              !isFoodCompare && hasSoleCostWinner
                ? 'border-[#0D2B4E] bg-[#0D2B4E] text-white'
                : 'border-[#DFE4EC] bg-white text-[#111827]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`jv-meta font-semibold ${
                  !isFoodCompare && hasSoleCostWinner
                    ? 'text-[#B4CBE3]'
                    : 'text-[#0D2B4E]'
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
            <div className="rounded-[11px] border border-[#F7C99B] bg-[#FFF4E8] px-3.5 py-2.5 text-[12px] text-[#9A3412]">
              <strong>Price unavailable · Running costs only:</strong>{' '}
              {unpricedItems.map((i) => i.short_label).join(', ')} excluded from
              total ownership cost rankings and savings claims.
            </div>
          )}

          {/* Product Summary Cards */}
          <div
            className={`grid gap-[7px] ${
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
                  className={`min-w-0 rounded-[11px] border p-3.5 space-y-2.5 ${
                    highlighted
                      ? 'border-[#0D2B4E] bg-[#E6EDF6]/65'
                      : 'border-[#DFE4EC] bg-white'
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
                      className="line-clamp-2 text-[13px] font-semibold leading-snug text-[#111827]"
                    >
                      {item.title}
                    </p>
                  </div>

                  {isFoodCompare ? (
                    <div className="space-y-1.5 border-t border-[#DFE4EC] pt-2 text-[12px]">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[#526071]">Price</span>
                        <span className="font-semibold tabular-nums text-[#111827]">
                          {item.price_available
                            ? formatInrCurrency(item.upfront_price_inr)
                            : 'Unavailable'}
                        </span>
                      </div>
                      {proteinRow && (
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-[#526071]">Protein</span>
                          <span className="font-bold text-[#0D2B4E]">
                            {proteinRow.values[item.investigation_id] ?? '—'}
                          </span>
                        </div>
                      )}
                      {packSizeRow && (
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-[#526071]">Pack</span>
                          <span className="text-[#111827]">
                            {packSizeRow.values[item.investigation_id] ?? '—'}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1.5 border-t border-[#DFE4EC] pt-2 text-[12px]">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[#526071]">Upfront</span>
                        <span className="font-medium tabular-nums text-[#111827]">
                          {item.price_available
                            ? formatInrCurrency(item.upfront_price_inr)
                            : 'Unavailable'}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[#526071]">Est. 3-yr</span>
                        <span className="text-[14px] font-bold tabular-nums text-[#E86F12]">
                          {item.price_available
                            ? formatInrCurrency(item.year_3_tco_inr)
                            : `${formatInrCurrency(item.ongoing_3yr_inr)} running`}
                        </span>
                      </div>
                      {!item.price_available && (
                        <p className="text-[10px] text-[#B45309]">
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
            <div className="rounded-[11px] border border-[#DFE4EC] bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#DFE4EC] px-3.5 py-2.5">
                <span className="text-[13px] font-semibold text-[#0D2B4E]">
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
          <div className="rounded-[11px] border border-[#DFE4EC] bg-white overflow-hidden">
            <button
              type="button"
              aria-expanded={moreDetailsOpen}
              onClick={() => setMoreDetailsOpen((open) => !open)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left hover:bg-[#F6F7F9]"
            >
              <div className="min-w-0">
                <span className="block text-[13px] font-semibold text-[#0D2B4E]">
                  More details
                </span>
                <span className="block truncate text-[11px] text-[#526071]">
                  {isFoodCompare
                    ? 'Label check, lab batch details & sources'
                    : '5-year totals, monthly estimates, full specs & sources'}
                </span>
              </div>
              {moreDetailsOpen ? (
                <ChevronUp
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-[#526071]"
                />
              ) : (
                <ChevronDown
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-[#526071]"
                />
              )}
            </button>

            {moreDetailsOpen && (
              <div className="border-t border-[#DFE4EC] divide-y divide-[#DFE4EC]">
                {detailRows.length > 0 && (
                  <div>
                    <div className="bg-[#F6F7F9] px-3.5 py-1.5 jv-meta text-[10px]">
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
                    <div className="bg-[#F6F7F9] px-3.5 py-1.5 jv-meta text-[10px]">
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
                          <p className="text-[11px] font-semibold text-[#111827]">
                            {item.short_label}
                          </p>
                          <ul className="space-y-1">
                            {links.map((src) => (
                              <li key={`${item.investigation_id}-${src.url}`}>
                                <a
                                  href={src.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex max-w-full items-center gap-1 text-[12px] font-medium text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12]"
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
