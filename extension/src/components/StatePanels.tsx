import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Droplets,
  ExternalLink,
  FlaskConical,
  HelpCircle,
  Info,
  Laptop,
  Loader2,
  MessageSquare,
  Package,
  Printer,
  ShieldAlert,
  Smartphone,
  Wind,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type {
  BuyerAlert,
  ClaimStatus,
  CommunityNotes,
  FoodCheckVerdict,
  InvestigationResponse,
  InvestigationSource,
  LabEvidence,
  SpecPoliceResult,
} from '@/lib/apiClient';
import type { AdjustedCostView } from '@/lib/costAdjustment';
import { formatInrCurrency, formatShortTime } from '@/lib/formatters';
import { selectOverviewFinding } from '@/lib/overviewFinding';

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
      return { label: 'Discrepancies found', variant: 'destructive' };
    case 'partial':
      return { label: 'Partially verified', variant: 'warning' };
    case 'unavailable':
      return { label: "Couldn't verify", variant: 'secondary' };
  }
}

function CategoryFallbackIcon({ category }: { category: string }) {
  const iconClass = 'h-12 w-12 text-[#222729]/80 stroke-[1.6]';
  switch (category) {
    case 'smartphones':
      return <Smartphone aria-hidden="true" className={iconClass} />;
    case 'laptops':
      return <Laptop aria-hidden="true" className={iconClass} />;
    case 'printers':
      return <Printer aria-hidden="true" className={iconClass} />;
    case 'air_conditioners':
      return <Wind aria-hidden="true" className={iconClass} />;
    case 'water_purifiers':
      return <Droplets aria-hidden="true" className={iconClass} />;
    default:
      return <Package aria-hidden="true" className={iconClass} />;
  }
}

function formatCategoryLabel(category: string): string {
  switch (category) {
    case 'smartphones':
      return 'Smartphone';
    case 'laptops':
      return 'Laptop';
    case 'printers':
      return 'Printer';
    case 'air_conditioners':
      return 'Air conditioner';
    case 'water_purifiers':
      return 'Water purifier';
    case 'packaged_food':
      return 'Packaged food';
    default:
      return 'Product';
  }
}

function ProductImageTile({
  imageUrl,
  title,
  category,
}: {
  imageUrl: string | null;
  title: string;
  category: string;
}) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [imageUrl]);

  const showImage = Boolean(imageUrl) && !imgError;

  return (
    <div
      className="jv-tile jv-art-stage relative flex min-h-[176px] items-center justify-center overflow-hidden p-3"
      role={!showImage ? 'img' : undefined}
      aria-label={
        !showImage
          ? `${formatCategoryLabel(category)} image unavailable`
          : undefined
      }
    >
      {showImage ? (
        <img
          src={imageUrl ?? ''}
          alt={title}
          onError={() => setImgError(true)}
          className="max-h-[152px] w-full object-contain drop-shadow-[0_10px_18px_rgba(34,39,41,0.28)]"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 text-center">
          <div className="flex h-20 w-20 items-center justify-center rounded-[14px] bg-[#FAF3EB]/65 backdrop-blur-xs">
            <CategoryFallbackIcon category={category} />
          </div>
          <span className="jv-mono text-[10px] uppercase tracking-[0.06em] text-[#222729] font-semibold">
            {formatCategoryLabel(category)}
          </span>
        </div>
      )}
    </div>
  );
}

function BuyerAlertBanner({
  alert,
  onInspectSpecs,
}: {
  alert: BuyerAlert;
  onInspectSpecs?: () => void;
}) {
  const isHighRisk = alert.level === 'high_risk';

  return (
    <div
      role="alert"
      className={`rounded-[12px] border p-4 space-y-2.5 text-[13px] ${
        isHighRisk
          ? 'border-[#EA3D12] bg-[#FFF2EE]'
          : 'border-[#C5946F] bg-[#FDF6E7]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {isHighRisk ? (
            <ShieldAlert
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[#EA3D12]"
            />
          ) : (
            <AlertTriangle
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[#9B5B1E]"
            />
          )}
          <span
            className={`jv-meta font-semibold ${
              isHighRisk ? 'text-[#B32808]' : 'text-[#7A4A18]'
            }`}
          >
            {isHighRisk ? 'Buyer alert · High risk' : 'Buyer warning · Caution'}
          </span>
        </div>
        <Badge variant={isHighRisk ? 'destructive' : 'warning'}>
          {alert.signals.some((s) => s.verified)
            ? `${alert.signals.length} risk signal${alert.signals.length === 1 ? '' : 's'}`
            : 'Unverified community reports'}
        </Badge>
      </div>

      <div className="space-y-1">
        <h2 className="text-[16px] font-bold leading-snug text-[#222729]">
          {alert.headline}
        </h2>
        <p className="text-[12px] leading-relaxed text-[#4C443D]">
          {alert.summary}
        </p>
      </div>

      {alert.signals.length > 0 && (
        <ul className="space-y-1.5">
          {alert.signals.map((sig, idx) => (
            <li
              key={`${sig.category}-${idx}`}
              className="rounded-[8px] border border-[#E6DCD0] bg-white px-3 py-2 space-y-1 text-[12px]"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-semibold text-[#222729]">
                  {sig.title}
                </span>
                <Badge variant={sig.verified ? 'destructive' : 'warning'}>
                  {sig.verified ? 'Verified check' : 'Unverified community'}
                </Badge>
              </div>
              <p className="text-[11px] leading-snug text-[#5C554E]">
                {sig.detail}
              </p>
              {sig.evidence_urls.length > 0 && (
                <div className="flex flex-wrap gap-x-3 gap-y-1 pt-0.5">
                  {sig.evidence_urls.slice(0, 2).map((url, urlIdx) => (
                    <a
                      key={`${url}-${urlIdx}`}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0B5E42] underline underline-offset-3 hover:text-[#084631]"
                    >
                      <ExternalLink aria-hidden="true" className="h-3 w-3" />
                      {sig.verified
                        ? 'Official / lab source'
                        : `Post ${urlIdx + 1}`}
                    </a>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {alert.recommended_checks.length > 0 && (
        <div className="space-y-1 border-t border-[#E6DCD0] pt-2">
          <p className="jv-meta text-[#0B5E42] font-semibold">Before you buy</p>
          <ul className="list-disc pl-4 space-y-0.5 text-[12px] text-[#222729]">
            {alert.recommended_checks.map((tip, idx) => (
              <li key={idx}>{tip}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E6DCD0] pt-2">
        <p className="text-[10px] leading-snug text-[#5C554E] flex-1 min-w-[180px]">
          {alert.disclaimer}
        </p>
        {onInspectSpecs && (
          <button
            type="button"
            onClick={onInspectSpecs}
            className="shrink-0 text-[12px] font-semibold text-[#EA3D12] underline underline-offset-3 hover:text-[#B32808]"
          >
            Inspect evidence
          </button>
        )}
      </div>
    </div>
  );
}

function CommunityNotesCard({ notes }: { notes: CommunityNotes }) {
  return (
    <div className="jv-box space-y-2.5 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <MessageSquare
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0 text-[#EA3D12]"
          />
          <span className="font-semibold text-[#222729] truncate">
            Community notes
          </span>
        </div>
        <Badge variant="warning">Community opinions · Unverified</Badge>
      </div>

      <p className="leading-relaxed text-[#4C443D]">{notes.summary}</p>

      {notes.positives.length > 0 && (
        <div className="space-y-1">
          <p className="jv-meta text-[#0B5E42] font-semibold">What buyers like</p>
          <ul className="list-disc pl-4 space-y-0.5 text-[12px] text-[#222729]">
            {notes.positives.slice(0, 3).map((item, idx) => (
              <li key={`pos-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {notes.watchouts.length > 0 && (
        <div className="space-y-1">
          <p className="jv-meta text-[#B32808] font-semibold">
            Watch-outs mentioned
          </p>
          <ul className="list-disc pl-4 space-y-0.5 text-[12px] text-[#222729]">
            {notes.watchouts.slice(0, 3).map((item, idx) => (
              <li key={`warn-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {notes.sources.length > 0 && (
        <div className="border-t border-[#E6DCD0] pt-2 space-y-1.5">
          <p className="jv-meta">Cited posts ({notes.sources.length})</p>
          <ul className="space-y-1.5">
            {notes.sources.slice(0, 4).map((src, idx) => (
              <li key={`${src.url}-${idx}`}>
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-[12px] font-medium text-[#0B5E42] hover:text-[#084631]"
                >
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      src.platform === 'reddit'
                        ? 'bg-[#FDECE7] text-[#EA3D12]'
                        : src.platform === 'twitter' || src.platform === 'x'
                          ? 'bg-[#222729] text-[#FAF3EB]'
                          : 'bg-[#F3E8DC] text-[#4C443D]'
                    }`}
                  >
                    {src.platform === 'reddit'
                      ? 'Reddit'
                      : src.platform === 'twitter' || src.platform === 'x'
                        ? 'X'
                        : 'Web'}
                  </span>
                  <span className="truncate underline underline-offset-3">
                    {src.title}
                  </span>
                  <ExternalLink
                    aria-hidden="true"
                    className="h-3 w-3 shrink-0 text-[#5C554E]"
                  />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-[11px] text-[#5C554E] border-t border-[#E6DCD0] pt-2">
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
    <div
      role="alert"
      className="rounded-[12px] border border-[#EA3D12]/50 bg-[#FFF2EE] p-4 text-[13px] text-[#222729] space-y-2.5"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-[#EA3D12] mt-0.5"
        />
        <div className="space-y-1 min-w-0">
          <p className="font-semibold text-[#B32808]">{title}</p>
          <p className="text-[12px] leading-snug text-[#4C443D] break-words">
            {message}
          </p>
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
    <div className="jv-box text-[13px]">
      <div className="flex items-start gap-2.5">
        <Info
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-[#0B5E42] mt-0.5"
        />
        <div className="space-y-1">
          <p className="font-semibold text-[#222729]">{title}</p>
          <p className="text-[12px] leading-relaxed text-[#5C554E]">{message}</p>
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
      ? 'Calculating ownership cost estimate...'
      : status === 'verifying_specs'
        ? isFoodMode
          ? 'Checking manufacturer label & Trustified report...'
          : 'Verifying specs against official sources...'
        : status === 'fetching_listing'
          ? 'Fetching product listing...'
          : 'Queued check...';

  return (
    <div
      role="status"
      aria-live="polite"
      className="jv-box space-y-2.5 text-[13px]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Loader2
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0 animate-spin text-[#EA3D12]"
          />
          <span className="font-semibold text-[#222729] truncate">{label}</span>
        </div>
        <span className="jv-mono text-[11px] font-semibold text-[#EA3D12] shrink-0">
          {progress}%
        </span>
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E6DCD0]">
        <div
          className="h-full bg-[#EA3D12] transition-all duration-300"
          style={{ width: `${Math.min(100, Math.max(8, progress))}%` }}
        />
      </div>

      {investigation?.deduplicated && (
        <p className="text-[11px] text-[#5C554E]">
          Attached to an existing in-progress check for this listing.
        </p>
      )}
    </div>
  );
}

export function ListingOverviewPanel({
  investigation,
  adjustedCostView,
  onOpenSpecs,
  onOpenCosts,
  onOpenLabReport,
}: {
  investigation: InvestigationResponse;
  adjustedCostView: AdjustedCostView | null;
  onOpenSpecs?: () => void;
  onOpenCosts?: () => void;
  onOpenLabReport?: () => void;
}) {
  const listing = investigation.listing;
  if (!listing) {
    return (
      <EmptyPanel
        title="No listing data"
        message="The check completed without extracted listing details."
      />
    );
  }

  const sp = investigation.spec_result;
  const food = sp?.food_check ?? null;
  const lab = sp?.lab_evidence ?? null;
  const isFood = Boolean(food) || sp?.identity?.category === 'packaged_food';
  const category = sp?.identity?.category ?? (isFood ? 'packaged_food' : 'other');
  const specEntries = Object.entries(listing.specs).slice(0, 8);

  if (isFood) {
    const comparisons = food?.comparisons ?? [];
    const matchedNutrients = comparisons.filter(
      (c) => c.status === 'Matches label',
    ).length;
    const mismatchNutrients = comparisons.filter(
      (c) => c.status === 'Mismatch found',
    ).length;

    const foodClaimsHero = !food
      ? "Couldn't verify"
      : mismatchNutrients > 0
        ? `${mismatchNutrients} mismatch${mismatchNutrients === 1 ? '' : 'es'}`
        : matchedNutrients > 0
          ? `${matchedNutrients} matched`
          : food.verdict === 'Mismatch found'
            ? 'Pack mismatch'
            : "Couldn't verify";

    const foodClaimsSubline = !food
      ? 'Official label unavailable'
      : mismatchNutrients > 0
        ? `${matchedNutrients} matched · check label tab`
        : food.pack_size
          ? `Pack ${food.pack_size}${food.missing_fields.length > 0 ? ` · ${food.missing_fields.length} unavailable` : ''}`
          : food.missing_fields.length > 0
            ? `${food.missing_fields.length} field${food.missing_fields.length === 1 ? '' : 's'} unavailable`
            : 'Checked against official label';

    return (
      <div className="space-y-2.5">
        {sp?.buyer_alert && (
          <BuyerAlertBanner
            alert={sp.buyer_alert}
            onInspectSpecs={onOpenSpecs}
          />
        )}

        {/* 2×2 Bento Grid for Packaged Food — Error Checking FIRST, Lab Report secondary */}
        <div className="jv-tiles">
          <ProductImageTile
            imageUrl={listing.image_url}
            title={listing.title}
            category="packaged_food"
          />

          {/* Tile 2 (Primary): Error / Label Check FIRST */}
          <div className="jv-tile border border-[#DFD1C2] bg-[#F3E8DC] flex flex-col justify-between">
            <div>
              <span className="jv-meta text-[#EA3D12] font-semibold">
                Label check
              </span>
              <h2 className="jv-finding-title mt-3 mb-1.5 text-[#222729]">
                {food ? food.verdict : "Couldn't verify"}
              </h2>
              <p className="text-[13px] leading-snug text-[#5C554E] line-clamp-3">
                {food
                  ? food.summary
                  : 'Official manufacturer nutrition label could not be verified.'}
              </p>
            </div>
            {onOpenSpecs && (
              <button
                type="button"
                onClick={onOpenSpecs}
                className="mt-2 self-start py-1 text-[13px] font-semibold text-[#EA3D12] underline underline-offset-3 hover:text-[#B32808]"
              >
                Inspect label
              </button>
            )}
          </div>

          {/* Tile 3: Claims Checked Summary (Forest Green #0B5E42) */}
          <div
            onClick={onOpenSpecs}
            className="jv-tile bg-[#0B5E42] flex flex-col justify-between cursor-pointer transition-colors hover:bg-[#094F37]"
          >
            <div>
              <span className="jv-meta text-[#CFE6DC]">Claims checked</span>
              <strong className="jv-hero-figure mt-2 block text-[#FAF3EB]">
                {foodClaimsHero}
              </strong>
              <p className="mt-1.5 text-[12px] leading-snug text-[#D6EAE1]">
                {foodClaimsSubline}
              </p>
            </div>
            {onOpenSpecs && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenSpecs();
                }}
                className="mt-2 self-start py-1 text-[13px] font-semibold text-[#FAF3EB] underline underline-offset-3 hover:text-[#F5D6C8]"
              >
                Review claims
              </button>
            )}
          </div>

          {/* Tile 4 (Secondary): Independent Lab Report (Ink Charcoal #222729) */}
          <div
            onClick={onOpenLabReport}
            className="jv-tile bg-[#222729] flex flex-col justify-between cursor-pointer transition-colors hover:bg-[#2C3235]"
          >
            <div>
              <div className="flex items-center gap-1.5">
                {lab && (
                  <img
                    src="/trustified-logo.svg"
                    alt=""
                    aria-hidden="true"
                    className="h-4 w-4 rounded shrink-0"
                  />
                )}
                <span className="jv-meta text-[#C5946F]">Lab report</span>
              </div>
              <strong className="jv-hero-figure mt-2 block text-[#FAF3EB]">
                {lab
                  ? lab.verdict !== 'unknown'
                    ? `Report ${lab.verdict.toUpperCase()}`
                    : 'Report found'
                  : 'None found'}
              </strong>
              <p className="mt-1.5 text-[12px] leading-snug text-[#C3CBCE]">
                {lab
                  ? lab.batch_match_status === 'matched'
                    ? `Batch ${lab.tested_batch ?? ''} matched`
                    : 'Historical context · Batch unknown'
                  : 'No linked Trustified report'}
              </p>
            </div>
            {onOpenLabReport && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenLabReport();
                }}
                className="mt-2 self-start py-1 text-[13px] font-semibold text-[#EC6D4A] underline underline-offset-3 hover:text-[#F79679]"
              >
                {lab ? 'View lab report' : 'Lab report tab'}
              </button>
            )}
          </div>
        </div>

        {sp?.community_notes && (
          <CommunityNotesCard notes={sp.community_notes} />
        )}

        {specEntries.length > 0 && (
          <details className="jv-box group">
            <summary className="flex items-center justify-between list-none text-[13px] font-semibold text-[#222729]">
              <span>Pack details ({specEntries.length})</span>
              <span className="jv-meta text-[#0B5E42]">Toggle</span>
            </summary>
            <dl className="mt-3 divide-y divide-[#E6DCD0] text-[12px]">
              {specEntries.map(([key, value]) => (
                <div
                  key={key}
                  className="flex items-baseline justify-between gap-3 py-2"
                >
                  <dt className="text-[#5C554E] shrink-0">{key}</dt>
                  <dd className="text-[#222729] font-medium text-right break-words">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        )}
      </div>
    );
  }

  // Electronics / Appliances Overview — Editorial 2×2 Bento Grid
  const finding = selectOverviewFinding(investigation);
  const specCounts = sp?.counts;
  const specHero =
    !sp || sp.verdict === 'unavailable'
      ? "Couldn't verify"
      : `${specCounts?.matched ?? 0} matched`;

  const specSubline =
    !sp || sp.verdict === 'unavailable'
      ? 'Official specs unavailable'
      : (specCounts?.contradiction ?? 0) > 0
        ? `${specCounts!.contradiction} conflict${specCounts!.contradiction === 1 ? '' : 's'} found`
        : (specCounts?.ambiguous ?? 0) > 0
          ? `${specCounts!.ambiguous} ambiguous detail${specCounts!.ambiguous === 1 ? '' : 's'}`
          : (specCounts?.unverified ?? 0) > 0
            ? `${specCounts!.unverified} unverified detail${specCounts!.unverified === 1 ? '' : 's'}`
            : 'All checked claims matched';

  const effectiveCost = adjustedCostView?.effective ?? null;
  const barSegments = adjustedCostView?.barSegments ?? null;
  const totalBar = barSegments
    ? barSegments.upfrontInr + barSegments.adapterInr + barSegments.otherInr
    : 0;

  return (
    <div className="space-y-2.5">
      {sp?.buyer_alert && (
        <BuyerAlertBanner
          alert={sp.buyer_alert}
          onInspectSpecs={onOpenSpecs}
        />
      )}

      {/* 2×2 Bento Grid */}
      <div className="jv-tiles">
        {/* Tile 1: Product Image */}
        <ProductImageTile
          imageUrl={listing.image_url}
          title={listing.title}
          category={category}
        />

        {/* Tile 2: Material Finding (#F3E8DC warm editorial card) */}
        <div className="jv-tile border border-[#DFD1C2] bg-[#F3E8DC] flex flex-col justify-between">
          <div>
            <span className="jv-meta text-[#EA3D12] font-semibold">
              {finding.meta}
            </span>
            <h2 className="jv-finding-title mt-3 mb-1.5 text-[#222729] break-words">
              {finding.headline}
            </h2>
            <p className="text-[13px] leading-snug text-[#5C554E] line-clamp-3">
              {finding.detail}
            </p>
          </div>
          {onOpenSpecs && (
            <button
              type="button"
              onClick={onOpenSpecs}
              className="mt-2 self-start py-1 text-[13px] font-semibold text-[#EA3D12] underline underline-offset-3 hover:text-[#B32808]"
            >
              {finding.actionLabel}
            </button>
          )}
        </div>

        {/* Tile 3: Specs Checked (Forest Green #0B5E42) */}
        <div
          onClick={onOpenSpecs}
          className="jv-tile bg-[#0B5E42] flex flex-col justify-between cursor-pointer transition-colors hover:bg-[#094F37]"
        >
          <div>
            <span className="jv-meta text-[#CFE6DC]">Specs checked</span>
            <strong className="jv-hero-figure mt-2 block text-[#FAF3EB]">
              {specHero}
            </strong>
            <p className="mt-1.5 text-[13px] leading-snug text-[#D6EAE1]">
              {specSubline}
            </p>
          </div>
          {onOpenSpecs && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenSpecs();
              }}
              className="mt-2 self-start py-1 text-[13px] font-semibold text-[#FAF3EB] underline underline-offset-3 hover:text-[#F5D6C8]"
            >
              Review specs
            </button>
          )}
        </div>

        {/* Tile 4: 3-Year Ownership Estimate (Ink Charcoal #222729) */}
        <div
          onClick={onOpenCosts}
          className="jv-tile bg-[#222729] flex flex-col justify-between cursor-pointer transition-colors hover:bg-[#2C3235]"
        >
          <div>
            <span className="jv-meta text-[#C5946F]">
              {effectiveCost
                ? effectiveCost.upfront_price_inr !== null
                  ? adjustedCostView?.isAdjusted
                    ? '3-yr personal est.'
                    : '3-year estimate'
                  : '3-yr running est.'
                : '3-year estimate'}
            </span>
            <strong className="jv-hero-figure mt-2 block tabular-nums text-[#FAF3EB]">
              {effectiveCost
                ? formatInrCurrency(effectiveCost.year_3_total_inr)
                : 'Estimate unavailable'}
            </strong>

            {barSegments && totalBar > 0 && (
              <div
                aria-hidden="true"
                className="mt-3 flex h-[6px] w-full gap-[3px]"
              >
                {barSegments.upfrontInr > 0 && (
                  <i
                    className="rounded-[3px] bg-[#FAF3EB]"
                    style={{ flex: barSegments.upfrontInr }}
                  />
                )}
                {barSegments.adapterInr > 0 && (
                  <i
                    className="rounded-[3px] bg-[#EA3D12]"
                    style={{ flex: barSegments.adapterInr }}
                  />
                )}
                {barSegments.otherInr > 0 && (
                  <i
                    className="rounded-[3px] bg-[#C5946F]"
                    style={{ flex: barSegments.otherInr }}
                  />
                )}
              </div>
            )}

            {adjustedCostView?.isAdjusted && (
              <p className="mt-1.5 text-[11px] text-[#EC6D4A]">
                Adapter excluded locally
              </p>
            )}
          </div>

          {onOpenCosts && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenCosts();
              }}
              className="mt-2 self-start py-1 text-[13px] font-semibold text-[#EC6D4A] underline underline-offset-3 hover:text-[#F79679]"
            >
              Cost breakdown
            </button>
          )}
        </div>
      </div>

      {sp?.community_notes && <CommunityNotesCard notes={sp.community_notes} />}

      {/* Compact Secondary Highlights / Extracted Specs Disclosure */}
      {(listing.highlights.length > 0 || specEntries.length > 0) && (
        <details className="jv-box">
          <summary className="flex items-center justify-between list-none text-[13px] font-semibold text-[#222729]">
            <span>Listing highlights &amp; specs</span>
            <span className="jv-meta text-[#0B5E42]">Expand</span>
          </summary>
          <div className="mt-3 space-y-3">
            {listing.highlights.length > 0 && (
              <ul className="list-disc pl-4 space-y-1 text-[12px] text-[#4C443D]">
                {listing.highlights.slice(0, 5).map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            )}
            {specEntries.length > 0 && (
              <dl className="divide-y divide-[#E6DCD0] text-[12px]">
                {specEntries.map(([key, value]) => (
                  <div
                    key={key}
                    className="flex items-baseline justify-between gap-3 py-1.5"
                  >
                    <dt className="text-[#5C554E] shrink-0">{key}</dt>
                    <dd className="text-[#222729] font-medium text-right break-words">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </details>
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
    <div className="space-y-2.5 text-[13px]">
      {specResult.buyer_alert && (
        <BuyerAlertBanner alert={specResult.buyer_alert} />
      )}

      {/* Identity & Verdict Summary (Electronics/Appliances) */}
      {!isFood && (
        <div className="jv-box space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge variant={meta.variant}>{meta.label}</Badge>
            <div className="flex items-center gap-1.5">
              {specResult.manufacturer_cache_hit && (
                <Badge variant="accent">Cached specs</Badge>
              )}
              <Badge variant="secondary">{specResult.identity.category}</Badge>
            </div>
          </div>

          <p className="text-[13px] leading-relaxed text-[#4C443D]">
            {specResult.summary}
          </p>

          <dl className="grid grid-cols-2 gap-2 border-t border-[#E6DCD0] pt-2.5 text-[12px]">
            <div className="min-w-0">
              <dt className="jv-meta">Model</dt>
              <dd className="font-semibold text-[#222729] truncate">
                {[specResult.identity.brand, specResult.identity.model]
                  .filter(Boolean)
                  .join(' ') || 'Unknown'}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="jv-meta">Region / variant</dt>
              <dd className="font-semibold text-[#222729] truncate">
                {specResult.identity.regional_variant || 'India'}
              </dd>
            </div>
          </dl>

          <div className="grid grid-cols-4 gap-1.5 border-t border-[#E6DCD0] pt-2.5 text-center text-[11px]">
            <div className="rounded-[8px] border border-[#0B5E42]/30 bg-[#E4F2EC] py-1.5 text-[#084D36]">
              <div className="font-bold text-[14px] tabular-nums">
                {specResult.counts.matched}
              </div>
              Matched
            </div>
            <div className="rounded-[8px] border border-[#EA3D12]/35 bg-[#FDECE7] py-1.5 text-[#B32808]">
              <div className="font-bold text-[14px] tabular-nums">
                {specResult.counts.contradiction}
              </div>
              Conflict
            </div>
            <div className="rounded-[8px] border border-[#C5946F]/60 bg-[#FDF3E3] py-1.5 text-[#7A4A18]">
              <div className="font-bold text-[14px] tabular-nums">
                {specResult.counts.ambiguous}
              </div>
              Ambiguous
            </div>
            <div className="rounded-[8px] border border-[#DFD4C7] bg-[#FAF3EB] py-1.5 text-[#5C554E]">
              <div className="font-bold text-[14px] tabular-nums text-[#222729]">
                {specResult.counts.unverified}
              </div>
              Unverified
            </div>
          </div>
        </div>
      )}

      {/* Variant Warning */}
      {specResult.identity.variant_warning && (
        <div className="rounded-[12px] border border-[#C5946F] bg-[#FDF6E7] p-3.5 text-[12px] text-[#5C3D18] flex items-start gap-2.5">
          <AlertTriangle
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-[#9B5B1E] mt-0.5"
          />
          <div className="space-y-1">
            <p className="font-semibold text-[#5C3D18]">Variant match warning</p>
            <p className="leading-snug text-[#4C443D]">
              {specResult.identity.variant_warning}
            </p>
          </div>
        </div>
      )}

      {/* Hidden Limitations (Manufacturer Evidence) */}
      {specResult.hidden_limitations.length > 0 && (
        <div className="jv-box space-y-2.5">
          <div className="flex items-center gap-1.5">
            <HelpCircle
              aria-hidden="true"
              className="h-3.5 w-3.5 text-[#0B5E42]"
            />
            <span className="jv-meta text-[#0B5E42] font-semibold">
              Manufacturer evidence · Caveats
            </span>
          </div>
          {specResult.hidden_limitations.map((lim, idx) => (
            <div
              key={`${lim.title}-${idx}`}
              className="rounded-[8px] border border-[#E6DCD0] bg-[#FAF3EB] p-3 space-y-1.5"
            >
              <p className="font-semibold text-[#222729] text-[14px]">
                {lim.title}
              </p>
              <p className="text-[12px] leading-snug text-[#4C443D]">
                {lim.explanation}
              </p>
              <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                {lim.evidence_url ? (
                  <a
                    href={lim.evidence_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-[#0B5E42] underline underline-offset-3 hover:text-[#084631]"
                  >
                    <ExternalLink aria-hidden="true" className="h-3 w-3" />
                    Read official source
                  </a>
                ) : (
                  <span className="text-[#5C554E]">
                    Couldn&apos;t verify link
                  </span>
                )}
                {formatShortTime(lim.retrieved_at) && (
                  <span className="jv-mono text-[10px] text-[#5C554E]">
                    {formatShortTime(lim.retrieved_at)}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Internal Listing Contradictions */}
      {specResult.internal_contradictions.length > 0 && (
        <div className="rounded-[12px] border border-[#EA3D12]/50 bg-[#FFF2EE] p-4 space-y-2.5">
          <div className="flex items-center gap-1.5">
            <ShieldAlert
              aria-hidden="true"
              className="h-4 w-4 text-[#EA3D12]"
            />
            <span className="jv-meta text-[#B32808] font-semibold">
              Internal listing conflicts · Self-contradictions
            </span>
          </div>
          {specResult.internal_contradictions.map((item, idx) => (
            <div
              key={`${item.attribute}-${idx}`}
              className="rounded-[8px] border border-[#EA3D12]/25 bg-white p-3 space-y-1 text-[12px]"
            >
              <p className="font-semibold text-[#B32808]">{item.attribute}</p>
              <p className="text-[#222729]">• {item.claim_a}</p>
              <p className="text-[#222729]">• {item.claim_b}</p>
              <p className="text-[#5C554E] pt-0.5">{item.explanation}</p>
            </div>
          ))}
        </div>
      )}

      {/* Packaged Food Manufacturer Label Check */}
      {specResult.food_check && (
        <div className="jv-box space-y-3 text-[12px]">
          <div className="flex items-center justify-between gap-2">
            <span className="jv-meta text-[#0B5E42] font-semibold">
              Manufacturer label check
            </span>
            <Badge
              variant={foodVerdictBadgeVariant(specResult.food_check.verdict)}
            >
              {specResult.food_check.verdict}
            </Badge>
          </div>

          <p className="text-[13px] leading-snug text-[#222729]">
            {specResult.food_check.summary}
          </p>

          <dl className="divide-y divide-[#E6DCD0] rounded-[8px] border border-[#DFD4C7] bg-[#FAF3EB] px-3 py-1">
            {[
              ['Brand', specResult.food_check.brand ?? 'Unavailable'],
              ['Flavour', specResult.food_check.flavour ?? 'Unavailable'],
              [
                'Pack size',
                specResult.food_check.pack_size_match === 'mismatch' &&
                specResult.food_check.official_pack_size
                  ? `${specResult.food_check.pack_size ?? 'Unavailable'} (Official: ${specResult.food_check.official_pack_size})`
                  : specResult.food_check.pack_size ?? 'Unavailable',
              ],
              ['Barcode', specResult.food_check.barcode ?? 'Unavailable'],
              ['Batch no.', specResult.food_check.batch_number ?? 'Unavailable'],
              [
                'Allergens',
                specResult.food_check.allergen_claims.length > 0
                  ? specResult.food_check.allergen_claims.join(', ')
                  : 'Unavailable',
              ],
              [
                'Nutrition source',
                specResult.food_check.nutrition_source === 'product_api'
                  ? 'Listing API'
                  : specResult.food_check.nutrition_source ===
                      'listing_nutrition_section'
                    ? 'Listing nutrition section'
                    : 'Unavailable',
              ],
            ].map(([label, val]) => (
              <div
                key={label}
                className="flex items-baseline justify-between gap-3 py-1.5"
              >
                <dt className="text-[#5C554E] shrink-0">{label}</dt>
                <dd
                  className={`text-right break-words font-medium ${
                    label === 'Pack size' &&
                    specResult.food_check?.pack_size_match === 'mismatch'
                      ? 'font-semibold text-[#B32808]'
                      : 'text-[#222729]'
                  }`}
                >
                  {val}
                </dd>
              </div>
            ))}
          </dl>

          {specResult.food_check.comparisons.length > 0 && (
            <div className="space-y-2">
              <div className="jv-meta">Nutrition comparison (normalized)</div>
              {specResult.food_check.comparisons.map((row, idx) => (
                <div
                  key={`${row.nutrient}-${idx}`}
                  className="rounded-[8px] border border-[#DFD4C7] bg-[#FAF3EB] p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#222729] text-[13px]">
                      {row.nutrient}
                    </span>
                    <Badge variant={foodVerdictBadgeVariant(row.status)}>
                      {row.status}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-[72px_1fr] gap-x-2 gap-y-0.5 text-[12px]">
                    <span className="text-[#5C554E]">Listing:</span>
                    <span className="text-[#222729] font-medium">
                      {row.listing_value ?? 'Unavailable'}
                    </span>
                    <span className="text-[#5C554E]">Official:</span>
                    <span className="text-[#222729] font-medium">
                      {row.official_value ?? "Couldn't verify"}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#5C554E]">{row.explanation}</p>
                </div>
              ))}
            </div>
          )}

          {specResult.food_check.missing_fields.length > 0 && (
            <p className="text-[11px] text-[#5C554E]">
              Unavailable fields:{' '}
              {specResult.food_check.missing_fields.join(', ')}.
            </p>
          )}

          {specResult.food_check.official_label_url && (
            <div className="border-t border-[#E6DCD0] pt-2">
              <a
                href={specResult.food_check.official_label_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#0B5E42] underline underline-offset-3 hover:text-[#084631]"
              >
                <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />
                Open official manufacturer label
              </a>
            </div>
          )}
        </div>
      )}

      {/* Specification Claims (Electronics / Appliances) */}
      {!specResult.food_check && (
        <div className="jv-box space-y-2.5">
          <h2 className="jv-meta">
            Specification checks ({specResult.claims.length})
          </h2>

          {specResult.claims.length === 0 ? (
            <p className="text-[12px] text-[#5C554E]">
              No structured marketplace specifications were extracted from this
              listing.
            </p>
          ) : (
            <div className="divide-y divide-[#E6DCD0]">
              {specResult.claims.map((claim, idx) => (
                <div
                  key={`${claim.attribute}-${idx}`}
                  className="py-3 first:pt-1 last:pb-0 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#222729] text-[13px]">
                      {claim.attribute}
                    </span>
                    <Badge variant={claimBadgeVariant(claim.status)}>
                      {claim.status}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-[68px_1fr] gap-x-2 gap-y-0.5 text-[12px]">
                    <span className="text-[#5C554E]">Listing:</span>
                    <span className="text-[#222729] font-medium break-words">
                      {claim.marketplace_value}
                    </span>
                    <span className="text-[#5C554E]">Official:</span>
                    <span className="text-[#222729] font-medium break-words">
                      {claim.official_value ?? "Couldn't verify"}
                    </span>
                  </div>

                  <p className="text-[12px] leading-snug text-[#5C554E]">
                    {claim.explanation}
                  </p>

                  {claim.evidence_snippet && (
                    <blockquote className="rounded-[6px] border-l-2 border-[#0B5E42] bg-[#FAF3EB] px-2.5 py-1.5 text-[11px] text-[#4C443D] italic break-words">
                      “{claim.evidence_snippet}”
                    </blockquote>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                    {claim.evidence_url ? (
                      <a
                        href={claim.evidence_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[#0B5E42] underline underline-offset-3 hover:text-[#084631] truncate"
                      >
                        <ExternalLink
                          aria-hidden="true"
                          className="h-3 w-3 shrink-0"
                        />
                        Official evidence
                      </a>
                    ) : (
                      <span className="text-[#5C554E]">
                        No official source link
                      </span>
                    )}
                    {formatShortTime(claim.retrieved_at) && (
                      <span className="jv-mono text-[10px] text-[#5C554E] shrink-0">
                        {formatShortTime(claim.retrieved_at)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Lab Evidence Summary */}
      {specResult.lab_evidence && (
        <div className="rounded-[12px] border border-[#0B5E42] bg-[#0B5E42] p-4 space-y-2.5 text-[12px] text-[#FAF3EB]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#FAF3EB] flex items-center gap-1.5">
              <img
                src="/trustified-logo.svg"
                alt=""
                aria-hidden="true"
                className="h-4 w-4 shrink-0 rounded"
              />
              Independent lab evidence
            </span>
            <Badge variant="default">
              {specResult.lab_evidence.batch_match_status === 'matched'
                ? 'Batch matched'
                : specResult.lab_evidence.batch_match_status === 'mismatch'
                  ? 'Historical context · Different batch'
                  : 'Historical context · Batch match unknown'}
            </Badge>
          </div>

          <dl className="grid grid-cols-[90px_1fr] gap-x-2 gap-y-1">
            <dt className="text-[#CFE6DC]">Report date:</dt>
            <dd className="text-[#FAF3EB] font-medium">
              {specResult.lab_evidence.report_date ?? 'Unavailable'}
            </dd>
            <dt className="text-[#CFE6DC]">Tested batch:</dt>
            <dd className="jv-mono text-[#FAF3EB] font-semibold">
              {specResult.lab_evidence.tested_batch ?? 'Unavailable'}
            </dd>
            {specResult.lab_evidence.lab_name && (
              <>
                <dt className="text-[#CFE6DC]">Laboratory:</dt>
                <dd className="text-[#FAF3EB]">
                  {specResult.lab_evidence.lab_name}
                  {specResult.lab_evidence.verdict !== 'unknown'
                    ? ` · Report ${specResult.lab_evidence.verdict.toUpperCase()}`
                    : ''}
                </dd>
              </>
            )}
          </dl>

          <p className="text-[12px] leading-snug text-[#D6EAE1]">
            {specResult.lab_evidence.context_note}
          </p>

          <div className="flex items-center justify-between gap-2 border-t border-[#FAF3EB]/20 pt-2">
            <a
              href={specResult.lab_evidence.source_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#FAF3EB] underline underline-offset-3 hover:text-[#F5D6C8]"
            >
              <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />
              View {specResult.lab_evidence.source_name} report
            </a>
            {onOpenLabReport && (
              <button
                type="button"
                onClick={onOpenLabReport}
                className="text-[12px] font-semibold text-[#FAF3EB] underline underline-offset-3 hover:text-[#F5D6C8]"
              >
                Full Lab Report
              </button>
            )}
          </div>
        </div>
      )}

      {specResult.community_notes && (
        <CommunityNotesCard notes={specResult.community_notes} />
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
        title="Independent lab reports"
        message="Check this product to look up any available independent Trustified lab report."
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
    <div className="space-y-2.5 text-[13px]">
      <div className="rounded-[12px] border border-[#0B5E42] bg-[#0B5E42] p-4 space-y-3 text-[#FAF3EB]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/trustified-logo.svg"
              alt="Trustified"
              className="h-7 w-7 shrink-0 rounded-[6px]"
            />
            <div className="min-w-0">
              <h2 className="font-bold text-[#FAF3EB] leading-tight">
                {labEvidence.source_name} Lab Report
              </h2>
              <p className="truncate text-[11px] text-[#CFE6DC]">
                {[labEvidence.brand, labEvidence.product_name]
                  .filter(Boolean)
                  .join(' · ') || 'Independent blind lab test'}
              </p>
            </div>
          </div>
          {labEvidence.verdict !== 'unknown' && (
            <Badge
              variant={
                labEvidence.verdict === 'fail' ? 'destructive' : 'default'
              }
            >
              Report {labEvidence.verdict.toUpperCase()}
            </Badge>
          )}
        </div>

        <div className="rounded-[8px] border border-[#FAF3EB]/20 bg-[#222729]/45 px-3 py-2.5 space-y-1">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#FAF3EB]">
            <FlaskConical
              aria-hidden="true"
              className="h-3.5 w-3.5 text-[#F5D6C8] shrink-0"
            />
            <span>
              {labEvidence.batch_match_status === 'matched'
                ? 'Tested batch matches listing'
                : labEvidence.batch_match_status === 'mismatch'
                  ? 'Historical context · Different batch'
                  : 'Historical context · Batch match unknown'}
            </span>
          </div>
          <p className="text-[12px] leading-snug text-[#D6EAE1]">
            {labEvidence.context_note}
          </p>
        </div>
      </div>

      <div className="jv-box space-y-2 text-[12px]">
        <h3 className="jv-meta">Tested sample details</h3>
        <dl className="divide-y divide-[#E6DCD0]">
          {[
            ['Laboratory', labEvidence.lab_name ?? 'Unavailable'],
            ['Tested batch', labEvidence.tested_batch ?? 'Unavailable'],
            ['Report date', labEvidence.report_date ?? 'Unavailable'],
            ...(labEvidence.mfg_date
              ? [['Mfg. date', labEvidence.mfg_date]]
              : []),
            ...(labEvidence.exp_date
              ? [['Exp. date', labEvidence.exp_date]]
              : []),
          ].map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3 py-2">
              <dt className="text-[#5C554E]">{k}</dt>
              <dd
                className={`text-right text-[#222729] font-medium ${
                  k === 'Tested batch' ? 'jv-mono font-bold' : ''
                }`}
              >
                {v}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {testSummary.length > 0 && (
        <div className="jv-box space-y-2 text-[12px]">
          <h3 className="jv-meta">Lab test summary</h3>
          <div className="divide-y divide-[#E6DCD0]">
            {testSummary.map((cat) => (
              <div
                key={cat.name}
                className="flex items-center justify-between gap-2 py-2"
              >
                <div className="min-w-0">
                  <span className="block font-semibold text-[#222729]">
                    {cat.name}
                  </span>
                  {cat.detail && (
                    <span className="block text-[11px] text-[#5C554E]">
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

      {macroHighlights.length > 0 && (
        <div className="jv-box space-y-2 text-[12px]">
          <h3 className="jv-meta">Tested macro accuracy</h3>
          <ul className="list-disc pl-4 space-y-1 text-[#222729]">
            {macroHighlights.map((line, idx) => (
              <li key={idx}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      <a
        href={labEvidence.source_url}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center justify-center gap-1.5 rounded-full bg-[#EA3D12] px-4 py-2.5 text-[13px] font-semibold text-white hover:bg-[#D1330C] transition-colors"
      >
        <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
        Open full {labEvidence.source_name} report
      </a>
    </div>
  );
}

export function SourcesPanel({ sources }: { sources: InvestigationSource[] }) {
  if (sources.length === 0) {
    return (
      <EmptyPanel
        title="Verification sources"
        message="No marketplace or manufacturer sources recorded yet. Check a product listing first."
      />
    );
  }

  const labelForType = (sourceType: InvestigationSource['source_type']) => {
    switch (sourceType) {
      case 'marketplace_listing':
        return 'Marketplace listing';
      case 'manufacturer_official':
        return 'Official manufacturer';
      case 'manufacturer_manual':
        return 'Official support / manual';
      default:
        return 'External source';
    }
  };

  return (
    <div className="space-y-2 text-[13px]">
      {sources.map((src, idx) => (
        <div key={`${src.url}-${idx}`} className="jv-box space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="jv-meta text-[#0B5E42] font-semibold">
              {labelForType(src.source_type)}
            </span>
            {formatShortTime(src.fetched_at) && (
              <span className="jv-mono text-[10px] text-[#5C554E]">
                {formatShortTime(src.fetched_at)}
              </span>
            )}
          </div>
          <h2 className="text-[15px] font-semibold leading-snug text-[#222729] break-words">
            {src.title}
          </h2>
          <p className="jv-mono truncate text-[11px] text-[#5C554E]">
            {src.url}
          </p>
          <a
            href={src.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 pt-0.5 text-[13px] font-semibold text-[#EA3D12] underline underline-offset-3 hover:text-[#B32808]"
          >
            Open source
            <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />
          </a>
        </div>
      ))}
    </div>
  );
}
