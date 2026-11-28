/// <reference lib="deno.ns" />
import { assertEquals } from "@std/assert";
import { MODULE_ID } from "./constants.mjs";
import {
  addBreakawayToDesign,
  attachedCarrierId,
  blueprintFromDrop,
  childBlueprintsToSave,
  isLeafBreakawayDesign,
  mergeJoinableCatalog,
  storedModules
} from "./breakaway-join.mjs";

const breakaway = { kind: "breakaway" };
const carrier = {
  id: "carrier",
  name: "Carrier",
  hullOptions: [breakaway],
  breakawayHulls: ["wing"]
};
const wing = { id: "wing", name: "Wing", hullOptions: [breakaway], breakawayHulls: [] };
const stale = { id: "gone", name: "Gone", hullOptions: [breakaway], breakawayHulls: [] };
const pack = { id: "pack-wing", name: "Pack Wing", hullOptions: [breakaway], breakawayHulls: [] };

Deno.test("isLeafBreakawayDesign requires a breakaway hull with no children", () => {
  assertEquals(isLeafBreakawayDesign(wing), true);
  assertEquals(isLeafBreakawayDesign(carrier), false);
  assertEquals(isLeafBreakawayDesign({ id: "plain", hullOptions: [] }), false);
  assertEquals(isLeafBreakawayDesign({
    id: "pod",
    hullType: "module",
    hullOptions: [breakaway]
  }), false);
});

Deno.test("storedModules keeps referenced hulls and drops leftovers", () => {
  assertEquals(storedModules(carrier, [wing, stale]).map((row) => row.id), ["wing"]);
  assertEquals(storedModules(wing, [stale]), []);
});

Deno.test("childBlueprintsToSave lists missing breakaway hulls, modules, and docked ships", () => {
  const boat = { id: "boat", name: "Ship's Boat", docks: [] };
  const pod = { id: "pod", name: "Cargo pod", hullType: "module" };
  const nested = {
    id: "pod-bay",
    name: "Bay",
    hullOptions: [{ kind: "breakaway" }],
    breakawayHulls: []
  };
  const joined = {
    ...wing,
    breakawayHulls: ["pod-bay"]
  };
  const ship = {
    id: "carrier",
    name: "Carrier",
    hullOptions: [
      { kind: "breakaway" },
      { kind: "modular", modules: ["pod"] }
    ],
    breakawayHulls: ["wing"],
    docks: [{ craft: "boat" }, { craft: "atv" }]
  };
  const modules = [joined, nested, pod, boat];
  assertEquals(
    childBlueprintsToSave(ship, modules, new Set()).map((row) => row.id).sort(),
    ["boat", "pod", "pod-bay", "wing"]
  );
  assertEquals(
    childBlueprintsToSave(ship, modules, new Set(["wing", "pod"])).map((row) => row.id).sort(),
    ["boat", "pod-bay"]
  );
});

Deno.test("mergeJoinableCatalog drops stale leftovers and adds live joinable designs", () => {
  const merged = mergeJoinableCatalog(carrier, [wing, stale], [pack]);
  assertEquals(merged.map((row) => row.id), ["wing", "pack-wing"]);
});

Deno.test("addBreakawayToDesign allows a repeated blueprint and refuses a repeated ship", () => {
  const once = addBreakawayToDesign(carrier, [wing], wing);
  assertEquals(once.design.breakawayHulls, ["wing", "wing"]);
  const refused = addBreakawayToDesign(carrier, [wing], wing, { unique: true });
  assertEquals(refused.error, "That hull is already joined to this ship.");
});

Deno.test("attachedCarrierId prefers a bay attachment, then a living spawn parent", () => {
  const child = {
    id: "wing-actor",
    flags: { [MODULE_ID]: { breakawayParent: "carrier-actor" } }
  };
  const parent = {
    id: "carrier-actor",
    system: { breakawayBay: { "wing-actor": { quantity: 1, attached: true } } }
  };
  const other = { id: "other-actor", system: { breakawayBay: {} } };
  assertEquals(attachedCarrierId(child, [parent, other]), "carrier-actor");
  const detached = {
    ...parent,
    system: { breakawayBay: { "wing-actor": { quantity: 1, attached: false } } }
  };
  assertEquals(attachedCarrierId(child, [detached, other]), "carrier-actor");
  assertEquals(attachedCarrierId(child, [other]), null);
});

Deno.test("blueprintFromDrop reads a page, then a leftover journal", () => {
  const hull = { id: "d-1", name: "Beowulf", hullTons: 200 };
  const pod = { id: "d-2", name: "Cargo pod", hullType: "module" };
  const page = {
    documentName: "JournalEntryPage",
    flags: { [MODULE_ID]: { design: hull, modules: [pod] } },
    parent: { documentName: "JournalEntry", name: "Ships", pages: [] }
  };
  assertEquals(blueprintFromDrop(page), { design: hull, modules: [pod] });
  const leftover = {
    documentName: "JournalEntry",
    pages: [{}],
    flags: { [MODULE_ID]: { currentId: hull.id, designs: [hull], modules: [pod] } }
  };
  assertEquals(blueprintFromDrop(leftover), { design: hull, modules: [pod] });
  assertEquals(blueprintFromDrop({ documentName: "JournalEntry", name: "Ships", pages: [] }), null);
});
