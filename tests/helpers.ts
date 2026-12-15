import {
  DEFAULT_SETTINGS,
  convertPc,
  createBattleState,
  mergeSettings,
  newBattle,
  push,
  replay,
  type Action,
  type AttackSkill,
  type Battle,
  type DefenseSkill,
  type PcEntry,
  type Settings,
  type UnitDef,
} from '../src/engine';

/** 「COC 7版換算公式」裡的範例調查員 */
export const EXAMPLE_PC: PcEntry = {
  id: 'pc1',
  name: '範例調查員',
  coc: { STR: 60, CON: 55, SIZ: 65, DEX: 70, POW: 60, dodge: 35, fighting: 60 },
  attacks: [
    { tier: 1, skillName: '格鬥（鬥毆）', skillValue: 60, weapon: { name: '小刀', damage: '1D4', melee: true } },
    { tier: 2, skillName: '格鬥（鬥毆）', skillValue: 60, weapon: { name: '小刀', damage: '1D4', melee: true } },
    { tier: 3, skillName: '射擊（手槍）', skillValue: 45, weapon: { name: '.38 手槍', damage: '1D10', melee: false } },
  ],
  defense: 'evade',
};

/** 測試用的木樁敵人 */
export function dummy(id: string, opts: Partial<UnitDef> = {}): UnitDef {
  return {
    id,
    name: `木樁${id}`,
    side: 'enemy',
    maxHp: 200,
    speed: [3, 3],
    staggerThresholds: [],
    sanity: { enabled: true },
    skills: [`${id}.hit`],
    defenses: [],
    ...opts,
  };
}

export function skill(id: string, basePower: number, coins: (number | { power: number; unbreakable?: boolean; excision?: boolean })[], extra: Partial<AttackSkill> = {}): AttackSkill {
  return {
    id,
    name: id,
    basePower,
    coins: coins.map((c) => (typeof c === 'number' ? { power: c } : c)),
    weight: 1,
    ...extra,
  };
}

export interface Arena {
  battle: Battle;
  settings: Settings;
}

export function arena(units: UnitDef[], skills: AttackSkill[], defenses: DefenseSkill[] = [], settingsOverride?: unknown, seed = 12345): Arena {
  const settings = mergeSettings(DEFAULT_SETTINGS, settingsOverride);
  const initial = createBattleState({ settings, units, skills, defenses, seed });
  return { battle: newBattle(initial), settings };
}

/** 範例調查員 vs 敵人 */
export function pcArena(enemies: UnitDef[], enemySkills: AttackSkill[], enemyDefenses: DefenseSkill[] = []): Arena {
  const conv = convertPc(EXAMPLE_PC, DEFAULT_SETTINGS);
  return arena([conv.unit, ...enemies], [...conv.skills, ...enemySkills], [...conv.defenses, ...enemyDefenses]);
}

/** 依序做多個動作；overrides 用陣列寫，例如 [1,1,0] 代表第 0、1 次擲骰正面、第 2 次反面 */
export function run(b: Battle, ...entries: (Action | [Action, number[]])[]): Battle {
  let out = b;
  for (const e of entries) {
    if (Array.isArray(e)) out = push(out, { action: e[0], overrides: seq(e[1]) });
    else out = push(out, { action: e });
  }
  return out;
}

export function seq(values: number[]): Record<number, number> {
  return Object.fromEntries(values.map((v, i) => [i, v]));
}

export function last(b: Battle) {
  const r = replay(b);
  return { state: r.state, events: r.steps.at(-1)?.events ?? [], all: r.steps.flatMap((x) => x.events) };
}
