import { deleteFieldPatch, MODULE_ID, SYNC_OPTION } from "./constants.mjs";
import { writeActorName } from "./sync.mjs";
import {
  buildBrainCharacteristics,
  buildBrainSkills,
  projectShipBrain
} from "../dist/blueprint.js";

/** Flag key linking a spawned robot actor to its parent blueprint ship. */
export const BRAIN_PARENT_FLAG = "brainParent";

/** Default Mongoose robot portrait used when spawning a ship's brain actor. */
const ROBOT_ICON = "systems/mgt2e/icons/actors/robot.svg";

/** Item flag keys for synthetic robot options that keep MgT2eRobotSheet.calculateStats() aligned. */
const INTERFACE_ITEM_KEY = "brain:interface";
const ARMOUR_ITEM_KEY = "brain:armour";

/** Parent ship ids currently reconciling their brain actor, preventing re-entrant duplicate spawns. */
const ensuringBrain = new Set();

/** World actors list across Foundry collection shapes. */
function worldActors() {
  const list = globalThis.game?.actors?.contents ?? globalThis.game?.actors ?? [];
  return [...list];
}

/** Read a module flag from an actor or item document. */
function flag(doc, key) {
  return doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];
}

/** True when the actor is still present in `game.actors`. */
function stillPresent(actor) {
  return Boolean(actor?.id && globalThis.game?.actors?.get?.(actor.id));
}

/** True when Foundry failed an embedded write because an item id was concurrently removed. */
function missingId(error) {
  return /does not exist/i.test(String(error?.message ?? error));
}

/** True when `actor` is a spawned ship's brain robot actor. */
export function isBrainActor(actor) {
  return Boolean(actor?.type === "robot" && flag(actor, BRAIN_PARENT_FLAG));
}

/** True when `actor` is the spawned ship's brain belonging to `shipId`. */
export function isShipBrainOf(actor, shipId) {
  return Boolean(shipId && actor?.type === "robot" && flag(actor, BRAIN_PARENT_FLAG) === shipId);
}

/** Parent ship id stored on a spawned brain robot actor, or `""` when absent. */
export function brainParentId(actor) {
  return isBrainActor(actor) ? String(flag(actor, BRAIN_PARENT_FLAG) || "") : "";
}

/** All spawned brain robot actors linked to `shipId`. */
export function spawnedBrains(shipId) {
  if (!shipId) return [];
  return worldActors().filter((actor) => isShipBrainOf(actor, shipId));
}

/** Populate derived characteristic DMs and roll fields for a spawned brain robot actor. */
export function prepareBrainRobotData(actor) {
  if (!isBrainActor(actor) || !actor.system?.characteristics) return;
  const sys = actor.system;

  const chaDmBonuses = {};
  const chaBoonMap = {};
  for (const effect of actor.appliedEffects ?? []) {
    if (effect.disabled) continue;
    for (const change of effect.changes ?? []) {
      const dmMatch = change.key?.match?.(/^system\.characteristics\.(\w+)\.augdm$/);
      if (dmMatch) {
        chaDmBonuses[dmMatch[1]] = (chaDmBonuses[dmMatch[1]] ?? 0) + Number(change.value);
        continue;
      }
      const boonMatch = change.key?.match?.(/^system\.characteristics\.(\w+)\.(boon|bane)$/);
      if (boonMatch) {
        chaBoonMap[boonMatch[1]] = boonMatch[2];
      }
    }
  }

  for (const [char, entry] of Object.entries(sys.characteristics)) {
    if (!entry || typeof entry !== "object") continue;
    let value = Number(entry.value) || 0;
    if (entry.augment) value += Number(entry.augment) || 0;
    if (entry.min) value = Math.max(value, Number(entry.min) || 0);
    entry.current = value;
    let dm = typeof actor.getModifier === "function" ? actor.getModifier(value) : 0;
    if (chaDmBonuses[char]) dm += chaDmBonuses[char];
    entry.dm = dm;
    entry.boon = chaBoonMap[char] ?? null;
    sys[char] = dm;
  }

  sys.modifiers ??= {};
  sys.modifiers.physical ??= { dm: 0 };
  if (typeof actor._prepareInitiative === "function") actor._prepareInitiative(actor);
  if (typeof actor._prepareModifiers === "function") actor._prepareModifiers(actor);
}

/** Default skill table from Mongoose Traveller 2e. */
function defaultMgt2Skills() {
  const mgt2 = globalThis.CONFIG?.MGT2;
  if (typeof mgt2?.getDefaultSkills === "function") {
    return mgt2.getDefaultSkills();
  }
  return mgt2?.SKILLS ? structuredClone(mgt2.SKILLS) : {};
}

/** Clone ship ownership so everyone who controls the ship can also roll its brain's skills. */
function clonedOwnership(shipActor) {
  const raw = shipActor?.ownership;
  if (!raw || typeof raw !== "object") return {};
  return globalThis.foundry?.utils?.deepClone
    ? globalThis.foundry.utils.deepClone(raw)
    : structuredClone(raw);
}

/** Delete all brain robot actors belonging to `shipId`. */
export async function deleteShipBrains(shipId) {
  for (const brain of spawnedBrains(shipId)) {
    if (!stillPresent(brain)) continue;
    if (brain.canUserModify && !brain.canUserModify(globalThis.game?.user, "delete")) continue;
    await brain.delete();
  }
}

/** Remove `actorIds` from a ship's crew and passenger maps when present. */
async function removeCrewEntries(shipActor, actorIds) {
  if (!stillPresent(shipActor) || actorIds.length === 0) return;
  const crew = shipActor.system?.crewed?.crew ?? {};
  const passengers = shipActor.system?.crewed?.passengers ?? {};
  const patch = {};
  for (const id of actorIds) {
    if (Object.prototype.hasOwnProperty.call(crew, id)) {
      Object.assign(patch, deleteFieldPatch("system.crewed.crew", id));
    }
    if (Object.prototype.hasOwnProperty.call(passengers, id)) {
      Object.assign(patch, deleteFieldPatch("system.crewed.passengers", id));
    }
  }
  if (Object.keys(patch).length === 0) return;
  await shipActor.update(patch, { render: false, diff: true, [SYNC_OPTION]: true });
}

/** Reconcile synthetic robot option items so `MgT2eRobotSheet.calculateStats()` keeps DEX and armour. */
async function reconcileBrainOptions(brain, projected) {
  if (!stillPresent(brain)) return;
  const wanted = [];
  if (projected.interfaceOption) {
    wanted.push({
      key: INTERFACE_ITEM_KEY,
      name: projected.interfaceOption.name,
      system: {
        tl: projected.tl,
        cost: 0,
        option: {
          model: "robot",
          type: "manipulator",
          slots: 0,
          manipulators: {
            str: 0,
            dex: projected.interfaceOption.dex,
            strBonus: 0,
            dexBonus: 0
          }
        }
      }
    });
  }
  if (projected.protection > 0) {
    wanted.push({
      key: ARMOUR_ITEM_KEY,
      name: "Brain Armour",
      system: {
        tl: projected.tl,
        cost: 0,
        option: {
          model: "robot",
          type: "armour",
          slots: 0,
          armour: {
            value: projected.protection
          }
        }
      }
    });
  }

  const owned = (brain.items ?? []).filter((item) => {
    const key = flag(item, "key");
    return key === INTERFACE_ITEM_KEY || key === ARMOUR_ITEM_KEY;
  });
  const byKey = new Map(owned.map((item) => [flag(item, "key"), item]));
  const wantedKeys = new Set(wanted.map((entry) => entry.key));

  const removeIds = owned
    .filter((item) => !wantedKeys.has(flag(item, "key")) && brain.items?.get?.(item.id))
    .map((item) => item.id);
  if (removeIds.length > 0) {
    try {
      await brain.deleteEmbeddedDocuments("Item", removeIds, { render: false });
    } catch (error) {
      if (!missingId(error)) throw error;
    }
  }

  for (const spec of wanted) {
    const existing = byKey.get(spec.key);
    const live = existing?.id ? brain.items?.get?.(existing.id) : null;
    if (!live) {
      await brain.createEmbeddedDocuments("Item", [{
        name: spec.name,
        type: "option",
        system: spec.system,
        flags: { [MODULE_ID]: { key: spec.key } }
      }], { render: false });
      continue;
    }
    try {
      await live.update({
        name: spec.name,
        "system.tl": spec.system.tl,
        "system.cost": spec.system.cost,
        "system.option": spec.system.option
      }, { render: false });
    } catch (error) {
      if (!missingId(error)) throw error;
    }
  }
}

/** Reconcile the ship's crew map with whether the brain has a Ship's Brain Interface. */
async function reconcileBrainCrewEntry(shipActor, brainId, inCrew) {
  if (!stillPresent(shipActor) || !brainId) return;
  const crew = shipActor.system?.crewed?.crew ?? {};
  const passengers = shipActor.system?.crewed?.passengers ?? {};
  const inCrewNow = Object.prototype.hasOwnProperty.call(crew, brainId);
  const inPassengersNow = Object.prototype.hasOwnProperty.call(passengers, brainId);

  const patch = {};
  if (inCrew) {
    // Preserve any crew roles already assigned to the brain across design edits.
    if (!inCrewNow) {
      patch[`system.crewed.crew.${brainId}`] = {};
    }
    if (inPassengersNow) {
      Object.assign(patch, deleteFieldPatch("system.crewed.passengers", brainId));
    }
  } else {
    if (inCrewNow) {
      Object.assign(patch, deleteFieldPatch("system.crewed.crew", brainId));
    }
    if (inPassengersNow) {
      Object.assign(patch, deleteFieldPatch("system.crewed.passengers", brainId));
    }
  }

  if (Object.keys(patch).length === 0) return;
  await shipActor.update(patch, { render: false, diff: true, [SYNC_OPTION]: true });
}

/** Refresh an open Robot sheet without stealing focus when the ship design updates its brain. */
async function refreshBrainSheet(brain) {
  const sheet = brain?.sheet;
  if (!sheet?.rendered) return;
  await sheet.render(false);
}

/**
 * Create, update, or remove the custom ship's brain `robot` actor for `shipActor`,
 * and sync its membership in `shipActor.system.crewed.crew`.
 */
export async function ensureShipBrainActor(shipActor, design) {
  if (!shipActor?.id || ensuringBrain.has(shipActor.id)) return;
  ensuringBrain.add(shipActor.id);
  try {
    const projected = projectShipBrain(design);
    const existing = spawnedBrains(shipActor.id);

    if (!projected) {
      if (existing.length > 0) {
        await removeCrewEntries(shipActor, existing.map((actor) => actor.id));
        for (const extra of existing) {
          if (stillPresent(extra) && (!extra.canUserModify || extra.canUserModify(globalThis.game?.user, "delete"))) {
            await extra.delete();
          }
        }
      }
      return;
    }

    let brain = existing[0] ?? null;
    const duplicates = existing.slice(1);
    if (duplicates.length > 0) {
      await removeCrewEntries(shipActor, duplicates.map((actor) => actor.id));
      for (const extra of duplicates) {
        if (stillPresent(extra) && (!extra.canUserModify || extra.canUserModify(globalThis.game?.user, "delete"))) {
          await extra.delete();
        }
      }
    }

    const characteristics = buildBrainCharacteristics(projected, globalThis.CONFIG?.MGT2?.CHARACTERISTICS);
    const skills = buildBrainSkills(defaultMgt2Skills(), projected.skills);
    const folder = shipActor.folder?.id ?? shipActor.folder ?? null;
    const ownership = clonedOwnership(shipActor);

    if (!brain) {
      if (globalThis.Actor?.canUserCreate && !globalThis.Actor.canUserCreate(globalThis.game?.user)) return;
      const created = await globalThis.Actor.create({
        name: projected.name,
        type: "robot",
        img: ROBOT_ICON,
        folder,
        ownership,
        flags: {
          [MODULE_ID]: {
            [BRAIN_PARENT_FLAG]: shipActor.id
          }
        },
        system: {
          characteristics,
          skills,
          hits: {
            max: projected.hitsMax,
            damage: 0,
            value: projected.hitsMax
          },
          armour: {
            protection: projected.protection,
            otherProtection: 0,
            otherTypes: "",
            rad: 0
          },
          robot: {
            size: projected.size,
            slots: projected.slotsAvailable,
            tl: projected.tl,
            cost: projected.costCr,
            locomotion: "none",
            endurance: 216,
            traits: ""
          }
        }
      }, { [SYNC_OPTION]: true });
      brain = Array.isArray(created) ? created[0] : created;
    } else if (!brain.canUserModify || brain.canUserModify(globalThis.game?.user, "update")) {
      const damage = Math.max(0, Number(brain.system?.hits?.damage) || 0);
      const staleProfessionDeletes = {};
      const oldProfSpecs = brain.system?.skills?.profession?.specialities ?? {};
      const nextProfSpecs = skills.profession?.specialities ?? {};
      for (const key of Object.keys(oldProfSpecs)) {
        if (!Object.prototype.hasOwnProperty.call(nextProfSpecs, key)) {
          Object.assign(staleProfessionDeletes, deleteFieldPatch("system.skills.profession.specialities", key));
        }
      }

      await brain.update({
        folder,
        ownership,
        "system.characteristics": characteristics,
        "system.skills": skills,
        ...staleProfessionDeletes,
        "system.hits.max": projected.hitsMax,
        "system.hits.value": Math.max(0, projected.hitsMax - damage),
        "system.armour.protection": projected.protection,
        "system.robot.size": projected.size,
        "system.robot.slots": projected.slotsAvailable,
        "system.robot.tl": projected.tl,
        "system.robot.cost": projected.costCr
      }, { render: false, diff: true, [SYNC_OPTION]: true });
      await writeActorName(brain, projected.name);
    }

    if (!stillPresent(brain)) return;
    await reconcileBrainOptions(brain, projected);
    await refreshBrainSheet(brain);
    await reconcileBrainCrewEntry(shipActor, brain.id, projected.inCrew);
  } finally {
    ensuringBrain.delete(shipActor.id);
  }
}
