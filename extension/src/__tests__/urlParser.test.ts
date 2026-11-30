import { describe, expect, it } from 'vitest';
import { parseProductUrl } from '@/lib/urlParser';

describe('parseProductUrl', () => {
  it('accepts valid Amazon India product URLs', () => {
    const dp = parseProductUrl(
      'https://www.amazon.in/Apple-iPhone-15-128-GB/dp/B0CHX2F5QT?ref=sr_1_1',
    );
    expect(dp.supported).toBe(true);
    if (dp.supported) {
      expect(dp.marketplace).toBe('amazon_in');
      expect(dp.productId).toBe('B0CHX2F5QT');
      expect(dp.canonicalUrl).toBe('https://www.amazon.in/dp/B0CHX2F5QT');
    }

    const gp = parseProductUrl('https://amazon.in/gp/product/b0chx2f5qt/');
    expect(gp.supported).toBe(true);
    if (gp.supported) {
      expect(gp.productId).toBe('B0CHX2F5QT');
    }
  });

  it('accepts valid Flipkart product URLs', () => {
    const fk = parseProductUrl(
      'https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W&lid=LST',
    );
    expect(fk.supported).toBe(true);
    if (fk.supported) {
      expect(fk.marketplace).toBe('flipkart');
      expect(fk.productId).toBe('MOBGTAGPTB3VS24W');
      expect(fk.canonicalUrl).toBe(
        'https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W',
      );
    }
  });

  it('rejects homepages, search pages, category pages, and unsupported domains', () => {
    const rejected = [
      '',
      'chrome://extensions',
      'https://www.google.com/',
      'https://www.amazon.com/dp/B0CHX2F5QT',
      'https://www.amazon.in/',
      'https://www.amazon.in/s?k=iphone',
      'https://www.amazon.in/gp/browse.html?node=1389401031',
      'https://www.flipkart.com/',
      'https://www.flipkart.com/search?q=iphone',
      'https://www.flipkart.com/mobiles/pr?sid=tyy,4io',
    ];

    for (const url of rejected) {
      expect(parseProductUrl(url).supported).toBe(false);
    }
  });
});
