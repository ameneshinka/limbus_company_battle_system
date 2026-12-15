// 行動紀錄、回放、回上一步、匯出（issue #2）
//
// 整場戰鬥 = 初始狀態 + 動作清單。任何時候的畫面都是「從初始狀態把動作一個一個重做」得到的，
// 所以回上一步＝拿掉最後一個動作再重做；KP 改骰子＝在那個動作上加覆寫再重做。

import type { BattleEvent } from './events';
import { Roller, type RollRecord } from './rng';
import type { BattleState, Ctx } from './state';
import { canAct, def, defense, makeCtx, skill, unit } from './state';
import { beginUse, resolveAttack, resolveClash, useSkill } from './combat';
import { addStatus, expireTurnStatuses, fireAll, releasePending, setCounter } from './passives';
import { decksTurnStart, enhance, patternTurnEnd, patternTurnStart, pickCard } from './deck';
import { applyPendingSets, buildSlots, hitExtras, planExtras, processRequests, resolveTurn, setPlan, setSlotSpeed, type Plan } from './turn';
import { applyDamage, staggerTurnEnd } from './damage';
import { addSp, sanityTurnEnd, sanityTurnStart } from './sanity';

export interface SkillRef {
  unit: string;
  skill: string;
}

export type Action =
  | { type: 'turnStart' }
  | { type: 'turnEnd' }
  | { type: 'clash'; a: SkillRef; b: SkillRef }
  | { type: 'attack'; attacker: string; skill: string; target: string }
  | { type: 'armDefense'; unit: string; defense: string }
  | { type: 'fixedDamage'; unit: string; amount: number; source: string; canStagger?: boolean }
  | { type: 'kpSet'; unit: string; field: 'hp' | 'sp' | 'shield' | 'staggerLevel' | 'dead'; value: number | boolean }
  | { type: 'addStatus'; unit: string; status: string; potency: number; count: number }
  | { type: 'pickCard'; unit: string; skill: string }
  | { type: 'plan'; slot: string; plan: Plan }
  | { type: 'setSpeed'; slot: string; speed: number }
  | { type: 'resolveTurn' }
  | { type: 'enhance'; unit: string; skill: string; replaces?: string; mode?: 'replace' | 'add'; count?: number }
  | { type: 'note'; text: string };

/** 紀錄裡的一筆：動作＋KP 對這個動作裡第幾次擲骰的覆寫 */
export interface LogEntry {
  action: Action;
  /** { 擲骰編號: 值 }，硬幣 1＝正面 0＝反面 */
  overrides?: Record<number, number>;
}

export interface Battle {
  format: 'clash-battle@1';
  initial: BattleState;
  log: LogEntry[];
}

export interface StepResult {
  state: BattleState;
  events: BattleEvent[];
  rolls: RollRecord[];
}

export function newBattle(initial: BattleState): Battle {
  return { format: 'clash-battle@1', initial: structuredClone(initial), log: [] };
}

/** 對一個狀態做一個動作（不會改到傳進來的狀態） */
export function step(state: BattleState, entry: LogEntry): StepResult {
  const s = structuredClone(state);
  const roller = new Roller(s.rng, entry.overrides ?? {});
  const ctx: Ctx = makeCtx(s, roller);
  apply(ctx, entry.action);
  processRequests(ctx);
  s.rng = roller.rngState;
  checkResult(ctx);
  return { state: s, events: ctx.events, rolls: roller.records };
}

function apply(ctx: Ctx, a: Action): void {
  const s = ctx.s;
  switch (a.type) {
    case 'turnStart': {
      s.turn += 1;
      s.turnState.phase = 'between';
      s.turnState.slots = [];
      s.turnState.speedFixed = {};
      s.turnState.ended = false;
      ctx.events.push({ kind: 'turnStart', turn: s.turn });
      s.armedDefenses = {};
      for (const id of s.order) {
        const u = unit(s, id);
        u.shield = 0; // 上回合的護盾清空
        u.actionsCancelled = u.dead || u.staggerLevel > 0;
      }
      for (const id of s.order) {
        const u = unit(s, id);
        for (const c of u.turnCounters) setCounter(ctx, id, c, 0);
      }
      sanityTurnStart(ctx);
      for (const id of s.order) {
        const u = unit(s, id);
        if (u.panicked) u.actionsCancelled = true;
      }
      applyPendingSets(ctx);
      patternTurnStart(ctx);
      decksTurnStart(ctx);
      releasePending(ctx);
      if (s.turn === 1) fireAll(ctx, 'battleStart');
      fireAll(ctx, 'turnStart');
      processRequests(ctx);
      // 行動格成長、每格擲速度
      buildSlots(ctx);
      return;
    }
    case 'turnEnd': {
      ctx.events.push({ kind: 'turnEnd', turn: s.turn });
      s.turnState.phase = 'between';
      fireAll(ctx, 'turnEnd');
      expireTurnStatuses(ctx);
      patternTurnEnd(ctx);
      staggerTurnEnd(ctx);
      sanityTurnEnd(ctx);
      return;
    }
    case 'clash': {
      const ua = unit(s, a.a.unit);
      const ub = unit(s, a.b.unit);
      if (ua.dead || ub.dead) return note(ctx, '有一方已陣亡，拚點取消');
      if (!canAct(ua) || !canAct(ub)) return note(ctx, '有一方這回合不能行動，拚點取消');
      const ka = useSkill(ctx, a.a.unit, skill(s, a.a.skill));
      const kb = useSkill(ctx, a.b.unit, skill(s, a.b.skill));
      beginUse(ctx, ka, kb.unit, kb);
      beginUse(ctx, kb, ka.unit, ka);
      resolveClash(ctx, ka, kb);
      return;
    }
    case 'attack': {
      if (!canAct(unit(s, a.attacker))) return note(ctx, '攻擊者這回合不能行動，攻擊取消');
      const k = useSkill(ctx, a.attacker, skill(s, a.skill));
      beginUse(ctx, k, a.target);
      const extras = planExtras(ctx, null, k, a.target);
      resolveAttack(ctx, k, a.target, 0, { allowDefense: true });
      hitExtras(ctx, k, extras);
      return;
    }
    case 'armDefense': {
      if (!def(s, a.unit).defenses.includes(a.defense)) throw new Error(`「${a.unit}」沒有防禦技能「${a.defense}」`);
      defense(s, a.defense);
      (s.armedDefenses[a.unit] ??= []).push(a.defense);
      return;
    }
    case 'fixedDamage': {
      ctx.events.push({ kind: 'fixedDamage', unit: a.unit, amount: a.amount, source: a.source });
      applyDamage(ctx, a.unit, a.amount, { source: null, canStagger: a.canStagger ?? false });
      return;
    }
    case 'kpSet': {
      const u = unit(s, a.unit);
      const from = u[a.field];
      if (a.field === 'sp' && typeof a.value === 'number') {
        addSp(ctx, a.unit, a.value - u.sp, 'KP 修改');
      } else {
        (u as unknown as Record<string, unknown>)[a.field] = a.value;
      }
      ctx.events.push({ kind: 'kpEdit', unit: a.unit, field: a.field, from, to: a.value });
      return;
    }
    case 'addStatus': {
      addStatus(ctx, a.unit, a.status, a.potency, a.count);
      return;
    }
    case 'plan':
      setPlan(ctx, a.slot, a.plan);
      return;
    case 'setSpeed':
      setSlotSpeed(ctx, a.slot, a.speed);
      return;
    case 'resolveTurn':
      resolveTurn(ctx);
      return;
    case 'pickCard':
      pickCard(ctx, a.unit, a.skill);
      return;
    case 'enhance':
      enhance(ctx, a.unit, a.skill, { ...(a.replaces ? { replaces: a.replaces } : {}), ...(a.mode ? { mode: a.mode } : {}), ...(a.count ? { count: a.count } : {}) });
      return;
    case 'note':
      return note(ctx, a.text);
  }
}

function note(ctx: Ctx, text: string): void {
  ctx.events.push({ kind: 'note', text });
}

function checkResult(ctx: Ctx): void {
  const s = ctx.s;
  if (s.result !== 'ongoing') return;
  const alive = (side: 'ally' | 'enemy') => s.order.some((id) => def(s, id).side === side && !unit(s, id).dead);
  const hasSide = (side: 'ally' | 'enemy') => s.order.some((id) => def(s, id).side === side);
  if (hasSide('enemy') && !alive('enemy')) s.result = 'allyWin';
  else if (hasSide('ally') && !alive('ally')) s.result = 'enemyWin';
  if (s.result !== 'ongoing') {
    ctx.events.push({ kind: 'battleEnd', result: s.result });
    fireAll(ctx, 'battleEnd');
  }
}

export interface ReplayResult {
  state: BattleState;
  steps: { events: BattleEvent[]; rolls: RollRecord[] }[];
}

/** 從初始狀態把所有動作重做一遍 */
export function replay(b: Battle): ReplayResult {
  let state = b.initial;
  const steps: ReplayResult['steps'] = [];
  for (const entry of b.log) {
    const r = step(state, entry);
    state = r.state;
    steps.push({ events: r.events, rolls: r.rolls });
  }
  return { state, steps };
}

export function push(b: Battle, entry: LogEntry): Battle {
  return { ...b, log: [...b.log, entry] };
}

/** 回上一步 */
export function undo(b: Battle): Battle {
  return { ...b, log: b.log.slice(0, -1) };
}

/** KP 改第 n 個動作裡某次擲骰的結果 */
export function overrideRoll(b: Battle, entryIndex: number, rollIndex: number, value: number): Battle {
  const log = b.log.map((e, i) => (i === entryIndex ? { ...e, overrides: { ...(e.overrides ?? {}), [rollIndex]: value } } : e));
  return { ...b, log };
}

export function exportBattle(b: Battle): string {
  return JSON.stringify(b, null, 2);
}

export function importBattle(json: string): Battle {
  const b = JSON.parse(json) as Battle;
  if (b.format !== 'clash-battle@1') throw new Error('這不是拚點戰鬥的紀錄檔，或版本不符');
  return b;
}
