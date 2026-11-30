import { describe, expect, it } from 'vitest';
import type { InvestigationResponse } from '@/lib/apiClient';
import { selectOverviewFinding } from '@/lib/overviewFinding';

function makeInvestigation(
  specOverrides: Partial<NonNullable<InvestigationResponse['spec_result']>> | null = {},
): InvestigationResponse {
  return {
    id: 'inv-1',
    marketplace: 'amazon_in',
    listing_id: 'B0CHX2F5QT',
    canonical_url: 'https://www.amazon.in/dp/B0CHX2F5QT',
    status: 'completed',
    progress_pct: 100,
    reused: false,
    deduplicated: false,
    storage_backend: 'memory',
    listing: {
      marketplace: 'amazon_in',
      listing_id: 'B0CHX2F5QT',
      canonical_url: 'https://www.amazon.in/dp/B0CHX2F5QT',
      title: 'Apple iPhone 15 (128 GB) - Blue',
      brand: 'Apple',
      model_number: 'MTP03HN/A',
      price_inr: 59900,
      currency: 'INR',
      image_url: null,
      specs: {},
      highlights: [],
      fetched_at: '2026-12-01T00:00:00Z',
    },
    spec_result:
      specOverrides === null
        ? null
        : {
            identity: {
              brand: 'Apple',
              model: 'iPhone 15',
              model_number: 'MTP03HN/A',
              regional_variant: 'India (HN/A)',
              category: 'smartphones',
              variant_match_status: 'exact',
              variant_warning: null,
            },
            verdict: 'verified',
            summary: 'All checked specs match official Apple India documentation.',
            counts: { matched: 7, contradiction: 0, ambiguous: 0, unverified: 1 },
            claims: [],
            internal_contradictions: [],
            hidden_limitations: [],
            manufacturer_cache_hit: false,
            llm_provider_used: null,
            verified_at: '2026-12-01T00:00:00Z',
            ...specOverrides,
          },
    cost_result: null,
    sources: [],
    error_code: null,
    error_message: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    completed_at: '2026-12-01T00:00:00Z',
    expires_at: null,
  };
}

describe('selectOverviewFinding', () => {
  it('prioritizes variant_warning over contradictions and limitations', () => {
    const inv = makeInvestigation({
      identity: {
        brand: 'Apple',
        model: 'iPhone 15',
        model_number: 'MTP03HN/A',
        regional_variant: 'US',
        category: 'smartphones',
        variant_match_status: 'mismatch_risk',
        variant_warning: 'Retrieved official spec sheet is for the US eSIM-only model.',
      },
      hidden_limitations: [
        {
          title: 'Charger sold separately',
          explanation: 'No power adapter in box.',
          evidence_url: 'https://support.apple.com/en-in/111831',
          retrieved_at: '2026-12-01T00:00:00Z',
        },
      ],
    });
    const finding = selectOverviewFinding(inv);
    expect(finding.meta).toBe('Variant warning');
    expect(finding.tone).toBe('warning');
  });

  it('distinguishes manufacturer contradictions from internal listing conflicts', () => {
    const externalConflict = makeInvestigation({
      claims: [
        {
          attribute: 'Connectivity',
          marketplace_value: 'Wi-Fi 6',
          official_value: 'USB Only',
          status: 'Contradiction',
          severity: 'high',
          explanation: 'Official datasheet lists USB-only connectivity.',
          evidence_url: 'https://support.hp.com/in-en/doc',
          evidence_snippet: 'Connectivity: Hi-Speed USB 2.0',
          retrieved_at: '2026-12-01T00:00:00Z',
        },
      ],
    });
    expect(selectOverviewFinding(externalConflict).meta).toBe('Spec conflict');

    const internalConflict = makeInvestigation({
      internal_contradictions: [
        {
          attribute: 'RAM',
          claim_a: 'Title says 16 GB RAM',
          claim_b: 'Specs table says 8 GB RAM',
          explanation: 'Listing contradicts itself on installed RAM.',
        },
      ],
    });
    expect(selectOverviewFinding(internalConflict).meta).toBe('Listing conflict');
  });

  it('surfaces documented box-contents limitations when no conflicts exist', () => {
    const inv = makeInvestigation({
      hidden_limitations: [
        {
          title: 'Charger sold separately',
          explanation: 'Budget ₹1,900 if you need a USB-C power adapter.',
          evidence_url: 'https://support.apple.com/en-in/111831',
          retrieved_at: '2026-12-01T00:00:00Z',
        },
      ],
    });
    const finding = selectOverviewFinding(inv);
    expect(finding.meta).toBe('Box contents');
    expect(finding.headline).toBe('Charger sold separately');
  });

  it('returns explicit Couldn\'t verify when official evidence is missing', () => {
    const unavailable = makeInvestigation({ verdict: 'unavailable', summary: '' });
    expect(selectOverviewFinding(unavailable).headline).toBe("Couldn't verify");
    expect(selectOverviewFinding(makeInvestigation(null)).headline).toBe("Couldn't verify");
  });
});
