import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Info,
  Loader2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type {
  InvestigationResponse,
  InvestigationSource,
} from '@/lib/apiClient';

function formatInr(amount: number | null): string {
  if (amount === null || Number.isNaN(amount)) return 'Price unavailable';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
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
    status === 'fetching_listing'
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
}: {
  investigation: InvestigationResponse;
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

  const specEntries = Object.entries(listing.specs).slice(0, 10);

  return (
    <div className="space-y-2.5 text-xs">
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

export function SourcesPanel({ sources }: { sources: InvestigationSource[] }) {
  if (sources.length === 0) {
    return (
      <EmptyPanel
        title="Verification Sources"
        message="No marketplace or manufacturer sources recorded for this tab yet. Run an investigation first."
      />
    );
  }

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
            <Badge variant="secondary">
              {src.source_type === 'marketplace_listing'
                ? 'Marketplace Listing'
                : src.source_type}
            </Badge>
            <span>{new Date(src.fetched_at).toLocaleTimeString()}</span>
          </div>
        </a>
      ))}
    </div>
  );
}
