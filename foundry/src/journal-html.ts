/**
 * Journal page HTML from a High Guard HTML export.
 * Foundry strips <style> tags, so the body is wrapped for module CSS instead.
 */
export function journalHtmlFromExport(fullHtml: string): string {
  const source = String(fullHtml ?? "");
  const body = source.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1]?.trim();
  const content = body || source.replace(/<style>[\s\S]*?<\/style>/gi, "").trim();
  return `<div class="traveller-blueprint-stat">${content}</div>`;
}
