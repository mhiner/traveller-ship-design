import { BlueprintApp, MODULE_ID, SYNC_OPTION, YARD_TEMPLATE } from "./constants.mjs";
import { blueprintRecord, currentDesign, isManagedShip, managedShipCreateData } from "./blueprint.mjs";
import { listDesignBlueprints, saveDesignBlueprint } from "./design-pack.mjs";
import {
  addBreakawayToDesign,
  attachedCarrierId,
  blueprintFromDrop,
  hasAttachedHulls,
  listJoinableBreakaways,
  mergeJoinableCatalog,
  storedModules
} from "./breakaway-join.mjs";
import { canAttachBreakaway, shareAttachedSystems } from "./breakaway-place.mjs";
import { mountBlueprint, namedIsolatedRecord } from "../dist/blueprint.js";

/** One shipyard window. A bound actor is optional. */
let yardApp = null;

/** Open yards used to read a live draft for a bound ship. */
const yards = new Set();

/** The unsaved draft in the yard bound to this actor, or null. */
export function editingDesign(actorId) {
  if (!actorId) return null;
  for (const app of yards) {
    if (app.actor?.id !== actorId) continue;
    const draft = app.draft();
    if (!draft?.design) return null;
    return {
      design: draft.design,
      modules: storedModules(draft.design, draft.modules)
    };
  }
  return null;
}

/** Push a saved design into a yard bound to this actor. */
export function deliverDesign(actorId, design, modules) {
  let delivered = false;
  for (const app of yards) {
    if (app.actor?.id !== actorId) continue;
    app.receiveDesign(design, modules);
    delivered = true;
  }
  return delivered;
}

/** Copy a renamed actor into the bound yard so Update does not restore the old name. */
export function syncYardActorName(actor) {
  if (!actor?.id) return;
  for (const app of yards) {
    if (app.actor?.id !== actor.id) continue;
    app.syncBoundName(actor);
  }
}

/** Create a managed Mongoose spacecraft and project the design onto it. */
async function createManagedShip(design, modules = [], options = {}) {
  if (!design?.id) return null;
  if (globalThis.Actor?.canUserCreate && !globalThis.Actor.canUserCreate(globalThis.game?.user)) {
    globalThis.ui?.notifications?.warn("You do not have permission to create ship actors.");
    return null;
  }
  const created = await globalThis.Actor.create(
    managedShipCreateData(design, modules, options),
    { [SYNC_OPTION]: true }
  );
  const actor = Array.isArray(created) ? created[0] : created;
  if (!actor) return null;
  const catalog = [design, ...(modules ?? []).filter((row) => row?.id !== design.id)];
  const { projectInstalled } = await import("./sheet.mjs");
  await projectInstalled(actor, design, catalog, "", {
    fromDesign: true,
    pushDesigns: true,
    failure: "could not create the ship"
  });
  return actor;
}

/** Reproject a managed ship from a design. Refuses ships the Shipyard did not create. */
async function updateManagedShip(actor, design, modules = []) {
  if (!isManagedShip(actor)) {
    globalThis.ui?.notifications?.warn("This ship was not created with the Shipyard.");
    return false;
  }
  if (!design?.id) return false;
  const catalog = [design, ...(modules ?? []).filter((row) => row?.id !== design.id)];
  const { projectInstalled } = await import("./sheet.mjs");
  const projection = await projectInstalled(
    actor,
    design,
    catalog,
    "",
    {
      fromDesign: true,
      pushDesigns: true,
      failure: "could not update the ship"
    }
  );
  return Boolean(projection);
}

/** Open the independent Blueprint app. When `actor` is set, load that managed ship. */
export function openBlueprintYard(actor = null) {
  if (!yardApp) yardApp = new BlueprintYardApp();
  if (actor) void yardApp.bindActor(actor);
  else if (!yardApp.rendered) yardApp.actor = null;
  yardApp.render({ force: true, window: { title: yardTitle(yardApp.actor) } });
  return yardApp;
}

/** Window title for the bound ship, or the unbound shipyard. */
function yardTitle(actor) {
  const name = String(actor?.name ?? "").trim();
  return name ? `Shipyard — ${name}` : "Shipyard";
}

/** Independent shipyard. The editor does not live on a ship actor sheet. */
class BlueprintYardApp extends BlueprintApp {
  static DEFAULT_OPTIONS = {
    id: "traveller-blueprint-yard",
    classes: ["traveler-blueprint-app", "blueprint-yard-app"],
    tag: "div",
    window: {
      title: "Shipyard",
      resizable: true,
      icon: "fas fa-drafting-compass"
    },
    position: {
      width: 980,
      height: 760
    }
  };

  static PARTS = {
    body: {
      template: YARD_TEMPLATE
    }
  };

  constructor() {
    super();
    this.actor = null;
    this.view = null;
    this.editor = null;
    this.generation = 0;
    this.pending = null;
  }

  async _prepareContext() {
    const name = String(this.actor?.name ?? "").trim();
    return {
      bound: Boolean(this.actor?.id),
      boundLabel: name ? `Bound to ${name}` : "No ship bound"
    };
  }

  async _onRender() {
    yards.add(this);
    this.#bindToolbar();
    const mount = this.element?.querySelector?.(".blueprint-mount");
    if (!mount) return;
    if (this.view && this.editor) {
      if (mount !== this.editor) mount.replaceWith(this.editor);
      return;
    }
    await this.#mount(mount);
  }

  /** Create, load, and update buttons. A render replaces the toolbar markup. */
  #bindToolbar() {
    const root = this.element;
    if (!root) return;
    root.querySelector("[data-action='importDesign']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        this.#pickImport();
      });
    root.querySelector("[data-action='exportDesign']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        this.#exportDesign();
      });
    root.querySelector(".blueprint-yard-import")
      ?.addEventListener("change", (event) => {
        void this.#importDesign(event.currentTarget);
      });
    root.querySelector("[data-action='saveBlueprint']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        void this.#saveBlueprint();
      });
    root.querySelector("[data-action='copyBlueprint']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        void this.#copyBlueprint();
      });
    root.querySelector("[data-action='createShip']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        void this.#createShip();
      });
    root.querySelector("[data-action='loadBlueprint']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        void this.#loadBlueprint();
      });
    root.querySelector("[data-action='loadShip']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        void this.#loadShip();
      });
    root.querySelector("[data-action='updateShip']")
      ?.addEventListener("click", (event) => {
        event.preventDefault();
        void this.#updateShip();
      });
    this.#bindDrop(root);
  }

  /** Join a dropped blueprint or ship onto the open design. */
  #bindDrop(root) {
    if (!root || root.dataset.breakawayDrop === "true") return;
    root.dataset.breakawayDrop = "true";
    root.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    root.addEventListener("drop", (event) => {
      event.preventDefault();
      void this.#onDrop(event);
    });
  }

  /** Mount the Preact editor. A mount that finishes after close is destroyed. */
  async #mount(placeholder) {
    this.#clear();
    const generation = this.generation;
    try {
      const view = await mountBlueprint(placeholder, {
        load: () => this.#load(),
        sync: (design, modules) => {
          this.pending = { design, modules };
        }
      }, { repeatBreakaways: !this.actor });
      if (generation !== this.generation) {
        view.destroy();
        return;
      }
      this.view = view;
      this.editor = placeholder;
      this.#adoptActorName(this.actor);
    } catch (error) {
      console.error(`${MODULE_ID} failed to open the shipyard`, error);
    }
  }

  /** Design record for the bound ship, or a blank editor host record. */
  async #load() {
    if (this.actor) {
      const record = blueprintRecord(this.actor);
      const current = record.designs.find((row) => row.id === record.currentId) ?? record.designs[0];
      if (!current) return { ...record, actorName: this.actor.name ?? "" };
      return this.#recordWithJoinable(current, record.modules, this.actor.name ?? "");
    }
    return {
      currentId: "",
      designs: [],
      modules: await listJoinableBreakaways({ currentId: "" }),
      actorName: ""
    };
  }

  async #recordWithJoinable(design, modules, actorName) {
    const joinable = await listJoinableBreakaways({
      bound: this.actor,
      currentId: design.id,
      listed: design.breakawayHulls ?? []
    });
    const library = mergeJoinableCatalog(design, modules, joinable);
    return {
      currentId: design.id,
      designs: [design],
      modules: library,
      actorName
    };
  }

  async #mergeJoinable() {
    const draft = this.draft();
    if (!draft?.design || !this.view) return;
    const joinable = await listJoinableBreakaways({
      bound: this.actor,
      currentId: draft.design.id,
      listed: draft.design.breakawayHulls ?? []
    });
    const modules = mergeJoinableCatalog(draft.design, draft.modules, joinable);
    this.pending = { design: draft.design, modules };
    this.view.replace(draft.design, modules);
    this.view.setRepeatBreakaways?.(!this.actor);
  }

  /** The open draft, including edits that have not been written to an actor. */
  draft() {
    return this.view?.draft() ?? this.pending ?? null;
  }

  /** Replace the open draft with a design the host already holds. */
  receiveDesign(design, modules) {
    this.pending = { design, modules: modules ?? [] };
    this.view?.replace(design, modules ?? []);
    void this.#mergeJoinable();
  }

  /** Refresh the bound label and copy the actor name onto the open draft. */
  syncBoundName(actor) {
    this.actor = actor ?? this.actor;
    this.#paintBound(this.actor);
    this.#adoptActorName(this.actor);
  }

  /** Bind a managed ship and reload the editor from its flags. */
  async bindActor(actor) {
    if (actor && !isManagedShip(actor)) {
      ui.notifications?.warn("This ship was not created with the Shipyard.");
      return;
    }
    this.actor = actor ?? null;
    this.#clear();
    if (this.rendered) {
      await this.render({ force: true, window: { title: yardTitle(this.actor) } });
    }
  }

  async close(options) {
    yards.delete(this);
    this.#clear();
    if (yardApp === this) yardApp = null;
    return super.close(options);
  }

  /** Drop the editor. A later mount bumps generation so an in-flight load is ignored. */
  #clear() {
    this.generation += 1;
    this.editor = null;
    this.view?.destroy();
    this.view = null;
  }

  #pickImport() {
    this.element?.querySelector?.(".blueprint-yard-import")?.click();
  }

  #exportDesign() {
    const name = this.view?.exportDesign?.();
    if (name) ui.notifications?.info(`Exported ${name}.`);
  }

  async #importDesign(input) {
    const file = input?.files?.[0];
    input.value = "";
    if (!file) return;
    if (!this.view?.importDesign) {
      ui.notifications?.warn("Open a design before importing.");
      return;
    }
    const result = await this.view.importDesign(file);
    if (!result) return;
    if ("error" in result) {
      ui.notifications?.warn(result.error);
      return;
    }
    void this.#mergeJoinable();
    ui.notifications?.info(`Imported ${result.name}.`);
  }

  async #createShip() {
    const draft = this.draft();
    const design = draft?.design;
    if (!design?.id) {
      ui.notifications?.warn("Open a design before creating a ship.");
      return;
    }
    const name = await askName({
      title: "Create ship",
      message: "Name for the new ship.",
      okLabel: "Create",
      current: design.name,
      emptyWarning: "Enter a name for the new ship."
    });
    if (!name) return;
    const isolated = namedIsolatedRecord(design, storedModules(design, draft.modules), name);
    if (!isolated) return;
    const actor = await createManagedShip(isolated.design, isolated.modules, { name });
    if (!actor) return;
    this.actor = actor;
    this.receiveDesign(isolated.design, isolated.modules);
    this.#paintBound(actor);
    ui.notifications?.info(`Created ${actor.name}.`);
    actor.sheet?.render(true);
  }

  async #saveBlueprint() {
    const draft = this.draft();
    const design = draft?.design;
    if (!design?.id) {
      ui.notifications?.warn("Open a design before saving a blueprint.");
      return;
    }
    const saved = await saveDesignBlueprint(design, storedModules(design, draft.modules));
    if (saved) ui.notifications?.info(`Saved ${saved.name} to Ship Designs.`);
    void this.#mergeJoinable();
  }

  async #copyBlueprint() {
    const draft = this.draft();
    const design = draft?.design;
    if (!design?.id) {
      ui.notifications?.warn("Open a design before copying a blueprint.");
      return;
    }
    const currentName = String(design.name ?? "").trim();
    const name = await askName({
      title: "Copy Blueprint",
      message: "Name for the copied blueprint.",
      okLabel: "Copy",
      current: currentName ? `${currentName} Copy` : "",
      emptyWarning: "Enter a name for the copied blueprint."
    });
    if (!name) return;
    const isolated = namedIsolatedRecord(design, storedModules(design, draft.modules), name);
    if (!isolated) return;
    const saved = await saveDesignBlueprint(isolated.design, isolated.modules, { replace: false });
    if (!saved) return;
    this.actor = null;
    this.receiveDesign(isolated.design, isolated.modules);
    this.#paintBound(null);
    ui.notifications?.info(`Copied ${saved.name} to Ship Designs.`);
  }

  async #loadBlueprint() {
    const chosen = await pickDesignBlueprint();
    if (!chosen) return;
    this.receiveDesign(chosen.design, chosen.modules ?? []);
  }

  async #updateShip() {
    if (!isManagedShip(this.actor)) {
      ui.notifications?.warn("Load a Shipyard ship before updating.");
      return;
    }
    const draft = this.draft();
    const design = draft?.design;
    if (!design?.id) {
      ui.notifications?.warn("Open a design before updating the ship.");
      return;
    }
    const ok = await updateManagedShip(this.actor, design, storedModules(design, draft.modules));
    if (ok) ui.notifications?.info(`Updated ${this.actor.name}.`);
  }

  async #loadShip() {
    const chosen = await pickManagedShip(this.actor?.id);
    if (!chosen) return;
    await this.bindActor(chosen);
  }

  /** Copy the actor name onto the open draft when they differ. */
  #adoptActorName(actor) {
    const name = String(actor?.name ?? "").trim();
    if (!name) return;
    const draft = this.draft();
    if (!draft?.design || String(draft.design.name ?? "").trim() === name) return;
    this.receiveDesign({ ...draft.design, name }, draft.modules ?? []);
  }

  /** Update the bound-ship label without remounting the editor. */
  #paintBound(actor) {
    const name = String(actor?.name ?? "").trim();
    const label = this.element?.querySelector?.(".blueprint-yard-bound");
    if (label) label.textContent = name ? `Bound to ${name}` : "No ship bound";
    const update = this.element?.querySelector?.("[data-action='updateShip']");
    if (update) update.disabled = !actor?.id;
    const title = this.element?.querySelector?.(".window-title");
    if (title) title.textContent = yardTitle(actor);
    this.view?.setRepeatBreakaways?.(!actor);
  }

  async #onDrop(event) {
    const data = dropData(event);
    if (!data?.uuid) return;
    const doc = await fromUuid(data.uuid);
    if (this.actor) {
      if (data.type !== "Actor" && doc?.documentName !== "Actor") {
        ui.notifications?.warn("Join a breakaway ship by dropping that ship.");
        return;
      }
      await this.#joinDroppedShip(doc);
      return;
    }
    const record = blueprintFromDrop(doc);
    if (!record?.design) {
      ui.notifications?.warn("Join a breakaway blueprint by dropping it from Ship Designs.");
      return;
    }
    this.#joinDroppedBlueprint(record);
  }

  #joinDroppedBlueprint(record) {
    const draft = this.draft();
    const joined = addBreakawayToDesign(
      draft?.design,
      draft?.modules ?? [],
      record.design,
      { extras: record.modules ?? [] }
    );
    if (joined.error) {
      ui.notifications?.warn(joined.error);
      return;
    }
    this.receiveDesign(joined.design, joined.modules);
    ui.notifications?.info(`Joined ${record.design.name || "blueprint"}.`);
  }

  async #joinDroppedShip(actor) {
    if (!isManagedShip(actor)) {
      ui.notifications?.warn("Join a Shipyard ship.");
      return;
    }
    if (actor.id === this.actor?.id) {
      ui.notifications?.warn("A hull cannot join itself.");
      return;
    }
    const child = currentDesign(actor);
    if (hasAttachedHulls(actor)) {
      ui.notifications?.warn("That hull already has hulls attached.");
      return;
    }
    const carrier = attachedCarrierId(actor, [...(game.actors?.contents ?? game.actors ?? [])]);
    if (carrier && carrier !== this.actor.id) {
      ui.notifications?.warn("That hull is already attached to another ship.");
      return;
    }
    if (!canAttachBreakaway(this.actor, actor)) {
      ui.notifications?.warn("That breakaway hull is in a different system.");
      return;
    }
    if (this.actor.system?.breakawayBay?.[actor.id]) {
      ui.notifications?.warn("That hull is already joined to this ship.");
      return;
    }
    const draft = this.draft();
    const named = child ? { ...child, name: String(actor.name ?? "").trim() || child.name } : child;
    const joined = addBreakawayToDesign(draft?.design, draft?.modules ?? [], named, {
      unique: true,
      extras: blueprintRecord(actor).modules ?? []
    });
    if (joined.error) {
      ui.notifications?.warn(joined.error);
      return;
    }
    this.receiveDesign(joined.design, joined.modules);
    const index = (joined.design.breakawayHulls ?? []).length - 1;
    await actor.update({
      [`flags.${MODULE_ID}.breakawayParent`]: this.actor.id,
      [`flags.${MODULE_ID}.breakawayDesign`]: named.id,
      [`flags.${MODULE_ID}.breakawayIndex`]: Math.max(0, index)
    }, { render: false, [SYNC_OPTION]: true });
    await this.actor.update({
      [`system.breakawayBay.${actor.id}`]: { quantity: 1, attached: true }
    }, { render: false, [SYNC_OPTION]: true });
    await shareAttachedSystems(this.actor);
    ui.notifications?.info(`Joined ${actor.name}.`);
  }
}

/** Foundry drag payload from a drop event. */
function dropData(event) {
  const editor = globalThis.foundry?.applications?.ux?.TextEditor?.implementation ??
    globalThis.TextEditor;
  if (typeof editor?.getDragEventData === "function") return editor.getDragEventData(event);
  try {
    return JSON.parse(event.dataTransfer?.getData("text/plain") || "null");
  } catch {
    return null;
  }
}

/** Prompt for a name. Dismissing the dialog returns null. */
function askName({ title, message, okLabel, current, emptyWarning }) {
  const initial = String(current ?? "").trim();
  const DialogV2 = foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.prompt !== "function") return Promise.resolve(initial || null);
  return DialogV2.prompt({
    window: { title },
    content: `<p>${escapeHtml(message)}</p><input type="text" name="name" value="${escapeHtml(initial)}" autofocus>`,
    ok: {
      label: okLabel,
      callback: (_event, button) => String(button.form.elements.name?.value ?? "").trim()
    },
    rejectClose: false
  }).then((name) => {
    const next = String(name ?? "").trim();
    if (next) return next;
    ui.notifications?.warn(emptyWarning);
    return null;
  }).catch(() => null);
}

/** Prompt for a saved blueprint. Dismissing the dialog loads nobody. */
async function pickDesignBlueprint() {
  const listed = await listDesignBlueprints();
  if (listed.length === 0) {
    ui.notifications?.warn("There are no saved blueprints to load.");
    return null;
  }
  const DialogV2 = foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.prompt !== "function") return listed[0].record;
  const options = listed.map((row, index) =>
    `<option value="${index}">${escapeHtml(row.name)}</option>`
  ).join("");
  const index = await DialogV2.prompt({
    window: { title: "Load Blueprint" },
    content: `<p>Choose a design from Ship Designs.</p><select name="blueprintId">${options}</select>`,
    ok: {
      label: "Load",
      callback: (_event, button) => button.form.elements.blueprintId?.value
    },
    rejectClose: false
  }).catch(() => null);
  if (index == null || index === "") return null;
  return listed[Number(index)]?.record ?? null;
}

/** Prompt for a managed ship to load. Dismissing the dialog loads nobody. */
function pickManagedShip(currentId) {
  const ships = [...(game.actors?.contents ?? game.actors ?? [])].filter(isManagedShip);
  if (ships.length === 0) {
    ui.notifications?.warn("There are no Shipyard ships to load.");
    return Promise.resolve(null);
  }
  const DialogV2 = foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.prompt !== "function") {
    return Promise.resolve(ships[0]);
  }
  const options = ships.map((actor) => {
    const selected = actor.id === currentId ? " selected" : "";
    return `<option value="${escapeHtml(actor.id)}"${selected}>${escapeHtml(actor.name)}</option>`;
  }).join("");
  return DialogV2.prompt({
    window: { title: "Load Shipyard ship" },
    content: `<p>Choose a ship created with the Shipyard.</p><select name="shipId">${options}</select>`,
    ok: {
      label: "Load",
      callback: (_event, button) => button.form.elements.shipId?.value
    }
  }).then((id) => (id ? game.actors.get(id) : null));
}

/** Escape a value for interpolation into a dialog option. */
function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
