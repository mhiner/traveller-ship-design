/** Starport fuel availability and pricing for the ship refuel modal. */

/** Credits per ton of processed (refined) fuel. */
export const PROCESSED_FUEL_PRICE = 500;
/** Credits per ton of unrefined fuel. */
export const UNREFINED_FUEL_PRICE = 100;

/** Fuel types available at a starport. */
export interface StarportFuelAccess {
  port: string;
  canProcessed: boolean;
  canUnrefined: boolean;
}

/** Inputs for computing a fuel purchase quote. */
export interface FuelPurchaseInput {
  currentFuel: number;
  maxFuel: number;
  cash: number;
  port?: string | null;
  processed: boolean;
  quantity: number;
}

/** Evaluated fuel purchase quote. */
export interface FuelPurchaseQuote {
  port: string;
  canProcessed: boolean;
  canUnrefined: boolean;
  processed: boolean;
  pricePerTon: number;
  spaceRemaining: number;
  maxBuyable: number;
  tons: number;
  totalCost: number;
  fitsTank: boolean;
  canAfford: boolean;
  valid: boolean;
}

/** Rounds a number to hundredths, returning 0 for non-finite input. */
function round2(value: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

/**
 * Fuel availability by starport class.
 * An unset port allows both types; A/B allow both; C/D allow unrefined only; E/X allow neither.
 */
export function starportFuelAccess(port?: string | null): StarportFuelAccess {
  const code = String(port ?? "").trim().toUpperCase();
  if (!code) return { port: "", canProcessed: true, canUnrefined: true };
  if (code === "A" || code === "B") return { port: code, canProcessed: true, canUnrefined: true };
  if (code === "C" || code === "D") return { port: code, canProcessed: false, canUnrefined: true };
  return { port: code, canProcessed: false, canUnrefined: false };
}

/** Price per ton for processed or unrefined fuel. */
export function fuelPricePerTon(processed: boolean): number {
  return processed ? PROCESSED_FUEL_PRICE : UNREFINED_FUEL_PRICE;
}

/** Evaluates tank space, fuel selection, total cost, and affordability for a fuel purchase. */
export function evaluateFuelPurchase(input: FuelPurchaseInput): FuelPurchaseQuote {
  const access = starportFuelAccess(input.port);
  const processed = access.canProcessed
    ? (access.canUnrefined ? Boolean(input.processed) : true)
    : false;
  const pricePerTon = fuelPricePerTon(processed);
  const maxFuel = Math.max(0, round2(input.maxFuel));
  const currentFuel = Math.min(maxFuel, Math.max(0, round2(input.currentFuel)));
  const spaceRemaining = Math.max(0, round2(maxFuel - currentFuel));
  const cash = Math.max(0, round2(input.cash));
  const byCash = pricePerTon > 0
    ? Math.floor((cash / pricePerTon) * 100) / 100
    : spaceRemaining;
  const maxBuyable = Math.min(spaceRemaining, byCash);
  const tons = Math.max(0, round2(input.quantity));
  const totalCost = round2(tons * pricePerTon);
  const fitsTank = tons > 0 && tons <= spaceRemaining + 1e-9;
  const canAfford = totalCost <= cash + 1e-9;
  const valid = (access.canProcessed || access.canUnrefined) && fitsTank && canAfford;
  return {
    port: access.port,
    canProcessed: access.canProcessed,
    canUnrefined: access.canUnrefined,
    processed,
    pricePerTon,
    spaceRemaining,
    maxBuyable,
    tons,
    totalCost,
    fitsTank,
    canAfford,
    valid
  };
}

/** Calendar clock source: Simple Calendar Reborn ("sc") or Foundry worldTime ("wt"). */
export type FuelClockSource = "sc" | "wt";

/** Stored world state tracking each ship's 7-day fuel consumption anchor in seconds. */
export interface FuelClockState {
  source: FuelClockSource;
  anchors: Record<string, number>;
}

/** Snapshot of one ship actor for evaluating weekly fuel consumption. */
export interface FuelClockShip {
  id: string;
  currentFuel: number;
  maxFuel: number;
  weekFuel: number;
  /** False when stowed (module hull, docked craft, or attached breakaway child). */
  active: boolean;
}

/** Outcome of advancing the weekly fuel clock against the current timestamp. */
export interface FuelClockTickResult {
  state: FuelClockState;
  stateChanged: boolean;
  updates: Array<{ id: string; nextFuel: number }>;
}

/** Parses a persisted fuel-clock JSON payload, returning null when unset or invalid. */
export function parseFuelClockState(raw: unknown): FuelClockState | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      value = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const record = value as { source?: unknown; anchors?: unknown };
  if (record.source !== "sc" && record.source !== "wt") return null;
  const anchors: Record<string, number> = {};
  if (record.anchors && typeof record.anchors === "object") {
    for (const [id, seconds] of Object.entries(record.anchors as Record<string, unknown>)) {
      const num = Number(seconds);
      if (id && Number.isFinite(num)) anchors[id] = num;
    }
  }
  return { source: record.source, anchors };
}

/**
 * Advances each ship's 7-day fuel anchor to `nowSeconds` and computes fuel deductions
 * for every full 7-day interval elapsed on active ships.
 */
export function stepFuelClock(input: {
  previous: FuelClockState | null;
  source: FuelClockSource;
  nowSeconds: number;
  secondsPerDay?: number;
  ships: readonly FuelClockShip[];
}): FuelClockTickResult {
  const { previous, source, nowSeconds, ships } = input;
  if (!Number.isFinite(nowSeconds)) {
    return {
      state: previous ?? { source, anchors: {} },
      stateChanged: false,
      updates: []
    };
  }
  const daySeconds = Number.isFinite(input.secondsPerDay) && (input.secondsPerDay as number) > 0
    ? (input.secondsPerDay as number)
    : 86400;
  const weekSeconds = 7 * daySeconds;

  // First run or calendar source switch: seed anchors at `nowSeconds` without retroactive burn.
  if (!previous || previous.source !== source) {
    const anchors: Record<string, number> = {};
    for (const ship of ships) {
      if (ship.id) anchors[ship.id] = nowSeconds;
    }
    return {
      state: { source, anchors },
      stateChanged: true,
      updates: []
    };
  }

  const anchors: Record<string, number> = {};
  const updates: Array<{ id: string; nextFuel: number }> = [];
  let stateChanged = false;

  for (const ship of ships) {
    if (!ship.id) continue;
    const prev = previous.anchors[ship.id];
    if (!Number.isFinite(prev) || !ship.active || nowSeconds < prev) {
      anchors[ship.id] = nowSeconds;
      if (prev !== nowSeconds) stateChanged = true;
      continue;
    }
    const weeks = Math.floor((nowSeconds - prev + 1e-6) / weekSeconds);
    if (weeks < 1) {
      anchors[ship.id] = prev;
      continue;
    }
    anchors[ship.id] = prev + weeks * weekSeconds;
    stateChanged = true;

    const maxFuel = Math.max(0, round2(ship.maxFuel));
    const currentFuel = Math.min(maxFuel, Math.max(0, round2(ship.currentFuel)));
    const weekFuel = Math.max(0, Number(ship.weekFuel) || 0);
    if (maxFuel > 0 && weekFuel > 0 && currentFuel > 0) {
      const nextFuel = Math.max(0, round2(currentFuel - weeks * weekFuel));
      if (nextFuel !== currentFuel) {
        updates.push({ id: ship.id, nextFuel });
      }
    }
  }

  if (!stateChanged) {
    const prevKeys = Object.keys(previous.anchors);
    if (prevKeys.length !== Object.keys(anchors).length) stateChanged = true;
  }

  return {
    state: { source, anchors },
    stateChanged,
    updates
  };
}
