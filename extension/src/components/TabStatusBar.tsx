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
            ? 'Checking label...'
            : 'Verifying...'
          : investigation?.status === 'estimating_costs'
            ? 'Estimating...'
            : 'Check product';

  return (
    <section
      aria-label="Current product"
      className="bg-[#18191A] px-4 pt-4 pb-3 space-y-2.5"
    >
      {/* Unified Product Hero: Marketplace meta + Title + Listing Price */}
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="jv-meta">{marketplaceMeta}</span>
            {investigation?.reused && (
              <Badge variant="accent" className="text-[10px]">
                Saved result
              </Badge>
            )}
          </div>
          <h1
            className="jv-product-title mt-1 text-[#F4F6F8] break-words line-clamp-2"
            title={heroTitle}
          >
            {heroTitle}
          </h1>
        </div>

        {listing && (
          <div className="shrink-0 text-right">
            {listing.price_inr !== null && listing.price_inr > 0 ? (
              <strong className="block text-[17px] font-[550] tabular-nums text-[#F4F6F8]">
                {formatListingPrice(listing.price_inr)}
              </strong>
            ) : (
              <span className="jv-meta block text-[#FDE08D]">
                Price unavailable
              </span>
            )}
          </div>
        )}
      </div>

      {/* Inline PIN input only when user clicks Edit or no page location detected */}
      {showPinEditor && (
        <div className="flex items-center gap-2 rounded-[8px] border border-[#343638] bg-[#242629] px-2.5 py-1.5">
          <MapPin aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[#9BC3DD]" />
          <label
            htmlFor="delivery-pincode"
            className="jv-meta shrink-0 text-[#BAC3CD]"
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
              className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-[#9BC3DD] hover:bg-[#29364B]"
            >
              Done
            </button>
          ) : (
            <span className="shrink-0 text-[10px] text-[#FDE08D]">6 digits</span>
          )}
        </div>
      )}

      {/* Compact Control Strip: Location pill / Secondary Details + Check/Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {needsLocation && locationReady && (
            <button
              type="button"
              onClick={() => setEditingLocation((v) => !v)}
              className="inline-flex items-center gap-1 rounded-[5px] border border-[#35393C] bg-[#242629] px-2 py-0.5 text-[11px] text-[#BAC3CD] hover:text-[#F4F6F8]"
              title="Change delivery PIN code"
            >
              <MapPin aria-hidden="true" className="h-3 w-3 text-[#9BC3DD]" />
              <span>
                {hasValidPin ? `PIN ${deliveryPincode}` : 'Page location'}
              </span>
              <span className="text-[#9BC3DD] underline underline-offset-2 ml-0.5">
                {editingLocation ? 'Hide' : 'Edit'}
              </span>
            </button>
          )}

          {parsedUrl.supported && (
            <button
              type="button"
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((open) => !open)}
              className="inline-flex items-center gap-1 text-[11px] text-[#BAC3CD] hover:text-[#F4F6F8]"
            >
              <span>Listing details</span>
              {detailsOpen ? (
                <ChevronUp aria-hidden="true" className="h-3 w-3" />
              ) : (
                <ChevronDown aria-hidden="true" className="h-3 w-3" />
              )}
            </button>
          )}

          {!parsedUrl.supported && (
            <span className="text-[11px] text-[#BAC3CD]">
              Amazon India, Flipkart, Instamart &amp; Blinkit
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isCompleted ? (
            <Button
              variant="outline"
              size="sm"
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
                disabled={!locationReady || isInProgress}
                onClick={() => void investigateCurrentProduct(false)}
              >
                {isInProgress && (
                  <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                )}
                {buttonLabel}
              </Button>
            )
          )}
        </div>
      </div>

      {/* Secondary Listing Details (raw URL & product ID tucked cleanly out of primary view) */}
      {detailsOpen && parsedUrl.supported && (
        <dl className="rounded-[8px] border border-[#343638] bg-[#242629] px-3 py-2 text-[11px] space-y-1">
          <div className="flex items-center justify-between gap-2">
            <dt className="jv-meta shrink-0">Product ID</dt>
            <dd className="jv-mono truncate text-[#F4F6F8]">
              {parsedUrl.productId}
            </dd>
          </div>
          <div className="space-y-0.5">
            <dt className="jv-meta">Listing URL</dt>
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
