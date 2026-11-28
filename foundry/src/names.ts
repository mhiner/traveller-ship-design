import type { AdvancedDesign } from "../../src/design.ts";
import { isolateDesigns } from "./identity.ts";

/**
 * Actor name when the ship is bound, otherwise the design name.
 * A renamed ship is what Update writes, so the Shipyard has to show that name.
 */
export function boundDesignName(designName: string, actorName: string): string {
  const actor = actorName.trim();
  return actor || designName.trim();
}

/**
 * A copy of the open design with a new id and the name the user chose.
 * Used by Create ship and Copy Blueprint. The editor draft is left unchanged.
 */
export function namedIsolatedRecord(
  design: AdvancedDesign,
  modules: readonly AdvancedDesign[],
  name: string
): { design: AdvancedDesign; modules: AdvancedDesign[] } | null {
  const nextName = name.trim();
  if (!design?.id || !nextName) return null;
  const catalog = isolateDesigns([
    design,
    ...modules.filter((row) => row?.id && row.id !== design.id)
  ]);
  const current = catalog[0];
  if (!current) return null;
  return {
    design: { ...current, name: nextName },
    modules: catalog.slice(1)
  };
}
