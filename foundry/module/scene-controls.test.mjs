/// <reference lib="deno.ns" />
import { assertEquals } from "@std/assert";
import { placeShipyardControl } from "./scene-controls.mjs";

function shipyardTool() {
  return {
    name: "blueprint",
    title: "Shipyard",
    icon: "fa-solid fa-drafting-compass",
    button: true,
    order: 20,
    visible: true
  };
}

Deno.test("placeShipyardControl", async (test) => {
  await test.step("array: moves blueprint off notes onto a Traveller group at the end", () => {
    const journal = { name: "journal", title: "Journal" };
    const controls = [
      { name: "token", tools: [] },
      { name: "notes", tools: [journal, { name: "blueprint", title: "old" }] }
    ];
    const tool = shipyardTool();
    placeShipyardControl(controls, tool);

    assertEquals(controls.map((entry) => entry.name), ["token", "notes", "traveller"]);
    assertEquals(controls[1].tools, [journal]);
    assertEquals(controls[2], {
      name: "traveller",
      title: "Traveller",
      icon: "fa-solid fa-shuttle-space",
      order: 1000,
      tools: [tool]
    });
  });

  await test.step("array: appends once to an existing group and moves that group last", () => {
    const map = { name: "map", order: 30 };
    const clear = { name: "clear" };
    const controls = [
      {
        name: "traveller",
        title: "Traveller",
        icon: "fa-solid fa-shuttle-space",
        order: 40,
        tools: [map]
      },
      { name: "notes", tools: [clear] },
      { name: "token", tools: [] }
    ];
    const tool = shipyardTool();
    placeShipyardControl(controls, tool);
    placeShipyardControl(controls, shipyardTool());

    assertEquals(controls.map((entry) => entry.name), ["notes", "token", "traveller"]);
    assertEquals(controls[0].tools, [clear]);
    assertEquals(controls[2].title, "Traveller");
    assertEquals(controls[2].icon, "fa-solid fa-shuttle-space");
    assertEquals(controls[2].order, 1000);
    assertEquals(controls[2].tools, [map, tool]);
  });

  await test.step("array: drops a blueprint tool stored on object-shaped notes tools", () => {
    const journal = { name: "journal" };
    const controls = [
      { name: "notes", tools: { yard: { name: "blueprint" }, journal } }
    ];
    placeShipyardControl(controls, shipyardTool());

    assertEquals(controls[0].tools, { journal });
    assertEquals(controls.at(-1).name, "traveller");
    assertEquals(controls.at(-1).tools.map((entry) => entry.name), ["blueprint"]);
  });

  await test.step("object: creates the group last by order and drops blueprint from notes", () => {
    const clear = { name: "clear" };
    const controls = {
      token: { name: "token", order: 0, tools: {} },
      notes: { name: "notes", order: 80, tools: { clear, blueprint: { name: "blueprint" } } }
    };
    const tool = shipyardTool();
    placeShipyardControl(controls, tool);

    assertEquals(controls.notes.tools, { clear });
    assertEquals(controls.traveller, {
      name: "traveller",
      title: "Traveller",
      icon: "fa-solid fa-shuttle-space",
      order: 1000,
      tools: { blueprint: tool }
    });
  });

  await test.step("object: appends onto an existing group without replacing its other tools", () => {
    const bank = { name: "bank", order: 10 };
    const journal = { name: "journal" };
    const controls = {
      notes: { name: "notes", tools: { journal } },
      traveller: {
        name: "traveller",
        title: "Traveller",
        icon: "fa-solid fa-shuttle-space",
        order: 40,
        tools: { bank }
      }
    };
    const tool = shipyardTool();
    placeShipyardControl(controls, tool);
    placeShipyardControl(controls, shipyardTool());

    assertEquals(controls.traveller.order, 1000);
    assertEquals(controls.traveller.title, "Traveller");
    assertEquals(controls.traveller.icon, "fa-solid fa-shuttle-space");
    assertEquals(controls.traveller.tools.bank, bank);
    assertEquals(controls.traveller.tools.blueprint, tool);
    assertEquals(controls.notes.tools.journal, journal);
  });

  await test.step("object: removes a blueprint tool stored under another notes key", () => {
    const journal = { name: "journal" };
    const controls = {
      notes: { tools: { yard: { name: "blueprint", title: "old" }, journal } }
    };
    placeShipyardControl(controls, shipyardTool());

    assertEquals(Object.keys(controls.notes.tools), ["journal"]);
    assertEquals(controls.traveller.tools.blueprint.name, "blueprint");
    assertEquals(controls.traveller.tools.blueprint.order, 20);
  });
});
