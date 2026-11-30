import { Globe, Loader2, RefreshCw, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAppStore } from '@/store/useAppStore';

export function TabStatusBar() {
  const parsedUrl = useAppStore((s) => s.parsedUrl);
  const activeTabTitle = useAppStore((s) => s.activeTabTitle);
  const investigation = useAppStore((s) => s.investigation);
  const isSubmitting = useAppStore((s) => s.isSubmitting);
  const investigateCurrentProduct = useAppStore(
    (s) => s.investigateCurrentProduct,
  );

  const isInProgress =
    isSubmitting ||
    investigation?.status === 'queued' ||
    investigation?.status === 'fetching_listing' ||
    investigation?.status === 'verifying_specs' ||
    investigation?.status === 'estimating_costs';

  const isCompleted = investigation?.status === 'completed';

  const buttonLabel = isSubmitting
    ? 'Starting...'
    : investigation?.status === 'queued'
      ? 'Queued...'
      : investigation?.status === 'fetching_listing'
        ? 'Fetching...'
        : investigation?.status === 'verifying_specs'
          ? 'Verifying...'
          : investigation?.status === 'estimating_costs'
            ? 'Estimating...'
            : 'Investigate Product';

  return (
    <section className="border-b border-zinc-200 bg-white px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Globe className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <span className="truncate text-xs font-medium text-zinc-900">
            {activeTabTitle || 'Active Browser Tab'}
          </span>
        </div>

        {parsedUrl.supported ? (
          <Badge variant="success">{parsedUrl.marketplaceLabel}</Badge>
        ) : parsedUrl.marketplaceHint ? (
          <Badge variant="warning">Not a product page</Badge>
        ) : (
          <Badge variant="secondary">Unsupported</Badge>
        )}
      </div>

      <p
        className="truncate font-mono text-[11px] text-zinc-500"
        title={parsedUrl.originalUrl}
      >
        {parsedUrl.originalUrl || 'No active URL'}
      </p>

      <div className="flex items-center justify-between gap-2 pt-0.5">
        {parsedUrl.supported ? (
          <span className="text-[11px] text-zinc-600">
            ID: <code className="font-mono text-zinc-900">{parsedUrl.productId}</code>
          </span>
        ) : (
          <span className="text-[11px] text-zinc-500">
            Amazon India &amp; Flipkart product pages
          </span>
        )}

        <div className="flex items-center gap-1.5">
          {isCompleted && (
            <Button
              variant="outline"
              size="sm"
              title="Force fresh listing fetch"
              disabled={!parsedUrl.supported || isInProgress}
              onClick={() => void investigateCurrentProduct(true)}
            >
              <RefreshCw className="h-3 w-3" />
              Refresh
            </Button>
          )}
          <Button
            size="sm"
            disabled={!parsedUrl.supported || isInProgress}
            onClick={() => void investigateCurrentProduct(false)}
          >
            {isInProgress ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {buttonLabel}
              </>
            ) : (
              <>
                <Search className="h-3.5 w-3.5" />
                Investigate Product
              </>
            )}
          </Button>
        </div>
      </div>
    </section>
  );
}
