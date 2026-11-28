import { assertEquals } from "@std/assert";
import { blankDesign } from "../../src/design.ts";
import { breakawayJumpFuel } from "./breakaway.ts";
import { allocateFreightCargo, allocateSpeculativeCargo, cargoSpaceKind, effectiveDrives, externalLoad,
  jumpDisplacement, jumpFuelUse, measureCargoSpaces, speculativeCargoCapacity, type CargoSpaceSpec } from "./cargo.ts";
import { projectShip } from "./project.ts";

Deno.test("cargo spaces are told apart by hardware key", () => {
  assertEquals(cargoSpaceKind("cargo"), "internal");
  assertEquals(cargoSpaceKind("cargo:external:mount"), "external");
  assertEquals(cargoSpaceKind("module:pod:cargo:jumpNet:star"), "jumpNet");
  assertEquals(cargoSpaceKind("module:pod:cargo:planetaryNet:local"), "planetaryNet");
  assertEquals(cargoSpaceKind("breakaway:wing:0:cargo"), "breakaway");
  assertEquals(cargoSpaceKind("fuel-cargo"), null);
});

Deno.test("external cargo and jump nets burden both drives", () => {
  const design = blankDesign("laden");
  design.hullTons = 200;
  design.thrust = 2;
  design.jump = 2;
  const empty = externalLoad([]);
  assertEquals(effectiveDrives(design, empty), { mdrive: 2, jdrive: 2 });
  const carried = externalLoad([
    { hold: "cargo", tons: 30 },
    { hold: "cargo:external:mount", tons: 50 },
    { hold: "cargo:jumpNet:star", tons: 50 }
  ]);
  assertEquals(carried, { external: 50, jumpNet: 50, planetary: 0, clamped: 0 });
  assertEquals(effectiveDrives(design, carried), { mdrive: 1, jdrive: 1 });
  assertEquals(
    effectiveDrives(design, { ...carried, external: 0, jumpNet: 0, clamped: 100 }),
    { mdrive: 1, jdrive: 1 }
  );
});

Deno.test("cargo in an interplanetary jump net stops a jump and slows maneuver", () => {
  const design = blankDesign("local");
  design.hullTons = 200;
  design.thrust = 2;
  design.jump = 2;
  const load = externalLoad([
    { hold: "cargo:planetaryNet:local", tons: 10 },
    { hold: "cargo:external:mount", tons: 0 }
  ]);
  assertEquals(load.planetary, 10);
  assertEquals(effectiveDrives(design, load), { mdrive: 1, jdrive: 0 });
});

Deno.test("jump fuel follows the loaded displacement and the parsecs jumped", () => {
  const design = blankDesign("jumper");
  design.hullTons = 200;
  design.jump = 2;
  const projection = projectShip(design, [design]);
  assertEquals(jumpDisplacement(200, { external: 100, jumpNet: 0, planetary: 0, clamped: 0 }), 300);
  assertEquals(jumpDisplacement(200, { planetary: 10 }), 0);
  assertEquals(breakawayJumpFuel(projection, 2, 200), 40);
  assertEquals(breakawayJumpFuel(projection, 1, 300), 30);
  design.jump = 1;
  design.driveCustom = {
    thrust: { tier: "standard", options: [] },
    jump: { tier: "standard", options: [], effectiveTons: 400 },
    plant: { tier: "standard", options: [] }
  };
  const rated = projectShip(design, [design]);
  assertEquals(breakawayJumpFuel(rated, 1, 200), 20);
  assertEquals(breakawayJumpFuel(rated, 2, 200), 40);
});

Deno.test("jump fuel follows the jump rating", () => {
  const design = blankDesign("jumper");
  design.hullTons = 200;
  design.jump = 1;
  assertEquals(jumpFuelUse(design, [design], 1, 200), 20);
  design.jump = 2;
  assertEquals(jumpFuelUse(design, [design], 2, 200), 40);
  assertEquals(jumpFuelUse(design, [design], 1, 200), 20);
  assertEquals(jumpFuelUse(design, [design], 0, 200), 0);
});

Deno.test("measureCargoSpaces orders holds and tracks free space per hold", () => {
  const specs: CargoSpaceSpec[] = [
    { key: "cargo:planetaryNet:net1", name: "Interplanetary Jump Net", capacity: 15, kind: "planetaryNet" },
    { key: "cargo:external:mount1", name: "External Cargo Mount", capacity: 12, kind: "external" },
    { key: "cargo", name: "Cargo Hold", capacity: 10, kind: "internal" },
    { key: "breakaway:pod:0:cargo", name: "Pod cargo", capacity: 20, kind: "breakaway" }
  ];
  const measured = measureCargoSpaces(specs, [
    { hold: "", tons: 4 },
    { hold: "unknown-hold", tons: 2 },
    { hold: "breakaway:pod:0:cargo", tons: 5 }
  ]);
  assertEquals(
    measured.map((row) => ({ key: row.key, used: row.used, available: row.available })),
    [
      { key: "cargo", used: 6, available: 4 },
      { key: "breakaway:pod:0:cargo", used: 5, available: 15 },
      { key: "cargo:external:mount1", used: 0, available: 12 },
      { key: "cargo:planetaryNet:net1", used: 0, available: 15 }
    ]
  );
  assertEquals(speculativeCargoCapacity(measured), 46);
});

Deno.test("speculative goods fill the first available space, split across spaces, and reject when short", () => {
  const spaces = measureCargoSpaces(
    [
      { key: "cargo", name: "Cargo Hold", capacity: 10, kind: "internal" },
      { key: "breakaway:pod:0:cargo", name: "Pod cargo", capacity: 10, kind: "breakaway" },
      { key: "cargo:external:mount1", name: "External Cargo Mount", capacity: 5.5, kind: "external" }
    ],
    [{ hold: "cargo", tons: 6 }]
  );
  // 4t left in Cargo Hold, 10t in Pod cargo, 5 whole tons on External Cargo Mount (total 19 whole tons).
  assertEquals(speculativeCargoCapacity(spaces), 19);
  assertEquals(allocateSpeculativeCargo(spaces, 3), [{ hold: "cargo", tons: 3 }]);
  assertEquals(allocateSpeculativeCargo(spaces, 10), [
    { hold: "cargo", tons: 4 },
    { hold: "breakaway:pod:0:cargo", tons: 6 }
  ]);
  assertEquals(allocateSpeculativeCargo(spaces, 19), [
    { hold: "cargo", tons: 4 },
    { hold: "breakaway:pod:0:cargo", tons: 10 },
    { hold: "cargo:external:mount1", tons: 5 }
  ]);
  assertEquals(allocateSpeculativeCargo(spaces, 20), null);

  // Full primary hold is skipped cleanly.
  const fullPrimary = measureCargoSpaces(
    [
      { key: "cargo", name: "Cargo Hold", capacity: 10, kind: "internal" },
      { key: "breakaway:pod:0:cargo", name: "Pod cargo", capacity: 10, kind: "breakaway" }
    ],
    [{ hold: "cargo", tons: 10 }]
  );
  assertEquals(allocateSpeculativeCargo(fullPrimary, 6), [
    { hold: "breakaway:pod:0:cargo", tons: 6 }
  ]);
});

Deno.test("freight takes the first single cargo space that fits and never splits across spaces", () => {
  const spaces = measureCargoSpaces(
    [
      { key: "cargo", name: "Cargo Hold", capacity: 10, kind: "internal" },
      { key: "breakaway:pod:0:cargo", name: "Pod cargo", capacity: 15, kind: "breakaway" },
      { key: "cargo:external:mount1", name: "External Cargo Mount", capacity: 20, kind: "external" }
    ],
    [
      { hold: "cargo", tons: 4 },
      { hold: "breakaway:pod:0:cargo", tons: 3 }
    ]
  );
  // Available: Cargo Hold = 6t, Pod cargo = 12t, External Cargo Mount = 20t (total 38t).
  assertEquals(allocateFreightCargo(spaces, 5), { hold: "cargo", tons: 5 });
  assertEquals(allocateFreightCargo(spaces, 10), { hold: "breakaway:pod:0:cargo", tons: 10 });
  assertEquals(allocateFreightCargo(spaces, 15), { hold: "cargo:external:mount1", tons: 15 });
  // 25t <= 38t total free, yet no single space holds 25t -> rejected.
  assertEquals(allocateFreightCargo(spaces, 25), null);
});
