import { assertEquals } from "@std/assert";
import { astrogationView, jumpRouteKey, type AstroPlace } from "./astrogation.ts";

const regina: AstroPlace = {
  name: "Regina",
  sector: "Spinward Marches",
  hex: "1910",
  worldX: -110,
  worldY: -70
};

const efate: AstroPlace = {
  name: "Efate",
  sector: "Spinward Marches",
  hex: "1705",
  worldX: -112,
  worldY: -75
};

const roup: AstroPlace = {
  name: "Roup",
  sector: "Spinward Marches",
  hex: "2007",
  worldX: -109,
  worldY: -73
};

Deno.test("astrogation offers the selected system until a current system is set", () => {
  const empty = astrogationView({
    current: null,
    target: null,
    selected: regina,
    within: [],
    fuelCost: null,
    fuelHave: 0
  });
  assertEquals(empty.currentLabel, "");
  assertEquals(empty.setLabel, "Set to Regina");
  assertEquals(empty.canSet, true);
  assertEquals(empty.canJump, false);
  assertEquals(empty.canAct, false);
  assertEquals(empty.action, "jump");
  assertEquals(empty.actionLabel, "Jump");

  const placed = astrogationView({
    current: regina,
    target: null,
    selected: efate,
    within: [{ ...efate, parsecs: 2 }],
    fuelCost: null,
    fuelHave: 40
  });
  assertEquals(placed.currentLabel, "Regina");
  assertEquals(placed.canSet, false);
  assertEquals(placed.options.map((row) => row.label), ["Efate (2)"]);
  assertEquals(placed.canJump, false);
  assertEquals(placed.canAct, false);
  assertEquals(placed.action, "jump");
  assertEquals(placed.actionLabel, "Jump");
});

Deno.test("choosing a destination sets the button to Prep for jump, then Jump once prepped", () => {
  const chosen = astrogationView({
    current: regina,
    target: efate,
    selected: null,
    within: [{ ...efate, parsecs: 2 }],
    fuelCost: 20,
    fuelHave: 10,
    prepped: false
  });
  assertEquals(chosen.action, "prep");
  assertEquals(chosen.actionLabel, "Prep for jump");
  assertEquals(chosen.needsPrep, true);
  assertEquals(chosen.canPrep, true);
  assertEquals(chosen.canJump, false);
  assertEquals(chosen.canAct, true);
  assertEquals(chosen.fuelLabel, "20");
  assertEquals(chosen.options[0]?.selected, true);
  assertEquals(chosen.options[0]?.parsecs, 2);

  const preppedShort = astrogationView({
    current: regina,
    target: efate,
    selected: null,
    within: [{ ...efate, parsecs: 2 }],
    fuelCost: 20,
    fuelHave: 19,
    prepped: true
  });
  assertEquals(preppedShort.action, "jump");
  assertEquals(preppedShort.actionLabel, "Jump");
  assertEquals(preppedShort.needsPrep, false);
  assertEquals(preppedShort.canPrep, false);
  assertEquals(preppedShort.canJump, false);
  assertEquals(preppedShort.canAct, false);
  assertEquals(preppedShort.fuelLabel, "20");

  const preppedReady = astrogationView({
    current: regina,
    target: efate,
    selected: null,
    within: [{ ...efate, parsecs: 2 }],
    fuelCost: 20,
    fuelHave: 20,
    prepped: true
  });
  assertEquals(preppedReady.action, "jump");
  assertEquals(preppedReady.actionLabel, "Jump");
  assertEquals(preppedReady.needsPrep, false);
  assertEquals(preppedReady.canPrep, false);
  assertEquals(preppedReady.canJump, true);
  assertEquals(preppedReady.canAct, true);
  assertEquals(preppedReady.fuelLabel, "20");

  const far = astrogationView({
    current: regina,
    target: efate,
    selected: null,
    within: [],
    fuelCost: 20,
    fuelHave: 40,
    prepped: true
  });
  assertEquals(far.actionLabel, "Jump");
  assertEquals(far.canJump, false);
  assertEquals(far.canAct, false);
  assertEquals(far.fuelLabel, "");
});

Deno.test("jumpRouteKey binds jump preparation to the exact origin and destination", () => {
  assertEquals(jumpRouteKey(regina, efate), "spinward marches|1910->spinward marches|1705");
  assertEquals(jumpRouteKey(regina, roup) === jumpRouteKey(regina, efate), false);
  assertEquals(jumpRouteKey(regina, null), "");
  assertEquals(jumpRouteKey(null, efate), "");
});
