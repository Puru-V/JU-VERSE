import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CostsPanel } from '@/components/CostsPanel';
import {
  EmptyPanel,
  ErrorPanel,
  InvestigationProgressPanel,
  ListingOverviewPanel,
  SourcesPanel,
  SpecPolicePanel,
} from '@/components/StatePanels';
import { useAppStore, type NavSection } from '@/store/useAppStore';

export function NavTabs() {
  const activeSection = useAppStore((s) => s.activeSection);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const parsedUrl = useAppStore((s) => s.parsedUrl);
  const backendState = useAppStore((s) => s.backendState);
  const backendError = useAppStore((s) => s.backendError);
  const checkBackendStatus = useAppStore((s) => s.checkBackendStatus);
  const investigation = useAppStore((s) => s.investigation);
  const isSubmitting = useAppStore((s) => s.isSubmitting);
  const isRecalculatingCosts = useAppStore((s) => s.isRecalculatingCosts);
  const investigationError = useAppStore((s) => s.investigationError);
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

  return (
    <Tabs
      value={activeSection}
      onValueChange={(value) => setActiveSection(value as NavSection)}
      className="flex flex-1 flex-col min-h-0"
    >
      <TabsList>
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="specs">Specs</TabsTrigger>
        <TabsTrigger value="costs">Costs</TabsTrigger>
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
                <InvestigationProgressPanel investigation={investigation} />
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
                  onOpenSpecs={() => setActiveSection('specs')}
                  onOpenCosts={() => setActiveSection('costs')}
                />
              ) : (
                !isInProgress &&
                !investigationError &&
                investigation?.status !== 'failed' && (
                  <EmptyPanel
                    title="Product detected"
                    message={`Ready to inspect this ${parsedUrl.marketplaceLabel} listing (${parsedUrl.productId}) and verify specifications against official manufacturer sources. Click "Investigate Product" above.`}
                  />
                )
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="specs" className="space-y-2.5">
          {isInProgress ? (
            <InvestigationProgressPanel investigation={investigation} />
          ) : investigation?.spec_result ? (
            <SpecPolicePanel specResult={investigation.spec_result} />
          ) : (
            <EmptyPanel
              title="SpecPolice — Specification Verification"
              message="Run an investigation on a supported product listing to compare marketplace claims against official manufacturer specifications."
            />
          )}
        </TabsContent>

        <TabsContent value="costs" className="space-y-2.5">
          {isInProgress ? (
            <InvestigationProgressPanel investigation={investigation} />
          ) : investigation?.cost_result ? (
            <CostsPanel
              costResult={investigation.cost_result}
              isUpdating={isRecalculatingCosts}
              onSelectPreset={(preset) => void selectUsagePreset(preset)}
            />
          ) : (
            <EmptyPanel
              title="AfterBuy — Ownership Cost Analysis"
              message="Run an investigation on a supported product listing to calculate 1-year, 3-year, and 5-year ownership costs with usage presets."
            />
          )}
        </TabsContent>

        <TabsContent value="compare">
          <EmptyPanel
            title="Side-by-Side Comparison"
            message="Product comparison across investigated listings will be enabled in Phase 4."
          />
        </TabsContent>

        <TabsContent value="sources">
          <SourcesPanel sources={investigation?.sources ?? []} />
        </TabsContent>
      </div>
    </Tabs>
  );
}
