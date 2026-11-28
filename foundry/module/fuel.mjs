import { BlueprintApp, MODULE_ID, SYNC_OPTION } from "./constants.mjs";
import { BANK_REFRESH_HOOK, shipCash, withdrawShipFunds } from "./bank.mjs";
import { clampFuel } from "./sync.mjs";
import {
  evaluateFuelPurchase,
  fuelPurchaseDescription,
  PROCESSED_FUEL_PRICE,
  starportFuelAccess,
  UNREFINED_FUEL_PRICE
} from "../dist/blueprint.js";

// Fuel purchase dialog template.
const FUEL_TEMPLATE = `modules/${MODULE_ID}/templates/fuel.html`;
// One open fuel modal per ship actor id.
const apps = new Map();

/** Shows a Foundry warning toast when notifications are available. */
function warn(message) {
  ui.notifications?.warn(message);
}

/** Shows a Foundry info toast when notifications are available. */
function notice(message) {
  ui.notifications?.info(message);
}

/** Active Traveller Astrogation API when worldProfile is available. */
function astrogationApi() {
  const mod = game.modules?.get("traveller-astrogation");
  if (!mod?.active || typeof mod.api?.worldProfile !== "function") return null;
  return mod.api;
}

/** Reads current fuel, fuel capacity, and remaining tank space to the hundredth of a ton. */
function tankState(actor) {
  const maxFuel = Math.max(0, Math.round((Number(actor?.system?.spacecraft?.fuel?.max) || 0) * 100) / 100);
  const currentFuel = Math.round(clampFuel(actor?.system?.spacecraft?.fuel?.value, maxFuel) * 100) / 100;
  const spaceRemaining = Math.max(0, Math.round((maxFuel - currentFuel) * 100) / 100);
  return { maxFuel, currentFuel, spaceRemaining };
}

/** Reads the ship's current system starport and display name when set. */
async function currentStarport(actor) {
  const current = actor.getFlag(MODULE_ID, "currentSystem");
  if (!current?.sector || !current?.hex) {
    return { port: "", systemName: "" };
  }
  let systemName = String(current.name ?? "").trim() || `${current.sector} ${current.hex}`;
  let port = "";
  const api = astrogationApi();
  if (api) {
    try {
      const profile = await api.worldProfile(current.sector, current.hex);
      if (profile) {
        port = String(profile.port ?? "").trim().toUpperCase();
        systemName = String(profile.name ?? "").trim() || systemName;
      }
    } catch (error) {
      console.error(`${MODULE_ID} could not read current starport`, error);
    }
  }
  return { port, systemName };
}

/** Purchases fuel, charging the ship's bank account or cash field, then adds the tons to the tank. */
export async function purchaseFuel(actor, { quantity, processed, port, systemName }) {
  const { maxFuel, currentFuel } = tankState(actor);
  const cash = shipCash(actor);
  if (cash === null) {
    warn("Ship has no financial information.");
    return false;
  }
  const quote = evaluateFuelPurchase({
    currentFuel,
    maxFuel,
    cash,
    port,
    processed,
    quantity
  });
  if (!quote.canProcessed && !quote.canUnrefined) {
    warn(`Class ${quote.port || "X"} starport has no fuel for sale.`);
    return false;
  }
  if (!quote.fitsTank) {
    warn(quote.spaceRemaining <= 0
      ? "Fuel tanks are already full."
      : `Fuel purchased cannot exceed ${quote.spaceRemaining} t.`);
    return false;
  }
  if (!quote.canAfford) {
    warn("The ship does not have enough cash.");
    return false;
  }

  const paid = await withdrawShipFunds(
    actor,
    quote.totalCost,
    fuelPurchaseDescription({
      processed: quote.processed,
      tons: quote.tons,
      pricePerTon: quote.pricePerTon,
      system: systemName
    })
  );
  if (!paid) return false;

  const latest = tankState(actor);
  const nextFuel = Math.round(clampFuel(latest.currentFuel + quote.tons, latest.maxFuel) * 100) / 100;
  await actor.update({ "system.spacecraft.fuel.value": nextFuel }, { [SYNC_OPTION]: true });
  const sheetRoot = actor.sheet?.element?.[0] ?? actor.sheet?.element;
  const fuelInput = sheetRoot?.querySelector?.('[name="system.spacecraft.fuel.value"]');
  if (fuelInput) fuelInput.value = String(nextFuel);
  actor.sheet?.render?.(false);
  notice(`Purchased ${quote.tons} t of ${quote.processed ? "processed" : "unrefined"} fuel for Cr${quote.totalCost}.`);
  return true;
}

/** Modal for purchasing processed or unrefined starport fuel. */
class FuelPurchaseApp extends BlueprintApp {
  static DEFAULT_OPTIONS = {
    classes: ["traveler-blueprint-app"],
    tag: "div",
    window: {
      title: "Purchase Fuel",
      resizable: false
    },
    position: {
      width: 380,
      height: "auto"
    }
  };

  static PARTS = {
    body: {
      template: FUEL_TEMPLATE
    }
  };

  constructor(actor, fuelState) {
    super({ id: `blueprint-fuel-${actor.id}` });
    this.actor = actor;
    this.fuelState = fuelState;
    this.submitting = false;
  }

  async _prepareContext() {
    const { maxFuel, currentFuel, spaceRemaining } = tankState(this.actor);
    const cash = shipCash(this.actor) ?? 0;
    const initial = evaluateFuelPurchase({
      currentFuel,
      maxFuel,
      cash,
      port: this.fuelState.port,
      processed: this.fuelState.processed,
      quantity: 0
    });
    const defaultTons = initial.maxBuyable > 0 ? initial.maxBuyable : spaceRemaining;
    const desired = this.fuelState.draftTons !== undefined
      ? Math.min(spaceRemaining, Math.max(0, Number(this.fuelState.draftTons) || 0))
      : defaultTons;
    const quote = evaluateFuelPurchase({
      currentFuel,
      maxFuel,
      cash,
      port: this.fuelState.port,
      processed: initial.processed,
      quantity: desired
    });
    this.fuelState.processed = quote.processed;
    return {
      systemName: this.fuelState.systemName,
      port: quote.port,
      processedPrice: PROCESSED_FUEL_PRICE,
      unrefinedPrice: UNREFINED_FUEL_PRICE,
      canProcessed: quote.canProcessed,
      processed: quote.processed,
      toggleDisabled: !quote.canProcessed,
      currentFuel,
      maxFuel,
      spaceRemaining: quote.spaceRemaining,
      cash,
      fuelTons: quote.tons,
      pricePerTon: quote.pricePerTon,
      fuelLabel: quote.processed ? "Processed" : "Unrefined",
      totalCost: quote.totalCost,
      canSubmit: quote.valid,
      hint: quote.spaceRemaining <= 0
        ? "Fuel tanks are already full."
        : !quote.canAfford
          ? "Insufficient funds for this quantity."
          : !quote.fitsTank
            ? `Enter a quantity up to ${quote.spaceRemaining} t.`
            : ""
    };
  }

  async _onRender() {
    const root = this.element?.querySelector("form") ?? this.element;
    const qtyInput = root?.querySelector(".fuel-quantity-input");
    const toggle = root?.querySelector(".fuel-processed-input");
    const rateEl = root?.querySelector(".fuel-active-rate");
    const totalEl = root?.querySelector(".fuel-total-cost");
    const hintEl = root?.querySelector(".fuel-hint");
    const submitBtn = root?.querySelector(".fuel-submit");

    const refresh = (clampMin = false) => {
      const { maxFuel, currentFuel, spaceRemaining } = tankState(this.actor);
      const cash = shipCash(this.actor) ?? 0;
      if (qtyInput) qtyInput.max = String(spaceRemaining);
      let entered = Number(qtyInput?.value);
      if (!Number.isFinite(entered) || entered < 0) {
        entered = 0;
        if (qtyInput && Number(qtyInput.value) < 0) qtyInput.value = "0";
      } else if (entered > spaceRemaining) {
        // Never allow entering a quantity above fuel capacity minus current fuel.
        entered = spaceRemaining;
        if (qtyInput) qtyInput.value = String(spaceRemaining);
      } else if (clampMin && entered > 0) {
        entered = Math.round(entered * 100) / 100;
        if (qtyInput) qtyInput.value = String(entered);
      }
      this.fuelState.draftTons = entered;
      const quote = evaluateFuelPurchase({
        currentFuel,
        maxFuel,
        cash,
        port: this.fuelState.port,
        processed: Boolean(toggle?.checked),
        quantity: entered
      });
      this.fuelState.processed = quote.processed;
      if (rateEl) {
        rateEl.textContent = `${quote.processed ? "Processed" : "Unrefined"} (Cr${quote.pricePerTon} / t)`;
      }
      if (totalEl) totalEl.textContent = String(quote.totalCost);
      if (hintEl) {
        hintEl.textContent = quote.spaceRemaining <= 0
          ? "Fuel tanks are already full."
          : !quote.fitsTank
            ? `Enter a quantity up to ${quote.spaceRemaining} t.`
            : !quote.canAfford
              ? "Insufficient funds for this quantity."
              : "";
      }
      if (submitBtn) submitBtn.disabled = !quote.valid || this.submitting;
    };

    qtyInput?.addEventListener("input", () => refresh(false));
    qtyInput?.addEventListener("change", () => refresh(true));
    toggle?.addEventListener("change", () => refresh(false));
    root?.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (this.submitting) return;
      refresh(true);
      this.submitting = true;
      if (submitBtn) submitBtn.disabled = true;
      try {
        const ok = await purchaseFuel(this.actor, {
          quantity: Number(qtyInput?.value),
          processed: Boolean(toggle?.checked),
          port: this.fuelState.port,
          systemName: this.fuelState.systemName
        });
        if (ok) void this.close();
      } finally {
        this.submitting = false;
        if (this.rendered) refresh(false);
      }
    });
  }

  async close(options) {
    apps.delete(this.actor.id);
    return super.close(options);
  }
}

Hooks.on("updateActor", (actor) => {
  const app = actor?.id ? apps.get(actor.id) : null;
  if (app && app.rendered && !app.submitting) app.render();
});

Hooks.on(BANK_REFRESH_HOOK, () => {
  for (const app of apps.values()) {
    if (app.rendered && !app.submitting) app.render();
  }
});

/** Opens the Purchase Fuel modal when tank space and starport fuel are available. */
export async function openFuelPurchase(actor) {
  const { spaceRemaining } = tankState(actor);
  if (!(spaceRemaining > 0)) {
    warn("Fuel tanks are already full.");
    return null;
  }
  if (shipCash(actor) === null) {
    warn("Ship has no financial information.");
    return null;
  }
  const { port, systemName } = await currentStarport(actor);
  const access = starportFuelAccess(port);
  if (!access.canProcessed && !access.canUnrefined) {
    const at = systemName ? ` at ${systemName}` : "";
    warn(`Class ${access.port || "X"} starport${at} has no fuel for sale.`);
    return null;
  }

  let app = apps.get(actor.id);
  const fuelState = {
    port: access.port,
    systemName,
    processed: access.canProcessed,
    draftTons: undefined
  };
  if (!app) {
    app = new FuelPurchaseApp(actor, fuelState);
    apps.set(actor.id, app);
  } else {
    app.fuelState = fuelState;
  }
  const title = systemName ? `Purchase Fuel — ${systemName}` : "Purchase Fuel";
  app.options.window.title = title;
  app.render({ force: true, window: { title } });
  return app;
}
