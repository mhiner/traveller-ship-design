import { parseFuelClockState, stepFuelClock } from "../dist/blueprint.js";
import { MODULE_ID, SYNC_OPTION } from "./constants.mjs";

const FUEL_ANCHOR_FLAG = "weeklyFuelAnchor";

/**
 * Commit each ship's fuel and clock anchor in the same document update.
 * Read the old world setting only for actors that have not migrated yet.
 */
export async function commitFuelClock(clock, ships, legacyState, actorExists) {
  const legacy = parseFuelClockState(legacyState);
  const anchors = {};
  const savedById = new Map();
  for (const { actor, id } of ships) {
    const saved = actor.flags?.[MODULE_ID]?.[FUEL_ANCHOR_FLAG];
    if (saved?.actorId === id && Number.isFinite(saved.seconds)) {
      savedById.set(id, saved);
      if (saved.source === clock.source) anchors[id] = saved.seconds;
    } else if (legacy?.source === clock.source && Number.isFinite(legacy.anchors[id])) {
      anchors[id] = legacy.anchors[id];
    }
  }
  const result = stepFuelClock({
    previous: { source: clock.source, anchors },
    source: clock.source,
    nowSeconds: clock.nowSeconds,
    secondsPerDay: clock.secondsPerDay,
    ships
  });
  const fuelById = new Map(result.updates.map(({ id, nextFuel }) => [id, nextFuel]));
  const failures = [];
  for (const { actor, id } of ships) {
    const seconds = result.state.anchors[id];
    const saved = savedById.get(id);
    if (!Number.isFinite(seconds) || !actorExists(actor)) continue;
    const nextFuel = fuelById.get(id);
    if (nextFuel === undefined && saved?.source === clock.source && saved.seconds === seconds) continue;
    const patch = {
      [`flags.${MODULE_ID}.${FUEL_ANCHOR_FLAG}`]: { actorId: id, source: clock.source, seconds }
    };
    if (nextFuel !== undefined) patch["system.spacecraft.fuel.value"] = nextFuel;
    try {
      await actor.update(patch, { [SYNC_OPTION]: true });
    } catch (error) {
      failures.push(error);
      continue;
    }
    if (nextFuel !== undefined) {
      const sheetRoot = actor.sheet?.element?.[0] ?? actor.sheet?.element;
      const fuelInput = sheetRoot?.querySelector?.('[name="system.spacecraft.fuel.value"]');
      if (fuelInput) fuelInput.value = String(nextFuel);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Could not update one or more ships' weekly fuel.");
}

/** Keep the other clock and fuel processing untouched when the authoritative clock refuses the change. */
export async function advanceCalendarClock({ calendarEnabled, calendarApi, worldTime, days, syncDate, processFuel }) {
  if (calendarEnabled) {
    if (typeof calendarApi?.changeDate !== "function" || await calendarApi.changeDate({ day: days }) !== true) {
      return false;
    }
  } else {
    if (typeof worldTime?.advance !== "function") return false;
    if (await worldTime.advance(days * 86400) === false) return false;
  }
  await syncDate(days);
  await processFuel();
  return true;
}
