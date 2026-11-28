/// <reference lib="deno.ns" />
import { assertEquals } from "@std/assert";
import { routeAdvancePatch, storedRoute } from "./jump-route.mjs";
import { MODULE_ID } from "./constants.mjs";

const regina = { name: "Regina", sector: "Spinward Marches", hex: "1910", worldX: 1, worldY: 2 };
const roup = { name: "Roup", sector: "Spinward Marches", hex: "2007", worldX: 2, worldY: 3 };
const faldor = { name: "Faldor", sector: "Spinward Marches", hex: "2209", worldX: 3, worldY: 4 };
const rhylanor = { name: "Rhylanor", sector: "Spinward Marches", hex: "2716", worldX: 4, worldY: 5 };
const mora = { name: "Mora", sector: "Spinward Marches", hex: "3124", worldX: 9, worldY: 9 };

function shipWith(flags) {
  return {
    flags: { [MODULE_ID]: flags },
    getFlag(scope, key) {
      return scope === MODULE_ID ? flags[key] : undefined;
    }
  };
}

Deno.test("jump-route", async (test) => {
  await test.step("returns null when no route is stored", () => {
    assertEquals(storedRoute(shipWith({})), []);
    assertEquals(routeAdvancePatch(shipWith({}), roup), null);
  });

  await test.step("advances targetSystem to the next stop and trims passed stops", () => {
    const actor = shipWith({
      currentSystem: regina,
      targetSystem: roup,
      jumpRoute: [regina, roup, faldor, rhylanor]
    });
    assertEquals(routeAdvancePatch(actor, roup), {
      [`flags.${MODULE_ID}.jumpRoute`]: [roup, faldor, rhylanor],
      [`flags.${MODULE_ID}.targetSystem`]: faldor,
      [`flags.${MODULE_ID}.-=jumpPrepped`]: null
    });
  });

  await test.step("is a no-op once the ship already points at the next stop", () => {
    const actor = shipWith({
      currentSystem: roup,
      targetSystem: faldor,
      jumpRoute: [roup, faldor, rhylanor]
    });
    assertEquals(routeAdvancePatch(actor, roup), null);
  });

  await test.step("clears the route and destination upon reaching the final stop", () => {
    const actor = shipWith({
      currentSystem: faldor,
      targetSystem: rhylanor,
      jumpRoute: [faldor, rhylanor]
    });
    assertEquals(routeAdvancePatch(actor, rhylanor), {
      [`flags.${MODULE_ID}.-=jumpRoute`]: null,
      [`flags.${MODULE_ID}.-=targetSystem`]: null
    });
  });

  await test.step("clears the route when the ship moves off-route", () => {
    const actor = shipWith({
      currentSystem: regina,
      targetSystem: roup,
      jumpRoute: [regina, roup, faldor]
    });
    assertEquals(routeAdvancePatch(actor, mora), {
      [`flags.${MODULE_ID}.-=jumpRoute`]: null,
      [`flags.${MODULE_ID}.-=targetSystem`]: null
    });
  });
});
