import { beforeEach, describe, expect, it } from 'vitest';
import { getCuratedDemoListing } from '@/lib/demoListings';
import { parseProductUrl } from '@/lib/urlParser';
import { useAppStore } from '@/store/useAppStore';

describe('curated demo listings (B07DM669SB & FRD68HUW2P)', () => {
  beforeEach(() => {
    useAppStore.getState().setActiveTab('', '');
    useAppStore.setState({
      activeSection: 'overview',
      investigation: null,
      investigationCache: {},
      submittingByKey: {},
      selectedCompareIds: [],
      compareResult: null,
    });
  });

  it('matches Pintola B07DM669SB and ignores URL query parameters and refs', () => {
    const parsed = parseProductUrl(
      'https://www.amazon.in/Pintola-Natural-Extra-Crunchy-Peanut/dp/B07DM669SB/ref=sr_1_1?th=1&psc=1#reviews',
    );
    const demo = getCuratedDemoListing(parsed);
    expect(demo).not.toBeNull();
    expect(demo?.listingId).toBe('B07DM669SB');
    expect(demo?.labLabel).toBe('Curated historical report');
    expect(demo?.labHeadline).toBe(
      'Tested batch failed · Listing batch unverified',
    );
    expect(demo?.labMetaSummary).toBe(
      'Eurofins · Batch 61400133 · Published 31 July 2026',
    );
    expect(demo?.labEvidence.verdict).toBe('fail');
    expect(demo?.labEvidence.lab_name).toBe('Eurofins');
    expect(demo?.labEvidence.tested_batch).toBe('61400133');
    expect(demo?.labEvidence.report_date).toBe('31 July 2026');
    expect(demo?.labEvidence.source_url).toBe(
      'https://www.trustified.in/passandfail/pintolapeanutbutter',
    );
    expect(demo?.communityLabel).toBe('Curated community discussion');
    expect(demo?.communityNotes.sources[0]).toMatchObject({
      title: 'Reddit discussion mentioning Pintola Extra Crunchy',
      url: 'https://www.reddit.com/r/Fitness_India/comments/1jeos1b/',
    });
  });

  it('matches Amul FRD68HUW2P across Instamart URL formats and location suffixes', () => {
    const parsed = parseProductUrl(
      'https://instamart.in/p/amul-high-protein-blueberry-shake-20g-protein-FRD68HUW2P?storeId=123&custom_back=false',
    );
    const demo = getCuratedDemoListing(parsed);
    expect(demo).not.toBeNull();
    expect(demo?.listingId).toBe('FRD68HUW2P');
    expect(demo?.labLabel).toBe('Curated historical report');
    expect(demo?.labHeadline).toBe(
      'Tested batch passed · Listing batch unverified',
    );
    expect(demo?.labMetaSummary).toBe(
      'Eurofins · Batch GAF2391 · Tested 24 November 2026',
    );
    expect(demo?.labEvidence.verdict).toBe('pass');
    expect(demo?.labEvidence.lab_name).toBe('Eurofins');
    expect(demo?.labEvidence.tested_batch).toBe('GAF2391');
    expect(demo?.labEvidence.report_date).toBe('24 November 2026');
    expect(demo?.labEvidence.source_url).toBe(
      'https://trustified.in/pass-fail/protein-blueberry-shake?report_id=470',
    );
    expect(demo?.communityLabel).toBe('Curated community discussion');
    expect(demo?.communityNotes.sources[0]).toMatchObject({
      title: 'Buyer review of the blueberry shake',
      url: 'https://www.reddit.com/r/Fitness_India/comments/1nndper/amul_blueberry_chocolate_shake_review/',
    });

    // Also matches saved report listing_id with @pin suffix
    const viaSavedId = getCuratedDemoListing(
      parseProductUrl(''),
      'FRD68HUW2P@pin:313001',
    );
    expect(viaSavedId?.listingId).toBe('FRD68HUW2P');
  });

  it('returns null for printers and all other non-demo listings', () => {
    expect(
      getCuratedDemoListing(
        parseProductUrl('https://www.amazon.in/dp/B01M27W3B6'),
      ),
    ).toBeNull();
    expect(
      getCuratedDemoListing(
        parseProductUrl('https://www.swiggy.com/instamart/item/PSVO78F6V4'),
      ),
    ).toBeNull();
  });

  it('redirects Costs or Compare to Lab on demo listings, clears printer compare selection, and restores Costs/Compare on printers', () => {
    // Start on a printer viewing Costs with selected printers
    useAppStore
      .getState()
      .setActiveTab('https://www.amazon.in/dp/B01M27W3B6', 'Canon PIXMA E477');
    useAppStore.setState({
      activeSection: 'costs',
      selectedCompareIds: ['printer-1', 'printer-2'],
    });

    // Switch to Pintola -> Costs redirects to Lab & printer selections cleared
    useAppStore
      .getState()
      .setActiveTab(
        'https://www.amazon.in/dp/B07DM669SB?th=1',
        'Pintola All Natural Extra Crunchy Peanut Butter',
      );
    expect(useAppStore.getState().activeSection).toBe('lab');
    expect(useAppStore.getState().selectedCompareIds).toEqual([]);

    // Attempting Compare or Costs on Pintola stays on Lab
    useAppStore.getState().setActiveSection('compare');
    expect(useAppStore.getState().activeSection).toBe('lab');
    useAppStore.getState().setActiveSection('costs');
    expect(useAppStore.getState().activeSection).toBe('lab');

    // Switch back to printer -> Lab leaves to Overview, Costs & Compare work again
    useAppStore
      .getState()
      .setActiveTab('https://www.amazon.in/dp/B01M27W3B6', 'Canon PIXMA E477');
    expect(useAppStore.getState().activeSection).toBe('overview');
    useAppStore.getState().setActiveSection('costs');
    expect(useAppStore.getState().activeSection).toBe('costs');

    // Switch from printer Compare directly to Amul -> redirects to Lab
    useAppStore.setState({
      activeSection: 'compare',
      selectedCompareIds: ['printer-1', 'printer-2'],
    });
    useAppStore
      .getState()
      .setActiveTab(
        'https://instamart.in/p/amul-high-protein-blueberry-shake-20g-protein-FRD68HUW2P?ref=1',
        'Amul High Protein Blueberry Shake',
      );
    expect(useAppStore.getState().activeSection).toBe('lab');
    expect(useAppStore.getState().selectedCompareIds).toEqual([]);
  });
});
