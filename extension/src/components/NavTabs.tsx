import { Suspense, lazy, useEffect } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { ComparePanel } from '@/components/ComparePanel';
import {
  CommunityNotesPanel,
  CuratedDemoOverviewPanel,
  EmptyPanel,
  ErrorPanel,
  InvestigationProgressPanel,
  LabReportPanel,
  ListingOverviewPanel,
  SourcesPanel,
} from '@/components/StatePanels';

const CostsPanel = lazy(() =>
  import('@/components/CostsPanel').then((mod) => ({ default: mod.CostsPanel })),
);
import type { InvestigationSource } from '@/lib/apiClient';
import { computeAdjustedCostResult } from '@/lib/costAdjustment';
import { getCuratedDemoListing } from '@/lib/demoListings';
import { formatInrCurrency } from '@/lib/formatters';
import { isValidPincode } from '@/lib/urlParser';
import { useAppStore, type NavSection } from '@/store/useAppStore';

export function NavTabs() {
  const activeSection = useAppStore((s) => s.activeSection);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const parsedUrl = useAppStore((s) => s.parsedUrl);
  const deliveryPincode = useAppStore((s) => s.deliveryPincode);
  const detectedLat = useAppStore((s) => s.detectedLat);
  const detectedLng = useAppStore((s) => s.detectedLng);
  const backendState = useAppStore((s) => s.backendState);
  const backendError = useAppStore((s) => s.backendError);
  const checkBackendStatus = useAppStore((s) => s.checkBackendStatus);
  const investigation = useAppStore((s) => s.investigation);
  const isSubmitting = useAppStore((s) => s.isSubmitting);
  const isRecalculatingCosts = useAppStore((s) => s.isRecalculatingCosts);
  const investigationError = useAppStore((s) => s.investigationError);
  const ownedAdapterByInvestigationId = useAppStore(
    (s) => s.ownedAdapterByInvestigationId,
  );
  const setOwnedAdapter = useAppStore((s) => s.setOwnedAdapter);
  const investigateCurrentProduct = useAppStore(
    (s) => s.investigateCurrentProduct,
  );
  const retryCurrentInvestigation = useAppStore(
    (s) => s.retryCurrentInvestigation,
  );
  const selectUsagePreset = useAppStore((s) => s.selectUsagePreset);

  const isInProgress =
    isSubmitting ||
    investigation?.status === 'queued' ||
    investigation?.status === 'fetching_listing' ||
    investigation?.status === 'verifying_specs' ||
    investigation?.status === 'estimating_costs';

  const curatedDemo = getCuratedDemoListing(
    parsedUrl,
    investigation?.listing_id,
  );

  const isFoodMode =
    Boolean(curatedDemo) ||
    (parsedUrl.supported &&
      (parsedUrl.marketplace === 'instamart' ||
        parsedUrl.marketplace === 'blinkit')) ||
    investigation?.spec_result?.identity?.category === 'packaged_food' ||
    Boolean(investigation?.spec_result?.food_check);

  const hideCompare = Boolean(curatedDemo);
  const hasLabReport =
    Boolean(curatedDemo) || Boolean(investigation?.spec_result?.lab_evidence);
  const labDotFail = curatedDemo?.labEvidence.verdict === 'fail';
  const hasCommunityNotes =
    Boolean(curatedDemo) || Boolean(investigation?.spec_result?.community_notes);

  useEffect(() => {
    if (
      curatedDemo &&
      (activeSection === 'costs' || activeSection === 'compare')
    ) {
      setActiveSection('lab');
    }
  }, [curatedDemo, activeSection, setActiveSection]);

  const effectiveTabValue: NavSection =
    curatedDemo && (activeSection === 'costs' || activeSection === 'compare')
      ? 'lab'
      : activeSection === 'specs'
        ? 'overview'
        : activeSection;

  const excludeAdapter = Boolean(
    !curatedDemo &&
      investigation?.id &&
      ownedAdapterByInvestigationId[investigation.id],
  );
  const adjustedCostView = curatedDemo
    ? null
    : computeAdjustedCostResult(
        investigation?.cost_result ?? null,
        excludeAdapter,
      );

  const needsLocation = parsedUrl.supported && parsedUrl.requiresPincode;
  const locationReady =
    !needsLocation ||
    isValidPincode(deliveryPincode) ||
    (detectedLat !== null && detectedLng !== null);

  const personalEstimateNote =
    adjustedCostView?.isAdjusted && investigation?.listing
      ? {
          investigationId: investigation.id,
          productTitle: investigation.listing.title,
          excludedAmountLabel: formatInrCurrency(
            adjustedCostView.excluded3YrInr,
          ),
        }
      : null;

  const footerMeta = curatedDemo
    ? investigation?.reused
      ? 'Saved report · Curated lab data'
      : 'Curated lab report ready'
    : adjustedCostView?.isAdjusted
      ? 'Personal estimate'
      : investigation?.status === 'completed'
        ? investigation.reused
          ? 'Saved report'
          : 'Live report'
        : isInProgress
          ? 'Checking listing'
          : backendState === 'offline'
            ? 'Backend offline'
            : parsedUrl.supported
              ? 'Ready to check'
              : 'Open a product page';

  const showFooterCheck =
    !curatedDemo &&
    activeSection !== 'compare' &&
    parsedUrl.supported &&
    !investigation &&
    !isInProgress;

  const mergedSources: InvestigationSource[] = (() => {
    const base = investigation?.sources ?? [];
    if (!curatedDemo) return base;
    const curatedSources: InvestigationSource[] = [
      {
        title: `${curatedDemo.labLabel} — Trustified (${curatedDemo.labEvidence.tested_batch ?? ''})`,
        url: curatedDemo.labEvidence.source_url,
        source_type: 'other',
        marketplace: null,
        fetched_at: curatedDemo.communityNotes.retrieved_at,
      },
      ...curatedDemo.communityNotes.sources.map((src) => ({
        title: `${curatedDemo.communityLabel} — ${src.title}`,
        url: src.url,
        source_type: 'other' as const,
        marketplace: null,
        fetched_at: curatedDemo.communityNotes.retrieved_at,
      })),
    ];
    const seen = new Set(curatedSources.map((s) => s.url));
    return [...curatedSources, ...base.filter((s) => !seen.has(s.url))];
  })();

  const scrollToEvidence = () => {
    const target = document.getElementById('parakh-evidence-section');
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <Tabs
      value={effectiveTabValue}
      onValueChange={(value) => setActiveSection(value as NavSection)}
      className="flex flex-1 flex-col min-h-0"
    >
      <TabsList aria-label="Report sections">
        <TabsTrigger value="overview">Overview</TabsTrigger>
        {isFoodMode ? (
          <TabsTrigger value="lab" className="gap-1">
            Lab
            {hasLabReport && (
              <span
                aria-hidden="true"
                className={`inline-block h-1.5 w-1.5 rounded-full ${
                  labDotFail ? 'bg-[#DC2626]' : 'bg-[#0F6B43]'
                }`}
              />
            )}
          </TabsTrigger>
        ) : (
          <TabsTrigger value="costs">Costs</TabsTrigger>
        )}
        <TabsTrigger value="community" className="gap-1">
          Community
          {hasCommunityNotes && (
            <span
              aria-hidden="true"
              className="inline-block h-1.5 w-1.5 rounded-full bg-[#E86F12]"
            />
          )}
        </TabsTrigger>
        {!hideCompare && <TabsTrigger value="compare">Compare</TabsTrigger>}
        <TabsTrigger value="sources">Sources</TabsTrigger>
      </TabsList>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        <TabsContent value="overview" className="space-y-2.5">
          {backendState === 'offline' && backendError && !curatedDemo && (
            <ErrorPanel
              title="Local backend unreachable"
              message={backendError}
              onRetry={() => void checkBackendStatus()}
            />
          )}

          {!parsedUrl.supported ? (
            <EmptyPanel
              title={
                parsedUrl.reason === 'not_product_page'
                  ? 'Product detail page required'
                  : 'Unsupported page'
              }
              message={parsedUrl.message}
            />
          ) : (
            <>
              {isInProgress && (
                <InvestigationProgressPanel
                  investigation={investigation}
                  isFoodMode={isFoodMode}
                />
              )}

              {(investigationError || investigation?.status === 'failed') && (
                <ErrorPanel
                  title="Investigation failed"
                  message={
                    investigationError ||
                    investigation?.error_message ||
                    'Unable to complete product investigation.'
                  }
                  onRetry={() => void retryCurrentInvestigation()}
                />
              )}

              {investigation?.listing ? (
                <ListingOverviewPanel
                  investigation={investigation}
                  adjustedCostView={adjustedCostView}
                  curatedDemo={curatedDemo}
                  onOpenSpecs={scrollToEvidence}
                  onOpenCosts={() =>
                    setActiveSection(curatedDemo ? 'lab' : 'costs')
                  }
                  onOpenLabReport={() => setActiveSection('lab')}
                  onOpenCommunity={() => setActiveSection('community')}
                />
              ) : curatedDemo ? (
                <CuratedDemoOverviewPanel
                  demo={curatedDemo}
                  onOpenLabReport={() => setActiveSection('lab')}
                  onOpenCommunity={() => setActiveSection('community')}
                />
              ) : (
                !isInProgress &&
                !investigationError &&
                investigation?.status !== 'failed' && (
                  <EmptyPanel
                    title="Product detected"
                    message={
                      isFoodMode
                        ? `Ready to verify this ${parsedUrl.marketplaceLabel} listing against the manufacturer label and any available Trustified lab report.`
                        : `Ready to verify this ${parsedUrl.marketplaceLabel} listing against official manufacturer sources and estimate ownership costs.`
                    }
                  />
                )
              )}
            </>
          )}
        </TabsContent>

        {isFoodMode ? (
          <TabsContent value="lab" className="space-y-2.5">
            {curatedDemo ? (
              <LabReportPanel
                labEvidence={curatedDemo.labEvidence}
                hasInvestigation={true}
                curatedDemo={curatedDemo}
              />
            ) : isInProgress ? (
              <InvestigationProgressPanel
                investigation={investigation}
                isFoodMode={true}
              />
            ) : (
              <LabReportPanel
                labEvidence={investigation?.spec_result?.lab_evidence ?? null}
                hasInvestigation={Boolean(investigation?.spec_result)}
              />
            )}
          </TabsContent>
        ) : (
          <TabsContent value="costs" className="space-y-2.5">
            {isInProgress ? (
              <InvestigationProgressPanel investigation={investigation} />
            ) : adjustedCostView && investigation ? (
              <Suspense
                fallback={
                  <div className="jv-box text-[12px] text-[#526071]">
                    Loading cost breakdown...
                  </div>
                }
              >
                <CostsPanel
                  adjustedView={adjustedCostView}
                  isUpdating={isRecalculatingCosts}
                  onSelectPreset={(preset) => void selectUsagePreset(preset)}
                  onToggleOwnedAdapter={(owned) =>
                    setOwnedAdapter(investigation.id, owned)
                  }
                />
              </Suspense>
            ) : (
              <EmptyPanel
                title="Ownership cost estimate"
                message={
                  investigation?.status === 'completed'
                    ? 'Estimate unavailable for this product listing.'
                    : 'Check a supported product listing to calculate 1-year, 3-year, and 5-year ownership costs with usage presets.'
                }
              />
            )}
          </TabsContent>
        )}

        <TabsContent value="community" className="space-y-2.5">
          {curatedDemo ? (
            <CommunityNotesPanel
              notes={curatedDemo.communityNotes}
              hasInvestigation={true}
              curatedDemo={curatedDemo}
            />
          ) : isInProgress ? (
            <InvestigationProgressPanel
              investigation={investigation}
              isFoodMode={isFoodMode}
            />
          ) : (
            <CommunityNotesPanel
              notes={investigation?.spec_result?.community_notes ?? null}
              hasInvestigation={Boolean(investigation?.spec_result)}
            />
          )}
        </TabsContent>

        {!hideCompare && (
          <TabsContent value="compare">
            <ComparePanel
              domainMode={isFoodMode ? 'food' : parsedUrl.supported ? 'tech' : 'all'}
              personalEstimateNote={personalEstimateNote}
              onAdjustEstimate={() => setActiveSection('costs')}
            />
          </TabsContent>
        )}

        <TabsContent value="sources">
          <SourcesPanel sources={mergedSources} />
        </TabsContent>
      </div>

      {/* Compact Sticky Footer Action Bar */}
      <footer className="flex items-center justify-between gap-2.5 border-t border-[#D8DFE9] bg-white px-3.5 py-2 shrink-0">
        <small className="jv-mono text-[11px] text-[#526071] truncate">
          {footerMeta}
        </small>

        {curatedDemo ? (
          <Button
            size="sm"
            className="h-8 px-3.5"
            onClick={() => setActiveSection('lab')}
          >
            View lab report
          </Button>
        ) : showFooterCheck ? (
          <Button
            size="sm"
            className="h-8 px-3.5"
            disabled={!locationReady || isInProgress}
            onClick={() => void investigateCurrentProduct(false)}
          >
            Check product
          </Button>
        ) : activeSection === 'compare' ? (
          <Button
            size="sm"
            className="h-8 px-3.5"
            onClick={() => setActiveSection('overview')}
          >
            Back to overview
          </Button>
        ) : (
          <Button
            size="sm"
            className="h-8 px-3.5"
            onClick={() => setActiveSection('compare')}
          >
            Compare products
          </Button>
        )}
      </footer>
    </Tabs>
  );
}
