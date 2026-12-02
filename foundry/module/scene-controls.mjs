/** Shared left-toolbar group used with the Bank and Map modules. */
const TRAVELLER_GROUP = "traveller";
const TRAVELLER_GROUP_ORDER = 1000;
const SHIPYARD_TOOL = "blueprint";

/**
 * Move the Shipyard tool onto the shared Traveller control.
 */
export function placeShipyardControl(controls, tool) {
  if (Array.isArray(controls)) {
    removeTool(controls.find((entry) => entry?.name === "notes")?.tools, SHIPYARD_TOOL);
    const group = ensureGroup(controls, true);
    addTool(group.tools, tool);
    const index = controls.indexOf(group);
    if (index >= 0 && index !== controls.length - 1) {
      controls.splice(index, 1);
      controls.push(group);
    }
    return;
  }
  if (!controls || typeof controls !== "object") return;
  removeTool(controls.notes?.tools, SHIPYARD_TOOL);
  const group = ensureGroup(controls, false);
  addTool(group.tools, tool);
}

/** Find the Traveller group, or create it with an empty tool list in the matching shape. */
function ensureGroup(controls, arrayShape) {
  if (arrayShape) {
    let group = controls.find((entry) => entry?.name === TRAVELLER_GROUP);
    if (!group) {
      group = newGroup([]);
      controls.push(group);
    }
    group.order = TRAVELLER_GROUP_ORDER;
    group.tools = toolList(group.tools, []);
    return group;
  }
  let group = controls[TRAVELLER_GROUP];
  if (!group || typeof group !== "object" || Array.isArray(group)) {
    group = newGroup({});
    controls[TRAVELLER_GROUP] = group;
  }
  group.order = TRAVELLER_GROUP_ORDER;
  group.tools = toolList(group.tools, {});
  return group;
}

function newGroup(tools) {
  return {
    name: TRAVELLER_GROUP,
    title: "Traveller",
    icon: "fa-solid fa-shuttle-space",
    order: TRAVELLER_GROUP_ORDER,
    tools
  };
}

/** Keep an existing tool list. Replace a missing or unusable one with `empty`. */
function toolList(tools, empty) {
  if (Array.isArray(tools) || (tools && typeof tools === "object")) return tools;
  return empty;
}

function addTool(tools, tool) {
  if (!tool || hasTool(tools, tool.name)) return;
  if (Array.isArray(tools)) {
    tools.push(tool);
    return;
  }
  tools[tool.name] = tool;
}

function removeTool(tools, name) {
  if (!tools || typeof tools !== "object") return;
  if (Array.isArray(tools)) {
    for (let index = tools.length - 1; index >= 0; index--) {
      if (tools[index]?.name === name) tools.splice(index, 1);
    }
    return;
  }
  for (const key of Object.keys(tools)) {
    if (key === name || tools[key]?.name === name) delete tools[key];
  }
}

function hasTool(tools, name) {
  if (!name) return false;
  if (Array.isArray(tools)) return tools.some((entry) => entry?.name === name);
  return Object.keys(tools).some((key) => key === name || tools[key]?.name === name);
}
