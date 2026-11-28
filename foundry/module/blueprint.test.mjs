/// <reference lib="deno.ns" />
import { assertEquals } from "@std/assert";
import {
  blueprintRecord,
  blueprintRecordPatch,
  currentDesign,
  isManagedShip,
  isShipActor,
  keepActorName,
  managedShipCreateData,
  recordWithActorName
} from "./blueprint.mjs";
import {
  MANAGED_SHEET_CLASS,
  MODULE_ID,
  SPACECRAFT_TYPE
} from "./constants.mjs";

const hull = { id: "d-1", name: "Beowulf", hullType: "streamlined" };
const pod = { id: "d-2", name: "Cargo pod", hullType: "module" };

Deno.test("blueprint flags", async (test) => {
  await test.step("treats flagged spacecraft as managed", () => {
    assertEquals(isManagedShip({ type: SPACECRAFT_TYPE, flags: { [MODULE_ID]: { managed: true } } }), true);
    assertEquals(isManagedShip({
      type: SPACECRAFT_TYPE,
      flags: { [MODULE_ID]: { designs: [hull] } }
    }), true);
    assertEquals(isManagedShip({
      type: SPACECRAFT_TYPE,
      system: { blueprint: { designs: [hull] } }
    }), false);
    assertEquals(isManagedShip({ type: SPACECRAFT_TYPE }), false);
    assertEquals(isManagedShip({ type: "traveller" }), false);
    assertEquals(isShipActor({ type: SPACECRAFT_TYPE }), true);
    assertEquals(isShipActor({ type: "robot" }), false);
  });

  await test.step("reads the design record from module flags", () => {
    const flagged = {
      flags: {
        [MODULE_ID]: { currentId: hull.id, designs: [hull], modules: [pod] }
      }
    };
    assertEquals(blueprintRecord(flagged), {
      currentId: hull.id,
      designs: [hull],
      modules: [pod]
    });
    assertEquals(currentDesign(flagged), hull);
    assertEquals(blueprintRecord({}), { currentId: "", designs: [], modules: [] });
  });

  await test.step("writes a managed flag record onto module flags", () => {
    assertEquals(blueprintRecordPatch({
      currentId: hull.id,
      designs: [hull],
      modules: [pod]
    }), {
      [`flags.${MODULE_ID}.managed`]: true,
      [`flags.${MODULE_ID}.currentId`]: hull.id,
      [`flags.${MODULE_ID}.designs`]: [hull],
      [`flags.${MODULE_ID}.modules`]: [pod]
    });
  });

  await test.step("creates an official spacecraft payload with the managed sheet", () => {
    const data = managedShipCreateData(hull, [pod], { folder: "folder-ships" });
    assertEquals(data.type, SPACECRAFT_TYPE);
    assertEquals(data.name, "Beowulf");
    assertEquals(data.folder, "folder-ships");
    assertEquals(data.flags.core.sheetClass, MANAGED_SHEET_CLASS);
    assertEquals(data.flags[MODULE_ID], {
      managed: true,
      currentId: hull.id,
      designs: [hull],
      modules: [pod]
    });
    assertEquals(data.system.settings.autoHits, false);
  });

  await test.step("keeps a renamed actor through play-time sync", () => {
    assertEquals(keepActorName(false, "Far Trader", "Beowulf"), true);
    assertEquals(keepActorName(false, "Beowulf", "Beowulf"), false);
    assertEquals(keepActorName(true, "Far Trader", "Beowulf"), false);
    assertEquals(keepActorName(false, "", "Beowulf"), false);
  });

  await test.step("renames the selected design to match the actor", () => {
    const record = { currentId: hull.id, designs: [hull], modules: [pod] };
    assertEquals(recordWithActorName(record, "Beowulf"), null);
    assertEquals(recordWithActorName(record, "Far Trader"), {
      currentId: hull.id,
      designs: [{ ...hull, name: "Far Trader" }],
      modules: [pod]
    });
    assertEquals(recordWithActorName({ currentId: "", designs: [] }, "Far Trader"), null);
  });
});
