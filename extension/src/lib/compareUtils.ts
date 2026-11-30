import type { CompareRow, RecentInvestigationItem } from './apiClient';

const COMPARABLE_CATEGORIES = new Set([
  'smartphones',
  'printers',
  'laptops',
  'televisions',
  'air_conditioners',
  'refrigerators',
  'washing_machines',
  'water_purifiers',
  'audio_wearables',
  'packaged_food',
]);

const CATEGORY_PLURAL_LABELS: Record<string, string> = {
  smartphones: 'smartphones',
  printers: 'printers',
  laptops: 'laptops',
  televisions: 'televisions',
  air_conditioners: 'air conditioners',
  refrigerators: 'refrigerators',
  washing_machines: 'washing machines',
  water_purifiers: 'water purifiers',
  audio_wearables: 'audio & wearables',
  packaged_food: 'packaged food',
};

const CATEGORY_SINGULAR_LABELS: Record<string, string> = {
  smartphones: 'Smartphone',
  printers: 'Printer',
  laptops: 'Laptop',
  televisions: 'TV',
  air_conditioners: 'AC',
  refrigerators: 'Refrigerator',
  washing_machines: 'Washing Machine',
  water_purifiers: 'Water Purifier',
  audio_wearables: 'Audio',
  packaged_food: 'Packaged Food',
};

export function isItemCategoryAvailable(item: {
  category?: string | null;
  category_available?: boolean;
}): boolean {
  if (item.category_available === false) return false;
  const norm = (item.category ?? '').trim().toLowerCase();
  return COMPARABLE_CATEGORIES.has(norm);
}

export function formatCategoryPlural(category: string): string {
  const norm = category.trim().toLowerCase();
  return CATEGORY_PLURAL_LABELS[norm] ?? norm.replace(/_/g, ' ');
}

export function formatCategorySingular(category: string): string {
  const norm = category.trim().toLowerCase();
  return CATEGORY_SINGULAR_LABELS[norm] ?? norm.replace(/_/g, ' ');
}

export function getSelectedAnchorCategory(
  recent: RecentInvestigationItem[],
  selectedIds: string[],
): string | null {
  if (selectedIds.length === 0) return null;
  const first = recent.find((r) => r.investigation_id === selectedIds[0]);
  if (!first || !isItemCategoryAvailable(first)) return null;
  return first.category;
}

export function getEligibleRecentItems(
  recent: RecentInvestigationItem[],
  anchorCategory: string | null,
): {
  eligible: RecentInvestigationItem[];
  unavailable: RecentInvestigationItem[];
} {
  const comparable = recent.filter((item) => isItemCategoryAvailable(item));
  const unavailable = recent.filter((item) => !isItemCategoryAvailable(item));

  if (anchorCategory) {
    return {
      eligible: comparable.filter((item) => item.category === anchorCategory),
      unavailable: [],
    };
  }

  return { eligible: comparable, unavailable };
}

export type CompareDomainMode = 'food' | 'tech' | 'all';

export function filterRecentByDomain(
  recent: RecentInvestigationItem[],
  mode: CompareDomainMode,
): RecentInvestigationItem[] {
  if (mode === 'food') {
    return recent.filter(
      (item) => (item.category ?? '').trim().toLowerCase() === 'packaged_food',
    );
  }
  if (mode === 'tech') {
    return recent.filter(
      (item) => (item.category ?? '').trim().toLowerCase() !== 'packaged_food',
    );
  }
  return recent;
}

export function pickInitialSameCategoryPair(
  recent: RecentInvestigationItem[],
  preferredCategory?: string | null,
): string[] {
  const byCategory = new Map<string, RecentInvestigationItem[]>();
  for (const item of recent) {
    if (!isItemCategoryAvailable(item)) continue;
    const list = byCategory.get(item.category) ?? [];
    list.push(item);
    byCategory.set(item.category, list);
  }

  if (preferredCategory) {
    const preferred = byCategory.get(preferredCategory);
    if (preferred && preferred.length >= 2) {
      return [preferred[0].investigation_id, preferred[1].investigation_id];
    }
  }

  for (const list of byCategory.values()) {
    if (list.length >= 2) {
      return [list[0].investigation_id, list[1].investigation_id];
    }
  }
  return [];
}

export function isMissingCellValue(value: string | null | undefined): boolean {
  if (!value) return true;
  const norm = value.trim().toLowerCase();
  return (
    norm === '' ||
    norm === '—' ||
    norm === '-' ||
    norm === '--' ||
    norm === 'n/a' ||
    norm === 'na' ||
    norm === 'none' ||
    norm === 'unknown'
  );
}

export function filterNonEmptyCompareRows(rows: CompareRow[]): CompareRow[] {
  return rows.filter((row) =>
    Object.values(row.values).some((val) => !isMissingCellValue(val)),
  );
}
