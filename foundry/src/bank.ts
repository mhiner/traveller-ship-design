/** Ledger description formatters for Koko's Traveller Bank ship transactions. */

/** Maximum ledger description length accepted by kokos-traveller-bank. */
const MAX_DESCRIPTION_LENGTH = 200;

/** Trims and bounds a ledger description to Koko's Traveller Bank's 200-character limit. */
export function clampBankDescription(text: string): string {
  const clean = String(text ?? "").trim();
  if (!clean) return "Ship transaction";
  if (clean.length <= MAX_DESCRIPTION_LENGTH) return clean;
  return `${clean.slice(0, MAX_DESCRIPTION_LENGTH - 1).trimEnd()}…`;
}

/** Formats a speculative trade purchase or sale ledger line with good, price, and system. */
export function tradeGoodDescription(spec: {
  action: "buy" | "sell";
  name: string;
  tons: number;
  pricePerTon: number;
  system: string;
}): string {
  const verb = spec.action === "buy" ? "Bought" : "Sold";
  const good = String(spec.name ?? "").trim() || "Cargo";
  const place = String(spec.system ?? "").trim() || "Unknown system";
  return clampBankDescription(`${verb} ${spec.tons}t ${good} @ Cr${spec.pricePerTon}/t at ${place}`);
}

/** Formats a freight delivery income ledger line with total tons, source system(s), and destination system. */
export function freightIncomeDescription(spec: {
  tons: number;
  origins: readonly string[];
  destination: string;
}): string {
  const seen = new Set<string>();
  for (const origin of spec.origins) {
    const trimmed = String(origin ?? "").trim();
    if (trimmed) seen.add(trimmed);
  }
  const source = [...seen].join(", ") || "Unknown system";
  const dest = String(spec.destination ?? "").trim() || "Unknown system";
  return clampBankDescription(`Freight: ${spec.tons}t from ${source} to ${dest}`);
}

/** Formats a passenger fare income ledger line with passenger count, source system, and destination system. */
export function passengerIncomeDescription(spec: {
  count: number;
  passageLabel?: string;
  origin: string;
  destination: string;
}): string {
  const label = String(spec.passageLabel ?? "").trim();
  const suffix = label ? ` (${label})` : "";
  const source = String(spec.origin ?? "").trim() || "Unknown system";
  const dest = String(spec.destination ?? "").trim() || "Unknown system";
  return clampBankDescription(`Passengers: ${spec.count}${suffix} from ${source} to ${dest}`);
}

/** Formats a fuel purchase ledger line listing fuel type and tons purchased. */
export function fuelPurchaseDescription(spec: {
  processed: boolean;
  tons: number;
  pricePerTon: number;
  system?: string;
}): string {
  const kind = spec.processed ? "processed" : "unrefined";
  const place = String(spec.system ?? "").trim();
  const suffix = place ? ` at ${place}` : "";
  return clampBankDescription(`Purchased ${spec.tons}t ${kind} fuel @ Cr${spec.pricePerTon}/t${suffix}`);
}
