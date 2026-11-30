import { useState } from 'react';
import { Globe, Loader2, MapPin, RefreshCw, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isValidPincode } from '@/lib/urlParser';
import { useAppStore } from '@/store/useAppStore';

export function TabStatusBar() {
  const [editingLocation, setEditingLocation] = useState(false);

  const parsedUrl = useAppStore((s) => s.parsedUrl);
  const activeTabTitle = useAppStore((s) => s.activeTabTitle);
  const deliveryPincode = useAppStore((s) => s.deliveryPincode);
  const detectedLat = useAppStore((s) => s.detectedLat);
  const detectedLng = useAppStore((s) => s.detectedLng);
  const updateDeliveryPincode = useAppStore((s) => s.updateDeliveryPincode);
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
  const needsLocation = parsedUrl.supported && parsedUrl.requiresPincode;
  const hasValidPin = isValidPincode(deliveryPincode);
  const hasDetectedGeo = detectedLat !== null && detectedLng !== null;
  const locationReady = !needsLocation || hasValidPin || hasDetectedGeo;
  const showPinEditor = needsLocation && (editingLocation || !locationReady);

  const buttonLabel = isSubmitting
    ? 'Starting...'
    : investigation?.status === 'queued'
      ? 'Queued...'
      : investigation?.status === 'fetching_listing'
        ? 'Fetching...'
        : investigation?.status === 'verifying_specs'
          ? needsLocation
            ? 'Checking label...'
            : 'Verifying...'
          : investigation?.status === 'estimating_costs'
            ? 'Estimating...'
            : needsLocation
              ? 'Check Product'
              : 'Investigate Product';

  return (
    <section className="border-b border-zinc-200 bg-white px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Globe className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <span
            className="truncate text-xs font-medium text-zinc-900"
            title={activeTabTitle || parsedUrl.originalUrl}
          >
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

      {showPinEditor && (
        <div className="flex items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1">
          <MapPin className="h-3 w-3 shrink-0 text-zinc-500" />
          <label
            htmlFor="delivery-pincode"
            className="shrink-0 text-[11px] font-medium text-zinc-700"
          >
            PIN
          </label>
          <Input
            id="delivery-pincode"
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={deliveryPincode}
            onChange={(e) => void updateDeliveryPincode(e.target.value)}
            placeholder="e.g. 560001"
            className="h-6 flex-1 bg-white px-2 text-[11px] font-mono"
          />
          {locationReady ? (
            <button
              type="button"
              onClick={() => setEditingLocation(false)}
              className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium text-zinc-700 hover:bg-zinc-200 cursor-pointer"
            >
              Done
            </button>
          ) : (
            <span className="shrink-0 text-[10px] text-amber-700">
              6 digits
            </span>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-0.5">
        {parsedUrl.supported ? (
          needsLocation ? (
            locationReady ? (
              <button
                type="button"
                onClick={() => setEditingLocation((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[10px] font-medium text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                title="Change delivery PIN code"
              >
                <MapPin className="h-2.5 w-2.5 text-emerald-700" />
                <span>
                  {hasValidPin ? `PIN ${deliveryPincode}` : 'Page location'}
                </span>
                <span className="text-zinc-400">·</span>
                <span className="underline text-zinc-600">
                  {editingLocation ? 'Hide' : 'Edit'}
                </span>
              </button>
            ) : (
              <span className="text-[11px] text-zinc-500">
                Enter delivery PIN
              </span>
            )
          ) : (
            <span className="text-[11px] text-zinc-500">
              Ready on {parsedUrl.marketplaceLabel}
            </span>
          )
        ) : (
          <span className="text-[11px] text-zinc-500">
            Amazon IN, Flipkart, Instamart &amp; Blinkit
          </span>
        )}

        <div className="flex items-center gap-1.5">
          {isCompleted && (
            <Button
              variant="outline"
              size="sm"
              title="Force fresh listing fetch"
              disabled={!parsedUrl.supported || !locationReady || isInProgress}
              onClick={() => void investigateCurrentProduct(true)}
            >
              <RefreshCw className="h-3 w-3" />
              Refresh
            </Button>
          )}
          <Button
            size="sm"
            disabled={!parsedUrl.supported || !locationReady || isInProgress}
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
                {buttonLabel}
              </>
            )}
          </Button>
        </div>
      </div>
    </section>
  );
}
