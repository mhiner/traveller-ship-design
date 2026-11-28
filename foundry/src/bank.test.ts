import { assertEquals } from "@std/assert";
import {
  clampBankDescription,
  freightIncomeDescription,
  fuelPurchaseDescription,
  passengerIncomeDescription,
  tradeGoodDescription
} from "./bank.ts";

Deno.test("bank transaction descriptions include required trade, freight, passenger, and fuel fields", () => {
  assertEquals(
    tradeGoodDescription({
      action: "buy",
      name: "Advanced Electronics",
      tons: 5,
      pricePerTon: 95000,
      system: "Regina"
    }),
    "Bought 5t Advanced Electronics @ Cr95000/t at Regina"
  );
  assertEquals(
    tradeGoodDescription({
      action: "sell",
      name: "Textiles",
      tons: 12,
      pricePerTon: 3600,
      system: "Efate"
    }),
    "Sold 12t Textiles @ Cr3600/t at Efate"
  );
  assertEquals(
    freightIncomeDescription({
      tons: 35,
      origins: ["Regina", "Regina", "Roup"],
      destination: "Efate"
    }),
    "Freight: 35t from Regina, Roup to Efate"
  );
  assertEquals(
    passengerIncomeDescription({
      count: 4,
      passageLabel: "High Passage",
      origin: "Regina",
      destination: "Efate"
    }),
    "Passengers: 4 (High Passage) from Regina to Efate"
  );
  assertEquals(
    fuelPurchaseDescription({
      processed: true,
      tons: 22.5,
      pricePerTon: 500,
      system: "Regina"
    }),
    "Purchased 22.5t processed fuel @ Cr500/t at Regina"
  );
  assertEquals(
    fuelPurchaseDescription({
      processed: false,
      tons: 10,
      pricePerTon: 100
    }),
    "Purchased 10t unrefined fuel @ Cr100/t"
  );
});

Deno.test("clampBankDescription enforces the 200-character limit", () => {
  const long = "A".repeat(250);
  const clamped = clampBankDescription(long);
  assertEquals(clamped.length, 200);
  assertEquals(clamped.endsWith("…"), true);
});
