import { Globe, Loader2, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAppStore } from '@/store/useAppStore';

export function TabStatusBar() {
  const parsedUrl = useAppStore((s) => s.parsedUrl);
  const activeTabTitle = useAppStore((s) => s.activeTabTitle);
  const investigationState = useAppStore((s) => s.investigationState);
  const investigateCurrentProduct = useAppStore(
    (s) => s.investigateCurrentProduct,
  );

  const isLoading = investigationState === 'loading';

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

      <p className="truncate font-mono text-[11px] text-zinc-500" title={parsedUrl.originalUrl}>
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

        <Button
          size="sm"
          disabled={!parsedUrl.supported || isLoading}
          onClick={() => void investigateCurrentProduct()}
        >
          {isLoading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Checking...
            </>
          ) : (
            <>
              <Search className="h-3.5 w-3.5" />
              Investigate Product
            </>
          )}
        </Button>
      </div>
    </section>
  );
}
