/**
 * Foundry strips <style> from journal HTML. Mark blueprint pages so actor.css can
 * restore the High Guard layout inside the journal window.
 */
export function registerBlueprintJournalHooks() {
  for (const name of [
    "renderJournalEntryPageProseMirrorSheet",
    "renderJournalEntryPageHTMLSheet",
    "renderJournalEntrySheet"
  ]) {
    Hooks.on(name, decorateBlueprintJournal);
  }
}

function decorateBlueprintJournal(_app, element) {
  const root = element instanceof HTMLElement ? element : element?.[0];
  if (!root?.querySelectorAll) return;
  for (const content of root.querySelectorAll(".journal-page-content")) {
    if (content.querySelector("article .layout, article header .tl")) {
      content.classList.add("traveller-blueprint-stat");
    }
  }
}
