import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { ComparePanel } from '@/components/ComparePanel';
import { CostsPanel } from '@/components/CostsPanel';
import {
  EmptyPanel,
  ErrorPanel,
  InvestigationProgressPanel,
  LabReportPanel,
  ListingOverviewPanel,
  SourcesPanel,
  SpecPolicePanel,
} from '@/components/StatePanels';
import { computeAdjustedCostResult } from '@/lib/costAdjustment';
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

  const isFoodMode =
    (parsedUrl.supported &&
      (parsedUrl.marketplace === 'instamart' ||
        parsedUrl.marketplace === 'blinkit')) ||
    investigation?.spec_result?.identity?.category === 'packaged_food' ||
    Boolean(investigation?.spec_result?.food_check);

  const hasLabReport = Boolean(investigation?.spec_result?.lab_evidence);

  const excludeAdapter = Boolean(
    investigation?.id && ownedAdapterByInvestigationId[investigation.id],
  );
  const adjustedCostView = computeAdjustedCostResult(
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

  const footerMeta = adjustedCostView?.isAdjusted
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
    activeSection !== 'compare' &&
    parsedUrl.supported &&
    !investigation &&
    !isInProgress;

  return (
    <Tabs
      value={activeSection}
      onValueChange={(value) => setActiveSection(value as NavSection)}
      className="flex flex-1 flex-col min-h-0"
    >
      <TabsList aria-label="Report sections">
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="specs">{isFoodMode ? 'Label' : 'Specs'}</TabsTrigger>
        {isFoodMode ? (
          <TabsTrigger value="lab" className="gap-1.5">
            Lab Report
            {hasLabReport && (
              <span
                aria-hidden="true"
                className="inline-block h-1.5 w-1.5 rounded-full bg-[#9BC3DD]"
              />
            )}
          </TabsTrigger>
        ) : (
          <TabsTrigger value="costs">Costs</TabsTrigger>
        )}
        <TabsTrigger value="compare">Compare</TabsTrigger>
        <TabsTrigger value="sources">Sources</TabsTrigger>
      </TabsList>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        <TabsContent value="overview" className="space-y-2.5">
          {backendState === 'offline' && backendError && (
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
                  onOpenSpecs={() => setActiveSection('specs')}
                  onOpenCosts={() => setActiveSection('costs')}
                  onOpenLabReport={() => setActiveSection('lab')}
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

        <TabsContent value="specs" className="space-y-2.5">
          {isInProgress ? (
            <InvestigationProgressPanel
              investigation={investigation}
              isFoodMode={isFoodMode}
            />
          ) : investigation?.spec_result ? (
            <SpecPolicePanel
              specResult={investigation.spec_result}
              onOpenLabReport={() => setActiveSection('lab')}
            />
          ) : (
            <EmptyPanel
              title={
                isFoodMode
                  ? 'Manufacturer label check'
                  : 'Specification verification'
              }
              message={
                isFoodMode
                  ? 'Check this product to compare listing nutrition and pack claims against the official manufacturer label.'
                  : 'Check a supported product listing to compare marketplace claims against official manufacturer specifications.'
              }
            />
          )}
        </TabsContent>

        {isFoodMode ? (
          <TabsContent value="lab" className="space-y-2.5">
            {isInProgress ? (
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
              <CostsPanel
                adjustedView={adjustedCostView}
                isUpdating={isRecalculatingCosts}
                onSelectPreset={(preset) => void selectUsagePreset(preset)}
                onToggleOwnedAdapter={(owned) =>
                  setOwnedAdapter(investigation.id, owned)
                }
              />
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

        <TabsContent value="compare">
          <ComparePanel
            personalEstimateNote={personalEstimateNote}
            onAdjustEstimate={() => setActiveSection('costs')}
          />
        </TabsContent>

        <TabsContent value="sources">
          <SourcesPanel sources={investigation?.sources ?? []} />
        </TabsContent>
      </div>

      {/* Compact Sticky Footer Action Bar */}
      <footer className="flex items-center justify-between gap-3 border-t border-[#36393E] bg-[#18191A] px-4 py-3 shrink-0">
        <small className="jv-mono text-[11px] text-[#BAC3CD] truncate">
          {footerMeta}
        </small>

        {showFooterCheck ? (
          <Button
            size="default"
            disabled={!locationReady || isInProgress}
            onClick={() => void investigateCurrentProduct(false)}
          >
            Check product
          </Button>
        ) : activeSection === 'compare' ? (
          <Button
            size="default"
            onClick={() => setActiveSection('overview')}
          >
            Back to overview
          </Button>
        ) : (
          <Button
            size="default"
            onClick={() => setActiveSection('compare')}
          >
            Compare products
          </Button>
        )}
      </footer>
    </Tabs>
  );
}
