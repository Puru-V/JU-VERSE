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
import type { CuratedDemoListing } from '@/lib/demoListings';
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
  const iconClass = 'h-12 w-12 text-[#0D2B4E]/80 stroke-[1.6]';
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
      className="jv-tile jv-art-stage relative flex min-h-[168px] items-center justify-center overflow-hidden p-3"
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
          className="max-h-[144px] w-full object-contain drop-shadow-[0_8px_16px_rgba(13,43,78,0.22)]"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 text-center">
          <div className="flex h-18 w-18 items-center justify-center rounded-[14px] bg-white/65 backdrop-blur-xs">
            <CategoryFallbackIcon category={category} />
          </div>
          <span className="jv-mono text-[10px] uppercase tracking-[0.06em] text-[#0D2B4E] font-semibold">
            {formatCategoryLabel(category)}
          </span>
        </div>
      )}
    </div>
  );
}

function ExpandableText({
  text,
  maxLines = 2,
  className = 'text-[12px] leading-snug text-[#526071]',
}: {
  text: string;
  maxLines?: 2 | 3;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [text]);

  const threshold = maxLines === 2 ? 95 : 140;
  const isLong = text.trim().length > threshold;
  const clampClass = maxLines === 2 ? 'line-clamp-2' : 'line-clamp-3';

  return (
    <div className="space-y-1">
      <p className={`${className} ${!expanded && isLong ? clampClass : ''}`}>
        {text}
      </p>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-[11px] font-semibold text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12]"
        >
          {expanded ? 'Show less' : 'Read full'}
        </button>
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
      className={`rounded-[11px] border p-3.5 space-y-2.5 text-[13px] ${
        isHighRisk
          ? 'border-[#FCA5A5] bg-[#FEF2F2]'
          : 'border-[#F7C99B] bg-[#FFF7ED]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {isHighRisk ? (
            <ShieldAlert
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[#DC2626]"
            />
          ) : (
            <AlertTriangle
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[#D97706]"
            />
          )}
          <span
            className={`jv-meta font-semibold ${
              isHighRisk ? 'text-[#B91C1C]' : 'text-[#B45309]'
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
        <h2 className="text-[15px] font-bold leading-snug text-[#111827]">
          {alert.headline}
        </h2>
        <ExpandableText
          text={alert.summary}
          maxLines={2}
          className="text-[12px] leading-relaxed text-[#334155]"
        />
      </div>

      {alert.signals.length > 0 && (
        <ul className="space-y-1.5">
          {alert.signals.map((sig, idx) => (
            <li
              key={`${sig.category}-${idx}`}
              className="rounded-[8px] border border-[#E6EBF2] bg-white px-3 py-2 space-y-1 text-[12px]"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-semibold text-[#111827]">
                  {sig.title}
                </span>
                <Badge variant={sig.verified ? 'destructive' : 'warning'}>
                  {sig.verified ? 'Verified check' : 'Unverified community'}
                </Badge>
              </div>
              <p className="text-[11px] leading-snug text-[#526071]">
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
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12]"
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
        <div className="space-y-1 border-t border-[#E6EBF2] pt-2">
          <p className="jv-meta font-semibold text-[#0D2B4E]">Before you buy</p>
          <ul className="list-disc pl-4 space-y-0.5 text-[12px] text-[#111827]">
            {alert.recommended_checks.map((tip, idx) => (
              <li key={idx}>{tip}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E6EBF2] pt-2">
        <p className="text-[10px] leading-snug text-[#526071] flex-1 min-w-[180px]">
          {alert.disclaimer}
        </p>
        {onInspectSpecs && (
          <button
            type="button"
            onClick={onInspectSpecs}
            className="shrink-0 text-[12px] font-semibold text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12]"
          >
            Inspect evidence
          </button>
        )}
      </div>
    </div>
  );
}

function CommunityNotesCard({
  notes,
  curatedLabel,
}: {
  notes: CommunityNotes;
  curatedLabel?: string;
}) {
  return (
    <div className="jv-box space-y-2.5 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <MessageSquare
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0 text-[#E86F12]"
          />
          <span className="font-semibold text-[#0D2B4E] truncate">
            {curatedLabel ?? 'Community notes'}
          </span>
        </div>
        <Badge variant="warning">
          {curatedLabel ?? 'Community opinions · Unverified'}
        </Badge>
      </div>

      <ExpandableText
        text={notes.summary}
        maxLines={3}
        className="leading-relaxed text-[#334155]"
      />

      {notes.positives.length > 0 && (
        <div className="space-y-1">
          <p className="jv-meta font-semibold text-[#0F6B43]">
            What buyers like
          </p>
          <ul className="list-disc pl-4 space-y-0.5 text-[12px] text-[#111827]">
            {notes.positives.slice(0, 3).map((item, idx) => (
              <li key={`pos-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {notes.watchouts.length > 0 && (
        <div className="space-y-1">
          <p className="jv-meta font-semibold text-[#B45309]">
            Watch-outs mentioned
          </p>
          <ul className="list-disc pl-4 space-y-0.5 text-[12px] text-[#111827]">
            {notes.watchouts.slice(0, 3).map((item, idx) => (
              <li key={`warn-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {notes.sources.length > 0 && (
        <div className="border-t border-[#E6EBF2] pt-2 space-y-1.5">
          <p className="jv-meta">Cited posts ({notes.sources.length})</p>
          <ul className="space-y-1.5">
            {notes.sources.map((src, idx) => (
              <li key={`${src.url}-${idx}`}>
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-[12px] font-medium text-[#0D2B4E] hover:text-[#E86F12]"
                >
                  <span
                    className={`shrink-0 rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold ${
                      src.platform === 'reddit'
                        ? 'bg-[#FFF4E8] text-[#C2410C]'
                        : src.platform === 'twitter' || src.platform === 'x'
                          ? 'bg-[#131A24] text-white'
                          : 'bg-[#EEF2F7] text-[#334155]'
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
                    className="h-3 w-3 shrink-0 text-[#526071]"
                  />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-[11px] text-[#526071] border-t border-[#E6EBF2] pt-2">
        {notes.disclaimer}
      </p>
    </div>
  );
}

export function CommunityNotesPanel({
  notes,
  hasInvestigation,
  curatedDemo,
}: {
  notes: CommunityNotes | null;
  hasInvestigation: boolean;
  curatedDemo?: CuratedDemoListing | null;
}) {
  if (curatedDemo) {
    return (
      <CommunityNotesCard
        notes={curatedDemo.communityNotes}
        curatedLabel={curatedDemo.communityLabel}
      />
    );
  }

  if (!hasInvestigation) {
    return (
      <EmptyPanel
        title="Community notes"
        message="Check a supported product listing to see real buyer feedback and watch-outs from public Reddit and X discussions."
      />
    );
  }

  if (!notes) {
    return (
      <EmptyPanel
        title="No community discussions found"
        message="No relevant public Reddit or X buyer discussions were found for this product yet."
      />
    );
  }

  return <CommunityNotesCard notes={notes} />;
}

export function CuratedDemoOverviewPanel({
  demo,
  onOpenLabReport,
  onOpenCommunity,
}: {
  demo: CuratedDemoListing;
  onOpenLabReport?: () => void;
  onOpenCommunity?: () => void;
}) {
  const isFail = demo.labEvidence.verdict === 'fail';
  return (
    <div className="space-y-2.5">
      <div className="jv-tiles">
        <div className="jv-tile border border-[#DFE4EC] bg-white flex flex-col justify-between">
          <div>
            <span className="jv-meta font-semibold text-[#E86F12]">
              Pack snapshot
            </span>
            <h2 className="jv-finding-title mt-2.5 mb-1.5 text-[#111827]">
              {demo.brand} · {demo.packSize}
            </h2>
            <p className="text-[12px] leading-snug text-[#526071] line-clamp-3">
              {demo.packHighlights}
            </p>
          </div>
          {onOpenCommunity && (
            <button
              type="button"
              onClick={onOpenCommunity}
              className="mt-2 self-start py-0.5 text-[12px] font-semibold text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12]"
            >
              Community discussion
            </button>
          )}
        </div>

        {/* Curated Lab Result Tile */}
        <div
          onClick={onOpenLabReport}
          className="jv-tile bg-[#131A24] flex flex-col justify-between cursor-pointer transition-colors hover:bg-[#1C2634]"
        >
          <div>
            <div className="flex items-center gap-1.5">
              <img
                src="/trustified-logo.svg"
                alt=""
                aria-hidden="true"
                className="h-4 w-4 rounded shrink-0"
              />
              <span className="jv-meta text-[#A9B6C7]">Lab result</span>
            </div>
            <strong
              className={`jv-hero-figure mt-2 block ${
                isFail ? 'text-[#FCA5A5]' : 'text-[#86EFAC]'
              }`}
            >
              {isFail ? 'Report FAIL' : 'Report PASS'}
            </strong>
            <p className="mt-1.5 text-[12px] leading-snug text-white">
              {demo.labHeadline}
            </p>
            <p className="mt-1 text-[11px] leading-snug text-[#A9B6C7]">
              {demo.labLabel}
            </p>
          </div>
          {onOpenLabReport && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenLabReport();
              }}
              className="mt-2 self-start py-0.5 text-[12px] font-semibold text-[#F59B4C] underline underline-offset-3 hover:text-white"
            >
              View lab report
            </button>
          )}
        </div>
      </div>

      <CommunityNotesCard
        notes={demo.communityNotes}
        curatedLabel={demo.communityLabel}
      />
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
      className="rounded-[11px] border border-[#FCA5A5] bg-[#FEF2F2] p-4 text-[13px] text-[#111827] space-y-2.5"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-[#DC2626] mt-0.5"
        />
        <div className="space-y-1 min-w-0">
          <p className="font-semibold text-[#B91C1C]">{title}</p>
          <p className="text-[12px] leading-snug text-[#334155] break-words">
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
          className="h-4 w-4 shrink-0 text-[#0D2B4E] mt-0.5"
        />
        <div className="space-y-1">
          <p className="font-semibold text-[#0D2B4E]">{title}</p>
          <p className="text-[12px] leading-relaxed text-[#526071]">{message}</p>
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
            className="h-3.5 w-3.5 shrink-0 animate-spin text-[#E86F12]"
          />
          <span className="font-semibold text-[#0D2B4E] truncate">{label}</span>
        </div>
        <span className="jv-mono text-[11px] font-semibold text-[#E86F12] shrink-0">
          {progress}%
        </span>
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E6EBF2]">
        <div
          className="h-full bg-[#E86F12] transition-all duration-300"
          style={{ width: `${Math.min(100, Math.max(8, progress))}%` }}
        />
      </div>

      {investigation?.deduplicated && (
        <p className="text-[11px] text-[#526071]">
          Attached to an existing in-progress check for this listing.
        </p>
      )}
    </div>
  );
}

export function ListingOverviewPanel({
  investigation,
  adjustedCostView,
  curatedDemo,
  onOpenSpecs,
  onOpenCosts,
  onOpenLabReport,
  onOpenCommunity,
}: {
  investigation: InvestigationResponse;
  adjustedCostView: AdjustedCostView | null;
  curatedDemo?: CuratedDemoListing | null;
  onOpenSpecs?: () => void;
  onOpenCosts?: () => void;
  onOpenLabReport?: () => void;
  onOpenCommunity?: () => void;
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
  const lab = curatedDemo ? curatedDemo.labEvidence : sp?.lab_evidence ?? null;
  const isFood =
    Boolean(curatedDemo) ||
    Boolean(food) ||
    sp?.identity?.category === 'packaged_food';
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
    const hasOfficialLabelVerdict = Boolean(
      !curatedDemo && food && food.verdict !== 'Unable to verify',
    );

    // Extract real highlight from listing/food/lab data when official label wasn't accessible
    const titleHighlightMatch = listing.title.match(
      /\b(\d+\s*g\s*protein|0%\s*added\s*sugar|no\s+added\s+sugar|high\s+protein|zero\s+sugar|sugar\s*free|lactose\s*free|no\s+maida|no\s+palm\s+oil)\b/i,
    );
    const primaryClaim =
      food?.nutrition_claims?.[0] ??
      (titleHighlightMatch ? titleHighlightMatch[1] : null);
    const brandFlavour = [
      food?.brand ?? listing.brand ?? curatedDemo?.brand,
      food?.flavour,
    ]
      .filter(Boolean)
      .join(' · ');

    const tile2Meta = hasOfficialLabelVerdict ? 'Label check' : 'Pack snapshot';
    const tile2Headline = hasOfficialLabelVerdict
      ? food!.verdict
      : primaryClaim ??
        (curatedDemo
          ? `${curatedDemo.brand} · ${curatedDemo.packSize}`
          : brandFlavour || food?.pack_size || listing.brand || 'Pack profile');
    const snapshotBits = [
      brandFlavour || null,
      food?.pack_size ?? curatedDemo?.packSize
        ? `Pack ${food?.pack_size ?? curatedDemo?.packSize}`
        : null,
      food?.allergen_claims?.length
        ? `Allergens: ${food.allergen_claims.slice(0, 2).join(', ')}`
        : null,
      curatedDemo?.packHighlights ?? null,
      lab?.macro_highlights?.[0] ?? null,
      food?.nutrition_claims && food.nutrition_claims.length > 1
        ? food.nutrition_claims.slice(1, 3).join(' · ')
        : null,
    ].filter((bit): bit is string => Boolean(bit));
    const tile2Body = hasOfficialLabelVerdict
      ? food!.summary
      : snapshotBits.length > 0
        ? snapshotBits.slice(0, 3).join(' · ')
        : listing.highlights[0] ?? 'Listing pack and nutrition details extracted.';
    const tile2Action = hasOfficialLabelVerdict ? 'Inspect label' : 'Pack details';

    // Tile 3 (Parakh Navy): verified claims if official label matched, otherwise real lab/nutrition/pack/community highlight
    const labPassedCount = (lab?.test_summary ?? []).filter(
      (t) => t.status === 'pass',
    ).length;
    const labTotalCount = (lab?.test_summary ?? []).length;
    const listedProtein = comparisons.find(
      (c) => /protein/i.test(c.nutrient) && c.listing_value,
    );
    const listedEnergy = comparisons.find(
      (c) => /energy|calor/i.test(c.nutrient) && c.listing_value,
    );

    let tile3Meta = 'Claims checked';
    let tile3Hero = '';
    let tile3Subline = '';
    let tile3Action = 'Review claims';
    let tile3Click = onOpenSpecs;

    if (curatedDemo) {
      tile3Meta = 'Pack size';
      tile3Hero = food?.pack_size ?? curatedDemo.packSize;
      tile3Subline = curatedDemo.labMetaSummary;
      tile3Action = onOpenCommunity ? 'Community discussion' : 'Pack details';
      tile3Click = onOpenCommunity ?? onOpenSpecs;
    } else if (
      mismatchNutrients > 0 ||
      matchedNutrients > 0 ||
      food?.verdict === 'Mismatch found'
    ) {
      tile3Hero =
        mismatchNutrients > 0
          ? `${mismatchNutrients} mismatch${mismatchNutrients === 1 ? '' : 'es'}`
          : matchedNutrients > 0
            ? `${matchedNutrients} matched`
            : 'Pack mismatch';
      tile3Subline =
        mismatchNutrients > 0
          ? `${matchedNutrients} matched · see label details`
          : food?.pack_size
            ? `Pack ${food.pack_size}`
            : 'Checked against official label';
    } else if (labTotalCount > 0) {
      tile3Meta = 'Lab checks';
      tile3Hero = `${labPassedCount}/${labTotalCount} passed`;
      tile3Subline = (lab?.test_summary ?? [])
        .slice(0, 2)
        .map((t) => t.name)
        .join(' · ');
      tile3Action = 'View lab report';
      tile3Click = onOpenLabReport ?? onOpenSpecs;
    } else if (listedProtein?.listing_value) {
      tile3Meta = 'Listed protein';
      tile3Hero = listedProtein.listing_value;
      tile3Subline = food?.pack_size
        ? `Pack ${food.pack_size} · from listing`
        : 'Listed nutrition facts';
      tile3Action = 'Pack details';
    } else if (listedEnergy?.listing_value) {
      tile3Meta = 'Listed energy';
      tile3Hero = listedEnergy.listing_value;
      tile3Subline = food?.pack_size
        ? `Pack ${food.pack_size} · from listing`
        : 'Listed nutrition facts';
      tile3Action = 'Pack details';
    } else if (food?.pack_size) {
      tile3Meta = 'Pack size';
      tile3Hero = food.pack_size;
      tile3Subline =
        food.price_per_100_unit_label ??
        (brandFlavour || 'Listed on quick-commerce');
      tile3Action = 'Pack details';
    } else if (listing.price_inr !== null) {
      tile3Meta = 'Listing price';
      tile3Hero = formatInrCurrency(listing.price_inr);
      tile3Subline = brandFlavour || 'Current listing price';
      tile3Action = 'Pack details';
    } else {
      tile3Meta = 'Pack profile';
      tile3Hero = food?.brand ?? listing.brand ?? 'Listed';
      tile3Subline =
        food?.flavour ??
        `${Math.max(specEntries.length, 1)} listing detail${specEntries.length === 1 ? '' : 's'}`;
      tile3Action = 'Pack details';
    }

    return (
      <div className="space-y-2.5">
        {sp?.buyer_alert && (
          <BuyerAlertBanner
            alert={sp.buyer_alert}
            onInspectSpecs={onOpenSpecs}
          />
        )}

        {/* 2×2 Bento Grid for Packaged Food */}
        <div className="jv-tiles">
          <ProductImageTile
            imageUrl={listing.image_url}
            title={listing.title}
            category="packaged_food"
          />

          {/* Tile 2 (Primary): Label check (when verified) or Pack Snapshot (real listing/lab highlights) */}
          <div className="jv-tile border border-[#DFE4EC] bg-white flex flex-col justify-between">
            <div>
              <span className="jv-meta font-semibold text-[#E86F12]">
                {tile2Meta}
              </span>
              <h2 className="jv-finding-title mt-2.5 mb-1.5 text-[#111827]">
                {tile2Headline}
              </h2>
              <p className="text-[12px] leading-snug text-[#526071] line-clamp-3">
                {tile2Body}
              </p>
            </div>
            {onOpenSpecs && (
              <button
                type="button"
                onClick={onOpenSpecs}
                className="mt-2 self-start py-0.5 text-[12px] font-semibold text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12]"
              >
                {tile2Action}
              </button>
            )}
          </div>

          {/* Tile 3: Claims Checked or Real Lab/Nutrition/Pack Highlight (Parakh Navy #0D2B4E) */}
          <div
            onClick={tile3Click}
            className="jv-tile bg-[#0D2B4E] flex flex-col justify-between cursor-pointer transition-colors hover:bg-[#133863]"
          >
            <div>
              <span className="jv-meta text-[#B4CBE3]">{tile3Meta}</span>
              <strong className="jv-hero-figure mt-2 block text-white">
                {tile3Hero}
              </strong>
              <p className="mt-1.5 text-[12px] leading-snug text-[#CBDCEB] line-clamp-2">
                {tile3Subline}
              </p>
            </div>
            {tile3Click && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  tile3Click();
                }}
                className="mt-2 self-start py-0.5 text-[12px] font-semibold text-[#FDBA74] underline underline-offset-3 hover:text-white"
              >
                {tile3Action}
              </button>
            )}
          </div>

          {/* Tile 4: Lab Result (Midnight Ink #131A24 — replaces 3-year estimate on food pages) */}
          <div
            onClick={onOpenLabReport}
            className="jv-tile bg-[#131A24] flex flex-col justify-between cursor-pointer transition-colors hover:bg-[#1C2634]"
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
                <span className="jv-meta text-[#A9B6C7]">
                  {curatedDemo ? 'Lab result' : 'Lab report'}
                </span>
              </div>
              <strong
                className={`jv-hero-figure mt-2 block ${
                  lab?.verdict === 'fail'
                    ? 'text-[#FCA5A5]'
                    : lab?.verdict === 'pass'
                      ? 'text-[#86EFAC]'
                      : 'text-white'
                }`}
              >
                {lab
                  ? lab.verdict !== 'unknown'
                    ? `Report ${lab.verdict.toUpperCase()}`
                    : 'Report found'
                  : 'None found'}
              </strong>
              <p className="mt-1.5 text-[12px] leading-snug text-[#CBDCEB]">
                {curatedDemo
                  ? curatedDemo.labHeadline
                  : lab
                    ? lab.batch_match_status === 'matched'
                      ? `Batch ${lab.tested_batch ?? ''} matched`
                      : 'Historical context · Batch unknown'
                    : 'No linked Trustified report'}
              </p>
              {curatedDemo && (
                <p className="mt-0.5 text-[10.5px] text-[#94A3B8]">
                  {curatedDemo.labLabel}
                </p>
              )}
            </div>
            {onOpenLabReport && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenLabReport();
                }}
                className="mt-2 self-start py-0.5 text-[12px] font-semibold text-[#F59B4C] underline underline-offset-3 hover:text-white"
              >
                {lab ? 'View lab report' : 'Lab report tab'}
              </button>
            )}
          </div>
        </div>

        {curatedDemo && !food ? (
          <div id="parakh-evidence-section" className="jv-box space-y-2 text-[12px] scroll-mt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="jv-meta font-semibold text-[#0D2B4E]">
                Pack &amp; nutrition profile
              </span>
              <Badge variant="secondary">Packaged food</Badge>
            </div>
            <dl className="divide-y divide-[#E6EBF2] rounded-[8px] border border-[#DFE4EC] bg-[#F6F7F9] px-3 py-1">
              {[
                ['Brand', listing.brand ?? curatedDemo.brand],
                ['Pack size', curatedDemo.packSize],
                ['Highlights', curatedDemo.packHighlights],
              ].map(([label, val]) => (
                <div
                  key={label}
                  className="flex items-baseline justify-between gap-3 py-1.5"
                >
                  <dt className="text-[#526071] shrink-0">{label}</dt>
                  <dd className="text-right break-words font-medium text-[#111827]">
                    {val}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : (
          sp && (
            <div id="parakh-evidence-section" className="scroll-mt-2">
              <SpecPolicePanel
                specResult={sp}
                onOpenLabReport={onOpenLabReport}
                embedded={true}
              />
            </div>
          )
        )}

        {specEntries.length > 0 && (
          <details className="jv-box group">
            <summary className="flex items-center justify-between list-none text-[13px] font-semibold text-[#0D2B4E]">
              <span>Pack details ({specEntries.length})</span>
              <span className="jv-meta text-[#E86F12]">Toggle</span>
            </summary>
            <dl className="mt-3 divide-y divide-[#E6EBF2] text-[12px]">
              {specEntries.map(([key, value]) => (
                <div
                  key={key}
                  className="flex items-baseline justify-between gap-3 py-2"
                >
                  <dt className="text-[#526071] shrink-0">{key}</dt>
                  <dd className="text-[#111827] font-medium text-right break-words">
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

  // Electronics / Appliances Overview — Parakh360 Navy & Saffron Bento Grid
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
        <ProductImageTile
          imageUrl={listing.image_url}
          title={listing.title}
          category={category}
        />

        {/* Tile 2: Material Finding */}
        <div className="jv-tile border border-[#DFE4EC] bg-white flex flex-col justify-between">
          <div>
            <span className="jv-meta font-semibold text-[#E86F12]">
              {finding.meta}
            </span>
            <h2 className="jv-finding-title mt-2.5 mb-1.5 text-[#111827] break-words">
              {finding.headline}
            </h2>
            <p className="text-[12px] leading-snug text-[#526071] line-clamp-3">
              {finding.detail}
            </p>
          </div>
          {onOpenSpecs && (
            <button
              type="button"
              onClick={onOpenSpecs}
              className="mt-2 self-start py-0.5 text-[12px] font-semibold text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12]"
            >
              {finding.actionLabel}
            </button>
          )}
        </div>

        {/* Tile 3: Specs Checked (Parakh Navy #0D2B4E) */}
        <div
          onClick={onOpenSpecs}
          className="jv-tile bg-[#0D2B4E] flex flex-col justify-between cursor-pointer transition-colors hover:bg-[#133863]"
        >
          <div>
            <span className="jv-meta text-[#B4CBE3]">Specs checked</span>
            <strong className="jv-hero-figure mt-2 block text-white">
              {specHero}
            </strong>
            <p className="mt-1.5 text-[12px] leading-snug text-[#CBDCEB]">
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
              className="mt-2 self-start py-0.5 text-[12px] font-semibold text-[#FDBA74] underline underline-offset-3 hover:text-white"
            >
              Review specs
            </button>
          )}
        </div>

        {/* Tile 4: 3-Year Ownership Estimate (Midnight Ink #131A24) */}
        <div
          onClick={onOpenCosts}
          className="jv-tile bg-[#131A24] flex flex-col justify-between cursor-pointer transition-colors hover:bg-[#1C2634]"
        >
          <div>
            <span className="jv-meta text-[#A9B6C7]">
              {effectiveCost
                ? effectiveCost.upfront_price_inr !== null
                  ? adjustedCostView?.isAdjusted
                    ? '3-yr personal est.'
                    : '3-year estimate'
                  : '3-yr running est.'
                : '3-year estimate'}
            </span>
            <strong className="jv-hero-figure mt-2 block tabular-nums text-white">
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
                    className="rounded-[3px] bg-white"
                    style={{ flex: barSegments.upfrontInr }}
                  />
                )}
                {barSegments.adapterInr > 0 && (
                  <i
                    className="rounded-[3px] bg-[#E86F12]"
                    style={{ flex: barSegments.adapterInr }}
                  />
                )}
                {barSegments.otherInr > 0 && (
                  <i
                    className="rounded-[3px] bg-[#557396]"
                    style={{ flex: barSegments.otherInr }}
                  />
                )}
              </div>
            )}

            {adjustedCostView?.isAdjusted && (
              <p className="mt-1.5 text-[11px] text-[#F59B4C]">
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
              className="mt-2 self-start py-0.5 text-[12px] font-semibold text-[#F59B4C] underline underline-offset-3 hover:text-white"
            >
              Cost breakdown
            </button>
          )}
        </div>
      </div>

      {sp && (
        <div id="parakh-evidence-section" className="scroll-mt-2">
          <SpecPolicePanel
            specResult={sp}
            onOpenLabReport={onOpenLabReport}
            embedded={true}
          />
        </div>
      )}

      {/* Compact Secondary Highlights / Extracted Specs Disclosure */}
      {(listing.highlights.length > 0 || specEntries.length > 0) && (
        <details className="jv-box">
          <summary className="flex items-center justify-between list-none text-[13px] font-semibold text-[#0D2B4E]">
            <span>Listing highlights &amp; specs</span>
            <span className="jv-meta text-[#E86F12]">Expand</span>
          </summary>
          <div className="mt-3 space-y-3">
            {listing.highlights.length > 0 && (
              <ul className="list-disc pl-4 space-y-1 text-[12px] text-[#334155]">
                {listing.highlights.slice(0, 5).map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            )}
            {specEntries.length > 0 && (
              <dl className="divide-y divide-[#E6EBF2] text-[12px]">
                {specEntries.map(([key, value]) => (
                  <div
                    key={key}
                    className="flex items-baseline justify-between gap-3 py-1.5"
                  >
                    <dt className="text-[#526071] shrink-0">{key}</dt>
                    <dd className="text-[#111827] font-medium text-right break-words">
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
  embedded = false,
}: {
  specResult: SpecPoliceResult;
  onOpenLabReport?: () => void;
  embedded?: boolean;
}) {
  const [showAllCaveats, setShowAllCaveats] = useState(false);
  const [showAllClaims, setShowAllClaims] = useState(false);

  useEffect(() => {
    setShowAllCaveats(false);
    setShowAllClaims(false);
  }, [specResult.verified_at]);

  const meta = verdictMeta(specResult.verdict);
  const isFood = Boolean(specResult.food_check);

  const visibleCaveats = showAllCaveats
    ? specResult.hidden_limitations
    : specResult.hidden_limitations.slice(0, 1);

  const claimRank: Record<ClaimStatus, number> = {
    Contradiction: 0,
    Ambiguous: 1,
    Matched: 2,
    Unverified: 3,
  };
  const sortedClaims = [...specResult.claims].sort(
    (a, b) => claimRank[a.status] - claimRank[b.status],
  );
  const visibleClaims = showAllClaims ? sortedClaims : sortedClaims.slice(0, 3);

  return (
    <div className="space-y-2.5 text-[13px]">
      {!embedded && specResult.buyer_alert && (
        <BuyerAlertBanner alert={specResult.buyer_alert} />
      )}

      {/* Identity & Verdict Summary (Electronics/Appliances) */}
      {!isFood && (
        <div className="jv-box space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge variant={meta.variant}>{meta.label}</Badge>
            <div className="flex items-center gap-1.5">
              {specResult.manufacturer_cache_hit && (
                <Badge variant="accent">Cached specs</Badge>
              )}
              <Badge variant="secondary">{specResult.identity.category}</Badge>
            </div>
          </div>

          <ExpandableText
            text={specResult.summary}
            maxLines={3}
            className="text-[13px] leading-relaxed text-[#334155]"
          />

          <dl className="grid grid-cols-2 gap-2 border-t border-[#E6EBF2] pt-2.5 text-[12px]">
            <div className="min-w-0">
              <dt className="jv-meta">Model</dt>
              <dd className="font-semibold text-[#111827] truncate">
                {[specResult.identity.brand, specResult.identity.model]
                  .filter(Boolean)
                  .join(' ') || 'Unknown'}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="jv-meta">Region / variant</dt>
              <dd className="font-semibold text-[#111827] truncate">
                {specResult.identity.regional_variant || 'India'}
              </dd>
            </div>
          </dl>

          <div className="grid grid-cols-4 gap-1.5 border-t border-[#E6EBF2] pt-2.5 text-center text-[11px]">
            <div className="rounded-[7px] border border-[#B7E1CD] bg-[#E7F5EE] py-1.5 text-[#0F6B43]">
              <div className="font-bold text-[14px] tabular-nums">
                {specResult.counts.matched}
              </div>
              Matched
            </div>
            <div className="rounded-[7px] border border-[#FCA5A5] bg-[#FEF2F2] py-1.5 text-[#B91C1C]">
              <div className="font-bold text-[14px] tabular-nums">
                {specResult.counts.contradiction}
              </div>
              Conflict
            </div>
            <div className="rounded-[7px] border border-[#F7C99B] bg-[#FFF4E8] py-1.5 text-[#B45309]">
              <div className="font-bold text-[14px] tabular-nums">
                {specResult.counts.ambiguous}
              </div>
              Ambiguous
            </div>
            <div className="rounded-[7px] border border-[#DFE4EC] bg-[#F6F7F9] py-1.5 text-[#526071]">
              <div className="font-bold text-[14px] tabular-nums text-[#111827]">
                {specResult.counts.unverified}
              </div>
              Unverified
            </div>
          </div>
        </div>
      )}

      {/* Variant Warning */}
      {specResult.identity.variant_warning && (
        <div className="rounded-[11px] border border-[#F7C99B] bg-[#FFF7ED] p-3.5 text-[12px] text-[#9A3412] flex items-start gap-2.5">
          <AlertTriangle
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-[#D97706] mt-0.5"
          />
          <div className="space-y-1 min-w-0">
            <p className="font-semibold text-[#9A3412]">Variant match warning</p>
            <ExpandableText
              text={specResult.identity.variant_warning}
              maxLines={2}
              className="leading-snug text-[#334155]"
            />
          </div>
        </div>
      )}

      {/* Hidden Limitations (Manufacturer Evidence) */}
      {specResult.hidden_limitations.length > 0 && (
        <div className="jv-box space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <HelpCircle
                aria-hidden="true"
                className="h-3.5 w-3.5 text-[#0D2B4E]"
              />
              <span className="jv-meta font-semibold text-[#0D2B4E]">
                Manufacturer evidence · Caveats ({specResult.hidden_limitations.length})
              </span>
            </div>
          </div>
          {visibleCaveats.map((lim, idx) => (
            <div
              key={`${lim.title}-${idx}`}
              className="rounded-[8px] border border-[#DFE4EC] bg-[#F6F7F9] p-3 space-y-1.5"
            >
              <p className="font-semibold text-[#111827] text-[13px]">
                {lim.title}
              </p>
              <ExpandableText
                text={lim.explanation}
                maxLines={2}
                className="text-[12px] leading-snug text-[#526071]"
              />
              <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                {lim.evidence_url ? (
                  <a
                    href={lim.evidence_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12]"
                  >
                    <ExternalLink aria-hidden="true" className="h-3 w-3" />
                    Read official source
                  </a>
                ) : (
                  <span className="text-[#526071]">
                    Couldn&apos;t verify link
                  </span>
                )}
                {formatShortTime(lim.retrieved_at) && (
                  <span className="jv-mono text-[10px] text-[#526071]">
                    {formatShortTime(lim.retrieved_at)}
                  </span>
                )}
              </div>
            </div>
          ))}
          {specResult.hidden_limitations.length > 1 && (
            <button
              type="button"
              onClick={() => setShowAllCaveats((v) => !v)}
              className="text-[12px] font-semibold text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12]"
            >
              {showAllCaveats
                ? 'Show fewer caveats'
                : `Show all ${specResult.hidden_limitations.length} caveats`}
            </button>
          )}
        </div>
      )}

      {/* Internal Listing Contradictions */}
      {specResult.internal_contradictions.length > 0 && (
        <div className="rounded-[11px] border border-[#FCA5A5] bg-[#FEF2F2] p-4 space-y-2.5">
          <div className="flex items-center gap-1.5">
            <ShieldAlert
              aria-hidden="true"
              className="h-4 w-4 text-[#DC2626]"
            />
            <span className="jv-meta font-semibold text-[#B91C1C]">
              Internal listing conflicts · Self-contradictions
            </span>
          </div>
          {specResult.internal_contradictions.map((item, idx) => (
            <div
              key={`${item.attribute}-${idx}`}
              className="rounded-[8px] border border-[#FECACA] bg-white p-3 space-y-1 text-[12px]"
            >
              <p className="font-semibold text-[#B91C1C]">{item.attribute}</p>
              <p className="text-[#111827]">• {item.claim_a}</p>
              <p className="text-[#111827]">• {item.claim_b}</p>
              <p className="text-[#526071] pt-0.5">{item.explanation}</p>
            </div>
          ))}
        </div>
      )}

      {/* Packaged Food Pack & Label Profile */}
      {specResult.food_check && (() => {
        const fc = specResult.food_check;
        const hasVerifiedLabel = fc.verdict !== 'Unable to verify';
        const profileRows = (
          [
            ['Brand', fc.brand],
            ['Flavour', fc.flavour],
            [
              'Pack size',
              fc.pack_size_match === 'mismatch' && fc.official_pack_size
                ? `${fc.pack_size ?? 'Listed'} (Official: ${fc.official_pack_size})`
                : fc.pack_size,
            ],
            [
              'Unit value',
              fc.price_per_100_unit_label ?? null,
            ],
            [
              'Protein value',
              fc.price_per_gram_protein_inr != null
                ? `₹${fc.price_per_gram_protein_inr.toFixed(2)} / g protein`
                : null,
            ],
            [
              'Claims on pack',
              fc.nutrition_claims.length > 0
                ? fc.nutrition_claims.slice(0, 4).join(', ')
                : null,
            ],
            [
              'Allergens',
              fc.allergen_claims.length > 0
                ? fc.allergen_claims.join(', ')
                : null,
            ],
            ['Barcode', fc.barcode],
            ['Batch no.', fc.batch_number],
            [
              'Nutrition source',
              fc.nutrition_source === 'product_api'
                ? 'Listing API'
                : fc.nutrition_source === 'listing_nutrition_section'
                  ? 'Listing nutrition section'
                  : null,
            ],
          ] as Array<[string, string | null | undefined]>
        ).filter((entry): entry is [string, string] => Boolean(entry[1]));

        return (
          <div className="jv-box space-y-3 text-[12px]">
            <div className="flex items-center justify-between gap-2">
              <span className="jv-meta font-semibold text-[#0D2B4E]">
                {hasVerifiedLabel
                  ? 'Manufacturer label check'
                  : 'Pack & nutrition profile'}
              </span>
              {hasVerifiedLabel ? (
                <Badge variant={foodVerdictBadgeVariant(fc.verdict)}>
                  {fc.verdict}
                </Badge>
              ) : (
                <Badge variant="secondary">
                  {specResult.lab_evidence ? 'Listing + Lab' : 'Listing data'}
                </Badge>
              )}
            </div>

            {hasVerifiedLabel && (
              <ExpandableText
                text={fc.summary}
                maxLines={3}
                className="text-[13px] leading-snug text-[#111827]"
              />
            )}

            {profileRows.length > 0 && (
              <dl className="divide-y divide-[#E6EBF2] rounded-[8px] border border-[#DFE4EC] bg-[#F6F7F9] px-3 py-1">
                {profileRows.map(([label, val]) => (
                  <div
                    key={label}
                    className="flex items-baseline justify-between gap-3 py-1.5"
                  >
                    <dt className="text-[#526071] shrink-0">{label}</dt>
                    <dd
                      className={`text-right break-words font-medium ${
                        label === 'Pack size' && fc.pack_size_match === 'mismatch'
                          ? 'font-semibold text-[#B91C1C]'
                          : 'text-[#111827]'
                      }`}
                    >
                      {val}
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            {fc.comparisons.length > 0 && (
              <div className="space-y-2">
                <div className="jv-meta">
                  {hasVerifiedLabel
                    ? 'Nutrition comparison (normalized)'
                    : 'Listed nutrition facts'}
                </div>
                {fc.comparisons.map((row, idx) => (
                  <div
                    key={`${row.nutrient}-${idx}`}
                    className="rounded-[8px] border border-[#DFE4EC] bg-[#F6F7F9] p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#111827] text-[13px]">
                        {row.nutrient}
                      </span>
                      {hasVerifiedLabel && (
                        <Badge variant={foodVerdictBadgeVariant(row.status)}>
                          {row.status}
                        </Badge>
                      )}
                    </div>
                    <div className="grid grid-cols-[72px_1fr] gap-x-2 gap-y-0.5 text-[12px]">
                      <span className="text-[#526071]">Listing:</span>
                      <span className="text-[#111827] font-medium">
                        {row.listing_value ?? 'Not listed'}
                      </span>
                      {row.official_value && (
                        <>
                          <span className="text-[#526071]">Official:</span>
                          <span className="text-[#111827] font-medium">
                            {row.official_value}
                          </span>
                        </>
                      )}
                    </div>
                    {hasVerifiedLabel && (
                      <p className="text-[11px] text-[#526071]">
                        {row.explanation}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {!hasVerifiedLabel && (
              <p className="text-[11px] text-[#526071]">
                Showing extracted listing details
                {specResult.lab_evidence
                  ? ` alongside linked ${specResult.lab_evidence.source_name} lab test results`
                  : ''}
                . Official brand label page was not directly accessible.
              </p>
            )}

            {fc.official_label_url && (
              <div className="border-t border-[#E6EBF2] pt-2">
                <a
                  href={fc.official_label_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12]"
                >
                  <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />
                  Open official manufacturer label
                </a>
              </div>
            )}
          </div>
        );
      })()}

      {/* Specification Claims (Electronics / Appliances) */}
      {!specResult.food_check && (
        <div className="jv-box space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="jv-meta">
              Specification checks ({specResult.claims.length})
            </h2>
          </div>

          {specResult.claims.length === 0 ? (
            <p className="text-[12px] text-[#526071]">
              No structured marketplace specifications were extracted from this
              listing.
            </p>
          ) : (
            <>
              <div className="divide-y divide-[#E6EBF2]">
                {visibleClaims.map((claim, idx) => (
                  <div
                    key={`${claim.attribute}-${idx}`}
                    className="py-2.5 first:pt-1 last:pb-0 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#111827] text-[13px]">
                        {claim.attribute}
                      </span>
                      <Badge variant={claimBadgeVariant(claim.status)}>
                        {claim.status}
                      </Badge>
                    </div>

                    <div className="grid grid-cols-[68px_1fr] gap-x-2 gap-y-0.5 text-[12px]">
                      <span className="text-[#526071]">Listing:</span>
                      <span className="text-[#111827] font-medium break-words">
                        {claim.marketplace_value}
                      </span>
                      <span className="text-[#526071]">Official:</span>
                      <span className="text-[#111827] font-medium break-words">
                        {claim.official_value ?? "Couldn't verify"}
                      </span>
                    </div>

                    <ExpandableText
                      text={claim.explanation}
                      maxLines={2}
                      className="text-[12px] leading-snug text-[#526071]"
                    />

                    {claim.evidence_snippet && (
                      <blockquote className="rounded-[6px] border-l-2 border-[#0D2B4E] bg-[#F6F7F9] px-2.5 py-1.5 text-[11px] text-[#334155] italic line-clamp-2 break-words">
                        “{claim.evidence_snippet}”
                      </blockquote>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                      {claim.evidence_url ? (
                        <a
                          href={claim.evidence_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12] truncate"
                        >
                          <ExternalLink
                            aria-hidden="true"
                            className="h-3 w-3 shrink-0"
                          />
                          Official evidence
                        </a>
                      ) : (
                        <span className="text-[#526071]">
                          No official source link
                        </span>
                      )}
                      {formatShortTime(claim.retrieved_at) && (
                        <span className="jv-mono text-[10px] text-[#526071] shrink-0">
                          {formatShortTime(claim.retrieved_at)}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              {sortedClaims.length > 3 && (
                <button
                  type="button"
                  onClick={() => setShowAllClaims((v) => !v)}
                  className="pt-1 text-[12px] font-semibold text-[#0D2B4E] underline underline-offset-3 hover:text-[#E86F12]"
                >
                  {showAllClaims
                    ? 'Show fewer spec checks'
                    : `Show all ${sortedClaims.length} spec checks`}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Lab Evidence Summary */}
      {!embedded && specResult.lab_evidence && (
        <div className="rounded-[11px] border border-[#0D2B4E] bg-[#0D2B4E] p-4 space-y-2.5 text-[12px] text-white">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-white flex items-center gap-1.5">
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
            <dt className="text-[#B4CBE3]">Report date:</dt>
            <dd className="text-white font-medium">
              {specResult.lab_evidence.report_date ?? 'Unavailable'}
            </dd>
            <dt className="text-[#B4CBE3]">Tested batch:</dt>
            <dd className="jv-mono text-white font-semibold">
              {specResult.lab_evidence.tested_batch ?? 'Unavailable'}
            </dd>
            {specResult.lab_evidence.lab_name && (
              <>
                <dt className="text-[#B4CBE3]">Laboratory:</dt>
                <dd className="text-white">
                  {specResult.lab_evidence.lab_name}
                  {specResult.lab_evidence.verdict !== 'unknown'
                    ? ` · Report ${specResult.lab_evidence.verdict.toUpperCase()}`
                    : ''}
                </dd>
              </>
            )}
          </dl>

          <p className="text-[12px] leading-snug text-[#CBDCEB]">
            {specResult.lab_evidence.context_note}
          </p>

          <div className="flex items-center justify-between gap-2 border-t border-white/15 pt-2">
            <a
              href={specResult.lab_evidence.source_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#FDBA74] underline underline-offset-3 hover:text-white"
            >
              <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />
              View {specResult.lab_evidence.source_name} report
            </a>
            {onOpenLabReport && (
              <button
                type="button"
                onClick={onOpenLabReport}
                className="text-[12px] font-semibold text-[#FDBA74] underline underline-offset-3 hover:text-white"
              >
                Full Lab Report
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function LabReportPanel({
  labEvidence,
  hasInvestigation,
  curatedDemo,
}: {
  labEvidence: LabEvidence | null;
  hasInvestigation: boolean;
  curatedDemo?: CuratedDemoListing | null;
}) {
  const activeEvidence = curatedDemo ? curatedDemo.labEvidence : labEvidence;

  if (!curatedDemo && !hasInvestigation) {
    return (
      <EmptyPanel
        title="Independent lab reports"
        message="Check this product to look up any available independent Trustified lab report."
      />
    );
  }

  if (!activeEvidence) {
    return (
      <EmptyPanel
        title="No independent lab report found"
        message="No verified Trustified lab report is currently linked for this product. Check Overview for manufacturer nutrition verification."
      />
    );
  }

  const testSummary = activeEvidence.test_summary ?? [];
  const macroHighlights = activeEvidence.macro_highlights ?? [];
  const isFail = activeEvidence.verdict === 'fail';
  const dateLabel = curatedDemo?.listingId === 'B07DM669SB' ? 'Published' : 'Tested';

  return (
    <div className="space-y-2.5 text-[13px]">
      <div className="rounded-[11px] border border-[#0D2B4E] bg-[#0D2B4E] p-4 space-y-3 text-white">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/trustified-logo.svg"
              alt="Trustified"
              className="h-7 w-7 shrink-0 rounded-[6px]"
            />
            <div className="min-w-0">
              <h2 className="font-bold text-white leading-tight">
                {activeEvidence.source_name} Lab Report
              </h2>
              <p className="truncate text-[11px] text-[#B4CBE3]">
                {[activeEvidence.brand, activeEvidence.product_name]
                  .filter(Boolean)
                  .join(' · ') || 'Independent blind lab test'}
              </p>
            </div>
          </div>
          {activeEvidence.verdict !== 'unknown' && (
            <Badge
              variant={isFail ? 'destructive' : 'success'}
            >
              Report {activeEvidence.verdict.toUpperCase()}
            </Badge>
          )}
        </div>

        {curatedDemo && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="warning">{curatedDemo.labLabel}</Badge>
          </div>
        )}

        <div className="rounded-[8px] border border-white/15 bg-[#131A24]/60 px-3 py-2.5 space-y-1">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-white">
            <FlaskConical
              aria-hidden="true"
              className={`h-3.5 w-3.5 shrink-0 ${
                isFail ? 'text-[#FCA5A5]' : 'text-[#FDBA74]'
              }`}
            />
            <span>
              {curatedDemo
                ? curatedDemo.labHeadline
                : activeEvidence.batch_match_status === 'matched'
                  ? 'Tested batch matches listing'
                  : activeEvidence.batch_match_status === 'mismatch'
                    ? 'Historical context · Different batch'
                    : 'Historical context · Batch match unknown'}
            </span>
          </div>
          {curatedDemo ? (
            <>
              <p className="text-[12px] font-medium text-white/95">
                {curatedDemo.labMetaSummary}
              </p>
              <p className="text-[11px] leading-snug text-[#CBDCEB]">
                Presentation data only — does not verify the batch on this
                listing or affect risk scores.
              </p>
            </>
          ) : (
            <p className="text-[12px] leading-snug text-[#CBDCEB]">
              {activeEvidence.context_note}
            </p>
          )}
        </div>
      </div>

      <div className="jv-box space-y-2 text-[12px]">
        <h3 className="jv-meta">Tested sample details</h3>
        <dl className="divide-y divide-[#E6EBF2]">
          {[
            ['Laboratory', activeEvidence.lab_name ?? 'Unavailable'],
            ['Tested batch', activeEvidence.tested_batch ?? 'Unavailable'],
            [
              curatedDemo ? dateLabel : 'Report date',
              activeEvidence.report_date ?? 'Unavailable',
            ],
            ...(activeEvidence.mfg_date
              ? [['Mfg. date', activeEvidence.mfg_date]]
              : []),
            ...(activeEvidence.exp_date
              ? [['Exp. date', activeEvidence.exp_date]]
              : []),
          ].map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3 py-2">
              <dt className="text-[#526071]">{k}</dt>
              <dd
                className={`text-right text-[#111827] font-medium ${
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
          <div className="divide-y divide-[#E6EBF2]">
            {testSummary.map((cat) => (
              <div
                key={cat.name}
                className="flex items-center justify-between gap-2 py-2"
              >
                <div className="min-w-0">
                  <span className="block font-semibold text-[#111827]">
                    {cat.name}
                  </span>
                  {cat.detail && (
                    <span className="block text-[11px] text-[#526071]">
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
          <ul className="list-disc pl-4 space-y-1 text-[#111827]">
            {macroHighlights.map((line, idx) => (
              <li key={idx}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      <a
        href={activeEvidence.source_url}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center justify-center gap-1.5 rounded-[7px] bg-[#E86F12] px-4 py-2.5 text-[13px] font-semibold text-white hover:bg-[#CF5E0A] transition-colors"
      >
        <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
        Open full {activeEvidence.source_name} report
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
            <span className="jv-meta font-semibold text-[#0D2B4E]">
              {labelForType(src.source_type)}
            </span>
            {formatShortTime(src.fetched_at) && (
              <span className="jv-mono text-[10px] text-[#526071]">
                {formatShortTime(src.fetched_at)}
              </span>
            )}
          </div>
          <h2 className="text-[15px] font-semibold leading-snug text-[#111827] break-words">
            {src.title}
          </h2>
          <p className="jv-mono truncate text-[11px] text-[#526071]">
            {src.url}
          </p>
          <a
            href={src.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 pt-0.5 text-[13px] font-semibold text-[#E86F12] underline underline-offset-3 hover:text-[#CF5E0A]"
          >
            Open source
            <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />
          </a>
        </div>
      ))}
    </div>
  );
}
