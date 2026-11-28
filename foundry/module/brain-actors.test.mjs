/// <reference lib="deno.ns" />
import { assertEquals } from "@std/assert";
import { blankDesign } from "../../src/design.ts";
import { blankCustomShipBrain } from "../../src/shipBrain.ts";
import {
  deleteShipBrains,
  ensureShipBrainActor,
  isBrainActor,
  isShipBrainOf,
  prepareBrainRobotData,
  spawnedBrains
} from "./brain-actors.mjs";
import { MODULE_ID, SPACECRAFT_TYPE } from "./constants.mjs";
import { withActorType } from "./wrap.mjs";

function applyDotPatch(target, patch) {
  for (const [path, value] of Object.entries(patch)) {
    const parts = path.split(".");
    let cursor = target;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const step = parts[i];
      if (!cursor[step] || typeof cursor[step] !== "object") cursor[step] = {};
      cursor = cursor[step];
    }
    const last = parts[parts.length - 1];
    if (last.startsWith("-=")) {
      delete cursor[last.slice(2)];
    } else {
      cursor[last] = structuredClone(value);
    }
  }
}

function createMockWorld() {
  let seq = 0;
  const store = new Map();

  function makeItem(raw) {
    seq += 1;
    const doc = {
      id: `item-${seq}`,
      name: raw.name,
      type: raw.type,
      system: structuredClone(raw.system ?? {}),
      flags: structuredClone(raw.flags ?? {}),
      getFlag(scope, key) {
        return this.flags?.[scope]?.[key];
      },
      async update(patch) {
        applyDotPatch(this, patch);
        return this;
      }
    };
    return doc;
  }

  function makeActor(raw) {
    seq += 1;
    const itemMap = new Map();
    const items = {
      get(id) {
        return itemMap.get(id) ?? null;
      },
      filter(fn) {
        return [...itemMap.values()].filter(fn);
      },
      [Symbol.iterator]() {
        return itemMap.values();
      }
    };
    const doc = {
      id: raw.id ?? `actor-${seq}`,
      name: raw.name ?? "Actor",
      type: raw.type,
      img: raw.img ?? "",
      folder: raw.folder ?? null,
      ownership: structuredClone(raw.ownership ?? { default: 0, gm1: 3 }),
      flags: structuredClone(raw.flags ?? {}),
      system: structuredClone(raw.system ?? {}),
      items,
      appliedEffects: [],
      getModifier(value) {
        if (value < 1) return -3;
        if (value < 3) return -2;
        return Math.trunc(value / 3) - 2;
      },
      getFlag(scope, key) {
        return this.flags?.[scope]?.[key];
      },
      async update(patch) {
        applyDotPatch(this, patch);
        return this;
      },
      async createEmbeddedDocuments(_type, list) {
        return list.map((entry) => {
          const item = makeItem(entry);
          itemMap.set(item.id, item);
          return item;
        });
      },
      async deleteEmbeddedDocuments(_type, ids) {
        for (const id of ids) itemMap.delete(id);
      },
      async delete() {
        store.delete(this.id);
      }
    };
    store.set(doc.id, doc);
    return doc;
  }

  globalThis.game = {
    user: { id: "gm1", isGM: true },
    actors: {
      get contents() {
        return [...store.values()];
      },
      get(id) {
        return store.get(id) ?? null;
      },
      render() {}
    }
  };
  globalThis.CONFIG = {
    MGT2: {
      CHARACTERISTICS: {
        STR: { value: 7, current: 7, show: true, default: false },
        DEX: { value: 7, current: 7, show: true, default: false },
        END: { value: 7, current: 7, show: true, default: false },
        INT: { value: 7, current: 7, show: true, default: false },
        EDU: { value: 7, current: 7, show: true, default: false },
        SOC: { value: 7, current: 7, show: true, default: false }
      },
      getDefaultSkills() {
        return {
          astrogation: { default: "EDU" },
          pilot: {
            default: "DEX",
            specialities: {
              smallCraft: {},
              spacecraft: {},
              capitalShips: {}
            }
          },
          steward: { default: "SOC" },
          profession: {
            default: "INT",
            individual: true,
            specialities: {
              belter: {}
            }
          }
        };
      }
    }
  };
  globalThis.Actor = {
    canUserCreate: () => true,
    async create(data) {
      return makeActor(data);
    }
  };

  return { store, makeActor };
}

Deno.test("ensureShipBrainActor lifecycle across interface modes and removal", async () => {
  const { makeActor } = createMockWorld();
  const ship = makeActor({
    id: "ship-alpha",
    name: "Beowulf",
    type: SPACECRAFT_TYPE,
    folder: "folder-ships",
    system: {
      crewed: { crew: {}, passengers: {} }
    }
  });

  const design = blankDesign("d-1");
  design.techLevel = 13;
  design.shipBrain = "custom";
  design.shipBrainInterface = "interface";
  design.customShipBrain = {
    ...blankCustomShipBrain(13),
    name: "Athena",
    chassis: 4,
    armour: 2,
    programming: "very-12", // base INT 9
    intellect: 1, // INT 10
    skills: [
      { id: "k1", skill: "astrogation", level: 2, specialty: "" },
      { id: "k2", skill: "pilot", level: 1, specialty: "spacecraft" },
      { id: "k3", skill: "steward", level: 1, specialty: "" },
      { id: "k4", skill: "profession", level: 2, specialty: "chef" }
    ]
  };

  // 1. Spawns robot actor, adds to crew, sets DEX = 7 and EDU = INT = 10
  await ensureShipBrainActor(ship, design);
  const brains = spawnedBrains(ship.id);
  assertEquals(brains.length, 1);
  const brain = brains[0];
  assertEquals(isBrainActor(brain), true);
  assertEquals(isShipBrainOf(brain, ship.id), true);
  assertEquals(brain.name, "Athena");
  assertEquals(brain.folder, "folder-ships");
  assertEquals(brain.system.characteristics.DEX.value, 7);
  assertEquals(brain.system.characteristics.INT.value, 10);
  assertEquals(brain.system.characteristics.EDU.value, 10);
  assertEquals(brain.system.skills.astrogation.trained, true);
  assertEquals(brain.system.skills.astrogation.value, 2);
  assertEquals(brain.system.skills.pilot.trained, true);
  assertEquals(brain.system.skills.pilot.specialities.spacecraft.value, 1);
  assertEquals(brain.system.skills.steward.default, "INT");
  assertEquals(brain.system.skills.steward.value, 1);
  assertEquals(brain.system.skills.profession.specialities.chef.value, 2);
  assertEquals(brain.system.skills.profession.specialities.chef.trained, true);
  assertEquals(ship.system.crewed.crew[brain.id], {});

  const manipItems = brain.items.filter((i) => i.getFlag(MODULE_ID, "key") === "brain:interface");
  assertEquals(manipItems.length, 1);
  assertEquals(manipItems[0].system.option.manipulators.dex, 7);

  // Assign a role on the crew entry and switch to haptics + rename + drop custom profession
  ship.system.crewed.crew[brain.id] = { rolePilot: { primary: true } };
  design.shipBrainInterface = "haptics";
  design.customShipBrain.name = "Athena Prime";
  design.customShipBrain.skills = [
    { id: "k1", skill: "astrogation", level: 3, specialty: "" }
  ];

  // 2. Updates same robot actor in place, preserves assigned crew role, sets DEX = design.techLevel (13)
  await ensureShipBrainActor(ship, design);
  assertEquals(spawnedBrains(ship.id).length, 1);
  assertEquals(brain.name, "Athena Prime");
  assertEquals(brain.system.characteristics.DEX.value, 13);
  assertEquals(brain.system.skills.astrogation.value, 3);
  assertEquals(brain.system.skills.pilot.trained, false);
  assertEquals(brain.system.skills.profession.specialities.chef, undefined);
  assertEquals(ship.system.crewed.crew[brain.id], { rolePilot: { primary: true } });
  assertEquals(
    brain.items.filter((i) => i.getFlag(MODULE_ID, "key") === "brain:interface")[0]
      .system.option.manipulators.dex,
    13
  );

  // Derived data computes characteristic DMs and roll shorthand on the robot actor
  prepareBrainRobotData(brain);
  assertEquals(brain.system.characteristics.DEX.dm, 2);
  assertEquals(brain.system.characteristics.INT.dm, 1);
  assertEquals(brain.system.characteristics.EDU.dm, 1);
  assertEquals(brain.system.DEX, 2);
  assertEquals(brain.system.INT, 1);
  assertEquals(brain.system.EDU, 1);

  // 3. Removing Ship's Brain Interface removes crew entry while keeping the internal robot actor
  design.shipBrainInterface = "none";
  await ensureShipBrainActor(ship, design);
  assertEquals(spawnedBrains(ship.id).length, 1);
  assertEquals(brain.system.characteristics.DEX.value, 0);
  assertEquals(ship.system.crewed.crew[brain.id], undefined);
  assertEquals(brain.items.filter((i) => i.getFlag(MODULE_ID, "key") === "brain:interface").length, 0);

  // 4. Switching shipBrain away from custom deletes the spawned robot actor
  design.shipBrain = "none";
  await ensureShipBrainActor(ship, design);
  assertEquals(spawnedBrains(ship.id).length, 0);
  assertEquals(globalThis.game.actors.get(brain.id), null);
});

Deno.test("deleteShipBrains and withActorType restore actor type cleanly", async () => {
  const { makeActor } = createMockWorld();
  const ship = makeActor({
    id: "ship-beta",
    name: "Marava",
    type: SPACECRAFT_TYPE,
    system: { crewed: { crew: {}, passengers: {} } }
  });
  const design = blankDesign("d-2");
  design.techLevel = 12;
  design.shipBrain = "custom";
  design.shipBrainInterface = "interface";
  await ensureShipBrainActor(ship, design);

  const [brain] = spawnedBrains(ship.id);
  assertEquals(brain.type, "robot");
  const seenInside = withActorType(brain, "npc", () => brain.type);
  assertEquals(seenInside, "npc");
  assertEquals(brain.type, "robot");

  await deleteShipBrains(ship.id);
  assertEquals(spawnedBrains(ship.id).length, 0);
});
