import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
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

  const isFoodMode =
    (parsedUrl.supported &&
      (parsedUrl.marketplace === 'instamart' ||
        parsedUrl.marketplace === 'blinkit')) ||
    investigation?.spec_result?.identity?.category === 'packaged_food' ||
    Boolean(investigation?.spec_result?.food_check);

  const hasLabReport = Boolean(investigation?.spec_result?.lab_evidence);

  return (
    <Tabs
      value={activeSection}
      onValueChange={(value) => setActiveSection(value as NavSection)}
      className="flex flex-1 flex-col min-h-0"
    >
      <TabsList>
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="specs">{isFoodMode ? 'Label' : 'Specs'}</TabsTrigger>
        {isFoodMode ? (
          <TabsTrigger value="lab" className="gap-1">
            Lab Report
            {hasLabReport && (
              <span
                className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-600"
                title="Trustified report found"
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
                        ? `Ready to check this ${parsedUrl.marketplaceLabel} packaged-food listing against the manufacturer label and any available Trustified lab report. Click "Check Product" above.`
                        : `Ready to inspect this ${parsedUrl.marketplaceLabel} listing and verify specifications against official manufacturer sources. Click "Investigate Product" above.`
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
                  ? 'Packaged Food Label Check'
                  : 'SpecPolice — Specification Verification'
              }
              message={
                isFoodMode
                  ? 'Click "Check Product" to verify nutrition and pack claims against the official manufacturer label.'
                  : 'Run an investigation on a supported product listing to compare marketplace claims against official manufacturer specifications.'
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
        )}

        <TabsContent value="compare">
          <ComparePanel />
        </TabsContent>

        <TabsContent value="sources">
          <SourcesPanel sources={investigation?.sources ?? []} />
        </TabsContent>
      </div>
    </Tabs>
  );
}
