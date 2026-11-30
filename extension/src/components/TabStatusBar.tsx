import { useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, MapPin, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatListingPrice, formatMarketplaceName } from '@/lib/formatters';
import { isValidPincode } from '@/lib/urlParser';
import { useAppStore } from '@/store/useAppStore';

export function TabStatusBar() {
  const [editingLocation, setEditingLocation] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);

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
  const listing = investigation?.listing ?? null;
  const needsLocation = parsedUrl.supported && parsedUrl.requiresPincode;
  const hasValidPin = isValidPincode(deliveryPincode);
  const hasDetectedGeo = detectedLat !== null && detectedLng !== null;
  const locationReady = !needsLocation || hasValidPin || hasDetectedGeo;
  const showPinEditor = needsLocation && (editingLocation || !locationReady);

  const marketplaceMeta = listing
    ? formatMarketplaceName(listing.marketplace)
    : parsedUrl.supported
      ? formatMarketplaceName(parsedUrl.marketplace)
      : parsedUrl.marketplaceHint
        ? 'Not a product page'
        : 'Unsupported page';

  const heroTitle =
    listing?.title || activeTabTitle || 'Open a supported product page';

  const buttonLabel = isSubmitting
    ? 'Starting...'
    : investigation?.status === 'queued'
      ? 'Queued...'
      : investigation?.status === 'fetching_listing'
        ? 'Fetching...'
        : investigation?.status === 'verifying_specs'
          ? needsLocation
            ? 'Checking...'
            : 'Verifying...'
          : investigation?.status === 'estimating_costs'
            ? 'Estimating...'
            : 'Check';

  return (
    <section
      aria-label="Current product"
      className="bg-[#18191A] px-3.5 pt-2 pb-1.5 space-y-1.5"
    >
      {/* Compact Top Meta + Action Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="jv-meta text-[10px]">{marketplaceMeta}</span>
          {investigation?.reused && (
            <Badge variant="accent" className="text-[10px] py-0">
              Saved
            </Badge>
          )}
          {needsLocation && locationReady && (
            <button
              type="button"
              onClick={() => setEditingLocation((v) => !v)}
              className="inline-flex items-center gap-1 rounded-[4px] border border-[#35393C] bg-[#242629] px-1.5 py-0.5 text-[10px] text-[#BAC3CD] hover:text-[#F4F6F8]"
              title="Change delivery PIN code"
            >
              <MapPin aria-hidden="true" className="h-2.5 w-2.5 text-[#9BC3DD]" />
              <span>{hasValidPin ? deliveryPincode : 'Page loc'}</span>
              <span className="text-[#9BC3DD] underline">
                {editingLocation ? 'Hide' : 'Edit'}
              </span>
            </button>
          )}
          {parsedUrl.supported && (
            <button
              type="button"
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((open) => !open)}
              className="inline-flex items-center gap-0.5 text-[10px] text-[#BAC3CD] hover:text-[#F4F6F8]"
              title="Show listing ID and URL"
            >
              <span>Details</span>
              {detailsOpen ? (
                <ChevronUp aria-hidden="true" className="h-2.5 w-2.5" />
              ) : (
                <ChevronDown aria-hidden="true" className="h-2.5 w-2.5" />
              )}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isCompleted ? (
            <Button
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[11px]"
              title="Force fresh listing fetch"
              disabled={!parsedUrl.supported || !locationReady || isInProgress}
              onClick={() => void investigateCurrentProduct(true)}
            >
              <RefreshCw aria-hidden="true" className="h-3 w-3" />
              Refresh
            </Button>
          ) : (
            parsedUrl.supported && (
              <Button
                size="sm"
                className="h-6 px-2.5 text-[11px]"
                disabled={!locationReady || isInProgress}
                onClick={() => void investigateCurrentProduct(false)}
              >
                {isInProgress && (
                  <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
                )}
                {buttonLabel}
              </Button>
            )
          )}
        </div>
      </div>

      {/* Compact Product Title + Listing Price Row */}
      <div className="flex items-baseline justify-between gap-2.5">
        <h1
          className="text-[17px] leading-[1.2] font-semibold tracking-[-0.03em] text-[#F4F6F8] break-words line-clamp-1 min-w-0 flex-1"
          title={heroTitle}
        >
          {heroTitle}
        </h1>

        {listing && (
          <div className="shrink-0 text-right">
            {listing.price_inr !== null && listing.price_inr > 0 ? (
              <strong className="text-[15px] font-semibold tabular-nums text-[#9BC3DD]">
                {formatListingPrice(listing.price_inr)}
              </strong>
            ) : (
              <span className="jv-meta text-[10px] text-[#FDE08D]">
                No price
              </span>
            )}
          </div>
        )}
      </div>

      {/* Inline PIN input only when user clicks Edit or no page location detected */}
      {showPinEditor && (
        <div className="flex items-center gap-2 rounded-[7px] border border-[#343638] bg-[#242629] px-2 py-1">
          <MapPin aria-hidden="true" className="h-3 w-3 shrink-0 text-[#9BC3DD]" />
          <label
            htmlFor="delivery-pincode"
            className="jv-meta text-[10px] shrink-0 text-[#BAC3CD]"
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
            className="h-6 flex-1 px-2 text-[11px] jv-mono"
          />
          {locationReady ? (
            <button
              type="button"
              onClick={() => setEditingLocation(false)}
              className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium text-[#9BC3DD] hover:bg-[#29364B]"
            >
              Done
            </button>
          ) : (
            <span className="shrink-0 text-[10px] text-[#FDE08D]">6 digits</span>
          )}
        </div>
      )}

      {/* Secondary Listing Details (collapsed by default) */}
      {detailsOpen && parsedUrl.supported && (
        <dl className="rounded-[7px] border border-[#343638] bg-[#242629] px-2.5 py-1.5 text-[11px] space-y-1">
          <div className="flex items-center justify-between gap-2">
            <dt className="jv-meta text-[10px] shrink-0">Product ID</dt>
            <dd className="jv-mono truncate text-[#F4F6F8]">
              {parsedUrl.productId}
            </dd>
          </div>
          <div className="space-y-0.5">
            <dt className="jv-meta text-[10px]">Listing URL</dt>
            <dd
              className="jv-mono truncate text-[10px] text-[#BAC3CD]"
              title={parsedUrl.originalUrl}
            >
              {parsedUrl.originalUrl}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}
