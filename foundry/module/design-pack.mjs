import {
  deleteFieldPatch,
  DESIGN_PACK_LABEL,
  MODULE_ID,
  MODULES_JOURNAL_NAME,
  SHIPS_JOURNAL_NAME
} from "./constants.mjs";

/** Players can read saved blueprints. The GM owns the pack. */
const READERS = {
  GAMEMASTER: "OWNER",
  ASSISTANT: "OWNER",
  TRUSTED: "OBSERVER",
  PLAYER: "OBSERVER"
};

/** HTML format for a journal text page. */
const HTML_FORMAT = globalThis.CONST?.JOURNAL_ENTRY_PAGE_FORMATS?.HTML ?? 1;

/** The world journal pack named Ship Designs, created when it is missing. */
export async function ensureDesignPack() {
  const existing = findDesignPack();
  if (existing) return existing;
  if (!game.user?.isGM) return null;
  const Collection = globalThis.CompendiumCollection ??
    globalThis.foundry?.documents?.collections?.CompendiumCollection;
  if (typeof Collection?.createCompendium !== "function") return null;
  const created = await Collection.createCompendium({
    label: DESIGN_PACK_LABEL,
    type: "JournalEntry"
  });
  const pack = created ?? findDesignPack();
  if (!pack) return null;
  try {
    await pack.configure({ ownership: READERS });
  } catch {
    // The pack still works for the GM when ownership cannot be set.
  }
  return pack;
}

/** Ships for hulls. A module goes in "{n} ton modules", created only when that size is saved. */
export function journalNameForDesign(design) {
  if (design?.hullType === "module") return modulesJournalName(design.hullTons);
  return SHIPS_JOURNAL_NAME;
}

/** Journal title for modules of this displacement. */
export function modulesJournalName(tons) {
  const n = Number.isFinite(Number(tons)) ? Math.max(0, Math.round(Number(tons))) : 0;
  return `${n} ton modules`;
}

/** Design ids already stored as Ship Designs pages. */
export async function listedBlueprintIds() {
  const pack = findDesignPack();
  if (!pack) return new Set();
  const ids = new Set();
  for (const page of await blueprintPages(pack)) {
    const id = designIdOf(page);
    if (id) ids.add(id);
  }
  for (const journal of await leftoverJournals(pack)) {
    const id = designIdOf(journal);
    if (id) ids.add(id);
  }
  return ids;
}

/** Blueprint pages in Ship Designs, plus leftover per-ship journals until they are migrated. */
export async function listDesignBlueprints() {
  const pack = findDesignPack();
  if (!pack) return [];
  await migrateLegacyJournals(pack);
  const listed = [];
  const seen = new Set();
  for (const page of await blueprintPages(pack)) {
    const record = blueprintFromJournal(page);
    if (!record?.design?.id || seen.has(record.design.id)) continue;
    seen.add(record.design.id);
    listed.push({
      id: page.id,
      name: page.name,
      pack,
      document: page,
      record
    });
  }
  for (const journal of await leftoverJournals(pack)) {
    const record = blueprintFromJournal(journal);
    if (!record?.design?.id || seen.has(record.design.id)) continue;
    seen.add(record.design.id);
    listed.push({
      id: journal.id,
      name: journal.name,
      pack,
      document: journal,
      record
    });
  }
  listed.sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  return listed;
}

/** Store the open design as a page in Ships or a tonnage module journal. Same id or name replaces the previous copy unless `replace` is false. */
export async function saveDesignBlueprint(design, modules = [], options = {}) {
  if (!design?.id) return null;
  const name = String(design.name ?? "").trim();
  if (!name) {
    ui.notifications?.warn("Name the design before saving a blueprint.");
    return null;
  }
  const pack = await ensureDesignPack();
  if (!pack) {
    ui.notifications?.warn("Only a GM can create the Ship Designs compendium.");
    return null;
  }
  await migrateLegacyJournals(pack);
  const { exportStatBlocks, journalHtmlFromExport, shipStatsHtml } = await import("../dist/blueprint.js");
  const catalog = [design, ...(modules ?? []).filter((row) => row?.id && row.id !== design.id)];
  if (options.children !== false) {
    const { saveMissingChildBlueprints } = await import("./breakaway-join.mjs");
    await saveMissingChildBlueprints(design, catalog.slice(1));
  }
  const html = journalHtmlFromExport(shipStatsHtml(name, exportStatBlocks(design, catalog)));
  const flags = {
    design: structuredClone(design),
    modules: catalog.slice(1).map((row) => structuredClone(row))
  };
  try {
    const journal = await ensureNamedJournal(pack, journalNameForDesign(design));
    if (!journal) {
      ui.notifications?.warn("Could not open the blueprint journal.");
      return null;
    }
    const existing = options.replace === false
      ? null
      : await findBlueprintPage(pack, design.id, name, design);
    if (existing) return writeBlueprintPage(journal, existing, name, html, flags);
    const created = await journal.createEmbeddedDocuments("JournalEntryPage", [{
      name,
      type: "text",
      title: { show: false },
      text: { format: HTML_FORMAT, content: html },
      flags: { [MODULE_ID]: flags }
    }]);
    return Array.isArray(created) ? created[0] : created;
  } catch (error) {
    ui.notifications?.error(`Could not save the blueprint: ${error?.message ?? error}`);
    return null;
  }
}

/** Design record stored on a blueprint page or leftover journal, or null when it is not a blueprint. */
export function blueprintFromJournal(doc) {
  const flags = doc?.flags?.[MODULE_ID] ?? {};
  if (flags.design?.id) {
    return {
      design: structuredClone(flags.design),
      modules: extrasOf(flags.modules, flags.design.id)
    };
  }
  const designs = Array.isArray(flags.designs) ? flags.designs : [];
  const current = designs.find((row) => row?.id === flags.currentId) ?? designs[0];
  if (!current?.id) return null;
  return {
    design: structuredClone(current),
    modules: extrasOf(flags.modules, current.id)
  };
}

/** The Ship Designs pack already in this world. */
function findDesignPack() {
  const wanted = DESIGN_PACK_LABEL.trim().toLowerCase();
  const packs = [...(game.packs?.contents ?? game.packs ?? [])];
  return packs.find((pack) => {
    const label = String(pack.metadata?.label ?? pack.title ?? "").trim().toLowerCase();
    if (label !== wanted) return false;
    const type = pack.documentName ?? pack.metadata?.type;
    return !type || type === "JournalEntry";
  }) ?? null;
}

async function ensureNamedJournal(pack, name) {
  const existing = await findNamedJournal(pack, name);
  if (existing) return adoptContainerJournal(existing, name);
  if (!game.user?.isGM) return null;
  const Journal = globalThis.JournalEntry ?? globalThis.foundry?.documents?.JournalEntry;
  const created = await Journal.create({ name, pages: [] }, { pack: pack.collection });
  return Array.isArray(created) ? created[0] : created;
}

/** A leftover journal that reused the container name keeps its design as a page. */
async function adoptContainerJournal(journal, name) {
  const record = blueprintFromJournal(journal);
  if (!record?.design) return journal;
  const pageName = String(record.design.name ?? "").trim() || record.design.id;
  const html = pagesOf(journal)[0]?.text?.content ?? "";
  const flags = {
    design: record.design,
    modules: record.modules
  };
  const first = pagesOf(journal)[0];
  if (first?.update) {
    await first.update({
      name: pageName,
      "title.show": false,
      "text.format": HTML_FORMAT,
      "text.content": html,
      [`flags.${MODULE_ID}.design`]: flags.design,
      [`flags.${MODULE_ID}.modules`]: flags.modules
    });
  } else {
    await journal.createEmbeddedDocuments("JournalEntryPage", [{
      name: pageName,
      type: "text",
      title: { show: false },
      text: { format: HTML_FORMAT, content: html },
      flags: { [MODULE_ID]: flags }
    }]);
  }
  try {
    await journal.update({
      name,
      ...deleteFieldPatch("flags", MODULE_ID)
    });
  } catch {
    await journal.update({ name });
  }
  return journal;
}

async function findNamedJournal(pack, name) {
  const wanted = name.trim().toLowerCase();
  const entries = await indexEntries(pack);
  const match = entries.find((entry) =>
    String(entry.name ?? "").trim().toLowerCase() === wanted
  );
  if (!match?._id) return null;
  return pack.getDocument(match._id);
}

async function blueprintPages(pack) {
  const journals = [];
  for (const entry of await indexEntries(pack)) {
    if (!isContainerName(entry.name)) continue;
    try {
      journals.push(await pack.getDocument(entry._id));
    } catch {
      // A broken journal is skipped.
    }
  }
  return journals.flatMap(pagesOf);
}

async function leftoverJournals(pack) {
  const entries = await indexEntries(pack);
  const leftover = [];
  for (const entry of entries) {
    if (isContainerName(entry.name)) continue;
    try {
      leftover.push(await pack.getDocument(entry._id));
    } catch {
      // A broken journal is skipped.
    }
  }
  return leftover;
}

/** Move leftover journals onto Ships or "{n} ton modules" pages, then split the old Modules journal. */
async function migrateLegacyJournals(pack) {
  if (!pack || !game.user?.isGM) return;
  const existingIds = new Set();
  for (const page of await blueprintPages(pack)) {
    const id = designIdOf(page);
    if (id) existingIds.add(id);
  }
  for (const journal of await leftoverJournals(pack)) {
    const record = blueprintFromJournal(journal);
    if (!record?.design?.id) continue;
    if (!existingIds.has(record.design.id)) {
      const target = await ensureNamedJournal(pack, journalNameForDesign(record.design));
      if (!target) continue;
      const html = pagesOf(journal)[0]?.text?.content ?? "";
      const name = String(journal.name ?? record.design.name ?? "").trim() || record.design.id;
      await target.createEmbeddedDocuments("JournalEntryPage", [{
        name,
        type: "text",
        title: { show: false },
        text: { format: HTML_FORMAT, content: html },
        flags: {
          [MODULE_ID]: {
            design: record.design,
            modules: record.modules
          }
        }
      }]);
      existingIds.add(record.design.id);
    }
    try {
      await journal.delete();
    } catch {
      // The page is stored even when the leftover journal cannot be removed.
    }
  }
  const catchAll = await findNamedJournal(pack, MODULES_JOURNAL_NAME);
  if (catchAll) await splitCatchAllModules(pack, catchAll);
}

/** Move pages from the old Modules journal into "{n} ton modules", then drop the empty catch-all. */
async function splitCatchAllModules(pack, journal) {
  for (const page of [...pagesOf(journal)]) {
    const record = blueprintFromJournal(page);
    if (!record?.design) continue;
    const targetName = journalNameForDesign(record.design);
    if (targetName.trim().toLowerCase() === String(journal.name ?? "").trim().toLowerCase()) {
      continue;
    }
    const target = await ensureNamedJournal(pack, targetName);
    if (!target || target.id === journal.id) continue;
    await writeBlueprintPage(target, page, page.name, page.text?.content ?? "", {
      design: record.design,
      modules: record.modules
    });
  }
  if (pagesOf(journal).length) return;
  try {
    await journal.delete();
  } catch {
    // The catch-all can stay if Foundry will not delete it.
  }
}

async function findBlueprintPage(pack, designId, name, design) {
  const pages = await blueprintPages(pack);
  const byId = pages.find((page) => designIdOf(page) === designId);
  if (byId) return byId;
  const journal = await findNamedJournal(pack, journalNameForDesign(design));
  return pagesOf(journal).find((page) => page.name === name) ?? null;
}

async function writeBlueprintPage(journal, page, name, html, flags) {
  const parentId = page.parent?.id ?? page.parentId;
  if (parentId && parentId !== journal.id) {
    await page.delete();
    const created = await journal.createEmbeddedDocuments("JournalEntryPage", [{
      name,
      type: "text",
      title: { show: false },
      text: { format: HTML_FORMAT, content: html },
      flags: { [MODULE_ID]: flags }
    }]);
    return Array.isArray(created) ? created[0] : created;
  }
  await page.update({
    name,
    "title.show": false,
    "text.format": HTML_FORMAT,
    "text.content": html,
    [`flags.${MODULE_ID}.design`]: flags.design,
    [`flags.${MODULE_ID}.modules`]: flags.modules
  });
  return page;
}

function pagesOf(journal) {
  if (!journal) return [];
  return [...(journal.pages?.contents ?? journal.pages ?? [])];
}

function designIdOf(doc) {
  const flags = doc?.flags?.[MODULE_ID] ?? {};
  return flags.design?.id ?? flags.currentId ?? null;
}

function extrasOf(modules, currentId) {
  return (Array.isArray(modules) ? modules : [])
    .filter((row) => row?.id && row.id !== currentId)
    .map((row) => structuredClone(row));
}

function isContainerName(name) {
  const wanted = String(name ?? "").trim().toLowerCase();
  if (wanted === SHIPS_JOURNAL_NAME.toLowerCase()) return true;
  if (wanted === MODULES_JOURNAL_NAME.toLowerCase()) return true;
  return /^\d+ ton modules$/.test(wanted);
}

async function indexEntries(pack) {
  try {
    const index = await pack.getIndex({
      fields: [`flags.${MODULE_ID}.currentId`, `flags.${MODULE_ID}.design.id`]
    });
    return [...(index?.contents ?? index ?? [])];
  } catch {
    const index = await pack.getIndex();
    return [...(index?.contents ?? index ?? [])];
  }
}
