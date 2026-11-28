import { deleteFieldPatch, MODULE_ID, SYNC_OPTION } from "./constants.mjs";
import { sameSystem, shipSystem, storedPlace } from "./breakaway-place.mjs";

/** Read the stored jump route from the ship actor, or an empty array when absent. */
export function storedRoute(actor) {
  const raw = actor?.getFlag?.(MODULE_ID, "jumpRoute") ?? actor?.flags?.[MODULE_ID]?.jumpRoute;
  if (!Array.isArray(raw)) return [];
  return raw.map(storedPlace).filter(Boolean);
}

/**
 * Compute the flag patch for a stored jump route when the ship moves to `current`.
 * - No route stored: returns null.
 * - Ship left the route or reached the final stop: clears jumpRoute and targetSystem.
 * - Ship is at an intermediate stop: trims passed stops and sets targetSystem to the next stop.
 * Returns null when the actor already matches the desired state.
 */
export function routeAdvancePatch(actor, current) {
  const route = storedRoute(actor);
  if (route.length === 0) return null;
  const place = storedPlace(current);
  const index = place ? route.findIndex((stop) => sameSystem(stop, place)) : -1;
  if (index < 0 || index >= route.length - 1) {
    return {
      ...deleteFieldPatch(`flags.${MODULE_ID}`, "jumpRoute"),
      ...deleteFieldPatch(`flags.${MODULE_ID}`, "targetSystem")
    };
  }
  const remaining = route.slice(index);
  const next = remaining[1];
  const existingTarget = storedPlace(
    actor?.getFlag?.(MODULE_ID, "targetSystem") ?? actor?.flags?.[MODULE_ID]?.targetSystem
  );
  const patch = {};
  if (remaining.length !== route.length) {
    patch[`flags.${MODULE_ID}.jumpRoute`] = remaining;
  }
  if (!sameSystem(existingTarget, next)) {
    patch[`flags.${MODULE_ID}.targetSystem`] = next;
    Object.assign(patch, deleteFieldPatch(`flags.${MODULE_ID}`, "jumpPrepped"));
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Sync a ship's stored jump route after its current system changed externally. */
export async function syncShipRoute(actor) {
  const patch = routeAdvancePatch(actor, shipSystem(actor));
  if (!patch) return;
  await actor.update(patch, { [SYNC_OPTION]: true });
}
