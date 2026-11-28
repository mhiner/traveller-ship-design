import { deleteFieldPatch, MODULE_ID, SYNC_OPTION } from "./constants.mjs";
import { isManagedShip } from "./blueprint.mjs";
import { allocateFreightCargo, allocateSpeculativeCargo, cargoSpaceKind, isFuelCargoKey, measureCargoSpaces, speculativeCargoCapacity } from "../dist/blueprint.js";

/** True when a hardware key represents cargo-handling gear (cranes, belts), which is not a hold. */
export function isCargoHandlingKey(key) {
  const text = String(key ?? "");
  return text.startsWith("handling:") || text.includes(":handling:");
}

/** The hold key stored on a cargo item, from raw flags or getFlag on a live document. */
export function cargoHold(item) {
  return item?.flags?.[MODULE_ID]?.hold ?? item?.getFlag?.(MODULE_ID, "hold") ?? "";
}

/** Reads the blueprint key on a hardware item, from raw flags or getFlag on a live document. */
function hardwareKey(item) {
  return String(item?.flags?.[MODULE_ID]?.key ?? item?.getFlag?.(MODULE_ID, "key") ?? "");
}

/**
 * Extracts ordered cargo space definitions from an actor's hardware items.
 * Also reports external-hold capacity and handling-gear tonnage for sheet displacement math.
 */
export function collectCargoSpaceSpecs(items) {
  const internal = { key: "cargo", name: "Cargo Hold", capacity: 0, kind: "internal" };
  const extras = [];
  let outside = 0;
  let fittings = 0;
  for (const item of items ?? []) {
    if (item?.type !== "hardware") continue;
    const key = hardwareKey(item);
    const system = item.system?.hardware?.system;
    if (isCargoHandlingKey(key)) {
      if (system === "cargo") fittings += Number(item.system?.hardware?.tons) || 0;
      continue;
    }
    if (isFuelCargoKey(key)) {
      if (item.system?.status === "INACTIVE") {
        const capacity = Number(item.system?.hardware?.rating) || 0;
        if (capacity > 0) {
          extras.push({
            key,
            name: item.name || "Fuel/cargo container",
            capacity,
            kind: "container"
          });
        }
      }
      continue;
    }
    if (system !== "cargo") continue;
    const capacity = Number(item.system?.hardware?.rating) || 0;
    if (!key) {
      internal.capacity = Math.round((internal.capacity + capacity) * 1000) / 1000;
      continue;
    }
    const kind = cargoSpaceKind(key);
    if (kind === "internal") {
      internal.name = item.name || "Cargo Hold";
      internal.capacity = Math.round((internal.capacity + capacity) * 1000) / 1000;
    } else if (kind === "breakaway") {
      extras.push({
        key,
        name: item.name || "Breakaway cargo",
        capacity,
        kind: "breakaway"
      });
    } else if (kind === "external" || kind === "jumpNet" || kind === "planetaryNet") {
      outside += capacity;
      extras.push({
        key,
        name: item.name || kind,
        capacity,
        kind
      });
    }
  }
  return {
    specs: [internal, ...extras],
    outside,
    fittings
  };
}

/** Measures all cargo spaces on current ship, ordered identically to the Cargo Bay tab. */
export function shipCargoSpaces(actor) {
  const { specs } = collectCargoSpaceSpecs(actor?.items ?? []);
  const held = [];
  for (const item of actor?.items ?? []) {
    if (item?.type !== "cargo") continue;
    held.push({
      hold: cargoHold(item),
      tons: Number(item.system?.quantity) || 0
    });
  }
  return measureCargoSpaces(specs, held);
}

function isFreightItem(item) {
  return Boolean(
    item?.system?.cargo?.freight
    || item?.flags?.[MODULE_ID]?.freightContract
    || item?.getFlag?.(MODULE_ID, "freightContract")
  );
}

function cloneCargoForHold(item, tons, hold) {
  const raw = typeof item.toObject === "function" ? item.toObject() : foundry.utils.deepClone(item);
  delete raw._id;
  raw.system ??= {};
  raw.system.quantity = tons;
  raw.system.cargo ??= {};
  raw.system.cargo.tons = tons;
  raw.flags ??= {};
  raw.flags[MODULE_ID] = {
    ...(raw.flags[MODULE_ID] ?? {}),
    hold
  };
  delete raw.flags[MODULE_ID].pendingSplit;
  return raw;
}

/**
 * Handles dropping an external `cargo` Item onto a Blueprint ship sheet.
 * Returns `{ handled: true }` when handled or rejected here, or `{ handled: false }` to pass through to mgt2e's dialog flow.
 */
export async function dropCargoOntoShip(actor, item, event) {
  const spaces = shipCargoSpaces(actor);
  const freight = isFreightItem(item);
  const rawTons = Number(item.system?.quantity) || Number(item.system?.cargo?.tons) || 1;
  // Unowned item (Items directory / Compendium) or Shift-copy onto the ship.
  if (!item.parent || event?.shiftKey) {
    if (freight) {
      const fit = allocateFreightCargo(spaces, rawTons);
      if (!fit) {
        ui.notifications?.warn(`No single cargo space has ${rawTons} tons free for this freight.`);
        return { handled: true };
      }
      await actor.createEmbeddedDocuments("Item", [cloneCargoForHold(item, fit.tons, fit.hold)], { [SYNC_OPTION]: true });
      return { handled: true };
    }
    const whole = Math.max(1, Math.floor(rawTons));
    const plan = allocateSpeculativeCargo(spaces, whole);
    if (!plan) {
      ui.notifications?.warn(`Not enough cargo space for ${whole} tons.`);
      return { handled: true };
    }
    const docs = plan.map((part) => cloneCargoForHold(item, part.tons, part.hold));
    await actor.createEmbeddedDocuments("Item", docs, { [SYNC_OPTION]: true });
    return { handled: true };
  }

  // Mongoose World actor Trade tab drop: reject upfront when space cannot fit, otherwise delegate to mgt2e's trade dialog.
  if (item.parent.type === "world") {
    if (freight) {
      const fit = allocateFreightCargo(spaces, rawTons);
      if (!fit) {
        ui.notifications?.warn(`No single cargo space has ${rawTons} tons free for this freight.`);
        return { handled: true };
      }
    } else if (speculativeCargoCapacity(spaces) < 1) {
      ui.notifications?.warn("Not enough cargo space.");
      return { handled: true };
    }
    return { handled: false };
  }

  // Moving cargo from another non-world actor.
  if (freight) {
    const fit = allocateFreightCargo(spaces, rawTons);
    if (!fit) {
      ui.notifications?.warn(`No single cargo space has ${rawTons} tons free for this freight.`);
      return { handled: true };
    }
    await item.parent.deleteEmbeddedDocuments("Item", [item.id]);
    await actor.createEmbeddedDocuments("Item", [cloneCargoForHold(item, fit.tons, fit.hold)], { [SYNC_OPTION]: true });
    ui.notifications?.info(`Moved '${item.name}' from '${item.parent.name}' to '${actor.name}'`);
    return { handled: true };
  }

  const whole = Math.max(1, Math.floor(rawTons));
  if (whole <= 1) {
    const plan = allocateSpeculativeCargo(spaces, 1);
    if (!plan) {
      ui.notifications?.warn("Not enough cargo space.");
      return { handled: true };
    }
    await item.parent.deleteEmbeddedDocuments("Item", [item.id]);
    await actor.createEmbeddedDocuments("Item", [cloneCargoForHold(item, 1, plan[0].hold)], { [SYNC_OPTION]: true });
    ui.notifications?.info(`Moved '${item.name}' from '${item.parent.name}' to '${actor.name}'`);
    return { handled: true };
  }

  if (speculativeCargoCapacity(spaces) < 1) {
    ui.notifications?.warn("Not enough cargo space.");
    return { handled: true };
  }
  return { handled: false };
}

/**
 * Validates and assigns cargo spaces for `cargo` items created on Blueprint ships by external callers (such as mgt2e dialogs).
 * Returning `false` cancels creation when the ship lacks space.
 */
export function guardShipCargoPreCreate(item, _data, options) {
  if (options?.[SYNC_OPTION]) return;
  if (item?.type !== "cargo" || !isManagedShip(item.parent)) return;
  if (cargoHold(item)) return;
  const spaces = shipCargoSpaces(item.parent);
  const rawTons = Number(item.system?.quantity) || Number(item.system?.cargo?.tons) || 1;
  if (isFreightItem(item)) {
    const fit = allocateFreightCargo(spaces, rawTons);
    if (!fit) {
      ui.notifications?.warn(`No single cargo space has ${rawTons} tons free for this freight.`);
      return false;
    }
    item.updateSource({ [`flags.${MODULE_ID}.hold`]: fit.hold });
    return;
  }
  const whole = Math.max(1, Math.floor(rawTons));
  const plan = allocateSpeculativeCargo(spaces, whole);
  if (!plan) {
    ui.notifications?.warn(`Not enough cargo space for ${whole} tons.`);
    return false;
  }
  const [first, ...rest] = plan;
  const patch = {
    "system.quantity": first.tons,
    "system.cargo.tons": first.tons,
    [`flags.${MODULE_ID}.hold`]: first.hold
  };
  if (rest.length) {
    patch[`flags.${MODULE_ID}.pendingSplit`] = rest;
  }
  item.updateSource(patch);
}

/** Completes splitting an externally created speculative cargo item across remaining cargo spaces. */
export async function splitCreatedShipCargo(item, options, userId) {
  if (options?.[SYNC_OPTION] || userId !== game.user?.id) return;
  if (item?.type !== "cargo" || !isManagedShip(item.parent)) return;
  const rest = item.getFlag?.(MODULE_ID, "pendingSplit");
  if (!Array.isArray(rest) || !rest.length) return;
  const actor = item.parent;
  await item.update(deleteFieldPatch(`flags.${MODULE_ID}`, "pendingSplit"), { render: false, [SYNC_OPTION]: true });
  const docs = rest.map((part) => cloneCargoForHold(item, part.tons, part.hold));
  await actor.createEmbeddedDocuments("Item", docs, { [SYNC_OPTION]: true });
}
