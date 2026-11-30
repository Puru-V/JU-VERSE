import { Calculator, Loader2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge } from '@/components/ui/badge';
import type {
  AfterBuyResult,
  InputSourceType,
  UsagePresetId,
} from '@/lib/apiClient';

function formatInr(amount: number | null): string {
  if (amount === null || Number.isNaN(amount)) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatCompactInr(value: number): string {
  if (value >= 100000) return `₹${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `₹${Math.round(value / 1000)}k`;
  return `₹${Math.round(value)}`;
}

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
  costResult,
  isUpdating,
  onSelectPreset,
}: {
  costResult: AfterBuyResult;
  isUpdating: boolean;
  onSelectPreset: (preset: UsagePresetId) => void;
}) {
  const activePreset = costResult.available_presets.find(
    (p) => p.id === costResult.selected_preset,
  );

  return (
    <div className="space-y-2.5 text-xs">
      {/* Headline TCO Summary */}
      <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Calculator className="h-3.5 w-3.5 text-zinc-900" />
            <span className="font-semibold text-zinc-900">
              AfterBuy — Ownership Cost
            </span>
          </div>
          <Badge variant="secondary">{costResult.category}</Badge>
        </div>

        <div className="grid grid-cols-3 gap-1.5 pt-0.5">
          <div className="rounded border border-zinc-200 bg-zinc-50 p-2">
            <div className="text-[10px] text-zinc-500">Upfront</div>
            <div className="font-semibold text-zinc-900">
              {costResult.upfront_price_inr !== null
                ? formatInr(costResult.upfront_price_inr)
                : 'Price unavailable'}
            </div>
          </div>
          <div className="rounded border border-zinc-900 bg-zinc-900 p-2 text-white">
            <div className="text-[10px] text-zinc-300">
              {costResult.upfront_price_inr !== null ? '3-Year TCO' : '3-Yr Running'}
            </div>
            <div className="font-semibold">
              {formatInr(costResult.year_3_total_inr)}
            </div>
          </div>
          <div className="rounded border border-zinc-200 bg-zinc-50 p-2">
            <div className="text-[10px] text-zinc-500">
              {costResult.upfront_price_inr !== null ? '5-Year TCO' : '5-Yr Running'}
            </div>
            <div className="font-semibold text-zinc-900">
              {formatInr(costResult.year_5_total_inr)}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-zinc-100 pt-2 text-[11px] text-zinc-600">
          <span>
            3-Yr Ongoing:{' '}
            <strong className="text-zinc-900">
              {formatInr(costResult.ongoing_3yr_inr)}
            </strong>
          </span>
          <span>
            Effective:{' '}
            <strong className="text-zinc-900">
              {formatInr(costResult.monthly_effective_3yr_inr)}/mo
            </strong>
          </span>
        </div>

        <p className="border-t border-zinc-100 pt-2 text-[11px] leading-snug text-zinc-700">
          {costResult.cost_driver_summary}
        </p>
      </div>

      {/* Intelligent Usage Preset Switcher */}
      <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
            Usage Preset
          </span>
          {isUpdating && (
            <span className="inline-flex items-center gap-1 text-[10px] text-zinc-500">
              <Loader2 className="h-3 w-3 animate-spin" />
              Recalculating...
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {costResult.available_presets.map((preset) => {
            const active = preset.id === costResult.selected_preset;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={isUpdating}
                onClick={() => onSelectPreset(preset.id)}
                className={`rounded border px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  active
                    ? 'border-zinc-900 bg-zinc-900 text-white'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {activePreset && (
          <p className="text-[11px] text-zinc-600">{activePreset.description}</p>
        )}
      </div>

      {/* Recharts 5-Year Cumulative TCO Chart */}
      <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-semibold uppercase tracking-wide text-zinc-500">
            5-Year Cumulative TCO
          </span>
          <div className="flex items-center gap-2 text-[10px] text-zinc-600">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-xs bg-zinc-900" />
              Upfront
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-xs bg-emerald-600" />
              Ongoing
            </span>
          </div>
        </div>

        <div className="h-40 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={costResult.yearly_projection}
              margin={{ top: 4, right: 4, left: -12, bottom: 0 }}
            >
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: '#52525b' }}
                axisLine={{ stroke: '#e4e4e7' }}
                tickLine={false}
              />
              <YAxis
                tickFormatter={formatCompactInr}
                tick={{ fontSize: 10, fill: '#52525b' }}
                axisLine={false}
                tickLine={false}
                width={48}
              />
              <Tooltip
                formatter={(value: number, name: string) => [
                  formatInr(Number(value)),
                  name === 'upfront_inr' ? 'Upfront' : 'Cumulative Ongoing',
                ]}
                contentStyle={{
                  fontSize: '11px',
                  borderRadius: '6px',
                  border: '1px solid #e4e4e7',
                }}
              />
              <Bar dataKey="upfront_inr" stackId="tco" fill="#18181b" />
              <Bar
                dataKey="ongoing_inr"
                stackId="tco"
                fill="#059669"
                radius={[3, 3, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Cost Line-Item Breakdown */}
      <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
          Cost Breakdown (INR)
        </h3>
        <div className="divide-y divide-zinc-100">
          {costResult.breakdown.map((item, idx) => (
            <div key={`${item.label}-${idx}`} className="py-1.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-zinc-900 text-[11px]">
                  {item.label}
                </span>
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
              <div className="grid grid-cols-3 gap-1 text-[10px] text-zinc-600 font-mono">
                <span>1Y: {formatInr(item.year_1_inr)}</span>
                <span>3Y: {formatInr(item.year_3_inr)}</span>
                <span>5Y: {formatInr(item.year_5_inr)}</span>
              </div>
              <p className="text-[10px] text-zinc-500">{item.note}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Transparent Assumptions */}
      {costResult.assumptions.length > 0 && (
        <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
            Transparent Assumptions
          </h3>
          <dl className="space-y-1.5 text-[11px]">
            {costResult.assumptions.map((a, idx) => (
              <div key={`${a.key}-${idx}`}>
                <dt className="font-medium text-zinc-800">
                  {a.key}: <span className="font-normal text-zinc-900">{a.value}</span>
                </dt>
                <dd className="text-[10px] text-zinc-500">{a.note}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}
