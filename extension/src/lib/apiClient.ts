import type { Marketplace } from './urlParser';

export type InvestigationStatus =
  | 'queued'
  | 'fetching_listing'
  | 'verifying_specs'
  | 'estimating_costs'
  | 'completed'
  | 'failed';

export type UsagePresetId = 'light' | 'moderate' | 'heavy';
export type InputSourceType =
  | 'listing_price'
  | 'specpolice_finding'
  | 'india_benchmark';

export interface UsagePresetOption {
  id: UsagePresetId;
  label: string;
  description: string;
  parameters: Record<string, number | string>;
}

export interface CostLineItem {
  category: 'upfront' | 'accessories' | 'consumables' | 'energy' | 'maintenance';
  label: string;
  year_1_inr: number;
  year_3_inr: number;
  year_5_inr: number;
  source_type: InputSourceType;
  note: string;
}

export interface YearlyCostPoint {
  year: number;
  label: string;
  upfront_inr: number;
  ongoing_inr: number;
  cumulative_inr: number;
}

export interface CostAssumption {
  key: string;
  value: string;
  source_type: InputSourceType;
  note: string;
}

export interface AfterBuyResult {
  category: string;
  currency: 'INR';
  selected_preset: UsagePresetId;
  available_presets: UsagePresetOption[];
  upfront_price_inr: number | null;
  missing_essentials_inr: number;
  year_1_total_inr: number;
  year_3_total_inr: number;
  year_5_total_inr: number;
  ongoing_3yr_inr: number;
  ongoing_5yr_inr: number;
  monthly_effective_3yr_inr: number;
  cost_driver_summary: string;
  breakdown: CostLineItem[];
  yearly_projection: YearlyCostPoint[];
  assumptions: CostAssumption[];
  computed_at: string;
}

export type ClaimStatus =
  | 'Matched'
  | 'Contradiction'
  | 'Ambiguous'
  | 'Unverified';

export interface ProductIdentity {
  brand: string | null;
  model: string | null;
  model_number: string | null;
  regional_variant: string | null;
  category: string;
  variant_match_status: 'exact' | 'mismatch_risk' | 'unknown';
  variant_warning: string | null;
}

export interface SpecClaim {
  attribute: string;
  marketplace_value: string;
  official_value: string | null;
  status: ClaimStatus;
  severity: 'info' | 'warning' | 'high';
  explanation: string;
  evidence_url: string | null;
  evidence_snippet: string | null;
  retrieved_at: string;
}

export interface InternalContradiction {
  attribute: string;
  claim_a: string;
  claim_b: string;
  explanation: string;
}

export interface HiddenLimitation {
  title: string;
  explanation: string;
  evidence_url: string | null;
  retrieved_at: string;
}

export interface LabTestCategory {
  name: string;
  status: 'pass' | 'fail' | 'unknown';
  detail: string | null;
}

export interface LabEvidence {
  source_name: string;
  source_url: string;
  product_name: string | null;
  brand: string | null;
  verdict: 'pass' | 'fail' | 'unknown';
  lab_name: string | null;
  report_date: string | null;
  tested_batch: string | null;
  mfg_date: string | null;
  exp_date: string | null;
  test_summary?: LabTestCategory[];
  macro_highlights?: string[];
  batch_match_status: 'matched' | 'mismatch' | 'historical_context';
  context_note: string;
}

export type FoodCheckVerdict =
  | 'Matches label'
  | 'Mismatch found'
  | 'Unable to verify';

export interface NutrientComparison {
  nutrient: string;
  listing_value: string | null;
  official_value: string | null;
  normalized_unit: string | null;
  listing_normalized: number | null;
  official_normalized: number | null;
  status: FoodCheckVerdict;
  explanation: string;
}

export interface FoodCheckResult {
  verdict: FoodCheckVerdict;
  summary: string;
  product_name: string;
  brand: string | null;
  flavour: string | null;
  pack_size: string | null;
  official_pack_size: string | null;
  pack_size_match: 'matched' | 'mismatch' | 'unknown';
  barcode: string | null;
  batch_number: string | null;
  nutrition_source: 'product_api' | 'listing_nutrition_section' | 'unavailable';
  listing_serving_basis: string | null;
  official_serving_basis: string | null;
  allergen_claims: string[];
  nutrition_claims: string[];
  comparisons: NutrientComparison[];
  missing_fields: string[];
  official_label_url: string | null;
  used_gemini_extraction: boolean;
  price_per_100_unit_inr?: number | null;
  price_per_100_unit_label?: string | null;
  price_per_gram_protein_inr?: number | null;
}

export interface CommunitySourceLink {
  platform: 'reddit' | 'twitter' | 'x' | 'other';
  title: string;
  url: string;
  snippet: string | null;
}

export interface CommunityNotes {
  summary: string;
  positives: string[];
  watchouts: string[];
  sources: CommunitySourceLink[];
  disclaimer: string;
  retrieved_at: string;
}

export interface BuyerAlertSignal {
  tier: 'verified_spec' | 'lab_report' | 'community_pattern';
  category:
    | 'spec_contradiction'
    | 'internal_contradiction'
    | 'pack_mismatch'
    | 'variant_risk'
    | 'lab_failure'
    | 'counterfeit_scam_reports';
  title: string;
  detail: string;
  verified: boolean;
  evidence_urls: string[];
}

export interface BuyerAlert {
  level: 'caution' | 'high_risk';
  headline: string;
  summary: string;
  signals: BuyerAlertSignal[];
  recommended_checks: string[];
  disclaimer: string;
}

export interface SpecPoliceResult {
  identity: ProductIdentity;
  verdict: 'verified' | 'discrepancies_found' | 'partial' | 'unavailable';
  summary: string;
  counts: {
    matched: number;
    contradiction: number;
    ambiguous: number;
    unverified: number;
  };
  claims: SpecClaim[];
  internal_contradictions: InternalContradiction[];
  hidden_limitations: HiddenLimitation[];
  food_check?: FoodCheckResult | null;
  lab_evidence?: LabEvidence | null;
  community_notes?: CommunityNotes | null;
  buyer_alert?: BuyerAlert | null;
  manufacturer_cache_hit: boolean;
  llm_provider_used: string | null;
  verified_at: string;
}

export interface HealthResponse {
  status: 'ok';
  service: string;
  version: string;
  timestamp: string;
}

export interface SystemStatusResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  environment: string;
  phase: string;
  database: {
    configured: boolean;
    status: 'not_configured' | 'connected' | 'error';
    detail: string | null;
  };
  scrapingdog: {
    configured: boolean;
    base_url: string;
  };
  timestamp: string;
}

export interface ProductValidateResponse {
  supported: true;
  marketplace: Marketplace;
  product_id: string;
  canonical_url: string;
  phase: string;
  message: string;
}

export interface ListingSnapshot {
  marketplace: Marketplace;
  listing_id: string;
  canonical_url: string;
  title: string;
  brand: string | null;
  model_number: string | null;
  price_inr: number | null;
  currency: string;
  image_url: string | null;
  pincode?: string | null;
  specs: Record<string, string>;
  highlights: string[];
  fetched_at: string;
}

export interface InvestigationSource {
  title: string;
  url: string;
  source_type:
    | 'marketplace_listing'
    | 'manufacturer_official'
    | 'manufacturer_manual'
    | 'other';
  marketplace: Marketplace | null;
  fetched_at: string;
}

export interface InvestigationResponse {
  id: string;
  marketplace: Marketplace;
  listing_id: string;
  canonical_url: string;
  status: InvestigationStatus;
  progress_pct: number;
  reused: boolean;
  deduplicated: boolean;
  storage_backend: 'postgres' | 'memory';
  listing: ListingSnapshot | null;
  spec_result: SpecPoliceResult | null;
  cost_result: AfterBuyResult | null;
  sources: InvestigationSource[];
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  expires_at: string | null;
}

export interface RecentInvestigationItem {
  investigation_id: string;
  marketplace: Marketplace;
  listing_id: string;
  canonical_url: string;
  title: string;
  brand: string | null;
  category: string;
  category_available?: boolean;
  price_available: boolean;
  cost_basis_note: string | null;
  upfront_price_inr: number | null;
  year_3_tco_inr: number | null;
  spec_verdict: string | null;
  completed_at: string | null;
}

export interface CompareSourceLink {
  title: string;
  url: string;
  source_type: string;
}

export interface CompareItemSummary {
  investigation_id: string;
  short_label: string;
  marketplace: Marketplace;
  listing_id: string;
  canonical_url: string;
  title: string;
  brand: string | null;
  category: string;
  price_available: boolean;
  cost_basis_note: string | null;
  upfront_price_inr: number | null;
  year_1_tco_inr: number;
  year_3_tco_inr: number;
  year_5_tco_inr: number;
  ongoing_3yr_inr: number;
  monthly_effective_3yr_inr: number;
  spec_verdict: string;
  matched_claims: number;
  contradiction_claims: number;
  hidden_limitations_count: number;
  sources?: CompareSourceLink[];
}

export interface CompareRow {
  metric: string;
  values: Record<string, string>;
  winner_id: string | null;
}

export interface CompareResponse {
  preset: UsagePresetId;
  category?: string;
  currency: 'INR';
  items: CompareItemSummary[];
  rows: CompareRow[];
  key_spec_rows?: CompareRow[];
  detail_rows?: CompareRow[];
  full_spec_rows?: CompareRow[];
  lowest_upfront_id: string | null;
  lowest_3yr_tco_id: string | null;
  most_verified_id: string | null;
  takeaway: string;
}

export class ApiClientError extends Error {
  statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'ApiClientError';
    this.statusCode = statusCode;
  }
}

async function requestJson<T>(
  baseUrl: string,
  path: string,
  init?: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const url = `${baseUrl.replace(/\/+$/, '')}${path}`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new ApiClientError(
      `Unable to reach backend at ${baseUrl}. Confirm FastAPI is running locally.`,
    );
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // Non-JSON response handled below
  }

  if (!response.ok) {
    const detail =
      typeof data === 'object' && data !== null && 'message' in data
        ? String((data as { message: unknown }).message)
        : `Backend returned HTTP ${response.status}.`;
    throw new ApiClientError(detail, response.status);
  }

  return data as T;
}

export function fetchHealth(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<HealthResponse> {
  return requestJson<HealthResponse>(baseUrl, '/health', { method: 'GET' }, fetchImpl);
}

export function fetchSystemStatus(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SystemStatusResponse> {
  return requestJson<SystemStatusResponse>(
    baseUrl,
    '/api/v1/status',
    { method: 'GET' },
    fetchImpl,
  );
}

export function validateProductOnBackend(
  baseUrl: string,
  productUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ProductValidateResponse> {
  return requestJson<ProductValidateResponse>(
    baseUrl,
    '/api/v1/products/validate',
    {
      method: 'POST',
      body: JSON.stringify({ url: productUrl }),
    },
    fetchImpl,
  );
}

export function createInvestigation(
  baseUrl: string,
  productUrl: string,
  forceRefresh = false,
  fetchImpl: typeof fetch = fetch,
  pincode?: string | null,
  lat?: number | null,
  lng?: number | null,
  pageTitle?: string | null,
): Promise<InvestigationResponse> {
  const payload: Record<string, unknown> = {
    url: productUrl,
    force_refresh: forceRefresh,
  };
  if (typeof pincode === 'string' && pincode.trim().length > 0) {
    payload.pincode = pincode.trim();
  }
  if (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng)
  ) {
    payload.lat = lat;
    payload.lng = lng;
  }
  if (typeof pageTitle === 'string' && pageTitle.trim().length > 0) {
    payload.page_title = pageTitle.trim().slice(0, 300);
  }
  return requestJson<InvestigationResponse>(
    baseUrl,
    '/api/v1/investigations',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    fetchImpl,
  );
}

export function getInvestigation(
  baseUrl: string,
  investigationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<InvestigationResponse> {
  return requestJson<InvestigationResponse>(
    baseUrl,
    `/api/v1/investigations/${encodeURIComponent(investigationId)}`,
    { method: 'GET' },
    fetchImpl,
  );
}

export function retryInvestigation(
  baseUrl: string,
  investigationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<InvestigationResponse> {
  return requestJson<InvestigationResponse>(
    baseUrl,
    `/api/v1/investigations/${encodeURIComponent(investigationId)}/retry`,
    { method: 'POST' },
    fetchImpl,
  );
}

export function recalculateInvestigationCosts(
  baseUrl: string,
  investigationId: string,
  preset: UsagePresetId,
  fetchImpl: typeof fetch = fetch,
): Promise<InvestigationResponse> {
  return requestJson<InvestigationResponse>(
    baseUrl,
    `/api/v1/investigations/${encodeURIComponent(investigationId)}/costs`,
    {
      method: 'POST',
      body: JSON.stringify({ preset }),
    },
    fetchImpl,
  );
}

export function fetchRecentInvestigations(
  baseUrl: string,
  limit = 20,
  fetchImpl: typeof fetch = fetch,
): Promise<RecentInvestigationItem[]> {
  return requestJson<RecentInvestigationItem[]>(
    baseUrl,
    `/api/v1/investigations/recent?limit=${limit}`,
    { method: 'GET' },
    fetchImpl,
  );
}

export function compareInvestigations(
  baseUrl: string,
  investigationIds: string[],
  preset: UsagePresetId = 'moderate',
  fetchImpl: typeof fetch = fetch,
): Promise<CompareResponse> {
  return requestJson<CompareResponse>(
    baseUrl,
    '/api/v1/investigations/compare',
    {
      method: 'POST',
      body: JSON.stringify({ investigation_ids: investigationIds, preset }),
    },
    fetchImpl,
  );
}
