import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  EmptyPanel,
  ErrorPanel,
  InvestigationProgressPanel,
  ListingOverviewPanel,
  SourcesPanel,
  SpecPolicePanel,
} from '@/components/StatePanels';
import { useAppStore, type NavSection } from '@/store/useAppStore';

const DEFERRED_SECTIONS: Record<
  'costs' | 'compare',
  { title: string; message: string }
> = {
  costs: {
    title: 'AfterBuy — Ownership Cost Analysis',
    message:
      'Long-term ownership cost modeling, usage presets, and cost breakdowns will be enabled in the next phase.',
  },
  compare: {
    title: 'Side-by-Side Comparison',
    message:
      'Product comparison across investigated listings will be enabled in a subsequent phase.',
  },
};

export function NavTabs() {
  const activeSection = useAppStore((s) => s.activeSection);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const parsedUrl = useAppStore((s) => s.parsedUrl);
  const backendState = useAppStore((s) => s.backendState);
  const backendError = useAppStore((s) => s.backendError);
  const checkBackendStatus = useAppStore((s) => s.checkBackendStatus);
  const investigation = useAppStore((s) => s.investigation);
  const isSubmitting = useAppStore((s) => s.isSubmitting);
  const investigationError = useAppStore((s) => s.investigationError);
  const retryCurrentInvestigation = useAppStore(
    (s) => s.retryCurrentInvestigation,
  );

  const isInProgress =
    isSubmitting ||
    investigation?.status === 'queued' ||
    investigation?.status === 'fetching_listing' ||
    investigation?.status === 'verifying_specs';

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

        {(['costs', 'compare'] as const).map((key) => (
          <TabsContent key={key} value={key}>
            <EmptyPanel
              title={DEFERRED_SECTIONS[key].title}
              message={DEFERRED_SECTIONS[key].message}
            />
          </TabsContent>
        ))}

        <TabsContent value="sources">
          <SourcesPanel sources={investigation?.sources ?? []} />
        </TabsContent>
      </div>
    </Tabs>
  );
}
