import { AlertCircle, CheckCircle2, Info, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ProductValidateResponse } from '@/lib/apiClient';

export function LoadingPanel({ message }: { message: string }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700">
      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-zinc-700" />
      <span>{message}</span>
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

export function ValidatedHandoffPanel({
  result,
}: {
  result: ProductValidateResponse;
}) {
  return (
    <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950 space-y-2">
      <div className="flex items-start gap-2">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 mt-0.5" />
        <div className="space-y-1 min-w-0">
          <p className="font-medium">Backend handoff verified</p>
          <p className="text-emerald-900">{result.message}</p>
        </div>
      </div>

      <dl className="grid grid-cols-[88px_1fr] gap-y-1 border-t border-emerald-200 pt-2 text-[11px]">
        <dt className="text-emerald-800">Marketplace</dt>
        <dd className="font-mono text-emerald-950">{result.marketplace}</dd>
        <dt className="text-emerald-800">Product ID</dt>
        <dd className="font-mono text-emerald-950">{result.product_id}</dd>
        <dt className="text-emerald-800">Canonical URL</dt>
        <dd className="truncate font-mono text-emerald-950" title={result.canonical_url}>
          {result.canonical_url}
        </dd>
      </dl>
    </div>
  );
}
