// 戰鬥狀態與計算時共用的「現場」（context）

import type { AttackSkill, ContentPack, DefenseSkill, SkillSet, StatusDef, UnitDef, UnitState } from './model';
import { emptyModifiers } from './model';
import type { Roller } from './rng';
import type { Settings } from './settings';
import type { BattleEvent } from './events';
import { BUILTIN_STATUSES } from './statuses';
import type { FlowRequest } from './passives';
import type { DeckState, PatternState } from './deck';
import { emptyTurnState, type TurnState } from './turn';

export interface BattleState {
  turn: number;
  /** 種子亂數目前的狀態 */
  rng: number;
  settings: Settings;
  /** 單位定義（不變） */
  defs: Record<string, UnitDef>;
  skills: Record<string, AttackSkill>;
  defenses: Record<string, DefenseSkill>;
  /** 狀態詞條定義（內建＋內容包） */
  statusDefs: Record<string, StatusDef>;
  /** 技能組定義 */
  skillSets: Record<string, SkillSet>;
  /** 每個單位目前啟用的技能組 */
  activeSets: Record<string, string[]>;
  /** 本回合擲出的速度 */
  speeds: Record<string, number>;
  /** 每個單位的牌堆（issue #13） */
  decks: Record<string, DeckState>;
  /** 每個單位的固定輪替狀態 */
  patterns: Record<string, PatternState>;
  /** 這回合的行動格、速度、計畫（issue #14） */
  turnState: TurnState;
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
  /** 被動連鎖深度（防止無限觸發） */
  depth: number;
  /** 被動要求的回合流程效果（換速度、追加行動、轉階段……），由回合流程處理 */
  requests: FlowRequest[];
}

export function makeCtx(s: BattleState, roller: Roller): Ctx {
  return { s, roller, events: [], depth: 0, requests: [] };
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
    statuses: {},
    pending: [],
    counters: {},
    turnCounters: [],
    resources: {},
    triggers: {},
  };
}

export interface BattleSetup {
  settings: Settings;
  units: UnitDef[];
  skills: AttackSkill[];
  defenses: DefenseSkill[];
  seed: number;
  /** 自訂狀態（同 id 蓋過內建） */
  statuses?: StatusDef[];
  skillSets?: SkillSet[];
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
    statusDefs: Object.fromEntries([...BUILTIN_STATUSES, ...(setup.statuses ?? [])].map((d) => [d.id, d])),
    skillSets: Object.fromEntries((setup.skillSets ?? []).map((k) => [k.id, k])),
    activeSets: {},
    speeds: {},
    decks: {},
    turnState: emptyTurnState(),
    patterns: Object.fromEntries(setup.units.filter((u) => u.pattern).map((u) => [u.id, { name: u.pattern!, index: 0, next: null }])),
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
