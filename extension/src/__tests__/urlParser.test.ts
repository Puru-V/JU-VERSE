import { describe, expect, it } from 'vitest';
import { isValidPincode, parseProductUrl } from '@/lib/urlParser';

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

  it('accepts valid Instamart and Blinkit individual product URLs and requires PIN code', () => {
    const im = parseProductUrl(
      'https://www.swiggy.com/instamart/item/9XJCBD88DO?storeId=1401&sku_id=STORE_SKU_999',
    );
    expect(im.supported).toBe(true);
    if (im.supported) {
      expect(im.marketplace).toBe('instamart');
      expect(im.productId).toBe('9XJCBD88DO');
      expect(im.canonicalUrl).toBe('https://www.swiggy.com/instamart/item/9XJCBD88DO');
      expect(im.requiresPincode).toBe(true);
    }

    const imStores = parseProductUrl(
      'https://www.swiggy.com/stores/instamart/item/CTQ2SPHYA5?custom_back=false',
    );
    expect(imStores.supported).toBe(true);
    if (imStores.supported) {
      expect(imStores.marketplace).toBe('instamart');
      expect(imStores.productId).toBe('CTQ2SPHYA5');
      expect(imStores.canonicalUrl).toBe('https://www.swiggy.com/instamart/item/CTQ2SPHYA5');
      expect(imStores.requiresPincode).toBe(true);
    }

    const imSlug = parseProductUrl(
      'https://instamart.in/p/amul-high-protein-blueberry-shake-20g-protein-FRD68HUW2P',
    );
    expect(imSlug.supported).toBe(true);
    if (imSlug.supported) {
      expect(imSlug.marketplace).toBe('instamart');
      expect(imSlug.productId).toBe('FRD68HUW2P');
      expect(imSlug.canonicalUrl).toBe('https://www.swiggy.com/instamart/item/FRD68HUW2P');
      expect(imSlug.requiresPincode).toBe(true);
    }

    const blk = parseProductUrl(
      'https://blinkit.com/prn/amul-protein-blueberry-shake-20-g-protein/prid/724913?ref=search',
    );
    expect(blk.supported).toBe(true);
    if (blk.supported) {
      expect(blk.marketplace).toBe('blinkit');
      expect(blk.productId).toBe('724913');
      expect(blk.canonicalUrl).toBe(
        'https://blinkit.com/prn/amul-protein-blueberry-shake-20-g-protein/prid/724913',
      );
      expect(blk.requiresPincode).toBe(true);
    }

    expect(isValidPincode('560001')).toBe(true);
    expect(isValidPincode('110001')).toBe(true);
    expect(isValidPincode('012345')).toBe(false);
    expect(isValidPincode('56001')).toBe(false);
    expect(isValidPincode('')).toBe(false);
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
      'https://www.swiggy.com/instamart',
      'https://www.swiggy.com/instamart/search?query=amul',
      'https://www.swiggy.com/restaurants/burger-king',
      'https://blinkit.com/',
      'https://blinkit.com/s/?q=amul',
      'https://blinkit.com/cn/dairy-bread-eggs/cid/14',
    ];

    for (const url of rejected) {
      expect(parseProductUrl(url).supported).toBe(false);
    }
  });
});
