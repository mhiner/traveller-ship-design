import type {
  AdvancedDesign,
  ArmouredBulkhead,
  DesignLine,
} from "../design.ts";
import { round2, round3, sheetLine } from "./shared.ts";

/** High Guard armoured bulkheads take 10% of the protected compartment. */
export const BULKHEAD_TON_FRACTION = 0.1;

/** MCr 0.2 per ton of bulkhead, which is Cr200,000. */
export const BULKHEAD_COST_PER_TON = 0.2;

export interface BulkheadArea {
  key: string;
  label: string;
  tons: number;
}

/** Fitted compartments that can take an armoured bulkhead, in sheet order. */
export function bulkheadAreas(lines: readonly DesignLine[]): BulkheadArea[] {
  const grouped: BulkheadArea[] = [];
  const index = new Map<string, number>();
  for (const line of lines) {
    if (line.role === "bulkhead" || !line.area || line.tons <= 0) continue;
    const found = index.get(line.area);
    if (found == null) {
      index.set(line.area, grouped.length);
      grouped.push({ key: line.area, label: line.name, tons: line.tons });
      continue;
    }
    grouped[found].tons = round2(grouped[found].tons + line.tons);
  }
  const totals = new Map<string, number>();
  for (const area of grouped) {
    totals.set(area.label, (totals.get(area.label) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return grouped.map((area) => {
    const number = (seen.get(area.label) ?? 0) + 1;
    seen.set(area.label, number);
    const label = (totals.get(area.label) ?? 0) > 1
      ? `${area.label} ${number}`
      : area.label;
    return { ...area, label };
  });
}

export function bulkheadQuote(
  itemTons: number,
): { tons: number; cost: number } {
  const tons = round2(itemTons * BULKHEAD_TON_FRACTION);
  return { tons, cost: round3(tons * BULKHEAD_COST_PER_TON) };
}

/** Drops bulkheads whose compartment is no longer fitted. */
export function currentBulkheads(
  entries: readonly ArmouredBulkhead[] | undefined,
  areas: readonly BulkheadArea[],
): ArmouredBulkhead[] {
  const keys = new Set(areas.map((area) => area.key));
  return (entries ?? []).filter((entry) => keys.has(entry.target));
}

export function buildBulkheads(
  design: AdvancedDesign,
  lines: readonly DesignLine[],
): DesignLine[] {
  const areas = new Map(
    bulkheadAreas(lines).map((area) => [area.key, area]),
  );
  const seen = new Set<string>();
  const result: DesignLine[] = [];
  for (const entry of design.armouredBulkheads ?? []) {
    if (seen.has(entry.target)) continue;
    seen.add(entry.target);
    const area = areas.get(entry.target);
    if (!area) continue;
    const quoted = bulkheadQuote(area.tons);
    if (quoted.tons <= 0) continue;
    result.push(sheetLine("bulkhead", {
      name: `Armoured bulkhead (${area.label})`,
      tons: quoted.tons,
      cost: quoted.cost,
      area: entry.target,
    }));
  }
  return result;
}
