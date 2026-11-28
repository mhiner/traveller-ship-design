import { deleteFieldPatch, MODULE_ID, SYNC_OPTION } from "./constants.mjs";
/**
 * Breakaway hulls have some unique challenges.  one of them is updating and traking the locations of the various hulls.  
 * When attached they should change together, when detached they should be updated separately. 
 * Finally when a parent and child are in different systems they should not be able to join.
 */


/** A stored sector and hex. A place needs both. */
export function storedPlace(value) {
  if (!value || typeof value !== "object") return null;
  const sector = String(value.sector ?? "").trim();
  const hex = String(value.hex ?? "").trim();
  if (!sector || !hex) return null;
  const worldX = Number(value.worldX);
  const worldY = Number(value.worldY);
  return {
    name: String(value.name ?? "").trim(),
    sector,
    hex,
    worldX: Number.isFinite(worldX) ? worldX : null,
    worldY: Number.isFinite(worldY) ? worldY : null
  };
}

/** True when both places name the same system. Two empty places match. */
export function sameSystem(left, right) {
  if (!left || !right) return !left && !right;
  return left.sector.toLowerCase() === right.sector.toLowerCase() &&
    left.hex.toLowerCase() === right.hex.toLowerCase();
}

/** The ship's current system, or null when it has not been set. */
export function shipSystem(actor) {
  return storedPlace(actor?.getFlag?.(MODULE_ID, "currentSystem") ?? actor?.flags?.[MODULE_ID]?.currentSystem);
}

/** A bay entry is attached unless it was explicitly detached. A missing entry is not attached. */
export function isBreakawayAttached(entry) {
  if (entry == null || entry === false || entry === 0) return false;
  if (typeof entry !== "object") return true;
  return entry.attached !== false;
}

/**
 * True when this hull may join the parent.
 * A hull with no system adopts the parent's. A hull already in another system may not.
 */
export function canAttachBreakaway(parent, child) {
  const childPlace = shipSystem(child);
  const parentPlace = shipSystem(parent);
  if (!childPlace || !parentPlace) return true;
  return sameSystem(parentPlace, childPlace);
}

/** Copy the parent's current system onto each attached breakaway hull, including nested hulls. */
export async function shareAttachedSystems(parent) {
  const place = shipSystem(parent);
  await writeSystem(parent, place, new Set([parent?.id].filter(Boolean)));
}

/** Write one system onto attached hulls that do not already have it. */
async function writeSystem(actor, place, seen) {
  const bay = actor?.system?.breakawayBay ?? {};
  for (const [id, entry] of Object.entries(bay)) {
    if (!isBreakawayAttached(entry) || seen.has(id)) continue;
    seen.add(id);
    const child = game.actors?.get?.(id);
    if (!child) continue;
    if (!sameSystem(shipSystem(child), place)) {
      await child.update(
        place
          ? {
            [`flags.${MODULE_ID}.currentSystem`]: place,
            ...deleteFieldPatch(`flags.${MODULE_ID}`, "jumpPrepped")
          }
          : {
            ...deleteFieldPatch(`flags.${MODULE_ID}`, "currentSystem"),
            ...deleteFieldPatch(`flags.${MODULE_ID}`, "jumpPrepped")
          },
        { render: false, [SYNC_OPTION]: true }
      );
    }
    await writeSystem(child, place, seen);
  }
}
