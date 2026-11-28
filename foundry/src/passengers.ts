/** Mongoose passenger traffic and fares for one origin and destination. */

import type { Dice } from "./market.ts";

/** Passage classes rolled on a route. */
export type PassengerGrade = "high" | "middle" | "basic" | "low";

/** One world on a passenger route. */
export interface PassengerWorld {
  name: string;
  sector: string;
  hex: string;
  population: number;
  port: string;
  /** "Amber", "Red", or "". */
  zone: string;
}

/** One offered passenger group on a route. */
export interface PassengerLot {
  id: string;
  passage: PassengerGrade;
  name: string;
  count: number;
  priceEach: number;
}

/** The generated passenger list for one origin and destination. */
export interface PassengerRoll {
  originSector: string;
  originHex: string;
  originName: string;
  destSector: string;
  destHex: string;
  destName: string;
  parsecs: number;
  trafficDm: number;
  lots: PassengerLot[];
}

/** Credits paid per passenger, by jump distance in parsecs. */
const FARE_BY_PARSEC: Record<number, Record<PassengerGrade, number>> = {
  1: { high: 9000, middle: 6500, basic: 2000, low: 700 },
  2: { high: 14000, middle: 10000, basic: 3000, low: 1300 },
  3: { high: 21000, middle: 14000, basic: 5000, low: 2200 },
  4: { high: 34000, middle: 23000, basic: 8000, low: 3900 },
  5: { high: 60000, middle: 40000, basic: 14000, low: 7200 },
  6: { high: 210000, middle: 130000, basic: 55000, low: 27000 }
};

/** Roll order and class modifiers matching the Mongoose world trade generator. */
const PASSAGE_ROWS: readonly { passage: PassengerGrade; name: string; dm: number }[] = [
  { passage: "low", name: "Low Passage", dm: 1 },
  { passage: "basic", name: "Basic Passage", dm: 0 },
  { passage: "middle", name: "Middle Passage", dm: 0 },
  { passage: "high", name: "High Passage", dm: -4 }
];

/** Population, starport, and zone modifier for one world on a passenger route. */
export function passengerWorldDm(world: PassengerWorld): number {
  let dm = 0;
  if (world.population <= 1) dm -= 4;
  else if (world.population >= 8) dm += 3;
  else if (world.population >= 6) dm += 1;

  switch (world.port.trim().toUpperCase()) {
    case "A":
      dm += 2;
      break;
    case "B":
      dm += 1;
      break;
    case "C":
    case "D":
      break;
    case "E":
      dm -= 1;
      break;
    default:
      dm -= 3;
      break;
  }

  const zone = world.zone.trim().toLowerCase();
  if (zone === "amber") dm += 1;
  else if (zone === "red") dm -= 3;
  return dm;
}

/** Combined passenger traffic DM across both worlds and distance. */
export function passengerTrafficDm(
  origin: PassengerWorld,
  destination: PassengerWorld,
  parsecs: number
): number {
  return passengerWorldDm(origin) + passengerWorldDm(destination) - (parsecs - 1);
}

/** How many dice a 2d6 passenger traffic roll produces. One or less is none. */
export function passengerTrafficDice(total: number): number {
  if (total <= 1) return 0;
  if (total <= 3) return 1;
  if (total <= 6) return 2;
  if (total <= 10) return 3;
  if (total <= 13) return 4;
  if (total <= 15) return 5;
  if (total === 16) return 6;
  if (total === 17) return 7;
  if (total === 18) return 8;
  if (total === 19) return 9;
  return 10;
}

/** Per-passenger fare for a distance of 1 to 6 parsecs. */
export function passageFare(parsecs: number, passage: PassengerGrade): number {
  return FARE_BY_PARSEC[Math.trunc(parsecs)]?.[passage] ?? 0;
}

/**
 * Rolls Low, Basic, Middle, and High passenger offers for one route.
 * Parsecs outside 1–6 produce null, and classes with zero passengers are omitted.
 */
export function listPassengers(
  origin: PassengerWorld,
  destination: PassengerWorld,
  parsecs: number,
  dice: Dice,
  ids: () => string
): PassengerRoll | null {
  const distance = Math.trunc(parsecs);
  if (distance < 1 || distance > 6) return null;
  const trafficDm = passengerTrafficDm(origin, destination, distance);
  const lots: PassengerLot[] = [];
  for (const row of PASSAGE_ROWS) {
    const traffic = dice.die(6) + dice.die(6) + trafficDm + row.dm;
    const countDice = passengerTrafficDice(traffic);
    let count = 0;
    for (let die = 0; die < countDice; die += 1) count += dice.die(6);
    if (count < 1) continue;
    lots.push({
      id: ids(),
      passage: row.passage,
      name: row.name,
      count,
      priceEach: passageFare(distance, row.passage)
    });
  }
  return {
    originSector: origin.sector,
    originHex: origin.hex,
    originName: origin.name,
    destSector: destination.sector,
    destHex: destination.hex,
    destName: destination.name,
    parsecs: distance,
    trafficDm,
    lots
  };
}
