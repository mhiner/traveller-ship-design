import { assertEquals } from "@std/assert";
import {
  evaluateFuelPurchase,
  fuelPricePerTon,
  parseFuelClockState,
  PROCESSED_FUEL_PRICE,
  starportFuelAccess,
  stepFuelClock,
  UNREFINED_FUEL_PRICE
} from "./fuel.ts";

Deno.test("starportFuelAccess follows starport classes and allows both when unset", () => {
  assertEquals(starportFuelAccess(null), { port: "", canProcessed: true, canUnrefined: true });
  assertEquals(starportFuelAccess(""), { port: "", canProcessed: true, canUnrefined: true });
  assertEquals(starportFuelAccess("a"), { port: "A", canProcessed: true, canUnrefined: true });
  assertEquals(starportFuelAccess("B"), { port: "B", canProcessed: true, canUnrefined: true });
  assertEquals(starportFuelAccess("C"), { port: "C", canProcessed: false, canUnrefined: true });
  assertEquals(starportFuelAccess("d"), { port: "D", canProcessed: false, canUnrefined: true });
  assertEquals(starportFuelAccess("E"), { port: "E", canProcessed: false, canUnrefined: false });
  assertEquals(starportFuelAccess("X"), { port: "X", canProcessed: false, canUnrefined: false });
});

Deno.test("evaluateFuelPurchase prices processed and unrefined fuel and enforces tank and cash limits", () => {
  assertEquals(fuelPricePerTon(true), PROCESSED_FUEL_PRICE);
  assertEquals(fuelPricePerTon(false), UNREFINED_FUEL_PRICE);

  const ok = evaluateFuelPurchase({
    currentFuel: 10,
    maxFuel: 40,
    cash: 12000,
    port: "A",
    processed: true,
    quantity: 20
  });
  assertEquals(ok.spaceRemaining, 30);
  assertEquals(ok.maxBuyable, 24);
  assertEquals(ok.pricePerTon, 500);
  assertEquals(ok.totalCost, 10000);
  assertEquals(ok.valid, true);

  // Class C forces unrefined even if processed was requested.
  const classC = evaluateFuelPurchase({
    currentFuel: 10,
    maxFuel: 40,
    cash: 2500,
    port: "C",
    processed: true,
    quantity: 25
  });
  assertEquals(classC.processed, false);
  assertEquals(classC.pricePerTon, 100);
  assertEquals(classC.totalCost, 2500);
  assertEquals(classC.valid, true);

  // Over cash or over tank is invalid.
  assertEquals(
    evaluateFuelPurchase({
      currentFuel: 10,
      maxFuel: 40,
      cash: 2000,
      port: "A",
      processed: true,
      quantity: 5
    }).valid,
    false
  );
  assertEquals(
    evaluateFuelPurchase({
      currentFuel: 38,
      maxFuel: 40,
      cash: 50000,
      port: "A",
      processed: false,
      quantity: 5
    }).valid,
    false
  );
  assertEquals(
    evaluateFuelPurchase({
      currentFuel: 0,
      maxFuel: 40,
      cash: 50000,
      port: "E",
      processed: false,
      quantity: 5
    }).valid,
    false
  );
});

Deno.test("stepFuelClock deducts weekly fuel for every 7 days elapsed and preserves partial-week remainders", () => {
  const day = 86400;
  const ship = { id: "ship-a", currentFuel: 21, maxFuel: 21, weekFuel: 0.25, active: true };

  // First run seeds the anchor without retroactive consumption.
  const seeded = stepFuelClock({
    previous: null,
    source: "sc",
    nowSeconds: 100 * day,
    secondsPerDay: day,
    ships: [ship]
  });
  assertEquals(seeded.stateChanged, true);
  assertEquals(seeded.updates, []);
  assertEquals(seeded.state, { source: "sc", anchors: { "ship-a": 100 * day } });

  // Six single-day steps do not burn fuel yet.
  const day6 = stepFuelClock({
    previous: seeded.state,
    source: "sc",
    nowSeconds: 106 * day,
    secondsPerDay: day,
    ships: [ship]
  });
  assertEquals(day6.stateChanged, false);
  assertEquals(day6.updates, []);
  assertEquals(day6.state.anchors["ship-a"], 100 * day);

  // Reaching 7 days burns 1 week of fuel.
  const day7 = stepFuelClock({
    previous: day6.state,
    source: "sc",
    nowSeconds: 107 * day,
    secondsPerDay: day,
    ships: [ship]
  });
  assertEquals(day7.stateChanged, true);
  assertEquals(day7.updates, [{ id: "ship-a", nextFuel: 20.75 }]);
  assertEquals(day7.state.anchors["ship-a"], 107 * day);

  // Advancing 10 days burns 1 week and retains the 3-day remainder; +4 more days burns another week.
  const day17 = stepFuelClock({
    previous: day7.state,
    source: "sc",
    nowSeconds: 117 * day,
    secondsPerDay: day,
    ships: [{ ...ship, currentFuel: 20.75 }]
  });
  assertEquals(day17.updates, [{ id: "ship-a", nextFuel: 20.5 }]);
  assertEquals(day17.state.anchors["ship-a"], 114 * day);

  const day21 = stepFuelClock({
    previous: day17.state,
    source: "sc",
    nowSeconds: 121 * day,
    secondsPerDay: day,
    ships: [{ ...ship, currentFuel: 20.5 }]
  });
  assertEquals(day21.updates, [{ id: "ship-a", nextFuel: 20.25 }]);
  assertEquals(day21.state.anchors["ship-a"], 121 * day);

  // Advancing 28 days burns 4 weeks at once.
  const day49 = stepFuelClock({
    previous: day21.state,
    source: "sc",
    nowSeconds: 149 * day,
    secondsPerDay: day,
    ships: [{ ...ship, currentFuel: 20.25 }]
  });
  assertEquals(day49.updates, [{ id: "ship-a", nextFuel: 19.25 }]);
  assertEquals(day49.state.anchors["ship-a"], 149 * day);
});

Deno.test("stepFuelClock handles clamping, stowed craft, rewinds, new ships, and source switches", () => {
  const day = 86400;
  assertEquals(parseFuelClockState(""), null);
  assertEquals(parseFuelClockState("not-json"), null);
  assertEquals(parseFuelClockState('{"source":"other","anchors":{}}'), null);
  assertEquals(
    parseFuelClockState('{"source":"sc","anchors":{"a":86400,"bad":"nope"}}'),
    { source: "sc", anchors: { a: 86400 } }
  );

  const initial = {
    source: "sc" as const,
    anchors: { carrier: 10 * day, shuttle: 10 * day, deleted: 10 * day }
  };

  // Carrier has only 0.1t left (clamps to 0), shuttle is stowed (active: false), newShip just arrived, deleted is pruned.
  const tick = stepFuelClock({
    previous: initial,
    source: "sc",
    nowSeconds: 17 * day,
    secondsPerDay: day,
    ships: [
      { id: "carrier", currentFuel: 0.1, maxFuel: 20, weekFuel: 0.25, active: true },
      { id: "shuttle", currentFuel: 1, maxFuel: 1, weekFuel: 0.25, active: false },
      { id: "newShip", currentFuel: 10, maxFuel: 10, weekFuel: 0.5, active: true }
    ]
  });
  assertEquals(tick.stateChanged, true);
  assertEquals(tick.updates, [{ id: "carrier", nextFuel: 0 }]);
  assertEquals(tick.state.anchors, {
    carrier: 17 * day,
    shuttle: 17 * day,
    newShip: 17 * day
  });

  // Rewinding the clock moves anchors back without refunding fuel.
  const rewound = stepFuelClock({
    previous: tick.state,
    source: "sc",
    nowSeconds: 5 * day,
    secondsPerDay: day,
    ships: [
      { id: "carrier", currentFuel: 0, maxFuel: 20, weekFuel: 0.25, active: true },
      { id: "newShip", currentFuel: 10, maxFuel: 10, weekFuel: 0.5, active: true }
    ]
  });
  assertEquals(rewound.updates, []);
  assertEquals(rewound.state.anchors, { carrier: 5 * day, newShip: 5 * day });

  // Switching calendar sources reseeds anchors without retroactive burn.
  const switched = stepFuelClock({
    previous: rewound.state,
    source: "wt",
    nowSeconds: 500 * day,
    secondsPerDay: day,
    ships: [{ id: "newShip", currentFuel: 10, maxFuel: 10, weekFuel: 0.5, active: true }]
  });
  assertEquals(switched.updates, []);
  assertEquals(switched.state, { source: "wt", anchors: { newShip: 500 * day } });
});
