import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  Info,
  Loader2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type {
  ClaimStatus,
  InvestigationResponse,
  InvestigationSource,
  SpecPoliceResult,
} from '@/lib/apiClient';

function formatInr(amount: number | null): string {
  if (amount === null || Number.isNaN(amount)) return 'Price unavailable';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

function claimBadgeVariant(
  status: ClaimStatus,
): 'success' | 'destructive' | 'warning' | 'secondary' {
  switch (status) {
    case 'Matched':
      return 'success';
    case 'Contradiction':
      return 'destructive';
    case 'Ambiguous':
      return 'warning';
    case 'Unverified':
      return 'secondary';
  }
}

function verdictMeta(verdict: SpecPoliceResult['verdict']): {
  label: string;
  variant: 'success' | 'destructive' | 'warning' | 'secondary';
} {
  switch (verdict) {
    case 'verified':
      return { label: 'Verified', variant: 'success' };
    case 'discrepancies_found':
      return { label: 'Discrepancies Found', variant: 'destructive' };
    case 'partial':
      return { label: 'Partially Verified', variant: 'warning' };
    case 'unavailable':
      return { label: 'Official Specs Unavailable', variant: 'secondary' };
  }
}

export function ErrorPanel({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-900 space-y-2">
      <div className="flex items-start gap-2">
        <AlertCircle className="h-4 w-4 shrink-0 text-red-700 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-medium">{title}</p>
          <p className="text-red-800">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function EmptyPanel({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700">
      <div className="flex items-start gap-2">
        <Info className="h-4 w-4 shrink-0 text-zinc-500 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-medium text-zinc-900">{title}</p>
          <p className="text-zinc-600">{message}</p>
        </div>
      </div>
    </div>
  );
}

export function InvestigationProgressPanel({
  investigation,
}: {
  investigation: InvestigationResponse | null;
}) {
  const status = investigation?.status ?? 'queued';
  const progress = investigation?.progress_pct ?? 10;
  const label =
    status === 'estimating_costs'
      ? 'Calculating long-term ownership costs...'
      : status === 'verifying_specs'
        ? 'Verifying specs against official manufacturer...'
        : status === 'fetching_listing'
          ? 'Fetching marketplace product listing...'
          : 'Queued investigation job...';

  return (
    <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-800 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-700" />
          <span className="font-medium">{label}</span>
        </div>
        <span className="font-mono text-[11px] text-zinc-500">{progress}%</span>
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200">
        <div
          className="h-full bg-zinc-900 transition-all duration-300"
          style={{ width: `${Math.min(100, Math.max(8, progress))}%` }}
        />
      </div>

      {investigation?.deduplicated && (
        <p className="text-[11px] text-zinc-500">
          Attached to an existing in-progress job for this listing.
        </p>
      )}
    </div>
  );
}

export function ListingOverviewPanel({
  investigation,
  onOpenSpecs,
  onOpenCosts,
}: {
  investigation: InvestigationResponse;
  onOpenSpecs?: () => void;
  onOpenCosts?: () => void;
}) {
  const listing = investigation.listing;
  if (!listing) {
    return (
      <EmptyPanel
        title="No listing data"
        message="The investigation completed without extracted listing metadata."
      />
    );
  }

  const sp = investigation.spec_result;
  const cost = investigation.cost_result;
  const specEntries = Object.entries(listing.specs).slice(0, 8);

  return (
    <div className="space-y-2.5 text-xs">
      {sp && (
        <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {sp.verdict === 'discrepancies_found' ? (
                <ShieldAlert className="h-3.5 w-3.5 text-red-700" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 text-zinc-900" />
              )}
              <span className="font-semibold text-zinc-900">SpecPolice</span>
            </div>
            <Badge variant={verdictMeta(sp.verdict).variant}>
              {verdictMeta(sp.verdict).label}
            </Badge>
          </div>

          <p className="text-[11px] leading-relaxed text-zinc-700">{sp.summary}</p>

          <div className="flex items-center justify-between gap-2 border-t border-zinc-200 pt-2 text-[11px]">
            <div className="flex flex-wrap gap-2 text-zinc-600">
              <span>
                <strong className="text-emerald-800">{sp.counts.matched}</strong> matched
              </span>
              <span>
                <strong className="text-red-800">{sp.counts.contradiction}</strong> conflicts
              </span>
              <span>
                <strong className="text-amber-800">{sp.counts.ambiguous}</strong> ambiguous
              </span>
              <span>
                <strong className="text-zinc-700">{sp.counts.unverified}</strong> unverified
              </span>
            </div>
            {onOpenSpecs && (
              <button
                type="button"
                onClick={onOpenSpecs}
                className="shrink-0 font-medium text-zinc-900 underline hover:text-zinc-700 cursor-pointer"
              >
                Inspect Specs
              </button>
            )}
          </div>
        </div>
      )}

      {cost && (
        <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-zinc-900">AfterBuy TCO</span>
            <Badge variant="secondary">{cost.selected_preset} usage</Badge>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-[11px]">
            <div>
              <div className="text-[10px] text-zinc-500">3-Year TCO</div>
              <div className="font-semibold text-zinc-900">
                {formatInr(cost.year_3_total_inr)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-zinc-500">3-Yr Ongoing</div>
              <div className="font-semibold text-emerald-800">
                +{formatInr(cost.ongoing_3yr_inr)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-zinc-500">Effective / mo</div>
              <div className="font-semibold text-zinc-900">
                {formatInr(cost.monthly_effective_3yr_inr)}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-zinc-200 pt-1.5 text-[11px]">
            <p className="truncate text-zinc-600">{cost.cost_driver_summary}</p>
            {onOpenCosts && (
              <button
                type="button"
                onClick={onOpenCosts}
                className="shrink-0 font-medium text-zinc-900 underline hover:text-zinc-700 cursor-pointer"
              >
                Inspect Costs
              </button>
            )}
          </div>
        </div>
      )}

      <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
            <span className="text-[11px] font-medium text-emerald-800">
              Listing extracted
            </span>
          </div>
          <div className="flex items-center gap-1">
            {investigation.reused && <Badge variant="secondary">Reused Cache</Badge>}
            <Badge variant="secondary">
              {listing.marketplace === 'amazon_in' ? 'Amazon IN' : 'Flipkart'}
            </Badge>
          </div>
        </div>

        <h2 className="text-xs font-semibold leading-snug text-zinc-900">
          {listing.title}
        </h2>

        <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-zinc-100 pt-2">
          <span className="text-sm font-semibold text-zinc-900">
            {formatInr(listing.price_inr)}
          </span>
          <div className="text-[11px] text-zinc-600 space-x-2">
            {listing.brand && <span>Brand: {listing.brand}</span>}
            {listing.model_number && (
              <span className="font-mono">Model: {listing.model_number}</span>
            )}
          </div>
        </div>
      </div>

      {listing.highlights.length > 0 && (
        <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
            Listing Highlights
          </h3>
          <ul className="list-disc pl-4 space-y-1 text-[11px] text-zinc-700">
            {listing.highlights.slice(0, 5).map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {specEntries.length > 0 && (
        <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
            Extracted Marketplace Specs
          </h3>
          <dl className="divide-y divide-zinc-100 text-[11px]">
            {specEntries.map(([key, value]) => (
              <div key={key} className="grid grid-cols-[110px_1fr] gap-2 py-1">
                <dt className="text-zinc-500 truncate" title={key}>
                  {key}
                </dt>
                <dd className="text-zinc-900 break-words">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

export function SpecPolicePanel({
  specResult,
}: {
  specResult: SpecPoliceResult;
}) {
  const meta = verdictMeta(specResult.verdict);

  return (
    <div className="space-y-2.5 text-xs">
      {/* Identity & Verdict Summary */}
      <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Badge variant={meta.variant}>{meta.label}</Badge>
          <div className="flex items-center gap-1">
            {specResult.manufacturer_cache_hit && (
              <Badge variant="secondary">Manufacturer Cache</Badge>
            )}
            <Badge variant="secondary">{specResult.identity.category}</Badge>
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-zinc-700">
          {specResult.summary}
        </p>

        <dl className="grid grid-cols-2 gap-x-2 gap-y-1 border-t border-zinc-100 pt-2 text-[11px]">
          <div>
            <dt className="text-zinc-400">Model</dt>
            <dd className="font-medium text-zinc-900 truncate">
              {[specResult.identity.brand, specResult.identity.model]
                .filter(Boolean)
                .join(' ') || 'Unknown'}
            </dd>
          </div>
          <div>
            <dt className="text-zinc-400">Region / Variant</dt>
            <dd className="font-medium text-zinc-900 truncate">
              {specResult.identity.regional_variant || 'India'}
            </dd>
          </div>
        </dl>

        <div className="grid grid-cols-4 gap-1 border-t border-zinc-100 pt-2 text-center text-[10px]">
          <div className="rounded border border-emerald-200 bg-emerald-50 py-1 text-emerald-900">
            <div className="font-semibold text-xs">{specResult.counts.matched}</div>
            Matched
          </div>
          <div className="rounded border border-red-200 bg-red-50 py-1 text-red-900">
            <div className="font-semibold text-xs">
              {specResult.counts.contradiction}
            </div>
            Conflict
          </div>
          <div className="rounded border border-amber-200 bg-amber-50 py-1 text-amber-900">
            <div className="font-semibold text-xs">{specResult.counts.ambiguous}</div>
            Ambiguous
          </div>
          <div className="rounded border border-zinc-200 bg-zinc-50 py-1 text-zinc-800">
            <div className="font-semibold text-xs">{specResult.counts.unverified}</div>
            Unverified
          </div>
        </div>
      </div>

      {/* Variant Warning */}
      {specResult.identity.variant_warning && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-950 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
          <div>
            <p className="font-semibold">Variant Match Warning</p>
            <p>{specResult.identity.variant_warning}</p>
          </div>
        </div>
      )}

      {/* Internal Listing Contradictions */}
      {specResult.internal_contradictions.length > 0 && (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-red-900 flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5" />
            Internal Listing Contradictions
          </h3>
          {specResult.internal_contradictions.map((item, idx) => (
            <div
              key={`${item.attribute}-${idx}`}
              className="rounded border border-red-200 bg-white p-2 space-y-1 text-[11px]"
            >
              <p className="font-semibold text-red-900">{item.attribute}</p>
              <p className="text-zinc-700">• {item.claim_a}</p>
              <p className="text-zinc-700">• {item.claim_b}</p>
              <p className="text-red-800">{item.explanation}</p>
            </div>
          ))}
        </div>
      )}

      {/* Specification Claims */}
      <div className="space-y-1.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
          Specification Claims ({specResult.claims.length})
        </h3>
        {specResult.claims.length === 0 ? (
          <EmptyPanel
            title="No comparable claims"
            message="No structured specifications were extracted from this listing."
          />
        ) : (
          specResult.claims.map((claim, idx) => (
            <div
              key={`${claim.attribute}-${idx}`}
              className="rounded-md border border-zinc-200 bg-white p-2.5 space-y-1.5 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-zinc-900">
                  {claim.attribute}
                </span>
                <Badge variant={claimBadgeVariant(claim.status)}>
                  {claim.status}
                </Badge>
              </div>

              <div className="grid grid-cols-[78px_1fr] gap-x-2 gap-y-0.5 text-[11px]">
                <span className="text-zinc-500">Listing:</span>
                <span className="text-zinc-900 break-words">
                  {claim.marketplace_value}
                </span>
                <span className="text-zinc-500">Official:</span>
                <span className="text-zinc-900 break-words">
                  {claim.official_value ?? 'Not stated in retrieved official docs'}
                </span>
              </div>

              <p className="text-zinc-600 leading-snug">{claim.explanation}</p>

              {claim.evidence_url && (
                <div className="flex items-center justify-between gap-2 border-t border-zinc-100 pt-1 text-[10px] text-zinc-500">
                  <a
                    href={claim.evidence_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-zinc-700 underline hover:text-zinc-950 truncate"
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" />
                    Official evidence
                  </a>
                  <span className="shrink-0">
                    {new Date(claim.retrieved_at).toLocaleTimeString()}
                  </span>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Hidden Limitations */}
      {specResult.hidden_limitations.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-amber-900 flex items-center gap-1.5">
            <HelpCircle className="h-3.5 w-3.5" />
            Hidden Limitations &amp; Caveats
          </h3>
          {specResult.hidden_limitations.map((lim, idx) => (
            <div
              key={`${lim.title}-${idx}`}
              className="rounded border border-amber-200 bg-white p-2 space-y-1 text-[11px]"
            >
              <p className="font-semibold text-zinc-900">{lim.title}</p>
              <p className="text-zinc-700">{lim.explanation}</p>
              {lim.evidence_url && (
                <a
                  href={lim.evidence_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[10px] text-zinc-700 underline hover:text-zinc-950"
                >
                  <ExternalLink className="h-3 w-3" />
                  Source
                </a>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function SourcesPanel({ sources }: { sources: InvestigationSource[] }) {
  if (sources.length === 0) {
    return (
      <EmptyPanel
        title="Verification Sources"
        message="No marketplace or manufacturer sources recorded for this tab yet. Run an investigation first."
      />
    );
  }

  const labelForType = (sourceType: InvestigationSource['source_type']) => {
    switch (sourceType) {
      case 'marketplace_listing':
        return 'Marketplace Listing';
      case 'manufacturer_official':
        return 'Official Manufacturer';
      case 'manufacturer_manual':
        return 'Official Support / Manual';
      default:
        return sourceType;
    }
  };

  return (
    <div className="space-y-2 text-xs">
      {sources.map((src, idx) => (
        <a
          key={`${src.url}-${idx}`}
          href={src.url}
          target="_blank"
          rel="noreferrer"
          className="block rounded-md border border-zinc-200 bg-white p-2.5 hover:bg-zinc-50 transition-colors space-y-1"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="font-medium text-zinc-900 leading-snug">
              {src.title}
            </span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0 text-zinc-400 mt-0.5" />
          </div>
          <p className="truncate font-mono text-[10px] text-zinc-500">
            {src.url}
          </p>
          <div className="flex items-center justify-between pt-0.5 text-[10px] text-zinc-500">
            <Badge variant="secondary">{labelForType(src.source_type)}</Badge>
            <span>{new Date(src.fetched_at).toLocaleTimeString()}</span>
          </div>
        </a>
      ))}
    </div>
  );
}
