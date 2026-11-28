/// <reference lib="deno.ns" />
import { assertEquals } from "@std/assert";
import { MODULE_ID } from "./constants.mjs";
import { blueprintFromJournal, journalNameForDesign, modulesJournalName } from "./design-pack.mjs";

const hull = { id: "d-1", name: "Beowulf", hullTons: 200 };
const pod = { id: "d-2", name: "Cargo pod", hullType: "module", hullTons: 30 };

Deno.test("journalNameForDesign puts hulls in Ships and modules in a tonnage journal", () => {
  assertEquals(journalNameForDesign(hull), "Ships");
  assertEquals(journalNameForDesign({ id: "s-1" }), "Ships");
  assertEquals(journalNameForDesign(pod), "30 ton modules");
  assertEquals(journalNameForDesign({ hullType: "module", hullTons: 15 }), "15 ton modules");
  assertEquals(modulesJournalName(30.4), "30 ton modules");
  assertEquals(modulesJournalName(undefined), "0 ton modules");
});

Deno.test("blueprintFromJournal reads the design record from module flags", () => {
  const page = {
    flags: {
      [MODULE_ID]: { design: hull, modules: [pod] }
    }
  };
  assertEquals(blueprintFromJournal(page), { design: hull, modules: [pod] });
  assertEquals(
    blueprintFromJournal({
      flags: {
        [MODULE_ID]: { currentId: hull.id, designs: [hull], modules: [pod] }
      }
    }),
    { design: hull, modules: [pod] }
  );
  assertEquals(blueprintFromJournal({ flags: { [MODULE_ID]: { designs: [] } } }), null);
  assertEquals(blueprintFromJournal({}), null);
});
