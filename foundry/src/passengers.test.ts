import { assertEquals } from "@std/assert";
import type { Dice } from "./market.ts";
import {
  listPassengers,
  passageFare,
  passengerTrafficDice,
  passengerTrafficDm,
  passengerWorldDm,
  type PassengerWorld
} from "./passengers.ts";

function scripted(faces: number[]): Dice {
  let index = 0;
  return {
    die() {
      const face = faces[index] ?? 1;
      index += 1;
      return face;
    }
  };
}

function ids(): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `passenger-${next}`;
  };
}

function world(patch: Partial<PassengerWorld> = {}): PassengerWorld {
  return {
    name: "Regina",
    sector: "Spinward Marches",
    hex: "1910",
    population: 5,
    port: "C",
    zone: "",
    ...patch
  };
}

Deno.test("passenger world and route modifiers match Mongoose tables", () => {
  assertEquals(passengerWorldDm(world({ population: 1, port: "X", zone: "Red" })), -4 - 3 - 3);
  assertEquals(passengerWorldDm(world({ population: 6, port: "B", zone: "Amber" })), 1 + 1 + 1);
  assertEquals(passengerWorldDm(world({ population: 9, port: "A", zone: "" })), 3 + 2);
  assertEquals(passengerWorldDm(world({ population: 4, port: "E", zone: "" })), -1);
  assertEquals(passengerTrafficDm(world(), world(), 1), 0);
  assertEquals(passengerTrafficDm(world(), world(), 4), -3);
});

Deno.test("passenger traffic dice and fares match Mongoose tables", () => {
  assertEquals(passengerTrafficDice(1), 0);
  assertEquals(passengerTrafficDice(2), 1);
  assertEquals(passengerTrafficDice(6), 2);
  assertEquals(passengerTrafficDice(10), 3);
  assertEquals(passengerTrafficDice(13), 4);
  assertEquals(passengerTrafficDice(15), 5);
  assertEquals(passengerTrafficDice(16), 6);
  assertEquals(passengerTrafficDice(20), 10);
  assertEquals(passageFare(1, "high"), 9000);
  assertEquals(passageFare(2, "middle"), 10000);
  assertEquals(passageFare(3, "basic"), 5000);
  assertEquals(passageFare(6, "low"), 27000);
});

Deno.test("listPassengers rolls Low, Basic, Middle, and High and omits empty classes", () => {
  // trafficDm = 0 at 1 parsec for two pop-5 port-C worlds:
  // low: 2+2+0+1 = 5 -> 2d6 (3, 4 = 7)
  // basic: 1+1+0+0 = 2 -> 1d6 (2)
  // middle: 1+1+0+0 = 2 -> 1d6 (5)
  // high: 2+2+0-4 = 0 -> 0d6 (omitted)
  const rolled = listPassengers(
    world({ name: "Regina", hex: "1910" }),
    world({ name: "Efate", hex: "1705" }),
    1,
    scripted([2, 2, 3, 4, 1, 1, 2, 1, 1, 5, 2, 2]),
    ids()
  );
  assertEquals(rolled?.parsecs, 1);
  assertEquals(rolled?.lots, [
    { id: "passenger-1", passage: "low", name: "Low Passage", count: 7, priceEach: 700 },
    { id: "passenger-2", passage: "basic", name: "Basic Passage", count: 2, priceEach: 2000 },
    { id: "passenger-3", passage: "middle", name: "Middle Passage", count: 5, priceEach: 6500 }
  ]);
  assertEquals(listPassengers(world(), world(), 0, scripted([]), ids()), null);
  assertEquals(listPassengers(world(), world(), 7, scripted([]), ids()), null);
});
