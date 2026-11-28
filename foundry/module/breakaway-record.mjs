/**
 * Handle updates to a child design that is part of a breakaway hull.  The design is kept in the child ship actor and the parent as a attached design so we need to update both.
 */

/** Design ids named directly on this hull. Nested catalogs are supplied separately. */
function listedIds(design) {
  const ids = new Set();
  for (const id of design?.breakawayHulls ?? []) {
    if (id) ids.add(id);
  }
  for (const option of design?.hullOptions ?? []) {
    for (const id of option?.modules ?? []) {
      if (id) ids.add(id);
    }
  }
  return ids;
}

/** Replace `oldId` at `slotIndex` when that slot still names it, otherwise the first match. */
function retargetSlot(list, oldId, newId, slotIndex) {
  if (!Array.isArray(list) || oldId === newId) return list;
  const next = [...list];
  const index = Number(slotIndex) || 0;
  if (next[index] === oldId) {
    next[index] = newId;
    return next;
  }
  const at = next.indexOf(oldId);
  if (at >= 0) next[at] = newId;
  return next;
}

/** Point one modular bay at the child's new design id. */
function retargetModularSlot(options, oldId, newId, slotIndex) {
  if (!Array.isArray(options) || oldId === newId) return options;
  let modular = -1;
  let replaced = false;
  const next = options.map((option) => {
    if (option?.kind !== "modular") return option;
    modular += 1;
    const modules = [...(option.modules ?? [])];
    if (modular === slotIndex && modules[0] === oldId) {
      replaced = true;
      modules[0] = newId;
      return { ...option, modules };
    }
    return option;
  });
  if (replaced) return next;
  return options.map((option) => {
    if (!option?.modules?.includes(oldId)) return option;
    return {
      ...option,
      modules: option.modules.map((id) => (id === oldId ? newId : id))
    };
  });
}

/** Put `design` in the catalog, replacing a row that already has that id. */
function upsertDesign(modules, design, parentId) {
  if (!design?.id || design.id === parentId) return modules;
  const copy = structuredClone(design);
  const at = modules.findIndex((row) => row?.id === copy.id);
  if (at >= 0) modules[at] = copy;
  else modules.push(copy);
  return modules;
}

/**
 * Parent blueprint after a spawned child was updated.
 * The child's name is copied onto the catalog. A new design id replaces the old
 * slot on the parent hull and drops the previous catalog row.
 */
export function parentRecordFromChildUpdate(record, childRef, design, extras = []) {
  if (!record || !design?.id) return null;
  const oldId = String(childRef?.oldId ?? "").trim() || design.id;
  const designs = structuredClone(record.designs ?? []);
  const current = designs.find((row) => row?.id === record.currentId) ?? designs[0] ?? null;
  const slotIndex = Number(childRef?.slotIndex) || 0;
  const kind = childRef?.kind === "module" ? "module" : "breakaway";
  if (current && oldId !== design.id) {
    if (kind === "module") {
      current.hullOptions = retargetModularSlot(current.hullOptions, oldId, design.id, slotIndex);
    } else {
      current.breakawayHulls = retargetSlot(current.breakawayHulls, oldId, design.id, slotIndex);
    }
  }
  const previous = (record.modules ?? []).find((row) => row?.id === oldId);
  const stale = listedIds(previous);
  const keep = new Set([design.id, ...listedIds(design)]);
  for (const extra of extras) {
    if (extra?.id) keep.add(extra.id);
  }
  const modules = structuredClone(record.modules ?? []).filter((row) => {
    if (!row?.id) return false;
    if (row.id === oldId && oldId !== design.id) return false;
    if (stale.has(row.id) && !keep.has(row.id)) return false;
    return true;
  });
  upsertDesign(modules, design, record.currentId);
  for (const extra of extras) upsertDesign(modules, extra, record.currentId);
  return {
    currentId: record.currentId,
    designs,
    modules
  };
}
