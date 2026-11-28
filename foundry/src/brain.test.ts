import { assertEquals } from "@std/assert";
import { blankDesign } from "../../src/design.ts";
import { blankCustomShipBrain } from "../../src/shipBrain.ts";
import {
  buildBrainCharacteristics,
  buildBrainSkills,
  MGT2_CHARACTERISTIC_ORDER,
  type Mgt2SkillEntry,
  projectShipBrain,
} from "./brain.ts";

function sampleMgt2Skills(): Record<string, Mgt2SkillEntry> {
  return {
    astrogation: { default: "EDU" },
    animals: {
      default: "INT",
      specialities: {
        handling: { default: "DEX" },
        vetinary: { default: "EDU" },
        training: { default: "INT" },
      },
    },
    art: {
      default: "INT",
      specialities: {
        visualMedia: {},
        write: {},
      },
    },
    broker: { default: "INT" },
    carouse: { default: "SOC" },
    diplomat: { default: "SOC" },
    electronics: {
      default: "EDU",
      specialities: {
        comms: {},
        computers: {},
        remoteOps: {},
        sensors: {},
      },
    },
    engineer: {
      default: "EDU",
      specialities: {
        mDrive: {},
        jDrive: {},
        lifeSupport: {},
        power: {},
      },
    },
    guncombat: {
      default: "DEX",
      specialities: {
        archaic: {},
        energy: {},
        slug: {},
      },
    },
    gunner: {
      default: "DEX",
      specialities: {
        turret: {},
        ortillery: {},
        screen: {},
        capital: { default: "INT" },
      },
    },
    heavyweapons: {
      default: "DEX",
      specialities: {
        artillery: {},
        portable: {},
        vehicle: {},
      },
    },
    language: {
      default: "EDU",
      specialities: {
        galanglic: {},
        vilani: {},
      },
    },
    leadership: { default: "SOC" },
    persuade: { default: "SOC" },
    pilot: {
      default: "DEX",
      specialities: {
        smallCraft: {},
        spacecraft: {},
        capitalShips: {},
      },
    },
    profession: {
      default: "INT",
      individual: true,
      specialities: {
        belter: {},
        civilEngineering: {},
      },
    },
    science: {
      default: "EDU",
      specialities: {
        astronomy: {},
        linquistics: {},
        physics: {},
      },
    },
    seafarer: {
      default: "INT",
      specialities: {
        oceanShips: {},
      },
    },
    steward: { default: "SOC" },
  };
}

Deno.test("projectShipBrain returns null unless shipBrain is custom", () => {
  const none = blankDesign("ship-1");
  assertEquals(projectShipBrain(none), null);

  const alpha = { ...blankDesign("ship-2"), techLevel: 12, shipBrain: "alpha" as const };
  assertEquals(projectShipBrain(alpha), null);
});

Deno.test("projectShipBrain excludes crew and sets DEX 0 when shipBrainInterface is none", () => {
  const design = blankDesign("ship-1");
  design.techLevel = 13;
  design.shipBrain = "custom";
  design.shipBrainInterface = "none";
  design.customShipBrain = {
    ...blankCustomShipBrain(13),
    name: "",
    chassis: 3,
    programming: "very-12", // base INT 9
    intellect: 2, // +2 INT -> 11
  };

  const projected = projectShipBrain(design);
  assertEquals(projected?.name, "Ship's Brain");
  assertEquals(projected?.inCrew, false);
  assertEquals(projected?.dex, 0);
  assertEquals(projected?.int, 11);
  assertEquals(projected?.edu, 11);
  assertEquals(projected?.soc, 0);
  assertEquals(projected?.size, 3);
  assertEquals(projected?.hitsMax, 8);
  assertEquals(projected?.end, 6);
  assertEquals(projected?.interfaceOption, null);
});

Deno.test("projectShipBrain adds crew with DEX 7 for interface and design.techLevel for haptics", () => {
  const design = blankDesign("ship-1");
  design.techLevel = 14;
  design.shipBrain = "custom";
  design.shipBrainInterface = "interface";
  design.customShipBrain = {
    ...blankCustomShipBrain(14),
    name: "  HAL-9000  ",
    chassis: 6,
    armour: 5,
    programming: "advanced-12", // program.tl = 12, base INT 8
    intellect: 1, // INT 9
  };

  const withInterface = projectShipBrain(design);
  assertEquals(withInterface?.name, "HAL-9000");
  assertEquals(withInterface?.inCrew, true);
  assertEquals(withInterface?.dex, 7);
  assertEquals(withInterface?.int, 9);
  assertEquals(withInterface?.edu, 9);
  assertEquals(withInterface?.hitsMax, 32);
  assertEquals(withInterface?.protection, 9); // TL14 base 4 + 5 added
  assertEquals(withInterface?.interfaceOption, {
    name: "Ship's Brain Interface",
    dex: 7,
  });

  // Haptics uses design.techLevel (14) rather than program.tl (12)
  design.shipBrainInterface = "haptics";
  const withHaptics = projectShipBrain(design);
  assertEquals(withHaptics?.inCrew, true);
  assertEquals(withHaptics?.dex, 14);
  assertEquals(withHaptics?.tl, 14);
  assertEquals(withHaptics?.interfaceOption, {
    name: "Ship's Brain Interface + Haptics",
    dex: 14,
  });

  const chars = buildBrainCharacteristics(withHaptics!);
  assertEquals(Object.keys(chars), [...MGT2_CHARACTERISTIC_ORDER]);
  assertEquals(chars.DEX.value, 14);
  assertEquals(chars.DEX.dm, 2);
  assertEquals(chars.INT.value, 9);
  assertEquals(chars.INT.dm, 1);
  assertEquals(chars.EDU.value, 9);
  assertEquals(chars.EDU.dm, 1);
  assertEquals(chars.SOC.value, 0);
  assertEquals(chars.SOC.dm, -3);
  assertEquals(chars.SOC.show, false);

  const interfaceChars = buildBrainCharacteristics(withInterface!);
  assertEquals(interfaceChars.DEX.value, 7);
  assertEquals(interfaceChars.DEX.dm, 0);
});

Deno.test("buildBrainSkills maps specialties, custom professions, level 0, and Robot Handbook SOC->INT", () => {
  const design = blankDesign("ship-1");
  design.techLevel = 15;
  design.shipBrain = "custom";
  design.shipBrainInterface = "haptics";
  design.customShipBrain = {
    ...blankCustomShipBrain(15),
    programming: "self-15",
    skills: [
      { id: "s1", skill: "astrogation", level: 2, specialty: "" },
      { id: "s2", skill: "pilot", level: 2, specialty: "small craft" },
      { id: "s3", skill: "pilot", level: 1, specialty: "capital ships" },
      { id: "s4", skill: "engineer", level: 2, specialty: "j-drive" },
      { id: "s5", skill: "electronics", level: 1, specialty: "remote ops" },
      { id: "s6", skill: "gunCombat", level: 0, specialty: "" },
      { id: "s7", skill: "heavyWeapons", level: 1, specialty: "man portable" },
      { id: "s8", skill: "animals", level: 1, specialty: "veterinary" },
      { id: "s9", skill: "art", level: 1, specialty: "visual" },
      { id: "s10", skill: "science", level: 2, specialty: "Linguistics" },
      { id: "s11", skill: "language", level: 1, specialty: "Galanglic" },
      { id: "s12", skill: "seafarer", level: 1, specialty: "ocean ships" },
      { id: "s13", skill: "profession", level: 1, specialty: "civil engineering" },
      { id: "s14", skill: "profession", level: 2, specialty: "chef" },
      { id: "s15", skill: "steward", level: 2, specialty: "" },
    ],
  };

  const projected = projectShipBrain(design)!;
  const base = sampleMgt2Skills();
  // Seed a stale trained skill to confirm buildBrainSkills resets prior state.
  base.broker.trained = true;
  base.broker.value = 3;

  const skills = buildBrainSkills(base, projected.skills);

  // Stale skill cleared
  assertEquals(skills.broker.trained, false);
  assertEquals(skills.broker.value, 0);

  // Robot Handbook social skills switch default from SOC to INT
  assertEquals(skills.carouse.default, "INT");
  assertEquals(skills.diplomat.default, "INT");
  assertEquals(skills.leadership.default, "INT");
  assertEquals(skills.persuade.default, "INT");
  assertEquals(skills.steward.default, "INT");
  assertEquals(skills.steward.trained, true);
  assertEquals(skills.steward.value, 2);

  // Non-specialty skill
  assertEquals(skills.astrogation.trained, true);
  assertEquals(skills.astrogation.value, 2);

  // Multiple specialties on the same skill
  assertEquals(skills.pilot.trained, true);
  assertEquals(skills.pilot.specialities?.smallCraft.value, 2);
  assertEquals(skills.pilot.specialities?.capitalShips.value, 1);
  assertEquals(skills.pilot.specialities?.spacecraft.value, 0);

  // Specialty key translations & mgt2e upstream spellings
  assertEquals(skills.engineer.specialities?.jDrive.value, 2);
  assertEquals(skills.electronics.specialities?.remoteOps.value, 1);
  assertEquals(skills.guncombat.trained, true);
  assertEquals(skills.guncombat.value, 0);
  assertEquals(skills.heavyweapons.trained, true);
  assertEquals(skills.heavyweapons.specialities?.portable.value, 1);
  assertEquals(skills.animals.specialities?.vetinary.value, 1);
  assertEquals(skills.art.specialities?.visualMedia.value, 1);
  assertEquals(skills.science.specialities?.linquistics.value, 2);
  assertEquals(skills.language.specialities?.galanglic.value, 1);
  assertEquals(skills.seafarer.specialities?.oceanShips.value, 1);

  // Profession (individual: true) sets spec.trained and creates custom specialties
  assertEquals(skills.profession.trained, true);
  assertEquals(skills.profession.specialities?.civilEngineering.value, 1);
  assertEquals(skills.profession.specialities?.civilEngineering.trained, true);
  assertEquals(skills.profession.specialities?.chef.value, 2);
  assertEquals(skills.profession.specialities?.chef.trained, true);
  assertEquals(skills.profession.specialities?.chef.label, "Chef");
  assertEquals(skills.profession.specialities?.belter.trained, false);
});
