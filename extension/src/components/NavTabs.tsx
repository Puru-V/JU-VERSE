import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  EmptyPanel,
  ErrorPanel,
  LoadingPanel,
  ValidatedHandoffPanel,
} from '@/components/StatePanels';
import { useAppStore, type NavSection } from '@/store/useAppStore';

const SECTION_META: Record<
  Exclude<NavSection, 'overview'>,
  { title: string; message: string }
> = {
  specs: {
    title: 'SpecPolice — Specification Verification',
    message:
      'No verified manufacturer specifications loaded yet. Spec verification will appear here once the investigation engine is implemented.',
  },
  costs: {
    title: 'AfterBuy — Ownership Cost Analysis',
    message:
      'No ownership-cost breakdown available yet. Long-term consumable, energy, and maintenance estimates will appear here in the next phase.',
  },
  compare: {
    title: 'Side-by-Side Comparison',
    message:
      'No products queued for comparison yet. Investigated products will be comparable here.',
  },
  sources: {
    title: 'Verification Sources',
    message:
      'No external manufacturer or marketplace sources recorded for this session yet.',
  },
};

export function NavTabs() {
  const activeSection = useAppStore((s) => s.activeSection);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const parsedUrl = useAppStore((s) => s.parsedUrl);
  const backendState = useAppStore((s) => s.backendState);
  const backendError = useAppStore((s) => s.backendError);
  const checkBackendStatus = useAppStore((s) => s.checkBackendStatus);
  const investigationState = useAppStore((s) => s.investigationState);
  const validationResult = useAppStore((s) => s.validationResult);
  const investigationError = useAppStore((s) => s.investigationError);
  const investigateCurrentProduct = useAppStore(
    (s) => s.investigateCurrentProduct,
  );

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
          ) : investigationState === 'loading' ? (
            <LoadingPanel message="Sending product URL to local backend for validation..." />
          ) : investigationState === 'error' && investigationError ? (
            <ErrorPanel
              title="Backend validation failed"
              message={investigationError}
              onRetry={() => void investigateCurrentProduct()}
            />
          ) : investigationState === 'validated' && validationResult ? (
            <ValidatedHandoffPanel result={validationResult} />
          ) : (
            <EmptyPanel
              title="Product detected"
              message={`Ready to validate this ${parsedUrl.marketplaceLabel} product (${parsedUrl.productId}) with the local backend. Click "Investigate Product" above.`}
            />
          )}
        </TabsContent>

        {(['specs', 'costs', 'compare', 'sources'] as const).map((key) => (
          <TabsContent key={key} value={key}>
            <EmptyPanel
              title={SECTION_META[key].title}
              message={SECTION_META[key].message}
            />
          </TabsContent>
        ))}
      </div>
    </Tabs>
  );
}
