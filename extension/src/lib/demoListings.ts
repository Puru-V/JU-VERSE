import type { CommunityNotes, LabEvidence } from '@/lib/apiClient';
import type { UrlParseResult } from '@/lib/urlParser';

export interface CuratedDemoListing {
  listingId: string;
  marketplace: 'amazon_in' | 'instamart';
  productTitle: string;
  brand: string;
  packSize: string;
  packHighlights: string;
  labHeadline: string;
  labMetaSummary: string;
  labLabel: 'Curated historical report';
  labEvidence: LabEvidence;
  communityLabel: 'Curated community discussion';
  communityNotes: CommunityNotes;
}

const PINTOLA_DEMO: CuratedDemoListing = {
  listingId: 'B07DM669SB',
  marketplace: 'amazon_in',
  productTitle: 'Pintola All Natural Extra Crunchy Peanut Butter, 350 g',
  brand: 'Pintola',
  packSize: '350 g',
  packHighlights: 'All Natural · Extra Crunchy · 100% Roasted Peanuts · 350 g',
  labHeadline: 'Tested batch failed · Listing batch unverified',
  labMetaSummary: 'Eurofins · Batch 61400133 · Published 31 July 2026',
  labLabel: 'Curated historical report',
  labEvidence: {
    source_name: 'Trustified',
    source_url: 'https://www.trustified.in/passandfail/pintolapeanutbutter',
    product_name: 'Pintola All Natural Extra Crunchy Peanut Butter',
    brand: 'Pintola',
    verdict: 'fail',
    lab_name: 'Eurofins',
    report_date: '31 July 2026',
    tested_batch: '61400133',
    mfg_date: null,
    exp_date: null,
    test_summary: [],
    macro_highlights: [],
    batch_match_status: 'historical_context',
    context_note:
      'Tested batch failed · Listing batch unverified. Curated historical report for batch 61400133 (Eurofins, published 31 July 2026). Presentation data only; does not verify the batch sold on this listing or change risk scores.',
  },
  communityLabel: 'Curated community discussion',
  communityNotes: {
    summary:
      'Curated public Reddit discussion mentioning Pintola All Natural Extra Crunchy Peanut Butter.',
    positives: [],
    watchouts: [],
    sources: [
      {
        platform: 'reddit',
        title: 'Reddit discussion mentioning Pintola Extra Crunchy',
        url: 'https://www.reddit.com/r/Fitness_India/comments/1jeos1b/',
        snippet: null,
      },
    ],
    disclaimer:
      'Curated community discussion from Reddit. Presentation data only — unverified buyer opinions and does not affect risk scores.',
    retrieved_at: '2026-07-31T00:00:00Z',
  },
};

const AMUL_DEMO: CuratedDemoListing = {
  listingId: 'FRD68HUW2P',
  marketplace: 'instamart',
  productTitle: 'Amul High Protein Blueberry Shake (20g Protein)',
  brand: 'Amul',
  packSize: '200 ml',
  packHighlights: '20g Protein · Blueberry · 200 ml',
  labHeadline: 'Tested batch passed · Listing batch unverified',
  labMetaSummary: 'Eurofins · Batch GAF2391 · Tested 24 November 2026',
  labLabel: 'Curated historical report',
  labEvidence: {
    source_name: 'Trustified',
    source_url:
      'https://trustified.in/pass-fail/protein-blueberry-shake?report_id=470',
    product_name: 'Amul High Protein Blueberry Shake',
    brand: 'Amul',
    verdict: 'pass',
    lab_name: 'Eurofins',
    report_date: '24 November 2026',
    tested_batch: 'GAF2391',
    mfg_date: null,
    exp_date: null,
    test_summary: [],
    macro_highlights: [],
    batch_match_status: 'historical_context',
    context_note:
      'Tested batch passed · Listing batch unverified. Curated historical report for batch GAF2391 (Eurofins, tested 24 November 2026). Presentation data only; does not verify the batch sold on this listing or change risk scores.',
  },
  communityLabel: 'Curated community discussion',
  communityNotes: {
    summary:
      'Curated public Reddit buyer review of the Amul High Protein Blueberry Shake.',
    positives: [],
    watchouts: [],
    sources: [
      {
        platform: 'reddit',
        title: 'Buyer review of the blueberry shake',
        url: 'https://www.reddit.com/r/Fitness_India/comments/1nndper/amul_blueberry_chocolate_shake_review/',
        snippet: null,
      },
    ],
    disclaimer:
      'Curated community discussion from Reddit. Presentation data only — unverified buyer opinions and does not affect risk scores.',
    retrieved_at: '2026-11-24T00:00:00Z',
  },
};

const DEMO_LISTINGS_BY_ID: Record<string, CuratedDemoListing> = {
  B07DM669SB: PINTOLA_DEMO,
  FRD68HUW2P: AMUL_DEMO,
};

function stripLocationSuffix(listingId: string): string {
  return listingId.split('@')[0]?.trim().toUpperCase() ?? '';
}

/**
 * Matches ONLY the two curated demo listings (B07DM669SB and FRD68HUW2P)
 * by listing ID, ignoring URL query parameters, hashes, or location suffixes.
 */
export function getCuratedDemoListing(
  parsedUrl: UrlParseResult,
  investigationListingId?: string | null,
): CuratedDemoListing | null {
  if (parsedUrl.supported) {
    const idFromUrl = stripLocationSuffix(parsedUrl.productId);
    const hit = DEMO_LISTINGS_BY_ID[idFromUrl];
    if (hit && hit.marketplace === parsedUrl.marketplace) {
      return hit;
    }
  }
  if (investigationListingId) {
    const idFromInv = stripLocationSuffix(investigationListingId);
    const hit = DEMO_LISTINGS_BY_ID[idFromInv];
    if (hit) {
      return hit;
    }
  }
  return null;
}
