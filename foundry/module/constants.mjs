/** Foundry package id. Flags and template paths are keyed by this. */
export const MODULE_ID = "traveller-blueprint";

/** Official Mongoose Traveller ship actor type. Shipyard ships use this. */
export const SPACECRAFT_TYPE = "spacecraft";

/** Flag that marks a spacecraft as created and updatable by the Blueprint app. */
export const MANAGED_FLAG = "managed";

/** Sheet class assigned to managed spacecraft. Not the default for hand-built ships. */
export const MANAGED_SHEET_CLASS = `${MODULE_ID}.BlueprintShipSheet`;

/** Portrait and token for a new blueprint ship. A chosen image is left as it is. */
export const SHIP_ICON = "systems/mgt2e/images/tokens/spacecraft/white/free_trader.webp";

/**
 * Update option that marks a write as internal.
 * largely here to prevent annoying jumps on auto save
 */
export const SYNC_OPTION = "travelerBlueprintSync";

/** Sheet paths Foundry serves for an installed module, from the user Data directory. */
export const SHEET_TEMPLATE = `modules/${MODULE_ID}/templates/ship-sheet.html`;

/** Partials the ship sheet loads. Paths are from the Foundry Data directory. */
export const SHEET_PARTS = [
  "actor-starship-combat.html",
  "actor-starship-hardware.html",
  "actor-starship-crew.html",
  "actor-starship-bays.html"
].map((name) => `modules/${MODULE_ID}/templates/parts/${name}`);

/** Independent shipyard window. */
export const YARD_TEMPLATE = `modules/${MODULE_ID}/templates/blueprint-yard.html`;

/** World journal pack that stores designs separate from ships. */
export const DESIGN_PACK_LABEL = "Ship Designs";

/** Journal in Ship Designs that holds ship blueprint pages. */
export const SHIPS_JOURNAL_NAME = "Ships";

/** Legacy catch-all module journal. New modules go in "{n} ton modules". */
export const MODULES_JOURNAL_NAME = "Modules";

/**
 * This is to get around delete field deprecation.  
 * This was frigging annoying to figure out, just accept it.
 */
export function deleteFieldPatch(parentPath, key) {
  const ForcedDeletion = globalThis.foundry?.data?.operators?.ForcedDeletion;
  if (typeof ForcedDeletion === "function") {
    const fullPath = parentPath ? `${parentPath}.${key}` : key;
    return { [fullPath]: new ForcedDeletion() };
  }
  const legacyPath = parentPath ? `${parentPath}.-=${key}` : `-=${key}`;
  return { [legacyPath]: null };
}

/** Shared Handlebars ApplicationV2 base class for standalone module windows and dialogs. */
export const BlueprintApp = globalThis.foundry?.applications?.api?.HandlebarsApplicationMixin
  && globalThis.foundry?.applications?.api?.ApplicationV2
  ? globalThis.foundry.applications.api.HandlebarsApplicationMixin(
    globalThis.foundry.applications.api.ApplicationV2
  )
  : class {};
