import { assertEquals, assertRejects } from "@std/assert";
import { advanceCalendarClock, commitFuelClock } from "./calendar-writes.mjs";
import { MODULE_ID } from "./constants.mjs";

const week = 7 * 86400;
const clock = (nowSeconds, source = "wt") => ({ source, nowSeconds, secondsPerDay: 86400 });

function ship(id) {
  const actor = {
    id,
    flags: { [MODULE_ID]: {} },
    fuel: 20,
    failNext: false,
    writes: 0,
    async update(patch) {
      await Promise.resolve();
      if (actor.failNext) {
        actor.failNext = false;
        throw new Error("Actor update failed");
      }
      actor.writes++;
      actor.flags[MODULE_ID].weeklyFuelAnchor = patch["flags." + MODULE_ID + ".weeklyFuelAnchor"];
      actor.fuel = patch["system.spacecraft.fuel.value"] ?? actor.fuel;
    }
  };
  return actor;
}

const tick = (time, actors, legacy = "") => commitFuelClock(
  time,
  actors.map(actor => ({
    actor, id: actor.id, currentFuel: actor.fuel, maxFuel: 20, weekFuel: 3, active: true
  })),
  legacy,
  () => true
);

Deno.test("weekly fuel retries failed actors without charging successful actors twice", async () => {
  const a = ship("a");
  const b = ship("b");
  await tick(clock(0), [a, b]);
  a.failNext = true;
  await assertRejects(() => tick(clock(week), [a, b]), AggregateError);
  assertEquals([a.fuel, b.fuel], [20, 17]);
  await tick(clock(week), [a, b]);
  assertEquals([a.fuel, b.fuel], [17, 17]);
  assertEquals([a.writes, b.writes], [2, 2]);
});

Deno.test("weekly fuel migrates existing anchors and seeds a new clock source", async () => {
  const a = ship("a");
  const legacy = JSON.stringify({ source: "wt", anchors: { a: 0 } });
  await tick(clock(week), [a], legacy);
  assertEquals(a.fuel, 17);
  await tick(clock(week), [a], legacy);
  assertEquals(a.fuel, 17);
  await tick(clock(20 * week, "sc"), [a], legacy);
  assertEquals(a.fuel, 17);
  await tick(clock(21 * week, "sc"), [a], legacy);
  assertEquals(a.fuel, 14);
});

Deno.test("calendar rejection does not advance Traveller settings or process fuel", async () => {
  const calls = [];
  const result = await advanceCalendarClock({
    calendarEnabled: true,
    calendarApi: { changeDate: ({ day }) => { calls.push(day); return false; } },
    worldTime: { advance: () => calls.push("fallback") },
    days: 7,
    syncDate: () => calls.push("date"),
    processFuel: () => calls.push("fuel")
  });
  assertEquals([result, calls], [false, [7]]);
});

Deno.test("accepted calendar advance syncs the date before processing fuel", async () => {
  for (const calendarEnabled of [true, false]) {
    const calls = [];
    const result = await advanceCalendarClock({
      calendarEnabled,
      calendarApi: { changeDate: ({ day }) => { calls.push(day); return true; } },
      worldTime: { advance: (seconds) => calls.push(seconds) },
      days: 7,
      syncDate: (days) => calls.push("date " + days),
      processFuel: () => calls.push("fuel")
    });
    assertEquals([result, calls], [true, [calendarEnabled ? 7 : week, "date 7", "fuel"]]);
  }
});
