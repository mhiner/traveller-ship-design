import { BlueprintShipSheet, projectInstalled } from "./sheet.mjs";
import { deleteFieldPatch, MODULE_ID, SHEET_PARTS, SHIP_ICON, SPACECRAFT_TYPE, SYNC_OPTION, YARD_TEMPLATE } from "./constants.mjs";
import { blueprintRecord, blueprintRecordPatch, isManagedShip, keepActorName, recordWithActorName } from "./blueprint.mjs";
import { deliverDesign, editingDesign, openBlueprintYard, syncYardActorName } from "./yard.mjs";
import { adoptSpawnedDesigns, makeIndependent, publishBreakawayDesign, separateSharedActors } from "./breakaway-actors.mjs";
import { brainParentId, deleteShipBrains, isBrainActor, isShipBrainOf, prepareBrainRobotData } from "./brain-actors.mjs";
import { shareAttachedSystems } from "./breakaway-place.mjs";
import { syncShipRoute } from "./jump-route.mjs";
import { handleShipClockAdvance, processFuelForClock, registerFuelClockHooks, registerFuelClockSettings } from "./calendar.mjs";
import { guardShipCargoPreCreate, splitCreatedShipCargo } from "./cargo-spaces.mjs";
import { withActorType } from "./wrap.mjs";
import { registerBlueprintJournalHooks } from "./journal-pages.mjs";

Hooks.once("init", () => {
  const Base = CONFIG.Actor.documentClass;
  // The document class subclasses the system actor, so Mongoose must already be loaded.
  if (typeof Base.prototype._prepareSpacecraftData !== "function") {
    console.error(
      `${MODULE_ID} loaded before Mongoose Traveller. Enable the mgt2e system.`
    );
    return;
  }

  /** Actor document with ship's brain helpers and Shipyard default artwork. */
  class BlueprintActor extends Base {
    /** A new Shipyard spacecraft uses the free-trader token. Other actors keep the system artwork. */
    static getDefaultArtwork(actorData) {
      if (actorData?.type !== SPACECRAFT_TYPE || actorData?.flags?.[MODULE_ID]?.managed !== true) {
        return super.getDefaultArtwork(actorData);
      }
      return { img: SHIP_ICON, texture: { src: SHIP_ICON } };
    }

    /** Derived characteristic DMs for spawned ship's brain robot actors. */
    prepareDerivedData() {
      super.prepareDerivedData();
      prepareBrainRobotData(this);
    }

    /** Expose characteristic DMs on roll data for spawned ship's brain robot actors. */
    _getTravellerRollData(data) {
      super._getTravellerRollData(data);
      if (isBrainActor(this) && data?.characteristics) {
        for (const [key, entry] of Object.entries(data.characteristics)) {
          data[key] = entry.dm ?? -3;
        }
      }
    }
  }

  CONFIG.Actor.documentClass = BlueprintActor;
  // Hull options the design can write. The system table does not know these tokens.
  const hulls = CONFIG.MGT2?.SPACECRAFT_HULLS;
  if (hulls) {
    hulls.adjustableHull = { tonPc: 5, conflict: ["adjustableHull15"] };
    hulls.adjustableHull15 = { tonPc: 1, conflict: ["adjustableHull"] };
    hulls.moduleHull = { conflict: ["light", "reinforced"] };
    for (const token of ["light", "reinforced"]) {
      const conflict = hulls[token]?.conflict ?? [];
      if (!conflict.includes("moduleHull")) conflict.push("moduleHull");
      hulls[token].conflict = conflict;
    }
  }
  Actors.registerSheet(MODULE_ID, BlueprintShipSheet, {
    types: [SPACECRAFT_TYPE],
    makeDefault: false,
    label: "Shipyard"
  });

  Handlebars?.registerHelper?.("isShipBrain", (ship, crewMember) =>
    isShipBrainOf(crewMember, ship?.id ?? ship?._id)
  );
  registerFuelClockSettings();
  registerYardKeybinding();
  registerBlueprintJournalHooks();
  void foundry.applications.handlebars.loadTemplates([...SHEET_PARTS, YARD_TEMPLATE]);
  void patchSystemSheets();
});

/** Client keybinding with no default key. Configure it under Configure Controls. */
function registerYardKeybinding() {
  game.keybindings?.register?.(MODULE_ID, "openYard", {
    name: "TRAVELER_BLUEPRINT.OpenYard",
    hint: "TRAVELER_BLUEPRINT.OpenYardHint",
    editable: [],
    onDown: () => {
      openBlueprintYard();
      return true;
    }
  });
}

Hooks.once("ready", () => {
  registerFuelClockHooks();
  void separateSharedActors().then(() => processFuelForClock());
});

/** A duplicated ship gets its own design ids. Spawned hulls are created with SYNC_OPTION and stay linked. */
Hooks.on("createActor", (actor, options) => {
  if (isManagedShip(actor)) void processFuelForClock();
  if (!isManagedShip(actor) || options?.[SYNC_OPTION]) return;
  void makeIndependent(actor).then((changed) => {
    if (changed) return syncShip(actor);
  });
});

/** True when this update writes or clears the ship's current system. */
function movedSystem(changes) {
  const flags = changes?.flags?.[MODULE_ID];
  if (!flags || typeof flags !== "object") return false;
  return Object.prototype.hasOwnProperty.call(flags, "currentSystem") ||
    Object.prototype.hasOwnProperty.call(flags, "-=currentSystem");
}

/** Dropping a carried hull clears it from every ship that still lists it, then reprojects those ships. */
Hooks.on("deleteActor", (actor) => {
  if (!actor?.id) return;
  if (isManagedShip(actor)) {
    void processFuelForClock();
    void deleteShipBrains(actor.id);
  }
  if (isBrainActor(actor)) {
    const parent = game.actors?.get?.(brainParentId(actor));
    if (isManagedShip(parent)) {
      const crewPatch = {};
      if (parent.system?.crewed?.crew?.[actor.id]) {
        Object.assign(crewPatch, deleteFieldPatch("system.crewed.crew", actor.id));
      }
      if (parent.system?.crewed?.passengers?.[actor.id]) {
        Object.assign(crewPatch, deleteFieldPatch("system.crewed.passengers", actor.id));
      }
      if (Object.keys(crewPatch).length > 0) {
        void parent.update(crewPatch, { [SYNC_OPTION]: true });
      }
    }
  }
  const ships = game.actors?.filter?.(() => true) ?? [];
  for (const ship of ships) {
    if (!isManagedShip(ship)) continue;
    const patch = {};
    if (ship.system?.moduleBay?.[actor.id]) {
      Object.assign(patch, deleteFieldPatch("system.moduleBay", actor.id));
    }
    if (ship.system?.breakawayBay?.[actor.id]) {
      Object.assign(patch, deleteFieldPatch("system.breakawayBay", actor.id));
    }
    if (Object.keys(patch).length === 0) continue;
    void ship.update(patch, { render: false, [SYNC_OPTION]: true }).then(() => syncShip(ship));
  }
});

/** Play-time updates. Our own writes set SYNC_OPTION and stop here. */
Hooks.on("updateActor", (actor, changes, options, userId) => {
  handleShipClockAdvance(actor, changes);
  if (changes?.system?.docks || changes?.system?.breakawayBay || changes?.system?.moduleBay) {
    void processFuelForClock();
  }
  if (isManagedShip(actor) && movedSystem(changes)) {
    void shareAttachedSystems(actor);
    if (!userId || !game.user?.id || userId === game.user.id) void syncShipRoute(actor);
  }
  if (isManagedShip(actor) && Object.prototype.hasOwnProperty.call(changes, "name")) {
    syncYardActorName(actor);
    if (!options?.[SYNC_OPTION]) void adoptStoredDesignName(actor);
  }
  if (!isManagedShip(actor) || options?.[SYNC_OPTION]) return;
  const hits = Number(actor.system?.hits?.value);
  if (changes?.system?.hits && hits < 1 && typeof actor.setDestroyedEffect === "function") {
    actor.setDestroyedEffect(true);
  }
  void refreshCarriers(actor);
});

/** Write a renamed actor onto its stored design so later Update and play-time sync keep that name. */
async function adoptStoredDesignName(actor) {
  const next = recordWithActorName(blueprintRecord(actor), actor.name);
  if (!next) return;
  await actor.update(blueprintRecordPatch(next), { [SYNC_OPTION]: true });
  const design = next.designs.find((row) => row?.id === next.currentId) ?? next.designs[0];
  if (design) await publishBreakawayDesign(actor, design);
}

Hooks.on("preCreateItem", (item, data, options) => guardShipCargoPreCreate(item, data, options));

Hooks.on("createItem", (item, options, userId) => {
  void splitCreatedShipCargo(item, options, userId);
});

/** Rebuild the actor from its stored design or the open yard draft. */
export async function syncShip(actor, options = {}) {
  if (!isManagedShip(actor)) return;
  const record = blueprintRecord(actor);
  const stored = record.designs.find((design) => design.id === record.currentId) ??
    record.designs[0] ??
    null;
  const live = options.fromDesign ? null : editingDesign(actor.id);
  const source = options.fromDesign ? structuredClone(stored) : (live?.design ?? stored);
  if (!source) return;
  const keepName = keepActorName(options.fromDesign === true, actor.name, source.name);
  let design = source;
  let modules = (options.fromDesign ? record.modules : (live?.modules ?? record.modules))
    ?.filter((row) => row?.id !== design.id) ?? [];
  if (!options.fromDesign) {
    const adopted = adoptSpawnedDesigns(actor, [design, ...modules], (child) =>
      editingDesign(child.id)?.design ?? null
    );
    design = adopted[0] ?? design;
    modules = adopted.slice(1);
  }
  const projection = await projectInstalled(
    actor,
    design,
    [design, ...modules],
    "",
    {
      pushDesigns: options.fromDesign === true,
      keepName,
      failure: "could not apply the design"
    }
  );
  if (!projection) return;
  deliverDesign(actor.id, design, modules);
}

/** A carried module or breakaway changed. Reproject every ship that has it aboard. */
async function refreshCarriers(moduleActor) {
  const ships = game.actors?.filter?.(() => true) ?? game.actors ?? [];
  for (const ship of ships) {
    if (ship?.id === moduleActor.id || !isManagedShip(ship)) continue;
    const carried = ship.system?.moduleBay?.[moduleActor.id] ||
      ship.system?.breakawayBay?.[moduleActor.id];
    if (!carried) continue;
    await syncShip(ship);
  }
}

/** System dialogs treat a ship's brain as an NPC for skill rolls. */
async function patchSystemSheets() {
  try {
    const skillDialog = await import("/systems/mgt2e/module/helpers/skill-dialog.mjs");
    const originalRollClick = skillDialog.MgT2SkillDialog.prototype.onRollClick;
    skillDialog.MgT2SkillDialog.prototype.onRollClick = function (event, html) {
      if (isBrainActor(this.actor)) {
        return withActorType(this.actor, "npc", () => originalRollClick.call(this, event, html));
      }
      return originalRollClick.call(this, event, html);
    };
  } catch (error) {
    console.warn(`${MODULE_ID} could not patch brain skill dialog rolls`, error);
  }

  try {
    const v2Sheet = await import("/systems/mgt2e/module/sheets/v2/MgT2eActorV2.mjs");
    const originalRollCheck = v2Sheet.MgT2eActorV2.prototype.onRollCheck;
    v2Sheet.MgT2eActorV2.prototype.onRollCheck = function (event, target) {
      if (isBrainActor(this.document) && event?.target?.dataset?.rolltype === "skill") {
        const skillId = event.target.dataset.skill;
        const specId = event.target.dataset.spec;
        const skillFqn = skillId + (specId ? `.${specId}` : "");
        return withActorType(this.document, "npc", () =>
          game.mgt2e.rollSkillMacro(skillFqn, { actor: this.document })
        );
      }
      return originalRollCheck.call(this, event, target);
    };
  } catch (error) {
    console.warn(`${MODULE_ID} could not patch brain sheet skill rolls`, error);
  }
}

Hooks.on("getSceneControlButtons", (controls) => {
  const tool = {
    name: "blueprint",
    title: game.i18n?.localize?.("TRAVELER_BLUEPRINT.Yard") || "Shipyard",
    icon: "fa-solid fa-drafting-compass",
    button: true,
    order: 100,
    visible: true,
    onChange: () => openBlueprintYard(),
    onClick: () => openBlueprintYard()
  };
  if (Array.isArray(controls)) {
    const group = controls.find((entry) => entry.name === "notes");
    group?.tools?.push(tool);
    return;
  }
  if (controls.notes?.tools) controls.notes.tools.blueprint = tool;
});
