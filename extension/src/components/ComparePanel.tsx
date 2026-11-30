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
          <tr className="border-b border-[#44474A] bg-[#1D2024]">
            <th className="w-[30%] px-2.5 py-2 text-left font-medium text-[#BAC3CD]">
              {metricHeader}
            </th>
            {items.map((item) => (
              <th
                key={item.investigation_id}
                className="px-2.5 py-2 text-left font-semibold text-[#F4F6F8] break-words"
              >
                {item.short_label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#343638]">
          {rows.map((row) => (
            <tr key={row.metric}>
              <td className="px-2.5 py-2 align-top text-[#BAC3CD] break-words">
                {row.metric}
              </td>
              {items.map((item) => {
                const isWinner = row.winner_id === item.investigation_id;
                return (
                  <td
                    key={item.investigation_id}
                    className={`px-2.5 py-2 align-top break-words ${
                      isWinner
                        ? 'bg-[#29364B] font-semibold text-[#F4F6F8]'
                        : 'text-[#F4F6F8]'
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
    <div className="space-y-2.5 text-[13px]">
      {compareError && (
        <ErrorPanel
          title="Comparison error"
          message={compareError}
          onRetry={() => void loadRecentInvestigations()}
        />
      )}

      {/* Personal Estimate Notice (Compare always displays saved standard totals) */}
      {personalEstimateNote && !isFoodCompare && (
        <div className="jv-box border border-[#67A3D4]/40 bg-[#0D1726] space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="jv-meta text-[#9BC3DD]">Standard totals shown</span>
            <Badge variant="accent">Personal estimate active</Badge>
          </div>
          <p className="text-[12px] leading-snug text-[#BAC3CD]">
            Your local personal estimate excludes a{' '}
            <strong className="text-[#F4F6F8]">
              {personalEstimateNote.excludedAmountLabel}
            </strong>{' '}
            adapter on{' '}
            <span className="text-[#F4F6F8]">
              {personalEstimateNote.productTitle}
            </span>
            . Comparison totals below use saved standard estimates.
          </p>
          {onAdjustEstimate && (
            <button
              type="button"
              onClick={onAdjustEstimate}
              className="text-[12px] text-[#9BC3DD] underline underline-offset-3 hover:text-[#C4DFEF]"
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
            <h2 className="text-[16px] font-medium text-[#F4F6F8] leading-snug">
              Compare products
            </h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {selectedCompareIds.length > 0 && (
              <button
                type="button"
                onClick={clearCompareSelection}
                className="rounded px-2 py-1 text-[11px] font-medium text-[#9BC3DD] hover:bg-[#29364B]"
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
          <div className="flex items-center justify-between gap-2 rounded-[7px] border border-[#35393C] bg-[#18191A] px-2.5 py-1.5 text-[12px] text-[#BAC3CD]">
            <span>
              Category:{' '}
              <strong className="font-medium text-[#F4F6F8]">
                {formatCategoryPlural(anchorCategory)}
              </strong>
            </span>
            <button
              type="button"
              onClick={clearCompareSelection}
              className="text-[11px] text-[#9BC3DD] underline underline-offset-2 hover:text-[#C4DFEF]"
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
            <div className="max-h-44 overflow-y-auto divide-y divide-[#343638] rounded-[8px] border border-[#35393C] bg-[#18191A]">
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
                        ? 'bg-[#29364B]/80'
                        : 'bg-transparent hover:bg-[#242629]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border ${
                        selected
                          ? 'border-[#9BC3DD] bg-[#9BC3DD] text-[#0D1726]'
                          : 'border-[#44474A] bg-[#18191A]'
                      }`}
                    >
                      {selected && <Check className="h-3 w-3 stroke-[2.5]" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-medium text-[#F4F6F8]">
                        {item.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#BAC3CD]">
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
                  className="flex w-full items-start gap-2 bg-[#18191A]/60 px-2.5 py-2 text-left opacity-60"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] font-medium text-[#BAC3CD]">
                      {item.title}
                    </p>
                    <div className="flex items-center gap-1.5 text-[11px] text-[#BAC3CD]">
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
              <p className="text-[12px] text-[#BAC3CD]">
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
                            ? 'border-[#9BC3DD] bg-[#9BC3DD] text-[#0D1726] font-semibold'
                            : 'border-[#44474A] bg-[#18191A] text-[#BAC3CD] hover:text-[#F4F6F8]'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="text-[11px] text-[#BAC3CD]">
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
                    <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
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
          {/* Takeaway Box */}
          <div
            className={`jv-box space-y-1.5 ${
              !isFoodCompare && hasSoleCostWinner ? 'bg-[#0D1726]' : 'bg-[#242629]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="jv-meta text-[#9BC3DD]">Takeaway</span>
              <Badge variant={hasSoleCostWinner ? 'accent' : 'secondary'}>
                {isFoodCompare
                  ? 'Nutrition & value'
                  : `${PRESET_LABEL[compareResult.preset]} usage`}
              </Badge>
            </div>
            <p className="text-[13px] leading-snug text-[#F4F6F8]">
              {compareResult.takeaway}
            </p>
          </div>

          {!isFoodCompare && unpricedItems.length > 0 && (
            <div className="rounded-[11px] border border-[#FBBF24]/35 bg-[#362B16] px-3.5 py-2.5 text-[12px] text-[#FDE08D]">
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
                  className={`min-w-0 rounded-[11px] p-3.5 space-y-2.5 ${
                    highlighted
                      ? 'bg-[#29364B] border border-[#67A3D4]/40'
                      : 'bg-[#242629]'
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
                      className="line-clamp-2 text-[13px] font-medium leading-snug text-[#F4F6F8]"
                    >
                      {item.title}
                    </p>
                  </div>

                  {isFoodCompare ? (
                    <div className="space-y-1.5 border-t border-[#44474A] pt-2 text-[12px]">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[#BAC3CD]">Price</span>
                        <span className="font-medium tabular-nums text-[#F4F6F8]">
                          {item.price_available
                            ? formatInrCurrency(item.upfront_price_inr)
                            : 'Unavailable'}
                        </span>
                      </div>
                      {proteinRow && (
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-[#BAC3CD]">Protein</span>
                          <span className="font-semibold text-[#9BC3DD]">
                            {proteinRow.values[item.investigation_id] ?? '—'}
                          </span>
                        </div>
                      )}
                      {packSizeRow && (
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-[#BAC3CD]">Pack</span>
                          <span className="text-[#F4F6F8]">
                            {packSizeRow.values[item.investigation_id] ?? '—'}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1.5 border-t border-[#44474A] pt-2 text-[12px]">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[#BAC3CD]">Upfront</span>
                        <span className="font-medium tabular-nums text-[#F4F6F8]">
                          {item.price_available
                            ? formatInrCurrency(item.upfront_price_inr)
                            : 'Unavailable'}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-[#BAC3CD]">Est. 3-yr</span>
                        <span className="text-[14px] font-semibold tabular-nums text-[#9BC3DD]">
                          {item.price_available
                            ? formatInrCurrency(item.year_3_tco_inr)
                            : `${formatInrCurrency(item.ongoing_3yr_inr)} running`}
                        </span>
                      </div>
                      {!item.price_available && (
                        <p className="text-[10px] text-[#FDE08D]">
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
            <div className="rounded-[11px] bg-[#242629] overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#343638] px-3.5 py-2.5">
                <span className="text-[13px] font-medium text-[#F4F6F8]">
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
          <div className="rounded-[11px] bg-[#242629] overflow-hidden">
            <button
              type="button"
              aria-expanded={moreDetailsOpen}
              onClick={() => setMoreDetailsOpen((open) => !open)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left hover:bg-[#2B2E32]"
            >
              <div className="min-w-0">
                <span className="block text-[13px] font-medium text-[#F4F6F8]">
                  More details
                </span>
                <span className="block truncate text-[11px] text-[#BAC3CD]">
                  {isFoodCompare
                    ? 'Label check, lab batch details & sources'
                    : '5-year totals, monthly estimates, full specs & sources'}
                </span>
              </div>
              {moreDetailsOpen ? (
                <ChevronUp aria-hidden="true" className="h-4 w-4 shrink-0 text-[#BAC3CD]" />
              ) : (
                <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-[#BAC3CD]" />
              )}
            </button>

            {moreDetailsOpen && (
              <div className="border-t border-[#343638] divide-y divide-[#343638]">
                {detailRows.length > 0 && (
                  <div>
                    <div className="bg-[#1D2024] px-3.5 py-1.5 jv-meta text-[10px]">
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
                    <div className="bg-[#1D2024] px-3.5 py-1.5 jv-meta text-[10px]">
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
                          <p className="text-[11px] font-semibold text-[#F4F6F8]">
                            {item.short_label}
                          </p>
                          <ul className="space-y-1">
                            {links.map((src) => (
                              <li key={`${item.investigation_id}-${src.url}`}>
                                <a
                                  href={src.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex max-w-full items-center gap-1 text-[12px] text-[#9BC3DD] underline underline-offset-3 hover:text-[#C4DFEF]"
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
