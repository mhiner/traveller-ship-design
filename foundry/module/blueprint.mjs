import {
  MANAGED_FLAG,
  MANAGED_SHEET_CLASS,
  MODULE_ID,
  SHIP_ICON,
  SPACECRAFT_TYPE
} from "./constants.mjs";

/** Module flags on a document. */
function moduleFlags(doc) {
  return doc?.flags?.[MODULE_ID] ?? {};
}

/** True when this actor is a Mongoose spacecraft. */
export function isShipActor(actor) {
  return actor?.type === SPACECRAFT_TYPE;
}

/**
 * True when the Shipyard created this spacecraft.
 * Hand-built official spacecraft stay unmanaged.
 */
export function isManagedShip(actor) {
  if (!actor || actor.type !== SPACECRAFT_TYPE) return false;
  const flags = moduleFlags(actor);
  if (flags[MANAGED_FLAG] === true) return true;
  return Array.isArray(flags.designs) && flags.designs.length > 0;
}

/** Design record stored on module flags. */
export function blueprintRecord(actor) {
  const flags = moduleFlags(actor);
  return {
    currentId: String(flags.currentId ?? ""),
    designs: Array.isArray(flags.designs) ? flags.designs : [],
    modules: Array.isArray(flags.modules) ? flags.modules : []
  };
}

/** Selected design, or the first saved design when the current id is missing. */
export function currentDesign(actor) {
  const record = blueprintRecord(actor);
  return record.designs.find((row) => row?.id === record.currentId) ?? record.designs[0] ?? null;
}

/**
 * True when a play-time sync should leave the actor name alone.
 * Update from the Shipyard still writes the design name.
 */
export function keepActorName(fromDesign, actorName, designName) {
  if (fromDesign) return false;
  const requested = String(actorName ?? "").trim();
  return Boolean(requested && requested !== String(designName ?? "").trim());
}

/**
 * Design record with the selected hull renamed to the actor.
 * Null when the name already matches or there is no selected design.
 */
export function recordWithActorName(record, actorName) {
  const name = String(actorName ?? "").trim();
  if (!name) return null;
  const designs = Array.isArray(record?.designs) ? record.designs : [];
  const current = designs.find((row) => row?.id === record?.currentId) ?? designs[0];
  if (!current || String(current.name ?? "").trim() === name) return null;
  return {
    currentId: current.id,
    designs: designs.map((row) => row?.id === current.id ? { ...row, name } : row),
    modules: record?.modules ?? []
  };
}

/** Actor update that writes the design onto module flags and marks the ship managed. */
export function blueprintRecordPatch(record) {
  return {
    [`flags.${MODULE_ID}.${MANAGED_FLAG}`]: true,
    [`flags.${MODULE_ID}.currentId`]: record?.currentId ?? "",
    [`flags.${MODULE_ID}.designs`]: record?.designs ?? [],
    [`flags.${MODULE_ID}.modules`]: record?.modules ?? []
  };
}

/** Clone of a design record used when creating or spawning a ship. */
function clonedBlueprintRecord(design, modules = []) {
  const current = structuredClone(design);
  const catalog = (modules ?? [])
    .filter((row) => row?.id && row.id !== current?.id)
    .map((row) => structuredClone(row));
  return {
    currentId: current?.id ?? "",
    designs: current ? [current] : [],
    modules: catalog
  };
}

/** Payload used to create a managed official spacecraft from a design. */
export function managedShipCreateData(design, modules = [], options = {}) {
  const record = clonedBlueprintRecord(design, modules);
  const name = String(options.name ?? design?.name ?? "").trim() || "Ship";
  const data = {
    name,
    type: SPACECRAFT_TYPE,
    img: options.img ?? SHIP_ICON,
    flags: {
      core: { sheetClass: MANAGED_SHEET_CLASS },
      [MODULE_ID]: {
        [MANAGED_FLAG]: true,
        currentId: record.currentId,
        designs: record.designs,
        modules: record.modules,
        ...(options.extraFlags ?? {})
      }
    },
    system: {
      settings: { autoHits: false, enforceLimits: true }
    }
  };
  if (options.folder) data.folder = options.folder;
  return data;
}
