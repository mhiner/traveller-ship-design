import { assertEquals } from "@std/assert";
import { blankDesign } from "../../src/design.ts";
import { journalHtmlFromExport } from "./journal-html.ts";
import { boundDesignName, namedIsolatedRecord } from "./names.ts";

Deno.test("boundDesignName prefers the actor name when the ship is bound", () => {
  assertEquals(boundDesignName("Beowulf", "Far Trader"), "Far Trader");
  assertEquals(boundDesignName("Beowulf", "Beowulf"), "Beowulf");
  assertEquals(boundDesignName("Beowulf", ""), "Beowulf");
  assertEquals(boundDesignName("  ", "Far Trader"), "Far Trader");
  assertEquals(boundDesignName("  ", "  "), "");
});

Deno.test("namedIsolatedRecord copies the chosen name onto a new design id", () => {
  const design = blankDesign("ship-1");
  design.name = "Beowulf";
  const next = namedIsolatedRecord(design, [], "Far Trader");
  assertEquals(next?.design.name, "Far Trader");
  assertEquals(next?.design.id === design.id, false);
  assertEquals(design.name, "Beowulf");
  assertEquals(namedIsolatedRecord(design, [], "  "), null);
});

Deno.test("journalHtmlFromExport wraps the body for Foundry journal CSS", () => {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <title>Beowulf</title>
  <style>article { color: black; }</style>
</head>
<body>
  <article>Beowulf</article>
</body>
</html>
`;
  assertEquals(
    journalHtmlFromExport(html),
    `<div class="traveller-blueprint-stat"><article>Beowulf</article></div>`
  );
});
