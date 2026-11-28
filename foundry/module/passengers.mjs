import { generateNpc } from "/systems/mgt2e/module/helpers/utils/npcgen-utils.mjs";
import { BlueprintApp, deleteFieldPatch, MODULE_ID, SYNC_OPTION } from "./constants.mjs";
import { depositShipFunds } from "./bank.mjs";
import { ensureTradeItem, marketItem } from "./market.mjs";
import {
  assignBerths,
  listPassengers,
  passageGrade,
  passengerIncomeDescription,
  seatsOpen
} from "../dist/blueprint.js";

// Route passenger window.
const PASSENGERS_TEMPLATE = `modules/${MODULE_ID}/templates/passengers.html`;
// Passenger count prompt.
const COUNT_TEMPLATE = `modules/${MODULE_ID}/templates/market-tons.html`;
// Folder used by mgt2e for generated passengers.
const PASSENGER_FOLDER = "NPC Passengers";
// One open passenger window per ship actor id.
const apps = new Map();

/** Shows a Foundry warning toast when notifications are available. */
function warn(message) {
  ui.notifications?.warn(message);
}

/** Shows a Foundry info toast when notifications are available. */
function notice(message) {
  ui.notifications?.info(message);
}

/** Deep-cloned passenger flag from the ship's trade item. */
export function passengerRecord(actor) {
  const item = marketItem(actor);
  const stored = item?.getFlag(MODULE_ID, "passengers");
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return null;
  return foundry.utils.deepClone(stored);
}

/** True when the stored passenger roll matches this origin and destination. */
function sameRoute(record, origin, destination) {
  return Boolean(record)
    && record.originSector === origin.sector
    && record.originHex === origin.hex
    && record.destSector === destination.sector
    && record.destHex === destination.hex;
}

/** Stores the passenger flag on the trade item and refreshes any open window. */
async function storePassengers(actor, record) {
  const item = await ensureTradeItem(actor);
  if (!item) return null;
  await item.update({ [`flags.${MODULE_ID}.passengers`]: record }, { [SYNC_OPTION]: true });
  apps.get(actor.id)?.render();
  return record;
}

/** Clears unbooked passenger offers on jump and refreshes any open window. */
export async function clearPassengers(actor) {
  const item = marketItem(actor);
  if (!item?.getFlag(MODULE_ID, "passengers")) return;
  await item.update(deleteFieldPatch(`flags.${MODULE_ID}`, "passengers"), { [SYNC_OPTION]: true });
  apps.get(actor.id)?.render();
}

/** Active Traveller Astrogation API when worldProfile and systemsWithin are present. */
function astrogationApi() {
  const mod = game.modules?.get("traveller-astrogation");
  if (!mod?.active || typeof mod.api?.worldProfile !== "function") return null;
  if (typeof mod.api?.systemsWithin !== "function") return null;
  return mod.api;
}

/** Dice adapter backed by Foundry's Die term. */
function foundryDice() {
  const Die = foundry?.dice?.terms?.Die;
  return {
    die(faces) {
      const sides = Math.max(1, Math.trunc(Number(faces) || 1));
      if (Die) {
        const face = new Die({ faces: sides }).randomFace();
        if (Number.isFinite(face) && face >= 1) return face;
      }
      const uniform = CONFIG?.Dice?.randomUniform?.() ?? Math.random();
      return 1 + Math.floor(uniform * sides);
    }
  };
}

/** Normalizes a stored system flag into sector, hex, and coordinates. */
function place(value) {
  if (!value || typeof value !== "object") return null;
  const sector = String(value.sector ?? "").trim();
  const hex = String(value.hex ?? "").trim();
  if (!sector || !hex) return null;
  const worldX = Number(value.worldX);
  const worldY = Number(value.worldY);
  return {
    name: String(value.name ?? ""),
    sector,
    hex,
    worldX: Number.isFinite(worldX) ? worldX : null,
    worldY: Number.isFinite(worldY) ? worldY : null
  };
}

/** Reads one endpoint world profile for passenger traffic. */
async function passengerWorld(api, stored) {
  let profile = null;
  try {
    profile = await api.worldProfile(stored.sector, stored.hex);
  } catch (error) {
    console.error(`${MODULE_ID} could not read a passenger world`, error);
    return { world: null, warning: "A passenger world could not be read." };
  }
  if (!profile || profile.population === null) {
    return { world: null, warning: "A passenger world has no usable population." };
  }
  const zone = profile.zone === "amber" ? "Amber" : profile.zone === "red" ? "Red" : "";
  return {
    world: {
      name: profile.name || stored.name || `${stored.sector} ${stored.hex}`,
      sector: profile.sector || stored.sector,
      hex: profile.hex || stored.hex,
      population: profile.population,
      port: profile.port || "X",
      zone
    },
    warning: ""
  };
}

/** Blank passenger route stored when an endpoint is cleared. */
function blankPassengers() {
  return {
    originSector: "",
    originHex: "",
    originName: "",
    destSector: "",
    destHex: "",
    destName: "",
    parsecs: 0,
    trafficDm: 0,
    lots: []
  };
}

/** Keeps the stored passenger list while the route matches, or rolls a fresh list for a changed route. */
export async function syncPassengers(actor) {
  const current = place(actor.getFlag(MODULE_ID, "currentSystem"));
  const target = place(actor.getFlag(MODULE_ID, "targetSystem"));
  const stored = passengerRecord(actor);
  if (!current || !target) {
    if (stored?.originSector) await storePassengers(actor, blankPassengers());
    return {
      record: blankPassengers(),
      warning: !current
        ? "Set the current system before looking for passengers."
        : "Set a target system before looking for passengers."
    };
  }
  if (sameRoute(stored, current, target)) return { record: stored, warning: "" };

  const api = astrogationApi();
  if (!api) {
    return { record: stored ?? blankPassengers(), warning: "Traveller Astrogation is not active." };
  }
  const jump = Number(actor.system?.spacecraft?.jdrive) || 0;
  let within = [];
  try {
    within = await api.systemsWithin(current, jump);
  } catch (error) {
    console.error(`${MODULE_ID} could not read jump distance`, error);
    return { record: stored ?? blankPassengers(), warning: "The target distance could not be read." };
  }
  const match = (Array.isArray(within) ? within : []).find((row) =>
    row?.sector === target.sector && row?.hex === target.hex
  );
  const parsecs = Number(match?.parsecs) || 0;
  if (!match || parsecs < 1 || parsecs > 6) {
    if (sameRoute(stored, current, target)) await storePassengers(actor, blankPassengers());
    return {
      record: blankPassengers(),
      warning: parsecs > 6
        ? "There are no passengers beyond 6 parsecs."
        : "The target is outside this ship's jump."
    };
  }

  const origin = await passengerWorld(api, current);
  if (!origin.world) {
    if (sameRoute(stored, current, target)) await storePassengers(actor, blankPassengers());
    return { record: blankPassengers(), warning: origin.warning };
  }
  const destination = await passengerWorld(api, target);
  if (!destination.world) {
    if (sameRoute(stored, current, target)) await storePassengers(actor, blankPassengers());
    return { record: blankPassengers(), warning: destination.warning };
  }

  let next = 0;
  const rolled = listPassengers(
    origin.world,
    destination.world,
    parsecs,
    foundryDice(),
    () => {
      next += 1;
      return `passenger-${next}`;
    }
  );
  const record = rolled ?? blankPassengers();
  await storePassengers(actor, record);
  return { record, warning: "" };
}

/** Clamps a passenger count into 1..max. */
function clampCount(value, max) {
  const count = Math.floor(Number(value));
  const valid = Number.isFinite(count) && count > 0 ? count : 1;
  return Math.min(max, Math.max(1, valid));
}

/** Prompts for how many passengers to embark from one passage row. */
export function askPassengerCount({ title, name = "Passengers", price = 0, max, detail }) {
  return new Promise((resolve) => {
    const id = foundry.utils.randomID?.() ?? String(Date.now());
    new PassengerCountDialog({
      id: `blueprint-passengers-count-${id}`,
      title,
      name,
      price,
      max,
      detail,
      resolve
    }).render({ force: true });
  });
}

/** Dialog asking how many passengers of a given passage class to embark. */
class PassengerCountDialog extends BlueprintApp {
  static DEFAULT_OPTIONS = {
    classes: ["traveler-blueprint-app"],
    tag: "div",
    window: {
      resizable: false
    },
    position: {
      width: 380,
      height: "auto"
    }
  };

  static PARTS = {
    body: {
      template: COUNT_TEMPLATE
    }
  };

  constructor(spec) {
    super({ id: spec.id, window: { title: spec.title } });
    this.spec = spec;
    this.settled = false;
  }

  async _prepareContext() {
    return {
      name: this.spec.name,
      price: this.spec.price,
      unitLabel: "passenger",
      quantityLabel: "Passengers",
      verb: "Embark",
      priceLabel: "Fare",
      maxLabel: `You can embark at most ${this.spec.max}.`,
      max: this.spec.max,
      detail: this.spec.detail,
      total: this.spec.price * this.spec.max
    };
  }

  async _onRender() {
    const root = this.element?.querySelector("form") ?? this.element;
    const input = root?.querySelector(".market-tons-input");
    const sum = root?.querySelector(".market-tons-sum");
    const show = () => {
      if (!input || !sum) return;
      const count = clampCount(input.value, this.spec.max);
      sum.textContent = String(this.spec.price * count);
    };
    input?.addEventListener("input", show);
    root?.addEventListener("submit", (event) => {
      event.preventDefault();
      const count = clampCount(input?.value, this.spec.max);
      this.finish(count);
      void this.close();
    });
  }

  finish(value) {
    if (this.settled) return;
    this.settled = true;
    this.spec.resolve(value);
  }

  async close(options) {
    this.finish(null);
    return super.close(options);
  }
}

/** Finds or creates the NPC Passengers folder when allowed. */
async function passengerFolder() {
  const existing = game.actors?.folders?.getName?.(PASSENGER_FOLDER) ?? null;
  if (existing) return existing;
  if (Folder.canUserCreate && !Folder.canUserCreate(game.user)) return null;
  try {
    return await Folder.create({ name: PASSENGER_FOLDER, type: "Actor", color: "#FF0000" });
  } catch {
    return null;
  }
}

/** Creates one generated NPC passenger actor for this route. */
async function createPassengerNpc(actor, record, lot, folder) {
  const dice = foundryDice();
  const originName = record.originName || `${record.originSector} ${record.originHex}`.trim();
  const destName = record.destName || `${record.destSector} ${record.destHex}`.trim();
  const destination = `${record.destSector}|${record.destHex}`;
  const npcData = {
    type: "npc",
    name: "Passenger",
    img: `systems/mgt2e/icons/cargo/passenger-${lot.passage}.svg`,
    folder: folder?._id ?? folder?.id ?? null,
    ownership: { default: 2 },
    system: {
      settings: {
        hideUntrained: true,
        lockCharacteristics: true
      },
      sophont: {
        age: 16 + dice.die(6) + dice.die(6),
        homeworld: originName
      },
      meta: {
        passage: lot.passage,
        price: lot.priceEach,
        destinationName: destName,
        destinationId: destination,
        spacecraftId: actor.uuid
      },
      description: `Passenger from ${originName} to ${destName} on the ${actor.name}.`
    },
    flags: {
      [MODULE_ID]: {
        passengerContract: {
          shipId: actor.id,
          origin: `${record.originSector}|${record.originHex}`,
          originName,
          destination,
          destinationName: destName,
          passage: lot.passage,
          priceEach: lot.priceEach
        }
      }
    }
  };
  try {
    await generateNpc(npcData);
  } catch (error) {
    console.warn(`${MODULE_ID} could not roll passenger details, using base passenger`, error);
  }
  return Actor.implementation.create(npcData);
}

/**
 * Embarks chosen passengers from a route lot, generates their NPC actors, and deposits the fare in one transaction.
 */
export async function embarkRoutePassengers(actor, lotId, { supply, aboard }) {
  const initial = passengerRecord(actor);
  const initialLot = initial?.lots?.find((row) => row.id === lotId);
  if (!initial || !initialLot || !(initialLot.count > 0)) {
    warn("Those passengers are no longer available.");
    return;
  }
  if (Actor.canUserCreate && !Actor.canUserCreate(game.user)) {
    warn("You do not have permission to create passenger actors.");
    return;
  }
  const grade = passageGrade(initialLot.passage);
  const currentSupply = supply();
  const currentAboard = aboard();
  const open = seatsOpen(currentSupply, currentAboard, grade);
  if (open < 1) {
    warn(assignBerths(currentSupply, [...currentAboard, grade]).reason);
    return;
  }
  const available = Math.max(0, Math.floor(Number(initialLot.count) || 0));
  const max = Math.min(open, available);
  if (max < 1) return;

  const chosen = await askPassengerCount({
    title: `Embark ${initialLot.name}`,
    name: initialLot.name,
    price: Number(initialLot.priceEach) || 0,
    max,
    detail: `${available} waiting, ${open} berth${open === 1 ? "" : "s"} open.`
  });
  if (!chosen) return;

  // Re-verify berths and offered passengers after the prompt resolves.
  const record = passengerRecord(actor);
  const lot = record?.lots?.find((row) => row.id === lotId);
  if (!record || !lot || !(lot.count > 0)) return;
  const latestSupply = supply();
  const latestAboard = aboard();
  const latestOpen = seatsOpen(latestSupply, latestAboard, grade);
  const taken = Math.min(chosen, latestOpen, Math.max(0, Math.floor(Number(lot.count) || 0)));
  if (taken < 1) {
    warn(assignBerths(latestSupply, [...latestAboard, grade]).reason);
    return;
  }

  const fareEach = Number(lot.priceEach) || 0;
  const totalFare = Math.round(fareEach * taken * 100) / 100;
  const originName = record.originName || `${record.originSector} ${record.originHex}`.trim();
  const destName = record.destName || `${record.destSector} ${record.destHex}`.trim();
  const paid = await depositShipFunds(
    actor,
    totalFare,
    passengerIncomeDescription({
      count: taken,
      passageLabel: lot.name,
      origin: originName,
      destination: destName
    })
  );
  if (!paid) return;

  const folder = await passengerFolder();
  const destination = `${record.destSector}|${record.destHex}`;
  const patch = {};
  for (let index = 0; index < taken; index += 1) {
    const npc = await createPassengerNpc(actor, record, lot, folder);
    if (!npc?.id) continue;
    patch[`system.crewed.passengers.${npc.id}`] = {
      roles: ["NONE"],
      passage: lot.passage,
      destinationId: destination
    };
  }
  if (Object.keys(patch).length > 0) {
    await actor.update(patch, { [SYNC_OPTION]: true });
  }

  lot.count -= taken;
  record.lots = record.lots.filter((row) => (Number(row.count) || 0) > 0);
  await storePassengers(actor, record);
  notice(`Embarked ${taken} passenger${taken === 1 ? "" : "s"} for Cr${Math.round(totalFare)}.`);
}

/**
 * Disembarks passengers whose destination matches the arrival place and removes generated passenger NPCs.
 */
export async function disembarkPassengers(actor, arrived) {
  const destination = `${arrived.sector}|${arrived.hex}`;
  const passengers = actor.system?.crewed?.passengers ?? {};
  const removePatch = {};
  const deleteNpcIds = [];
  let count = 0;

  for (const [id, entry] of Object.entries(passengers)) {
    const npc = game.actors?.get?.(id) ?? null;
    const contract = npc?.getFlag?.(MODULE_ID, "passengerContract")
      ?? npc?.flags?.[MODULE_ID]?.passengerContract
      ?? null;
    const destId = contract?.destination
      ?? entry?.destinationId
      ?? npc?.system?.meta?.destinationId
      ?? "";
    if (destId !== destination) continue;
    Object.assign(removePatch, deleteFieldPatch("system.crewed.passengers", id));
    count += 1;
    if (npc && (contract || npc.folder?.name === PASSENGER_FOLDER)) {
      deleteNpcIds.push(npc);
    }
  }
  if (count < 1) return;
  await actor.update(removePatch, { [SYNC_OPTION]: true });
  for (const npc of deleteNpcIds) {
    try {
      if (npc.canUserModify?.(game.user, "delete") ?? game.user?.isGM) {
        await npc.delete();
      }
    } catch (error) {
      console.warn(`${MODULE_ID} could not delete disembarked passenger`, error);
    }
  }
  notice(`Disembarked ${count} passenger${count === 1 ? "" : "s"}.`);
}

/** Removes one passenger from the ship and deletes the generated NPC when this ship created it. */
export async function removePassenger(actor, passengerId) {
  if (!passengerId || !actor.system?.crewed?.passengers?.[passengerId]) return;
  await actor.update(deleteFieldPatch("system.crewed.passengers", passengerId), { [SYNC_OPTION]: true });
  const npc = game.actors?.get?.(passengerId) ?? null;
  const contract = npc?.getFlag?.(MODULE_ID, "passengerContract")
    ?? npc?.flags?.[MODULE_ID]?.passengerContract;
  if (npc && contract?.shipId === actor.id) {
    try {
      if (npc.canUserModify?.(game.user, "delete") ?? game.user?.isGM) {
        await npc.delete();
      }
    } catch (error) {
      console.warn(`${MODULE_ID} could not delete removed passenger`, error);
    }
  }
}

/** Window listing passenger offers on the ship's current route. */
class PassengersApp extends BlueprintApp {
  static DEFAULT_OPTIONS = {
    classes: ["traveler-blueprint-app"],
    tag: "div",
    window: {
      title: "Passengers",
      resizable: true
    },
    position: {
      width: 520,
      height: "auto"
    }
  };

  static PARTS = {
    body: {
      template: PASSENGERS_TEMPLATE
    }
  };

  constructor(actor) {
    super({ id: `blueprint-passengers-${actor.id}` });
    this.actor = actor;
  }

  async _prepareContext() {
    const record = passengerRecord(this.actor);
    const lots = (record?.lots ?? []).filter((lot) => (Number(lot.count) || 0) > 0);
    return {
      origin: record?.originName || "Current system",
      destination: record?.destName || "Target system",
      parsecs: record?.parsecs || 0,
      lots,
      empty: lots.length === 0
    };
  }

  async _onRender() {
    const root = this.element?.querySelector("form") ?? this.element;
    root?.querySelectorAll(".market-lot").forEach((row) => {
      row.setAttribute("draggable", "true");
      row.addEventListener("dragstart", (event) => {
        const payload = JSON.stringify({
          type: `${MODULE_ID}.passengers`,
          actorId: this.actor.id,
          lotId: row.dataset.lotId
        });
        event.dataTransfer?.setData("application/x-traveler-blueprint-market", payload);
        event.dataTransfer?.setData("text/plain", payload);
      });
    });
  }
}

/** Syncs passenger offers for the current route and opens the Passengers window. */
export async function openPassengers(actor) {
  const { record, warning } = await syncPassengers(actor);
  if (warning) warn(warning);
  let app = apps.get(actor.id);
  if (!app) {
    app = new PassengersApp(actor);
    apps.set(actor.id, app);
  }
  const destination = record?.destName ? ` — ${record.destName}` : "";
  const title = `Passengers${destination}`;
  app.options.window.title = title;
  app.render({ force: true, window: { title } });
}
