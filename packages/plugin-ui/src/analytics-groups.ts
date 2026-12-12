import type { WorkRecord } from "./data";

/** Count only visible primitive categories. An absent field may be permission-filtered. */
export function categoryCounts(records: readonly WorkRecord[], field: string) {
  const groups = new Map<string, number>();
  for (const row of records) {
    if (!Object.hasOwn(row, field)) continue;
    const value = row[field];
    if (!["string", "boolean", "number"].includes(typeof value)) continue;
    const category = String(value).trim();
    if (!category) continue;
    groups.set(category, (groups.get(category) ?? 0) + 1);
  }
  const total = [...groups.values()].reduce((n, v) => n + v, 0);
  return [...groups]
    .map(([category, count]) => ({
      category,
      count,
      percentage: (100 * count) / total,
    }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}
