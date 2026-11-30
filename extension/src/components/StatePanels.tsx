import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  HelpCircle,
  Info,
  Loader2,
  MessageSquare,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type {
  ClaimStatus,
  CommunityNotes,
  FoodCheckVerdict,
  InvestigationResponse,
  InvestigationSource,
  LabEvidence,
  SpecPoliceResult,
} from '@/lib/apiClient';

function formatMarketplaceLabel(marketplace: string): string {
  switch (marketplace) {
    case 'amazon_in':
      return 'Amazon IN';
    case 'flipkart':
      return 'Flipkart';
    case 'instamart':
      return 'Instamart';
    case 'blinkit':
      return 'Blinkit';
    default:
      return marketplace;
  }
}

function foodVerdictBadgeVariant(
  verdict: FoodCheckVerdict,
): 'success' | 'destructive' | 'secondary' {
  switch (verdict) {
    case 'Matches label':
      return 'success';
    case 'Mismatch found':
      return 'destructive';
    default:
      return 'secondary';
  }
}

function formatInr(amount: number | null): string {
  if (amount === null || Number.isNaN(amount) || amount <= 0) {
    return 'Price unavailable';
  }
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

function CommunityNotesCard({ notes }: { notes: CommunityNotes }) {
  return (
    <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-2 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <MessageSquare className="h-3.5 w-3.5 shrink-0 text-zinc-700" />
          <span className="font-semibold text-zinc-900 truncate">
            Community Notes
          </span>
        </div>
        <Badge variant="warning">Community opinions · Unverified</Badge>
      </div>

      <p className="leading-relaxed text-zinc-700">{notes.summary}</p>

      {notes.positives.length > 0 && (
        <div className="space-y-1">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
            What buyers like
          </p>
          <ul className="list-disc pl-4 space-y-0.5 text-zinc-700">
            {notes.positives.slice(0, 3).map((item, idx) => (
              <li key={`pos-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {notes.watchouts.length > 0 && (
        <div className="space-y-1">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-800">
            Watch-outs mentioned
          </p>
          <ul className="list-disc pl-4 space-y-0.5 text-zinc-700">
            {notes.watchouts.slice(0, 3).map((item, idx) => (
              <li key={`warn-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {notes.sources.length > 0 && (
        <div className="border-t border-zinc-100 pt-1.5 space-y-1">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
            Cited posts ({notes.sources.length})
          </p>
          <ul className="space-y-1">
            {notes.sources.slice(0, 4).map((src, idx) => (
              <li key={`${src.url}-${idx}`}>
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 text-[11px] text-zinc-800 hover:text-zinc-950"
                >
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                      src.platform === 'reddit'
                        ? 'bg-orange-100 text-orange-900'
                        : src.platform === 'twitter' || src.platform === 'x'
                          ? 'bg-zinc-900 text-white'
                          : 'bg-zinc-100 text-zinc-700'
                    }`}
                  >
                    {src.platform === 'reddit'
                      ? 'Reddit'
                      : src.platform === 'twitter' || src.platform === 'x'
                        ? 'X'
                        : 'Web'}
                  </span>
                  <span className="truncate underline decoration-zinc-300">
                    {src.title}
                  </span>
                  <ExternalLink className="h-2.5 w-2.5 shrink-0 text-zinc-400" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-[10px] text-zinc-500 border-t border-zinc-100 pt-1.5">
        {notes.disclaimer}
      </p>
    </div>
  );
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
  isFoodMode = false,
}: {
  investigation: InvestigationResponse | null;
  isFoodMode?: boolean;
}) {
  const status = investigation?.status ?? 'queued';
  const progress = investigation?.progress_pct ?? 10;
  const label =
    status === 'estimating_costs'
      ? 'Calculating long-term ownership costs...'
      : status === 'verifying_specs'
        ? isFoodMode
          ? 'Checking manufacturer label & Trustified report...'
          : 'Verifying specs against official manufacturer...'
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
  onOpenLabReport,
}: {
  investigation: InvestigationResponse;
  onOpenSpecs?: () => void;
  onOpenCosts?: () => void;
  onOpenLabReport?: () => void;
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
  const food = sp?.food_check ?? null;
  const lab = sp?.lab_evidence ?? null;
  const isFood = Boolean(food) || sp?.identity?.category === 'packaged_food';
  const specEntries = Object.entries(listing.specs).slice(0, 8);

  return (
    <div className="space-y-2.5 text-xs">
      {/* Lab Report Spotlight Card (Trustified Logo) — Shown prominently for food */}
      {lab && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <img
                src="/trustified-logo.svg"
                alt="Trustified"
                className="h-5 w-5 shrink-0 rounded"
              />
              <div className="min-w-0">
                <span className="block font-semibold text-emerald-950 leading-tight">
                  Trustified Lab Report
                </span>
                <span className="block text-[10px] text-emerald-800">
                  {lab.lab_name ?? 'Accredited lab'} · Batch{' '}
                  <span className="font-mono">{lab.tested_batch ?? '—'}</span>
                </span>
              </div>
            </div>
            {lab.verdict !== 'unknown' && (
              <Badge variant={lab.verdict === 'fail' ? 'destructive' : 'success'}>
                Report {lab.verdict.toUpperCase()}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-emerald-900">
            <span className="rounded bg-white/80 border border-emerald-200 px-1.5 py-0.5 font-medium">
              {lab.batch_match_status === 'matched'
                ? 'Batch matched'
                : 'Historical context · Batch match unknown'}
            </span>
            {lab.report_date && <span>Tested {lab.report_date}</span>}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-emerald-200/80 pt-1.5 text-[11px]">
            <a
              href={lab.source_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-emerald-900 underline hover:text-emerald-950"
            >
              <ExternalLink className="h-3 w-3 shrink-0" />
              Source report
            </a>
            {onOpenLabReport && (
              <button
                type="button"
                onClick={onOpenLabReport}
                className="shrink-0 font-semibold text-emerald-950 underline hover:text-emerald-800 cursor-pointer"
              >
                View Lab Report →
              </button>
            )}
          </div>
        </div>
      )}

      {/* Label Check (for food) OR SpecPolice (for electronics/appliances) */}
      {sp && isFood && food ? (
        <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {food.verdict === 'Mismatch found' ? (
                <ShieldAlert className="h-3.5 w-3.5 text-red-700" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 text-zinc-900" />
              )}
              <span className="font-semibold text-zinc-900">Label Check</span>
            </div>
            <Badge variant={foodVerdictBadgeVariant(food.verdict)}>
              {food.verdict}
            </Badge>
          </div>

          <p className="text-[11px] leading-relaxed text-zinc-700">
            {food.summary}
          </p>

          <div className="flex items-center justify-between gap-2 border-t border-zinc-200 pt-2 text-[11px]">
            <span className="text-zinc-600">
              Pack: <strong className="text-zinc-900">{food.pack_size ?? 'Unavailable'}</strong>
            </span>
            {onOpenSpecs && (
              <button
                type="button"
                onClick={onOpenSpecs}
                className="shrink-0 font-medium text-zinc-900 underline hover:text-zinc-700 cursor-pointer"
              >
                Inspect Label
              </button>
            )}
          </div>
        </div>
      ) : (
        sp && (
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

            <p className="text-[11px] leading-relaxed text-zinc-700">
              {sp.summary}
            </p>

            <div className="flex items-center justify-between gap-2 border-t border-zinc-200 pt-2 text-[11px]">
              <div className="flex flex-wrap gap-2 text-zinc-600">
                <span>
                  <strong className="text-emerald-800">{sp.counts.matched}</strong>{' '}
                  matched
                </span>
                <span>
                  <strong className="text-red-800">
                    {sp.counts.contradiction}
                  </strong>{' '}
                  conflicts
                </span>
                <span>
                  <strong className="text-amber-800">{sp.counts.ambiguous}</strong>{' '}
                  ambiguous
                </span>
                <span>
                  <strong className="text-zinc-700">{sp.counts.unverified}</strong>{' '}
                  unverified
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
        )
      )}

      {/* Unit Value Card (Replaces AfterBuy TCO for Packaged Food) */}
      {isFood && food && (
        <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-zinc-900">Unit Value</span>
            {listing.pincode && (
              <Badge variant="secondary">PIN {listing.pincode}</Badge>
            )}
          </div>
          {food.price_per_100_unit_label ||
          food.price_per_gram_protein_inr != null ? (
            <div className="grid grid-cols-2 gap-2 pt-0.5 text-[11px]">
              {food.price_per_100_unit_label && (
                <div className="rounded bg-zinc-50 border border-zinc-200 px-2 py-1.5">
                  <div className="text-[10px] text-zinc-500">Unit price</div>
                  <div className="font-semibold text-zinc-900">
                    {food.price_per_100_unit_label}
                  </div>
                </div>
              )}
              {food.price_per_gram_protein_inr != null && (
                <div className="rounded bg-zinc-50 border border-zinc-200 px-2 py-1.5">
                  <div className="text-[10px] text-zinc-500">Protein value</div>
                  <div className="font-semibold text-emerald-800">
                    ₹{food.price_per_gram_protein_inr.toFixed(2)} / g protein
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-[11px] text-zinc-500">
              {listing.price_inr == null || listing.price_inr <= 0
                ? `Price unavailable at PIN ${listing.pincode ?? 'entered'} (likely out of stock at this store).`
                : 'Pack size or protein count needed to compute unit value.'}
            </p>
          )}
        </div>
      )}

      {/* Community Notes (Reddit / X — strictly unverified, never overrides Label Check or Lab Report) */}
      {sp?.community_notes && (
        <CommunityNotesCard notes={sp.community_notes} />
      )}

      {/* AfterBuy TCO (Electronics / Appliances only — NEVER shown for packaged food) */}
      {!isFood && cost && (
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
              {formatMarketplaceLabel(listing.marketplace)}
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
            {!isFood && listing.model_number && (
              <span className="font-mono">Model: {listing.model_number}</span>
            )}
            {isFood && food?.flavour && <span>Flavour: {food.flavour}</span>}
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
            {isFood ? 'Pack Details' : 'Extracted Marketplace Specs'}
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
  onOpenLabReport,
}: {
  specResult: SpecPoliceResult;
  onOpenLabReport?: () => void;
}) {
  const meta = verdictMeta(specResult.verdict);
  const isFood = Boolean(specResult.food_check);

  return (
    <div className="space-y-2.5 text-xs">
      {/* Identity & Verdict Summary (Electronics/Appliances only; Food uses Manufacturer Label Check) */}
      {!isFood && (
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
      )}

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

      {/* Packaged Food Label Check (Instamart & Blinkit) */}
      {specResult.food_check && (
        <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-2.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-zinc-900">
              Manufacturer Label Check
            </span>
            <Badge variant={foodVerdictBadgeVariant(specResult.food_check.verdict)}>
              {specResult.food_check.verdict}
            </Badge>
          </div>

          <p className="text-zinc-700 leading-snug">
            {specResult.food_check.summary}
          </p>

          <div className="grid grid-cols-[84px_1fr] gap-x-2 gap-y-0.5 rounded bg-zinc-50 border border-zinc-200 p-2">
            <span className="text-zinc-500">Brand:</span>
            <span className="text-zinc-900">
              {specResult.food_check.brand ?? 'Unavailable'}
            </span>
            <span className="text-zinc-500">Flavour:</span>
            <span className="text-zinc-900">
              {specResult.food_check.flavour ?? 'Unavailable'}
            </span>
            <span className="text-zinc-500">Pack size:</span>
            <span
              className={
                specResult.food_check.pack_size_match === 'mismatch'
                  ? 'font-semibold text-red-700'
                  : 'text-zinc-900'
              }
            >
              {specResult.food_check.pack_size ?? 'Unavailable'}
              {specResult.food_check.pack_size_match === 'mismatch' &&
                specResult.food_check.official_pack_size &&
                ` (Official label: ${specResult.food_check.official_pack_size})`}
            </span>
            <span className="text-zinc-500">Barcode:</span>
            <span className="font-mono text-zinc-900">
              {specResult.food_check.barcode ?? 'Unavailable'}
            </span>
            <span className="text-zinc-500">Batch no.:</span>
            <span className="font-mono text-zinc-900">
              {specResult.food_check.batch_number ?? 'Unavailable'}
            </span>
            <span className="text-zinc-500">Allergens:</span>
            <span className="text-zinc-900">
              {specResult.food_check.allergen_claims.length > 0
                ? specResult.food_check.allergen_claims.join(', ')
                : 'Unavailable'}
            </span>
            <span className="text-zinc-500">Nutrition data:</span>
            <span className="text-zinc-900">
              {specResult.food_check.nutrition_source === 'product_api'
                ? 'Listing API'
                : specResult.food_check.nutrition_source ===
                    'listing_nutrition_section'
                  ? 'Listing nutrition section'
                  : 'Unavailable'}
            </span>
          </div>

          {specResult.food_check.comparisons.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                Nutrition Comparison (Normalized)
              </div>
              {specResult.food_check.comparisons.map((row, idx) => (
                <div
                  key={`${row.nutrient}-${idx}`}
                  className="rounded border border-zinc-200 p-2 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-900">
                      {row.nutrient}
                    </span>
                    <Badge variant={foodVerdictBadgeVariant(row.status)}>
                      {row.status}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-[72px_1fr] gap-x-2 gap-y-0.5 text-[11px]">
                    <span className="text-zinc-500">Listing:</span>
                    <span className="text-zinc-900">
                      {row.listing_value ?? 'Unavailable'}
                    </span>
                    <span className="text-zinc-500">Label:</span>
                    <span className="text-zinc-900">
                      {row.official_value ?? 'Unavailable'}
                    </span>
                  </div>
                  <p className="text-[10px] text-zinc-600">{row.explanation}</p>
                </div>
              ))}
            </div>
          )}

          {specResult.food_check.missing_fields.length > 0 && (
            <p className="text-[10px] text-zinc-500">
              Unavailable fields:{' '}
              {specResult.food_check.missing_fields.join(', ')}.
            </p>
          )}

          {specResult.food_check.official_label_url && (
            <div className="border-t border-zinc-100 pt-1.5">
              <a
                href={specResult.food_check.official_label_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[10px] font-medium text-zinc-800 underline hover:text-zinc-950"
              >
                <ExternalLink className="h-3 w-3 shrink-0" />
                Official manufacturer label
              </a>
            </div>
          )}
        </div>
      )}

      {/* Specification Claims */}
      {!specResult.food_check && (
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
      )}

      {/* Lab Evidence (Independent Lab Report — Separate from Label Check) */}
      {specResult.lab_evidence && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50/50 p-3 space-y-2 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-zinc-900 flex items-center gap-1.5">
              <img
                src="/trustified-logo.svg"
                alt="Trustified"
                className="h-4 w-4 shrink-0 rounded"
              />
              Lab evidence
            </span>
            <Badge variant="secondary">
              {specResult.lab_evidence.batch_match_status === 'matched'
                ? 'Batch matched'
                : specResult.lab_evidence.batch_match_status === 'mismatch'
                  ? 'Historical context · Different batch'
                  : 'Historical context · Batch match unknown'}
            </Badge>
          </div>

          <div className="grid grid-cols-[86px_1fr] gap-x-2 gap-y-0.5">
            <span className="text-zinc-500">Report date:</span>
            <span className="text-zinc-900">
              {specResult.lab_evidence.report_date ?? 'Unavailable'}
            </span>
            <span className="text-zinc-500">Tested batch:</span>
            <span className="font-mono text-zinc-900">
              {specResult.lab_evidence.tested_batch ?? 'Unavailable'}
            </span>
            {specResult.lab_evidence.lab_name && (
              <>
                <span className="text-zinc-500">Lab / report:</span>
                <span className="text-zinc-900">
                  {specResult.lab_evidence.lab_name}
                  {specResult.lab_evidence.verdict !== 'unknown'
                    ? ` · Report ${specResult.lab_evidence.verdict.toUpperCase()}`
                    : ''}
                </span>
              </>
            )}
          </div>

          <p className="text-[11px] leading-snug text-zinc-600">
            {specResult.lab_evidence.context_note}
          </p>

          <div className="flex items-center justify-between gap-2 border-t border-emerald-200/70 pt-1.5">
            <a
              href={specResult.lab_evidence.source_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[10px] font-medium text-zinc-800 underline hover:text-zinc-950"
            >
              <ExternalLink className="h-3 w-3 shrink-0" />
              View {specResult.lab_evidence.source_name} report
            </a>
            {onOpenLabReport && (
              <button
                type="button"
                onClick={onOpenLabReport}
                className="text-[10px] font-semibold text-emerald-900 underline hover:text-emerald-700 cursor-pointer"
              >
                Full Lab Report tab →
              </button>
            )}
          </div>
        </div>
      )}

      {/* Community Notes (Separate from Label Check and Lab Evidence) */}
      {specResult.community_notes && (
        <CommunityNotesCard notes={specResult.community_notes} />
      )}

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

export function LabReportPanel({
  labEvidence,
  hasInvestigation,
}: {
  labEvidence: LabEvidence | null;
  hasInvestigation: boolean;
}) {
  if (!hasInvestigation) {
    return (
      <EmptyPanel
        title="Independent Lab Reports"
        message='Click "Check Product" to look up any available independent Trustified lab report for this packaged food.'
      />
    );
  }

  if (!labEvidence) {
    return (
      <EmptyPanel
        title="No independent lab report found"
        message="No verified Trustified lab report is currently linked for this product. Check the Label tab for manufacturer nutrition verification."
      />
    );
  }

  const testSummary = labEvidence.test_summary ?? [];
  const macroHighlights = labEvidence.macro_highlights ?? [];

  return (
    <div className="space-y-2.5 text-xs">
      {/* Spotlight Header with Trustified Logo */}
      <div className="rounded-md border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src="/trustified-logo.svg"
              alt="Trustified"
              className="h-7 w-7 shrink-0 rounded-md"
            />
            <div className="min-w-0">
              <h2 className="font-semibold text-emerald-950 leading-tight">
                {labEvidence.source_name} Lab Report
              </h2>
              <p className="truncate text-[10px] text-emerald-800">
                {[labEvidence.brand, labEvidence.product_name]
                  .filter(Boolean)
                  .join(' · ') || 'Independent blind lab test'}
              </p>
            </div>
          </div>
          {labEvidence.verdict !== 'unknown' && (
            <Badge
              variant={
                labEvidence.verdict === 'fail' ? 'destructive' : 'success'
              }
            >
              Report {labEvidence.verdict.toUpperCase()}
            </Badge>
          )}
        </div>

        {/* Historical Context Banner */}
        <div className="rounded border border-emerald-200 bg-white/90 px-2.5 py-2 space-y-1">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-900">
            <FlaskConical className="h-3.5 w-3.5 text-emerald-800 shrink-0" />
            <span>
              {labEvidence.batch_match_status === 'matched'
                ? 'Tested batch matches listing'
                : labEvidence.batch_match_status === 'mismatch'
                  ? 'Historical context · Different batch'
                  : 'Historical context · Batch match unknown'}
            </span>
          </div>
          <p className="text-[11px] leading-snug text-zinc-600">
            {labEvidence.context_note}
          </p>
        </div>
      </div>

      {/* Report Metadata */}
      <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-1.5 text-[11px]">
        <h3 className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
          Tested Sample Details
        </h3>
        <div className="grid grid-cols-[96px_1fr] gap-x-2 gap-y-1">
          <span className="text-zinc-500">Laboratory:</span>
          <span className="font-medium text-zinc-900">
            {labEvidence.lab_name ?? 'Unavailable'}
          </span>
          <span className="text-zinc-500">Tested batch:</span>
          <span className="font-mono font-semibold text-zinc-900">
            {labEvidence.tested_batch ?? 'Unavailable'}
          </span>
          <span className="text-zinc-500">Report date:</span>
          <span className="text-zinc-900">
            {labEvidence.report_date ?? 'Unavailable'}
          </span>
          {labEvidence.mfg_date && (
            <>
              <span className="text-zinc-500">Mfg. date:</span>
              <span className="text-zinc-900">{labEvidence.mfg_date}</span>
            </>
          )}
          {labEvidence.exp_date && (
            <>
              <span className="text-zinc-500">Exp. date:</span>
              <span className="text-zinc-900">{labEvidence.exp_date}</span>
            </>
          )}
        </div>
      </div>

      {/* Summary of Lab Test Categories */}
      {testSummary.length > 0 && (
        <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-2 text-[11px]">
          <h3 className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
            Lab Test Summary
          </h3>
          <div className="divide-y divide-zinc-100">
            {testSummary.map((cat) => (
              <div
                key={cat.name}
                className="flex items-center justify-between gap-2 py-1.5"
              >
                <div className="min-w-0">
                  <span className="block font-medium text-zinc-900">
                    {cat.name}
                  </span>
                  {cat.detail && (
                    <span className="block text-[10px] text-zinc-500">
                      {cat.detail}
                    </span>
                  )}
                </div>
                <Badge
                  variant={
                    cat.status === 'fail'
                      ? 'destructive'
                      : cat.status === 'pass'
                        ? 'success'
                        : 'secondary'
                  }
                >
                  {cat.status.toUpperCase()}
                </Badge>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Macro Lab Results */}
      {macroHighlights.length > 0 && (
        <div className="rounded-md border border-zinc-200 bg-white p-3 space-y-1.5 text-[11px]">
          <h3 className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
            Tested Macro Accuracy
          </h3>
          <ul className="list-disc pl-4 space-y-1 text-zinc-700">
            {macroHighlights.map((line, idx) => (
              <li key={idx}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Direct Source Link */}
      <a
        href={labEvidence.source_url}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center justify-center gap-1.5 rounded-md border border-emerald-700 bg-emerald-800 px-3 py-2 text-[11px] font-semibold text-white hover:bg-emerald-900 transition-colors"
      >
        <ExternalLink className="h-3.5 w-3.5" />
        Open full {labEvidence.source_name} report
      </a>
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
