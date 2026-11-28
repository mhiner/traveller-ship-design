import { MODULE_ID } from "./constants.mjs";
import { currentDesign, isManagedShip } from "./blueprint.mjs";
import { isBreakawayAttached } from "./breakaway-place.mjs";
import { blueprintFromJournal, listDesignBlueprints, listedBlueprintIds, saveDesignBlueprint } from "./design-pack.mjs";

/** True when this hull can join another: it is a breakaway hull and lists no children. */
export function isLeafBreakawayDesign(design) {
  if (!design || design.hullType === "module") return false;
  if (!(design.hullOptions ?? []).some((option) => option?.kind === "breakaway")) return false;
  return !(design.breakawayHulls ?? []).length;
}

/** True when this hull option list can carry other breakaway hulls. */
export function isBreakawayCarrier(design) {
  if (!design || design.hullType === "module") return false;
  return (design.hullOptions ?? []).some((option) => option?.kind === "breakaway");
}

/** Designs this hull points at, not including the hull itself. */
export function storedModules(design, modules = []) {
  if (!design?.id) return [];
  const catalog = [design, ...(modules ?? []).filter((row) => row?.id && row.id !== design.id)];
  const wanted = new Set();
  const seen = new Set([design.id]);
  const byId = new Map(catalog.map((row) => [row.id, row]));
  const visit = (id) => {
    if (!id || seen.has(id)) return;
    const found = byId.get(id);
    if (!found) return;
    seen.add(id);
    wanted.add(id);
    for (const hullId of found.breakawayHulls ?? []) visit(hullId);
    for (const option of found.hullOptions ?? []) {
      for (const moduleId of option.modules ?? []) visit(moduleId);
    }
    for (const dock of found.docks ?? []) visit(dock.craft);
  };
  for (const hullId of design.breakawayHulls ?? []) visit(hullId);
  for (const option of design.hullOptions ?? []) {
    for (const moduleId of option.modules ?? []) visit(moduleId);
  }
  for (const dock of design.docks ?? []) visit(dock.craft);
  return catalog.filter((row) => wanted.has(row.id));
}

/**
 * Referenced breakaway hulls, modules, and docked ships that do not yet have a pack page.
 * Nested children are included. A design already stored under its id is skipped.
 */
export function childBlueprintsToSave(design, modules = [], existingIds = new Set()) {
  return storedModules(design, modules).filter((row) =>
    row?.id && row.id !== design?.id && !existingIds.has(row.id)
  );
}

/** Create Ship Designs pages for missing child hulls. Existing pages are left as they are. */
export async function saveMissingChildBlueprints(design, modules = []) {
  const existing = await listedBlueprintIds();
  const catalog = [design, ...(modules ?? []).filter((row) => row?.id && row.id !== design?.id)];
  const created = [];
  for (const child of childBlueprintsToSave(design, catalog, existing)) {
    const extras = storedModules(child, catalog);
    const named = String(child.name ?? "").trim() ? child : { ...child, name: child.id };
    const saved = await saveDesignBlueprint(named, extras, { replace: false, children: false });
    if (!saved) continue;
    existing.add(child.id);
    created.push(saved);
  }
  return created;
}

/** Catalog used by the editor: referenced hulls plus live joinable designs. Stale leftovers are dropped. */
export function mergeJoinableCatalog(design, modules, joinable = []) {
  const stored = storedModules(design, modules);
  const seen = new Set(stored.map((row) => row.id));
  const merged = stored.map((row) => structuredClone(row));
  for (const row of joinable) {
    if (!row?.id || row.id === design?.id || seen.has(row.id)) continue;
    seen.add(row.id);
    merged.push(structuredClone(row));
  }
  return merged;
}

/**
 * Add a child design onto a carrier. `unique` refuses a second copy of the same id (ships).
 * Blueprints omit `unique` so the same design can join more than once.
 */
export function addBreakawayToDesign(parent, modules, child, options = {}) {
  if (!parent?.id || !child?.id) {
    return { error: "Open a design before joining a hull." };
  }
  if (parent.id === child.id) {
    return { error: "A hull cannot join itself." };
  }
  if (!isBreakawayCarrier(parent)) {
    return { error: "Add a breakaway hull option before joining another hull." };
  }
  if (!isLeafBreakawayDesign(child)) {
    return { error: "That hull already has hulls attached." };
  }
  const hulls = [...(parent.breakawayHulls ?? [])];
  if (options.unique && hulls.includes(child.id)) {
    return { error: "That hull is already joined to this ship." };
  }
  const extras = [child, ...(options.extras ?? [])].filter((row) => row?.id && row.id !== parent.id);
  return {
    design: { ...parent, breakawayHulls: [...hulls, child.id] },
    modules: mergeById(modules, extras)
  };
}

/** The ship this hull is currently attached to, or its spawn parent when that ship still exists. */
export function attachedCarrierId(child, ships = []) {
  const childId = child?.id;
  if (!childId) return null;
  for (const ship of ships) {
    if (!ship?.id || ship.id === childId) continue;
    if (isBreakawayAttached(ship.system?.breakawayBay?.[childId])) return ship.id;
  }
  const parentId = child?.getFlag?.(MODULE_ID, "breakawayParent") ??
    child?.flags?.[MODULE_ID]?.breakawayParent;
  if (parentId && ships.some((ship) => ship.id === parentId)) return parentId;
  return null;
}

/** True when this ship currently has an attached child hull. */
export function hasAttachedHulls(actor) {
  if ((currentDesign(actor)?.breakawayHulls ?? []).length) return true;
  return Object.values(actor?.system?.breakawayBay ?? {}).some(isBreakawayAttached);
}

/** Joinable designs for the open yard: pack blueprints when unbound, world ships when bound. */
export async function listJoinableBreakaways({ bound, currentId, listed = [] } = {}) {
  if (bound?.id) return joinableShips(bound, listed);
  return joinableBlueprints(currentId);
}

function joinableBlueprints(currentId) {
  return listDesignBlueprints().then((listed) =>
    listed
      .map((row) => row.record?.design)
      .filter((design) => design?.id && design.id !== currentId && isLeafBreakawayDesign(design))
      .map((design) => structuredClone(design))
  );
}

function joinableShips(parent, listed) {
  const taken = new Set(listed ?? []);
  const ships = worldActors();
  return ships.flatMap((actor) => {
    if (actor.id === parent.id || !isManagedShip(actor)) return [];
    const design = currentDesign(actor);
    if (!isLeafBreakawayDesign(design)) return [];
    if (hasAttachedHulls(actor)) return [];
    if (taken.has(design.id) || parent.system?.breakawayBay?.[actor.id]) return [];
    const carrier = attachedCarrierId(actor, ships);
    if (carrier && carrier !== parent.id) return [];
    const named = structuredClone(design);
    const name = String(actor.name ?? "").trim();
    if (name) named.name = name;
    return [named];
  });
}

/** An unattached world ship that already uses this design, so Update can join it instead of spawning a copy. */
export function findUnattachedWorldHull(hullId, parentId) {
  if (!hullId) return null;
  const ships = worldActors();
  return ships.find((actor) => {
    if (actor.id === parentId || !isManagedShip(actor)) return false;
    if (currentDesign(actor)?.id !== hullId) return false;
    const carrier = attachedCarrierId(actor, ships);
    return !carrier || carrier === parentId;
  }) ?? null;
}

function worldActors() {
  return [...(game.actors?.contents ?? game.actors ?? [])];
}

function mergeById(modules, extras) {
  const merged = [...(modules ?? [])].filter((row) => row?.id);
  const seen = new Set(merged.map((row) => row.id));
  for (const row of extras) {
    if (!row?.id || seen.has(row.id)) continue;
    seen.add(row.id);
    merged.push(structuredClone(row));
  }
  return merged;
}

/** Journal document from a drop, including a page drop that belongs to that journal. */
export function journalFromDrop(doc) {
  if (!doc) return null;
  if (doc.documentName === "JournalEntry" || doc.pages) return doc;
  return doc.parent?.documentName === "JournalEntry" ? doc.parent : null;
}

/** Design record stored on a dropped page or leftover journal, or null. */
export function blueprintFromDrop(doc) {
  if (!doc) return null;
  return blueprintFromJournal(doc) ?? blueprintFromJournal(journalFromDrop(doc));
}
