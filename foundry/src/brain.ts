import type { AdvancedDesign } from "../../src/design.ts";
import {
  characteristicDm,
  type QuotedSkill,
  quoteCustomShipBrain,
} from "../../src/shipBrain.ts";

/** Canonical Mongoose Traveller 2e characteristic key order. */
export const MGT2_CHARACTERISTIC_ORDER = [
  "STR",
  "DEX",
  "END",
  "INT",
  "EDU",
  "SOC",
  "CHA",
  "TER",
  "PSI",
  "WLT",
  "LCK",
  "MRL",
  "STY",
  "RES",
  "FOL",
  "REP",
] as const;

/** Skill ids whose Mongoose key differs from `BRAIN_SKILLS`. */
const MGT2_SKILL_IDS: Record<string, string> = {
  gunCombat: "guncombat",
  heavyWeapons: "heavyweapons",
};

/** Specialty ids whose Mongoose key differs from `src/skills.ts` (including upstream mgt2e spellings). */
const MGT2_SPECIALTY_IDS: Record<string, Record<string, string>> = {
  animals: {
    veterinary: "vetinary",
  },
  art: {
    visual: "visualMedia",
  },
  electronics: {
    "remote ops": "remoteOps",
  },
  engineer: {
    "j-drive": "jDrive",
    "m-drive": "mDrive",
    "life support": "lifeSupport",
  },
  heavyweapons: {
    "man portable": "portable",
  },
  language: {
    Galanglic: "galanglic",
    Vilani: "vilani",
    Zdetl: "zdetl",
    Oynprith: "oynprith",
    Trokh: "trokh",
    Gvegh: "gvegh",
  },
  pilot: {
    "small craft": "smallCraft",
    "capital ships": "capitalShips",
  },
  profession: {
    "civil engineering": "civilEngineering",
  },
  science: {
    Astronomy: "astronomy",
    Biology: "biology",
    Chemistry: "chemistry",
    Cosmology: "cosmology",
    Cybernetics: "cybernetics",
    Economics: "economics",
    Genetics: "genetics",
    History: "history",
    Linguistics: "linquistics",
    Philosophy: "philosophy",
    Physics: "physics",
    Planetology: "planetology",
    Psionicology: "psionicology",
    Psychology: "psychology",
    Robotics: "robotics",
    Sophontology: "sophontology",
    Xenology: "xenology",
  },
  seafarer: {
    "ocean ships": "oceanShips",
  },
};

/** Chassis hits indexed by Robot Handbook chassis size 1..6. */
const CHASSIS_HITS: Record<number, number> = {
  1: 1,
  2: 4,
  3: 8,
  4: 12,
  5: 20,
  6: 32,
};

/** One projected skill ready to write onto an `mgt2e` skill map. */
export interface ProjectedBrainSkill {
  /** Mongoose skill key, such as `pilot` or `guncombat`. */
  skillId: string;
  /** Mongoose specialty key when `level > 0` on a specialty skill, or `""` otherwise. */
  specialtyId: string;
  /** Display label used if a custom `profession` specialty needs to be created. */
  specialtyLabel: string;
  /** Trained skill level (`0..3`). */
  level: number;
}

/** Synthetic robot manipulator option preserving effective DEX when `MgT2eRobotSheet.calculateStats()` runs. */
export interface BrainInterfaceOption {
  name: string;
  dex: number;
}

/** Projected `mgt2e` robot state for a custom ship's brain. */
export interface ShipBrainProjection {
  /** Display name for the robot actor and crew entry. */
  name: string;
  /** Ship/brain tech level (`design.techLevel`). */
  tl: number;
  /** Robot chassis size (`1..6`). */
  size: number;
  /** Total chassis slots available to the brain. */
  slotsAvailable: number;
  /** Maximum chassis hits from size. */
  hitsMax: number;
  /** Armour protection rating. */
  protection: number;
  /** Total custom brain cost in credits (excluding hull-ton interface wiring). */
  costCr: number;
  /** True when the ship has a Ship's Brain Interface (with or without haptics), placing the brain in crew. */
  inCrew: boolean;
  /** Effective STR (`0`). */
  str: number;
  /** Effective DEX (`0` without interface, `7` with interface, `design.techLevel` with haptics). */
  dex: number;
  /** Effective END (`max(6, size)` per `MgT2eRobotSheet`). */
  end: number;
  /** Brain INT (`program.int + intellect upgrades`). */
  int: number;
  /** Brain EDU (equal to Brain INT). */
  edu: number;
  /** Effective SOC (`0`; social skills use INT under Robot Handbook rules). */
  soc: number;
  /** Synthetic manipulator option item when `inCrew` is true, or `null` when interface is `none`. */
  interfaceOption: BrainInterfaceOption | null;
  /** Mapped skills from the custom brain design. */
  skills: ProjectedBrainSkill[];
}

/** Loose shape of an `mgt2e` specialty record on `actor.system.skills.<id>.specialities`. */
export interface Mgt2SpecialtyEntry {
  id?: string;
  label?: string;
  value?: number;
  trained?: boolean;
  default?: string;
  [key: string]: unknown;
}

/** Loose shape of an `mgt2e` skill record on `actor.system.skills.<id>`. */
export interface Mgt2SkillEntry {
  id?: string;
  label?: string;
  value?: number;
  trained?: boolean;
  individual?: boolean;
  default?: string;
  icon?: string;
  specialities?: Record<string, Mgt2SpecialtyEntry>;
  [key: string]: unknown;
}

/** Loose shape of an `mgt2e` characteristic record on `actor.system.characteristics.<CHA>`. */
export interface Mgt2CharacteristicEntry {
  value: number;
  current: number;
  dm: number;
  show: boolean;
  default?: boolean;
  [key: string]: unknown;
}

function clampChassisSize(raw: number | undefined): number {
  const whole = Number.isFinite(raw) ? Math.trunc(raw as number) : 1;
  return Math.min(6, Math.max(1, whole));
}

function titleCaseLabel(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

/** Map a design skill id (`BRAIN_SKILLS`) onto its `mgt2e` skill key. */
export function mgt2SkillId(skill: string): string {
  return MGT2_SKILL_IDS[skill] ?? skill;
}

/** Map a design specialty string onto its `mgt2e` specialty key for `mgt2SkillId`. */
export function mgt2SpecialtyId(skillId: string, specialty: string): string {
  if (!specialty) return "";
  const table = MGT2_SPECIALTY_IDS[skillId];
  if (table && Object.prototype.hasOwnProperty.call(table, specialty)) {
    return table[specialty];
  }
  return specialty;
}

function mapQuotedSkills(skills: readonly QuotedSkill[]): ProjectedBrainSkill[] {
  return skills.map((fit) => {
    const skillId = mgt2SkillId(fit.skill);
    const specialtyId = fit.specialty
      ? mgt2SpecialtyId(skillId, fit.specialty)
      : "";
    return {
      skillId,
      specialtyId,
      specialtyLabel: fit.specialty ? titleCaseLabel(fit.specialty) : "",
      level: fit.level,
    };
  });
}

/**
 * Project a blueprint's custom ship's brain onto an `mgt2e` robot specification.
 * Returns `null` when `design.shipBrain !== "custom"`.
 */
export function projectShipBrain(
  design: Pick<
    AdvancedDesign,
    "shipBrain" | "shipBrainInterface" | "customShipBrain" | "techLevel"
  > | null | undefined,
): ShipBrainProjection | null {
  if (!design || design.shipBrain !== "custom") return null;

  const spec = design.customShipBrain;
  const tl = Number.isFinite(design.techLevel)
    ? Math.max(0, Math.trunc(design.techLevel))
    : 0;
  const mode = design.shipBrainInterface ?? "none";
  const inCrew = mode === "interface" || mode === "haptics";
  const haptics = mode === "haptics";
  const quote = quoteCustomShipBrain(spec, tl, haptics);

  const size = clampChassisSize(spec?.chassis);
  const hitsMax = CHASSIS_HITS[size] ?? 1;
  const costMcr = quote.lines.reduce((sum, line) => sum + line.cost, 0);
  const costCr = Math.round(costMcr * 1_000_000);
  const name = (spec?.name ?? "").trim() || "Ship's Brain";

  const dex = haptics ? tl : inCrew ? 7 : 0;
  const interfaceOption: BrainInterfaceOption | null = haptics
    ? { name: "Ship's Brain Interface + Haptics", dex: tl }
    : inCrew
    ? { name: "Ship's Brain Interface", dex: 7 }
    : null;

  return {
    name,
    tl,
    size,
    slotsAvailable: quote.slotsAvailable,
    hitsMax,
    protection: quote.protection,
    costCr,
    inCrew,
    str: 0,
    dex,
    end: Math.max(6, size),
    int: quote.intellect,
    edu: quote.intellect,
    soc: 0,
    interfaceOption,
    skills: mapQuotedSkills(quote.skills),
  };
}

/**
 * Build a complete `system.characteristics` map for a brain robot actor.
 * Populating all 16 keys prevents `mgt2e`'s `createActor` hook from racing with defaults.
 */
export function buildBrainCharacteristics(
  projection: Pick<
    ShipBrainProjection,
    "str" | "dex" | "end" | "int" | "edu" | "soc"
  >,
  template?: Record<string, Partial<Mgt2CharacteristicEntry>>,
): Record<string, Mgt2CharacteristicEntry> {
  const scores: Record<string, { value: number; show: boolean }> = {
    STR: { value: projection.str, show: true },
    DEX: { value: projection.dex, show: true },
    END: { value: projection.end, show: true },
    INT: { value: projection.int, show: true },
    EDU: { value: projection.edu, show: true },
    SOC: { value: projection.soc, show: false },
  };
  const out: Record<string, Mgt2CharacteristicEntry> = {};
  for (const key of MGT2_CHARACTERISTIC_ORDER) {
    const seed = template?.[key] ? structuredClone(template[key]) : {};
    const primary = scores[key];
    const value = primary ? primary.value : 0;
    const show = primary ? primary.show : false;
    out[key] = {
      default: false,
      ...seed,
      value,
      current: value,
      dm: characteristicDm(value),
      show,
    };
  }
  return out;
}

/**
 * Apply Robot Handbook social-skill rules (`SOC` -> `INT`) and the brain's fitted skills
 * onto a fresh `mgt2e` default skill map.
 */
export function buildBrainSkills(
  baseSkills: Record<string, Mgt2SkillEntry>,
  fitted: readonly ProjectedBrainSkill[],
): Record<string, Mgt2SkillEntry> {
  const skills = structuredClone(baseSkills);

  for (const [id, skill] of Object.entries(skills)) {
    skill.id = id;
    skill.trained = false;
    skill.value = 0;
    // Robot Handbook: robots have no SOC and use INT for social skills (Carouse, Diplomat, Leadership, Persuade, Steward).
    if (skill.default === "SOC") {
      skill.default = "INT";
    }
    if (!skill.icon) {
      skill.icon = `systems/mgt2e/icons/skills/${id}.svg`;
    }
    if (skill.specialities) {
      for (const [specId, spec] of Object.entries(skill.specialities)) {
        spec.id = specId;
        spec.value = 0;
        if ("trained" in spec || skill.individual) {
          spec.trained = false;
        }
        if (spec.default === "SOC") {
          spec.default = "INT";
        }
      }
    }
  }

  for (const fit of fitted) {
    const entry = skills[fit.skillId];
    if (!entry) continue;
    entry.trained = true;

    if (entry.specialities) {
      if (fit.level > 0 && fit.specialtyId) {
        let spec = entry.specialities[fit.specialtyId];
        if (!spec) {
          spec = {
            id: fit.specialtyId,
            label: fit.specialtyLabel || fit.specialtyId,
            value: 0,
          };
          entry.specialities[fit.specialtyId] = spec;
        }
        spec.value = Math.max(Number(spec.value) || 0, fit.level);
        if (entry.individual) {
          spec.trained = true;
        }
      } else {
        entry.value = Math.max(Number(entry.value) || 0, 0);
      }
    } else {
      entry.value = Math.max(Number(entry.value) || 0, fit.level);
    }
  }

  return skills;
}
