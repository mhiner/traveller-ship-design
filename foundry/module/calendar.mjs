import { fuelCost } from "/systems/mgt2e/module/helpers/spacecraft/spacecraft-utils.mjs";
import { deleteFieldPatch, MODULE_ID, SYNC_OPTION } from "./constants.mjs";
import { currentDesign, isManagedShip, isShipActor } from "./blueprint.mjs";
import { clampFuel } from "./sync.mjs";
import { parseFuelClockState, stepFuelClock } from "../dist/blueprint.js";

const SIMPLE_CALENDAR_ID = "foundryvtt-simple-calendar-reborn";
const SIMPLE_CALENDAR_DATE_HOOK = "simple-calendar-date-time-change";
const SIMPLE_CALENDAR_READY_HOOK = "simple-calendar-ready";
const SIMPLE_CALENDAR_PRIMARY_GM_HOOK = "simple-calendar-primary-gm";
const FUEL_CLOCK_SETTING = "fuelClock";
const SECONDS_PER_DAY = 86400;
const handledClockRequests = new Set();

let fuelQueue = Promise.resolve();

/** Serializes weekly fuel clock evaluations so back-to-back hook events never race.
 * This is primarily a problem because the 7 day jump and 7 day power plant consumption 
 * trigger at the same time.
 */
function enqueueFuelClock(task) {
  const run = fuelQueue.then(task, task);
  fuelQueue = run.then(() => undefined, () => undefined);
  return run;
}

/** Check to see if Simple Calendar Reborn is enabled. */
function isSimpleCalendarEnabled() {
  return Boolean(game.modules?.get?.(SIMPLE_CALENDAR_ID)?.active);
}

/** Check to see if the primary GM is the current sesssion for calendar writes. */
function isResponsibleGm() {
  if (!game.user?.isGM) return false;
  if (isSimpleCalendarEnabled()) {
    const sc = globalThis.SimpleCalendar;
    if (typeof sc?.api?.isPrimaryGM === "function") {
      return Boolean(sc.api.isPrimaryGM());
    }
    return false;
  }
  const activeGm = game.users?.activeGM;
  return !activeGm || activeGm.id === game.user.id;
}

/** Reads the active calendar source, current timestamp in seconds, and seconds per day. */
function readCurrentClock() {
  if (isSimpleCalendarEnabled()) {
    const api = globalThis.SimpleCalendar?.api;
    if (!api?.getCurrentCalendar?.() || typeof api.timestamp !== "function") return null;
    const nowSeconds = Number(api.timestamp());
    if (!Number.isFinite(nowSeconds)) return null;
    const cfg = api.getTimeConfiguration?.();
    const hours = Number(cfg?.hoursInDay) || 24;
    const minutes = Number(cfg?.minutesInHour) || 60;
    const seconds = Number(cfg?.secondsInMinute) || 60;
    const secondsPerDay = hours > 0 && minutes > 0 && seconds > 0
      ? hours * minutes * seconds
      : SECONDS_PER_DAY;
    return { source: "sc", nowSeconds, secondsPerDay };
  }
  const nowSeconds = Number(game.time?.worldTime);
  if (!Number.isFinite(nowSeconds)) return null;
  return { source: "wt", nowSeconds, secondsPerDay: SECONDS_PER_DAY };
}

/** Selected blueprint design stored on a ship actor, if any. */
function storedShipDesign(actor) {
  return currentDesign(actor);
}

/** Collects actor ids currently stowed inside another ship (carried module, attached breakaway, or docked craft). */
function collectStowedShipIds(allActors) {
  const stowed = new Set();
  for (const actor of allActors) {
    if (!isShipActor(actor)) continue;
    for (const [id, entry] of Object.entries(actor.system?.moduleBay ?? {})) {
      if (entry) stowed.add(id);
    }
    for (const [id, entry] of Object.entries(actor.system?.breakawayBay ?? {})) {
      if (entry && entry.attached !== false) stowed.add(id);
    }
    for (const [id, entry] of Object.entries(actor.system?.docks ?? {})) {
      if (entry && entry.docked !== false) stowed.add(id);
    }
  }
  return stowed;
}

/** Evaluates elapsed 7-day periods across all blueprint ships and deducts weekly fuel consumption. */
export function processFuelForClock() {
  return enqueueFuelClock(async () => {
    if (!isResponsibleGm()) return;
    if (!game.settings?.settings?.has?.(`${MODULE_ID}.${FUEL_CLOCK_SETTING}`)) return;
    const clock = readCurrentClock();
    if (!clock) return;

    const allActors = [...(game.actors?.contents ?? game.actors ?? [])];
    const stowed = collectStowedShipIds(allActors);
    const ships = [];
    const byId = new Map();
    for (const actor of allActors) {
      if (!isManagedShip(actor) || !actor.id) continue;
      byId.set(actor.id, actor);
      const isModule = storedShipDesign(actor)?.hullType === "module";
      const maxFuel = Math.max(0, Number(actor.system?.spacecraft?.fuel?.max) || 0);
      const currentFuel = clampFuel(actor.system?.spacecraft?.fuel?.value, maxFuel);
      const weekFuel = Math.max(0, Number(fuelCost(actor)?.weekFuel) || 0);
      ships.push({
        id: actor.id,
        currentFuel,
        maxFuel,
        weekFuel,
        active: !isModule && !stowed.has(actor.id)
      });
    }

    const previous = parseFuelClockState(game.settings.get(MODULE_ID, FUEL_CLOCK_SETTING));
    const result = stepFuelClock({
      previous,
      source: clock.source,
      nowSeconds: clock.nowSeconds,
      secondsPerDay: clock.secondsPerDay,
      ships
    });

    if (result.stateChanged) {
      await game.settings.set(MODULE_ID, FUEL_CLOCK_SETTING, JSON.stringify(result.state));
    }

    for (const { id, nextFuel } of result.updates) {
      const actor = byId.get(id);
      if (!actor || !game.actors?.get?.(id)) continue;
      await actor.update({ "system.spacecraft.fuel.value": nextFuel }, { [SYNC_OPTION]: true });
      const sheetRoot = actor.sheet?.element?.[0] ?? actor.sheet?.element;
      const fuelInput = sheetRoot?.querySelector?.('[name="system.spacecraft.fuel.value"]');
      if (fuelInput) fuelInput.value = String(nextFuel);
    }
  }).catch((error) => {
    console.error(`${MODULE_ID} could not update weekly fuel consumption`, error);
  });
}

/** Registers the world setting that tracks per-ship 7-day fuel anchors. */
export function registerFuelClockSettings() {
  game.settings.register(MODULE_ID, FUEL_CLOCK_SETTING, {
    scope: "world",
    config: false,
    type: String,
    default: ""
  });
}

/** Hooks into Simple Calendar Reborn and Foundry worldTime to burn weekly ship fuel every 7 days. */
export function registerFuelClockHooks() {
  const scDateHook = globalThis.SimpleCalendar?.Hooks?.DateTimeChange ?? SIMPLE_CALENDAR_DATE_HOOK;
  const scReadyHook = globalThis.SimpleCalendar?.Hooks?.Ready ?? SIMPLE_CALENDAR_READY_HOOK;
  const scPrimaryHook = globalThis.SimpleCalendar?.Hooks?.PrimaryGM ?? SIMPLE_CALENDAR_PRIMARY_GM_HOOK;

  Hooks.on(scDateHook, () => {
    if (isSimpleCalendarEnabled()) void processFuelForClock();
  });
  Hooks.on(scReadyHook, () => {
    void processFuelForClock();
  });
  Hooks.on(scPrimaryHook, (data) => {
    if (data?.isPrimaryGM) void processFuelForClock();
  });
  Hooks.on("updateWorldTime", () => {
    if (!isSimpleCalendarEnabled()) void processFuelForClock();
  });
  void processFuelForClock();
}

/** Keeps mgt2e's currentYear / currentDay world settings aligned after advancing the date. */
async function syncMgt2eDate(days) {
  if (!game.user?.isGM) return;
  const registered = game.settings?.settings;
  if (!registered?.has?.("mgt2e.currentYear") || !registered?.has?.("mgt2e.currentDay")) return;
  const sc = globalThis.SimpleCalendar?.api;
  if (isSimpleCalendarEnabled() && typeof sc?.timestamp === "function" && typeof sc?.timestampToDate === "function") {
    const cal = sc.getCurrentCalendar?.();
    const months = cal?.months ?? [];
    // Traveller 365-day Imperial calendar in Simple Calendar: month 0 is Holiday (1 day), month 1 is Year (364 days).
    if (months.length === 2 && Number(months[0]?.numberOfDays) === 1 && Number(months[1]?.numberOfDays) === 364) {
      const date = sc.timestampToDate(sc.timestamp());
      if (date && Number.isFinite(Number(date.year))) {
        const year = Math.trunc(Number(date.year));
        const dayIndex = Math.max(0, Math.trunc(Number(date.day) || 0));
        const day = Number(date.month) <= 0 ? 1 + dayIndex : 2 + dayIndex;
        await game.settings.set("mgt2e", "currentYear", year);
        await game.settings.set("mgt2e", "currentDay", Math.min(365, Math.max(1, day)));
        return;
      }
    }
  }
  let year = Number.parseInt(game.settings.get("mgt2e", "currentYear"), 10) || 0;
  let day = (Number.parseInt(game.settings.get("mgt2e", "currentDay"), 10) || 1) + days;
  while (day > 365) {
    year += 1;
    day -= 365;
  }
  while (day < 1) {
    year -= 1;
    day += 365;
  }
  await game.settings.set("mgt2e", "currentYear", year);
  await game.settings.set("mgt2e", "currentDay", day);
}

/** Advances Simple Calendar Reborn (or Foundry world time when inactive), mgt2e's date, and weekly ship fuel by `days`. */
async function applyCalendarAdvance(days) {
  const wholeDays = Math.trunc(Number(days) || 0);
  if (!(wholeDays > 0)) return;
  const scActive = isSimpleCalendarEnabled() && typeof globalThis.SimpleCalendar?.api?.changeDate === "function";
  if (scActive) {
    globalThis.SimpleCalendar.api.changeDate({ day: wholeDays });
  } else if (typeof game.time?.advance === "function") {
    await game.time.advance(wholeDays * SECONDS_PER_DAY);
  }
  await syncMgt2eDate(wholeDays);
  await processFuelForClock();
}

/**
 * Advances the world calendar forward by `days`.
 * Executes immediately on the responsible GM client, or delegates through an actor flag when triggered by another user.
 */
export async function advanceShipDays(actor, days = 7) {
  const wholeDays = Math.trunc(Number(days) || 0);
  if (!(wholeDays > 0)) return;
  if (isResponsibleGm()) {
    await applyCalendarAdvance(wholeDays);
    return;
  }
  if (!game.users?.activeGM) {
    ui.notifications?.warn("A GM must be connected to advance the calendar.");
    return;
  }
  const requestId = foundry.utils?.randomID?.() ?? `${Date.now()}-${Math.random()}`;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      Hooks.off("updateActor", onUpdate);
      resolve();
    }, 5000);
    function onUpdate(updated) {
      if (updated?.id !== actor.id) return;
      if (updated.getFlag?.(MODULE_ID, "clockAdvance")?.id === requestId) return;
      clearTimeout(timer);
      Hooks.off("updateActor", onUpdate);
      resolve();
    }
    Hooks.on("updateActor", onUpdate);
    actor.update({
      [`flags.${MODULE_ID}.clockAdvance`]: { id: requestId, days: wholeDays }
    }, { render: false, [SYNC_OPTION]: true }).catch((error) => {
      clearTimeout(timer);
      Hooks.off("updateActor", onUpdate);
      reject(error);
    });
  });
}

/** Handles delegated calendar advance requests written onto ship actors by non-primary clients. */
export function handleShipClockAdvance(actor, changes) {
  if (!isResponsibleGm() || !isManagedShip(actor)) return;
  const req = changes?.flags?.[MODULE_ID]?.clockAdvance;
  if (!req?.id || handledClockRequests.has(req.id)) return;
  handledClockRequests.add(req.id);
  void applyCalendarAdvance(req.days).finally(() =>
    actor.update(deleteFieldPatch(`flags.${MODULE_ID}`, "clockAdvance"), { render: false, [SYNC_OPTION]: true })
  );
}
