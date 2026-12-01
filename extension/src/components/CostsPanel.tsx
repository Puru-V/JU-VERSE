import { Loader2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge } from '@/components/ui/badge';
import type { InputSourceType, UsagePresetId } from '@/lib/apiClient';
import type { AdjustedCostView } from '@/lib/costAdjustment';
import {
  formatCompactInr,
  formatInrCurrency,
  formatListingPrice,
} from '@/lib/formatters';

function sourceBadgeLabel(source: InputSourceType): string {
  switch (source) {
    case 'listing_price':
      return 'Listing';
    case 'specpolice_finding':
      return 'SpecPolice';
    case 'india_benchmark':
      return 'Benchmark';
  }
}

export function CostsPanel({
  adjustedView,
  isUpdating,
  onSelectPreset,
  onToggleOwnedAdapter,
}: {
  adjustedView: AdjustedCostView;
  isUpdating: boolean;
  onSelectPreset: (preset: UsagePresetId) => void;
  onToggleOwnedAdapter: (owned: boolean) => void;
}) {
  const { base, effective, adapterLine, adapterIndex, isAdjusted, barSegments } =
    adjustedView;
  const activePreset = effective.available_presets.find(
    (p) => p.id === effective.selected_preset,
  );
  const hasUpfrontPrice = effective.upfront_price_inr !== null;

  return (
    <div className="space-y-2.5 text-[13px]">
      {/* Primary 3-Year Estimate Box */}
      <div className="jv-box space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="jv-meta whitespace-nowrap font-semibold text-[#0D2B4E]">
            {hasUpfrontPrice
              ? 'Estimated 3-year total'
              : 'Estimated 3-year running'}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {isAdjusted && <Badge variant="accent">Personal estimate</Badge>}
            <Badge variant="secondary">{effective.category}</Badge>
          </div>
        </div>

        <div
          aria-live="polite"
          className="pt-1 pb-1 text-[32px] font-bold leading-none tracking-[-0.045em] tabular-nums text-[#0D2B4E]"
        >
          {formatInrCurrency(effective.year_3_total_inr)}
        </div>

        {isAdjusted && (
          <p className="text-[12px] font-medium text-[#0D2B4E]">
            Saved base total: {formatInrCurrency(base.year_3_total_inr)} ·
            Excludes {formatInrCurrency(adjustedView.excluded3YrInr)} adapter
          </p>
        )}

        <div className="pt-1">
          <div className="flex items-center justify-between gap-3 border-b border-[#E6EBF2] py-2.5 text-[14px]">
            <span className="text-[#526071]">Listing price</span>
            <b className="font-semibold tabular-nums text-[#111827] text-right">
              {hasUpfrontPrice
                ? formatListingPrice(effective.upfront_price_inr)
                : 'Price unavailable'}
            </b>
          </div>

          {adapterLine && (
            <div className="flex items-center justify-between gap-3 border-b border-[#E6EBF2] py-2.5 text-[14px]">
              <span className="text-[#526071]">Power adapter</span>
              <b className="font-semibold tabular-nums text-[#111827] text-right">
                {isAdjusted
                  ? '₹0'
                  : formatInrCurrency(adapterLine.year_3_inr)}
              </b>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 border-b border-[#E6EBF2] py-2.5 text-[14px]">
            <span className="text-[#526071]">Other estimated costs (3 yr)</span>
            <b className="font-semibold tabular-nums text-[#111827] text-right">
              {formatInrCurrency(barSegments.otherInr)}
            </b>
          </div>

          <div className="flex items-center justify-between gap-3 py-2.5 text-[13px]">
            <span className="text-[#526071]">
              1-yr:{' '}
              <b className="font-semibold tabular-nums text-[#111827]">
                {formatInrCurrency(effective.year_1_total_inr)}
              </b>
              {' · '}5-yr:{' '}
              <b className="font-semibold tabular-nums text-[#111827]">
                {formatInrCurrency(effective.year_5_total_inr)}
              </b>
            </span>
            <b className="font-semibold tabular-nums text-[#E86F12] text-right">
              {formatInrCurrency(effective.monthly_effective_3yr_inr)}/mo
            </b>
          </div>
        </div>

        {/* Personal adapter estimate checkbox */}
        {adapterLine && (
          <div className="border-t border-[#E6EBF2] pt-3 space-y-1">
            <label className="flex items-center gap-2 text-[14px] font-medium text-[#111827] cursor-pointer">
              <input
                type="checkbox"
                checked={isAdjusted}
                onChange={(e) => onToggleOwnedAdapter(e.target.checked)}
                className="h-4 w-4 rounded accent-[#E86F12]"
              />
              <span>I already own a compatible adapter</span>
            </label>
            <p className="text-[11px] text-[#526071]">
              Personal estimate only — subtracts{' '}
              {formatInrCurrency(adapterLine.year_3_inr)} locally while keeping
              the saved report intact.
            </p>
          </div>
        )}

        <p className="pt-2 text-[12px] leading-snug text-[#526071]">
          {effective.cost_driver_summary}
        </p>
      </div>

      {/* Usage Preset Switcher */}
      <div className="jv-box space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="jv-meta">Usage preset</span>
          {isUpdating && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E86F12]">
              <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
              Recalculating...
            </span>
          )}
        </div>

        <div
          className="grid grid-cols-3 gap-1.5"
          role="group"
          aria-label="Usage presets"
        >
          {effective.available_presets.map((preset) => {
            const active = preset.id === effective.selected_preset;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                disabled={isUpdating}
                onClick={() => onSelectPreset(preset.id)}
                className={`rounded-[7px] border px-2 py-1.5 text-[12px] font-medium transition-colors ${
                  active
                    ? 'border-[#0D2B4E] bg-[#0D2B4E] text-white font-semibold'
                    : 'border-[#D8DFE9] bg-[#F6F7F9] text-[#526071] hover:text-[#0D2B4E] hover:border-[#0D2B4E]/40'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {activePreset && (
          <p className="text-[12px] text-[#526071]">{activePreset.description}</p>
        )}
      </div>

      {/* 5-Year Cumulative Projection Chart */}
      <div className="jv-box space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="jv-meta">5-year cumulative projection</span>
          <div className="flex items-center gap-2.5 text-[11px] text-[#526071]">
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-[2px] bg-[#0D2B4E]"
              />
              Upfront
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-[2px] bg-[#E86F12]"
              />
              Ongoing
            </span>
          </div>
        </div>

        <div className="h-40 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={effective.yearly_projection}
              margin={{ top: 4, right: 4, left: -10, bottom: 0 }}
            >
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: '#526071' }}
                axisLine={{ stroke: '#DFE4EC' }}
                tickLine={false}
              />
              <YAxis
                tickFormatter={formatCompactInr}
                tick={{ fontSize: 10, fill: '#526071' }}
                axisLine={false}
                tickLine={false}
                width={48}
              />
              <Tooltip
                formatter={(value: number, name: string) => [
                  formatInrCurrency(Number(value)),
                  name === 'upfront_inr' ? 'Upfront' : 'Cumulative ongoing',
                ]}
                contentStyle={{
                  backgroundColor: '#131A24',
                  border: '1px solid #0D2B4E',
                  borderRadius: '8px',
                  fontSize: '12px',
                  color: '#FFFFFF',
                }}
                labelStyle={{ color: '#F59B4C', marginBottom: '2px' }}
              />
              <Bar dataKey="upfront_inr" stackId="tco" fill="#0D2B4E" />
              <Bar
                dataKey="ongoing_inr"
                stackId="tco"
                fill="#E86F12"
                radius={[3, 3, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Cost Breakdown Line Items */}
      <div className="jv-box space-y-2">
        <h2 className="jv-meta">Cost breakdown (INR)</h2>
        <div className="divide-y divide-[#E6EBF2]">
          {effective.breakdown.map((item, idx) => {
            const isExcludedLine = isAdjusted && idx === adapterIndex;
            const baseItem = base.breakdown[idx];
            return (
              <div key={`${item.label}-${idx}`} className="py-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#111827] text-[13px]">
                    {item.label}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {isExcludedLine && <Badge variant="accent">Excluded</Badge>}
                    <Badge
                      variant={
                        item.source_type === 'specpolice_finding'
                          ? 'warning'
                          : 'secondary'
                      }
                    >
                      {sourceBadgeLabel(item.source_type)}
                    </Badge>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1 text-[11px] text-[#526071] jv-mono tabular-nums">
                  <span>1Y: {formatInrCurrency(item.year_1_inr)}</span>
                  <span>3Y: {formatInrCurrency(item.year_3_inr)}</span>
                  <span>5Y: {formatInrCurrency(item.year_5_inr)}</span>
                </div>
                <p className="text-[11px] text-[#526071]">
                  {isExcludedLine && baseItem
                    ? `Personal estimate excludes ${formatInrCurrency(baseItem.year_3_inr)} (saved base intact).`
                    : item.note}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Transparent Assumptions */}
      {effective.assumptions.length > 0 && (
        <div className="jv-box space-y-2">
          <h2 className="jv-meta">Assumptions</h2>
          <dl className="divide-y divide-[#E6EBF2] text-[12px]">
            {effective.assumptions.map((a, idx) => (
              <div key={`${a.key}-${idx}`} className="py-2 space-y-0.5">
                <dt className="flex items-baseline justify-between gap-2">
                  <span className="text-[#526071]">{a.key}</span>
                  <span className="font-semibold text-[#111827] text-right">
                    {a.value}
                  </span>
                </dt>
                <dd className="text-[11px] text-[#526071]">{a.note}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}
