import { SYNC_OPTION } from "./constants.mjs";
import { clampBankDescription } from "../dist/blueprint.js";

/** Package id of Koko's Traveller Bank. */
export const BANK_MODULE_ID = "kokos-traveller-bank";

/** Hook fired by Koko's Traveller Bank when accounts or balances change. */
export const BANK_REFRESH_HOOK = "kokosTravellerBankRefresh";

/** Shows a Foundry warning toast when notifications are available. */
function warn(message) {
  ui.notifications?.warn(message);
}

/** Active Koko's Traveller Bank public API, or null when the module is inactive. */
export function bankApi() {
  const mod = game.modules?.get?.(BANK_MODULE_ID);
  if (!mod?.active) return null;
  const api = mod.api ?? game.kokosTravellerBank;
  if (!api || typeof api.moveFunds !== "function") return null;
  return api;
}

/**
 * World actor id. An unlinked token keeps its own id, while the ship account is stored on the base actor.
 * @param {object | null | undefined} actor
 * @returns {string}
 */
function bankActorId(actor) {
  if (actor?.isToken && actor.token?.actorId) return String(actor.token.actorId);
  return actor?.id ? String(actor.id) : "";
}

/** Base ship actor when this document is an unlinked token. */
function shipActorForBank(actor) {
  const id = bankActorId(actor);
  return game.actors?.get?.(id) ?? actor;
}

/** GM, or a player with Owner on the ship. */
function userOwnsShip(actor) {
  if (game.user?.isGM) return true;
  const ship = shipActorForBank(actor);
  if (!ship || typeof ship.testUserPermission !== "function") return false;
  const level = globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
  try {
    if (ship.testUserPermission(game.user, "OWNER")) return true;
  } catch {
    // Some worlds only accept the numeric ownership level.
  }
  return Boolean(ship.testUserPermission(game.user, level));
}

/** The Koko's Traveller Bank ship account linked to this actor, or null when none exists. */
export function shipBankAccount(actor) {
  const actorId = bankActorId(actor);
  if (!actorId) return null;
  const api = bankApi();
  if (!api) return null;
  const allAccounts = typeof api.getData === "function"
    ? api.getData()?.accounts
    : typeof api.getAccounts === "function"
      ? api.getAccounts()
      : null;
  if (!Array.isArray(allAccounts)) return null;
  return allAccounts.find((account) =>
    account?.kind === "ship" && account.actorId === actorId
  ) ?? null;
}

/** True when Koko's Traveller Bank is active and this ship has a linked ship account. */
export function hasShipBankAccount(actor) {
  return Boolean(shipBankAccount(actor));
}

/** Credits on the ship's finance block, or null when the ship has no finance object. */
export function shipCash(actor) {
  const finance = actor?.system?.finance;
  if (!finance || typeof finance !== "object") return null;
  const cash = Number(finance.cash);
  return Number.isFinite(cash) ? cash : 0;
}

/**
 * Deposits credits into the ship's bank account when present, or directly onto system.finance.cash.
 * Koko's Traveller Bank updates system.finance.cash itself for ship accounts, so cash is not written twice.
 */
export async function depositShipFunds(actor, amount, description) {
  const rounded = Math.round((Number(amount) || 0) * 100) / 100;
  if (!(rounded > 0)) return true;
  const api = bankApi();
  const account = api ? shipBankAccount(actor) : null;
  if (api && account) {
    try {
      await api.moveFunds({
        direction: "deposit",
        accountId: account.id,
        shipActorId: bankActorId(actor),
        description: clampBankDescription(description),
        amount: rounded
      });
      return true;
    } catch (error) {
      console.error("traveller-blueprint could not deposit into bank account", error);
      warn(error?.message || "Could not deposit funds into the ship bank account.");
      return false;
    }
  }
  const ship = shipActorForBank(actor);
  const cash = shipCash(ship);
  if (cash === null) {
    warn("Ship has no financial information.");
    return false;
  }
  await ship.update({
    "system.finance.cash": Math.round((cash + rounded) * 100) / 100
  }, { [SYNC_OPTION]: true });
  return true;
}

/**
 * Withdraws credits from the ship's bank account when present, or directly from system.finance.cash.
 * Overdrafts are rejected on both paths.
 */
export async function withdrawShipFunds(actor, amount, description) {
  const rounded = Math.round((Number(amount) || 0) * 100) / 100;
  if (!(rounded > 0)) return true;
  if (!userOwnsShip(actor)) {
    warn("Only an owner of this ship can withdraw.");
    return false;
  }
  const api = bankApi();
  const account = api ? shipBankAccount(actor) : null;
  if (api && account) {
    try {
      await api.moveFunds({
        direction: "withdraw",
        accountId: account.id,
        shipActorId: bankActorId(actor),
        description: clampBankDescription(description),
        amount: rounded,
        rejectOverdraft: true
      });
      return true;
    } catch (error) {
      console.error("traveller-blueprint could not withdraw from bank account", error);
      warn(error?.message || "Could not withdraw funds from the ship bank account.");
      return false;
    }
  }
  const ship = shipActorForBank(actor);
  const cash = shipCash(ship);
  if (cash === null) {
    warn("Ship has no financial information.");
    return false;
  }
  const next = Math.round((cash - rounded) * 100) / 100;
  if (next < 0) {
    warn("The ship does not have enough cash.");
    return false;
  }
  await ship.update({
    "system.finance.cash": next
  }, { [SYNC_OPTION]: true });
  return true;
}
