// 戰鬥狀態與計算時共用的「現場」（context）

import type { AttackSkill, ContentPack, DefenseSkill, UnitDef, UnitState } from './model';
import { emptyModifiers } from './model';
import type { Roller } from './rng';
import type { Settings } from './settings';
import type { BattleEvent } from './events';

export interface BattleState {
  turn: number;
  /** 種子亂數目前的狀態 */
  rng: number;
  settings: Settings;
  /** 單位定義（不變） */
  defs: Record<string, UnitDef>;
  skills: Record<string, AttackSkill>;
  defenses: Record<string, DefenseSkill>;
  /** 單位狀態（會變） */
  units: Record<string, UnitState>;
  /** 單位順序（內容包順序，同速時用） */
  order: string[];
  /** 本回合已啟動、還沒用掉的防禦技能：單位 id → 防禦技能 id 清單 */
  armedDefenses: Record<string, string[]>;
  /** 戰鬥是否結束、誰贏 */
  result: 'ongoing' | 'allyWin' | 'enemyWin';
}

/** 計算一個動作時的現場：狀態（可直接修改的副本）、擲骰器、事件清單 */
export interface Ctx {
  s: BattleState;
  roller: Roller;
  events: BattleEvent[];
}

export function initialUnitState(def: UnitDef, settings: Settings): UnitState {
  const start = def.sanity.enabled ? (def.sanity.start ?? settings.sanity.start) : 0;
  return {
    id: def.id,
    hp: def.maxHp,
    sp: Math.min(settings.sanity.max, Math.max(settings.sanity.min, start)),
    shield: 0,
    thresholds: [...def.staggerThresholds].sort((a, b) => b - a),
    staggerLevel: 0,
    staggerUntilTurn: null,
    panicPending: false,
    panicked: false,
    lowMorale: false,
    dead: false,
    actionsCancelled: false,
    mods: emptyModifiers(),
  };
}

export interface BattleSetup {
  settings: Settings;
  units: UnitDef[];
  skills: AttackSkill[];
  defenses: DefenseSkill[];
  seed: number;
}

export function createBattleState(setup: BattleSetup): BattleState {
  const defs: Record<string, UnitDef> = {};
  const units: Record<string, UnitState> = {};
  for (const u of setup.units) {
    defs[u.id] = u;
    units[u.id] = initialUnitState(u, setup.settings);
  }
  return {
    turn: 0,
    rng: setup.seed >>> 0,
    settings: setup.settings,
    defs,
    skills: Object.fromEntries(setup.skills.map((s) => [s.id, s])),
    defenses: Object.fromEntries(setup.defenses.map((s) => [s.id, s])),
    units,
    order: setup.units.map((u) => u.id),
    armedDefenses: {},
    result: 'ongoing',
  };
}

export function unit(s: BattleState, id: string): UnitState {
  const u = s.units[id];
  if (!u) throw new Error(`找不到單位「${id}」`);
  return u;
}

export function def(s: BattleState, id: string): UnitDef {
  const d = s.defs[id];
  if (!d) throw new Error(`找不到單位定義「${id}」`);
  return d;
}

export function skill(s: BattleState, id: string): AttackSkill {
  const k = s.skills[id];
  if (!k) throw new Error(`找不到技能「${id}」`);
  return k;
}

export function defense(s: BattleState, id: string): DefenseSkill {
  const k = s.defenses[id];
  if (!k) throw new Error(`找不到防禦技能「${id}」`);
  return k;
}

export function name(s: BattleState, id: string): string {
  return s.defs[id]?.name ?? id;
}

/** 單位這回合還能不能行動 */
export function canAct(u: UnitState): boolean {
  return !u.dead && !u.actionsCancelled && u.staggerLevel === 0 && !u.panicked;
}

export type { ContentPack };
