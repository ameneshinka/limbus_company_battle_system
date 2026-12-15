// 回合流程與拚點配對（issue #14，規格書第 4 節）、boss 轉階段（issue #15，規格書 3.5）
//
// 一回合：回合開始 → 行動格成長 → 每格擲速度 → 敵人宣告 → PL 排技能 → KP 確認 → 依速度結算 → 回合結束。
// 引擎只管規則：誰在什麼時候能做什麼。「誰按按鈕」由畫面決定。

import type { Ctx, BattleState } from './state';
import { BASE_SET } from './deck';
import { canAct, def, defense, name, skill, unit } from './state';
import { beginUse, cloneUse, randomFoe, resolveAttack, resolveClash, useSkill, type SkillUse } from './combat';
import { canTarget, fire, resolveTargets, setResource, type FlowRequest } from './passives';
import { enhance, pickCard, rebuildDeck, requestPattern, usesPattern } from './deck';

export interface Slot {
  /** 例如 "pc1#1"、"boss#2" */
  id: string;
  unit: string;
  /** 這個單位的第幾格（1 起算） */
  n: number;
  speed: number;
  plan: Plan | null;
  /** 效果追加的專用格：只能用這個技能 */
  fixedSkill?: string;
  /** 從牌堆拿的牌（改計畫時放回去） */
  card?: string;
}

export type Plan =
  | { kind: 'skill'; skill: string; target: string; extraTargets?: string[] }
  | { kind: 'defense'; defense: string }
  | { kind: 'pass' };

export type TurnPhase = 'between' | 'planning' | 'resolved';

export interface TurnState {
  phase: TurnPhase;
  slots: Slot[];
  /** 我方每人目前的行動格數 */
  slotCounts: Record<string, number>;
  /** 下一個拿到新格子的座位 */
  rotor: number;
  /** 效果設定的固定速度（這回合） */
  speedFixed: Record<string, number>;
  /** 效果追加、等建格時加入的專用格 */
  extraSlots: Record<string, { skill?: string }[]>;
  /** 「結束本回合」效果 */
  ended: boolean;
  /** 下回合開始才切換的技能組 */
  pendingSets: Record<string, { set: string; mode: 'replace' | 'add' }[]>;
}

export function emptyTurnState(): TurnState {
  return { phase: 'between', slots: [], slotCounts: {}, rotor: 0, speedFixed: {}, extraSlots: {}, ended: false, pendingSets: {} };
}

const slotOf = (s: BattleState, id: string): Slot => {
  const sl = s.turnState.slots.find((x) => x.id === id);
  if (!sl) throw new Error(`找不到行動格「${id}」`);
  return sl;
};

// ---------- 回合開始 ----------

/** 回合開始時先做：套用上回合預約的技能組切換（下回合生效並重洗） */
export function applyPendingSets(ctx: Ctx): void {
  const s = ctx.s;
  const t = s.turnState;
  for (const [uid, list] of Object.entries(t.pendingSets)) {
    for (const { set, mode } of list) {
      // 還沒換過組時，角色本身的技能算一組（BASE_SET），加組時保留
      const cur = s.activeSets[uid] ?? [BASE_SET];
      s.activeSets[uid] = mode === 'replace' ? [set] : cur.includes(set) ? cur : [...cur, set];
      ctx.events.push({ kind: 'note', text: `${name(s, uid)} ${mode === 'replace' ? '換成' : '加上'}技能組「${s.skillSets[set]?.name ?? set}」` });
    }
    if (!usesPattern(s, uid)) rebuildDeck(ctx, uid);
  }
  t.pendingSets = {};
}

/** 行動格成長：第 1 回合每人 pcStart 格；之後每回合全隊 +perTurn 格，依座位輪流給，每人上限 maxPerUnit */
function growSlots(ctx: Ctx): void {
  const s = ctx.s;
  const t = s.turnState;
  const { pcStart, perTurn, maxPerUnit } = s.settings.slots;
  const allies = s.order.filter((id) => def(s, id).side === 'ally');
  for (const id of allies) t.slotCounts[id] ??= pcStart;
  if (s.turn <= 1) return;
  for (let k = 0; k < perTurn; k++) {
    const alive = allies.filter((id) => !unit(s, id).dead);
    for (let tries = 0; tries < allies.length; tries++) {
      const id = allies[t.rotor % allies.length]!;
      t.rotor += 1;
      if (alive.includes(id) && (t.slotCounts[id] ?? 0) < maxPerUnit) {
        t.slotCounts[id] = (t.slotCounts[id] ?? 0) + 1;
        ctx.events.push({ kind: 'note', text: `${name(s, id)} 的行動格增加到 ${t.slotCounts[id]} 格` });
        break;
      }
    }
  }
}

function rollSpeed(ctx: Ctx, uid: string): number {
  const s = ctx.s;
  const fixed = s.turnState.speedFixed[uid];
  if (fixed !== undefined) return fixed;
  const [lo, hi] = def(s, uid).speed;
  const raw = ctx.roller.int(lo, hi, `${name(s, uid)} 速度`);
  return Math.max(1, raw + modsSpeed(s, uid));
}

function modsSpeed(s: BattleState, uid: string): number {
  // 加速、束縛（狀態修正的速度）＋基本修正
  let v = unit(s, uid).mods.speed;
  for (const [sid, st] of Object.entries(unit(s, uid).statuses)) {
    const m = s.statusDefs[sid]?.mods?.speed;
    if (m === undefined) continue;
    v += typeof m === 'number' ? m : m.trim() === 'potency' ? st.potency : m.trim() === '-potency' ? -st.potency : 0;
  }
  return v;
}

/** 建這回合的行動格並擲速度 */
export function buildSlots(ctx: Ctx): void {
  const s = ctx.s;
  const t = s.turnState;
  growSlots(ctx);
  t.slots = [];
  for (const id of s.order) {
    const u = unit(s, id);
    if (u.dead) continue;
    const d = def(s, id);
    const n = d.side === 'ally' ? (t.slotCounts[id] ?? s.settings.slots.pcStart) : (d.slots ?? 1);
    for (let i = 1; i <= n; i++) t.slots.push({ id: `${id}#${i}`, unit: id, n: i, speed: rollSpeed(ctx, id), plan: null });
    for (const extra of t.extraSlots[id] ?? []) {
      const i = t.slots.filter((x) => x.unit === id).length + 1;
      t.slots.push({ id: `${id}#${i}`, unit: id, n: i, speed: rollSpeed(ctx, id), plan: null, ...(extra.skill ? { fixedSkill: extra.skill } : {}) });
    }
  }
  t.extraSlots = {};
  for (const sl of t.slots) ctx.events.push({ kind: 'speed', slot: sl.id, unit: sl.unit, speed: sl.speed });
  t.phase = 'planning';
  for (const id of s.order) if (!unit(s, id).dead) fire(ctx, 'afterSpeed', { self: id });
}

// ---------- 排技能 ----------

/** 給一格排計畫（PL 排技能、KP 宣告敵人或調整都用這個）。用牌堆的單位要從亮出的牌裡挑 */
export function setPlan(ctx: Ctx, slotId: string, plan: Plan): void {
  const s = ctx.s;
  const t = s.turnState;
  if (t.phase !== 'planning') throw new Error('現在不是排技能的時候（要在回合開始之後、結算之前）');
  const sl = slotOf(s, slotId);
  const d = def(s, sl.unit);
  // 先把上次拿的牌放回去
  if (sl.card) {
    s.decks[sl.unit]?.pile.unshift(sl.card);
    delete sl.card;
  }
  if (plan.kind === 'skill') {
    if (sl.fixedSkill && plan.skill !== sl.fixedSkill) throw new Error(`${sl.id} 是專用格，只能用「${skill(s, sl.fixedSkill).name}」`);
    const sk = skill(s, plan.skill);
    const target = slotOf(s, plan.target);
    if (def(s, target.unit).side === d.side) throw new Error(`${sl.id} 不能瞄準自己人（${target.id}）`);
    if (!canTarget(s, sl.unit, target.unit)) throw new Error(`${name(s, target.unit)} 現在只能被特定的人攻擊，${name(s, sl.unit)} 打不到`);
    for (const x of plan.extraTargets ?? []) slotOf(s, x);
    if (!sl.fixedSkill && !usesPattern(s, sl.unit) && s.decks[sl.unit]) {
      pickCard(ctx, sl.unit, sk.id);
      sl.card = sk.id;
    }
    // 強制目標：宣告時改成指定對象
    let finalPlan: Plan = plan;
    if (sk.forceTarget) {
      const forced = resolveTargets(ctx, sk.forceTarget, { self: sl.unit, target: target.unit })[0];
      if (forced && forced !== target.unit && canTarget(s, sl.unit, forced)) {
        const fs = t.slots.find((x) => x.unit === forced);
        if (fs) {
          finalPlan = { ...plan, target: fs.id };
          ctx.events.push({ kind: 'note', text: `「${sk.name}」強制目標改成 ${name(s, forced)}` });
        }
      }
    }
    sl.plan = finalPlan;
  } else if (plan.kind === 'defense') {
    if (!d.defenses.includes(plan.defense)) throw new Error(`${name(s, sl.unit)} 沒有防禦技能「${plan.defense}」`);
    defense(s, plan.defense);
    sl.plan = plan;
  } else sl.plan = plan;
}

/** 手動改速度（KP） */
export function setSlotSpeed(ctx: Ctx, slotId: string, speed: number): void {
  const sl = slotOf(ctx.s, slotId);
  ctx.events.push({ kind: 'kpEdit', unit: sl.unit, field: `${slotId}.speed`, from: sl.speed, to: speed });
  sl.speed = speed;
}

// ---------- 拚點配對 ----------

export type Exchange =
  | { kind: 'clash'; a: string; b: string; speed: number }
  | { kind: 'attack'; slot: string; speed: number };

/** 依規格書 4.1 配對：互相瞄準一定拚點；速度較快的可攔截；每格最多拚一次，搶同一格時最快者得 */
export function matchClashes(s: BattleState): Exchange[] {
  const slots = s.turnState.slots.filter((x) => x.plan?.kind === 'skill');
  const target = (x: Slot) => (x.plan as Extract<Plan, { kind: 'skill' }>).target;
  // 「無法拚點」的技能不會被配對，雙方各自單方面攻擊
  const clashable = (x: Slot) => !skill(s, (x.plan as Extract<Plan, { kind: 'skill' }>).skill).traits?.unclashable;
  const paired = new Set<string>();
  const out: Exchange[] = [];
  // 1. 互相瞄準
  for (const x of slots) {
    if (paired.has(x.id) || !clashable(x)) continue;
    const y = slots.find((z) => z.id === target(x));
    if (y && !paired.has(y.id) && clashable(y) && target(y) === x.id) {
      paired.add(x.id);
      paired.add(y.id);
      out.push({ kind: 'clash', a: x.id, b: y.id, speed: Math.max(x.speed, y.speed) });
    }
  }
  // 2. 攔截：瞄準 y、但 y 打的是別人。PL 要速度比 y 快；技能無視速度則雙方都可以。搶同一格時最快者得
  const ordered = [...slots].sort((p, q) => q.speed - p.speed || tieOrder(s, p, q));
  for (const y of slots) {
    if (paired.has(y.id) || !clashable(y)) continue;
    const contender = ordered.find(
      (x) =>
        !paired.has(x.id) &&
        clashable(x) &&
        x.id !== y.id &&
        target(x) === y.id &&
        // PL 比較快可以攔截；有「無視速度」特性的技能，雙方都能強行拚點
        ((def(s, x.unit).side === 'ally' && x.speed > y.speed) || !!skill(s, (x.plan as Extract<Plan, { kind: 'skill' }>).skill).traits?.ignoreSpeedForClash),
    );
    if (contender) {
      paired.add(contender.id);
      paired.add(y.id);
      out.push({ kind: 'clash', a: contender.id, b: y.id, speed: Math.max(contender.speed, y.speed) });
    }
  }
  for (const x of slots) if (!paired.has(x.id)) out.push({ kind: 'attack', slot: x.id, speed: x.speed });
  // 依速度由快到慢
  const lead = (e: Exchange): Slot => {
    if (e.kind === 'attack') return s.turnState.slots.find((z) => z.id === e.slot)!;
    const a = s.turnState.slots.find((z) => z.id === e.a)!;
    const b = s.turnState.slots.find((z) => z.id === e.b)!;
    return a.speed >= b.speed ? a : b;
  };
  return out.sort((p, q) => q.speed - p.speed || tieOrder(s, lead(p), lead(q)));
}

/** 同速：PC 之間比 DEX，再依內容包順序 */
function tieOrder(s: BattleState, p: Slot, q: Slot): number {
  const dp = def(s, p.unit).dex ?? -1;
  const dq = def(s, q.unit).dex ?? -1;
  if (dp !== dq) return dq - dp;
  const ip = s.order.indexOf(p.unit);
  const iq = s.order.indexOf(q.unit);
  return ip !== iq ? ip - iq : p.n - q.n;
}

// ---------- 結算 ----------

function payCost(ctx: Ctx, uid: string, skillId: string): boolean {
  const cost = skill(ctx.s, skillId).cost;
  if (!cost) return true;
  const u = unit(ctx.s, uid);
  for (const [k, v] of Object.entries(cost)) {
    if ((u.resources[k] ?? 0) < v) {
      ctx.events.push({ kind: 'note', text: `${name(ctx.s, uid)} 的「${k}」不夠（要 ${v}），「${skill(ctx.s, skillId).name}」取消` });
      return false;
    }
  }
  for (const [k, v] of Object.entries(cost)) setResource(ctx, uid, k, (u.resources[k] ?? 0) - v, `「${skill(ctx.s, skillId).name}」消耗`);
  return true;
}

/** 目標陣亡時改打同陣營另一個還活著的人 */
function liveTarget(ctx: Ctx, attacker: string, targetUnit: string): string | null {
  const s = ctx.s;
  if (!unit(s, targetUnit).dead && canTarget(s, attacker, targetUnit)) return targetUnit;
  const side = def(s, targetUnit).side;
  const alive = s.order.filter((id) => def(s, id).side === side && !unit(s, id).dead && canTarget(s, attacker, id));
  if (alive.length === 0) return null;
  const pick = alive.length === 1 ? alive[0]! : alive[ctx.roller.int(0, alive.length - 1, `${name(s, attacker)} 目標陣亡，改選目標`)]!;
  ctx.events.push({ kind: 'note', text: `${name(s, targetUnit)} ${unit(s, targetUnit).dead ? '已陣亡' : '打不到'}，${name(s, attacker)} 改打 ${name(s, pick)}` });
  return pick;
}

function skillPlan(sl: Slot): Extract<Plan, { kind: 'skill' }> {
  return sl.plan as Extract<Plan, { kind: 'skill' }>;
}

/** 攻擊容量（攻擊權重）：同一個技能另外打的目標，最多 n 個；先用 PL 指定的，不夠再照座位補同陣營的 */
function extraTargets(ctx: Ctx, attacker: string, mainTarget: string, n: number, preferred: string[] = []): string[] {
  const s = ctx.s;
  if (n <= 0) return [];
  const ok = (u: string) => !unit(s, u).dead && canTarget(s, attacker, u);
  const chosen = preferred.filter((u) => u !== mainTarget && ok(u));
  const side = def(s, mainTarget).side;
  for (const id of s.order) {
    if (chosen.length >= n) break;
    if (id !== mainTarget && !chosen.includes(id) && def(s, id).side === side && ok(id)) chosen.push(id);
  }
  return [...new Set(chosen)].slice(0, n);
}

/** 使用技能時的效果跑完後，決定這次要另外打誰，並記下實際目標數 */
export function planExtras(ctx: Ctx, sl: Slot | null, use: SkillUse, mainTarget: string): string[] {
  const preferred = sl ? (skillPlan(sl).extraTargets ?? []).map((id) => slotOf(ctx.s, id).unit) : [];
  const extras = extraTargets(ctx, use.unit, mainTarget, use.weight - 1, preferred);
  use.targetCount = 1 + extras.length;
  return extras;
}

function oneSided(ctx: Ctx, sl: Slot): void {
  const s = ctx.s;
  if (!canAct(unit(s, sl.unit))) return;
  const p = skillPlan(sl);
  const tgt = liveTarget(ctx, sl.unit, slotOf(s, p.target).unit);
  if (!tgt) return;
  if (!payCost(ctx, sl.unit, p.skill)) return;
  const use = useSkill(ctx, sl.unit, skill(s, p.skill));
  beginUse(ctx, use, tgt);
  const extras = planExtras(ctx, sl, use, tgt);
  resolveAttack(ctx, use, tgt, 0, { allowDefense: true });
  hitExtras(ctx, use, extras);
}

export function hitExtras(ctx: Ctx, main: SkillUse, extras: string[]): void {
  const s = ctx.s;
  for (const x of extras) {
    if (!canAct(unit(s, main.unit))) return;
    if (unit(s, x).dead) continue;
    resolveAttack(ctx, cloneUse(main), x, 0, { allowDefense: true });
  }
}

function clash(ctx: Ctx, aId: string, bId: string): void {
  const s = ctx.s;
  const a = slotOf(s, aId);
  const b = slotOf(s, bId);
  const okA = canAct(unit(s, a.unit));
  const okB = canAct(unit(s, b.unit));
  if (!okA || !okB) {
    // 一方不能動：另一方改成單方面攻擊
    if (okA) oneSided(ctx, a);
    else if (okB) oneSided(ctx, b);
    return;
  }
  const payA = payCost(ctx, a.unit, skillPlan(a).skill);
  const payB = payCost(ctx, b.unit, skillPlan(b).skill);
  if (!payA || !payB) {
    if (payA) {
      const use = useSkill(ctx, a.unit, skill(s, skillPlan(a).skill));
      beginUse(ctx, use, b.unit);
      resolveAttack(ctx, use, b.unit, 0, { allowDefense: true });
    } else if (payB) {
      const use = useSkill(ctx, b.unit, skill(s, skillPlan(b).skill));
      beginUse(ctx, use, a.unit);
      resolveAttack(ctx, use, a.unit, 0, { allowDefense: true });
    }
    return;
  }
  const ka = useSkill(ctx, a.unit, skill(s, skillPlan(a).skill));
  const kb = useSkill(ctx, b.unit, skill(s, skillPlan(b).skill));
  beginUse(ctx, ka, kb.unit, kb);
  beginUse(ctx, kb, ka.unit, ka);
  const extrasA = planExtras(ctx, a, ka, kb.unit);
  const extrasB = planExtras(ctx, b, kb, ka.unit);
  const r = resolveClash(ctx, ka, kb);
  const winSlot = r.winner === ka ? a : b;
  if (!unit(s, winSlot.unit).dead) hitExtras(ctx, r.winner, r.winner === ka ? extrasA : extrasB);
}

/** KP 按「結算」：防禦技能啟動，然後依速度由快到慢處理每組拚點或單方面攻擊 */
export function resolveTurn(ctx: Ctx): void {
  const s = ctx.s;
  const t = s.turnState;
  if (t.phase !== 'planning') throw new Error('這回合還沒開始，或已經結算過了');
  for (const sl of t.slots) {
    if (sl.plan?.kind === 'defense' && canAct(unit(s, sl.unit))) (s.armedDefenses[sl.unit] ??= []).push(sl.plan.defense);
  }
  const plan = matchClashes(s);
  for (const e of plan) {
    if (t.ended || battleOver(s)) break;
    if (e.kind === 'clash') clash(ctx, e.a, e.b);
    else oneSided(ctx, slotOf(s, e.slot));
    processRequests(ctx);
  }
  if (t.ended) ctx.events.push({ kind: 'note', text: '本回合被效果結束，剩下的行動取消' });
  t.phase = 'resolved';
}

function battleOver(s: BattleState): boolean {
  const alive = (side: 'ally' | 'enemy') => s.order.some((id) => def(s, id).side === side && !unit(s, id).dead);
  return !alive('ally') || !alive('enemy');
}

// ---------- 回合流程效果 ----------

/** 處理被動要求的回合流程效果：設定速度、追加行動、結束本回合、強化、換輪替清單、換技能組 */
export function processRequests(ctx: Ctx): void {
  const s = ctx.s;
  const t = s.turnState;
  let guard = 0;
  while (ctx.requests.length > 0 && guard++ < 100) {
    const r = ctx.requests.shift() as FlowRequest;
    const e = r.effect;
    if ('enhance' in e) {
      enhance(ctx, r.unit, e.enhance, { ...(e.replaces ? { replaces: e.replaces } : {}), ...(e.mode ? { mode: e.mode } : {}), ...(e.count ? { count: e.count } : {}) });
    } else if ('pattern' in e) {
      requestPattern(ctx, r.unit, e.pattern);
    } else if ('skillSet' in e) {
      if (!s.skillSets[e.skillSet]) throw new Error(`沒有叫「${e.skillSet}」的技能組`);
      (t.pendingSets[r.unit] ??= []).push({ set: e.skillSet, mode: e.mode });
      ctx.events.push({ kind: 'note', text: `${name(s, r.unit)} 下回合開始${e.mode === 'replace' ? '換成' : '加上'}技能組「${s.skillSets[e.skillSet]!.name ?? e.skillSet}」` });
    } else if ('setSpeed' in e) {
      const v = Math.max(1, Math.round(Number(e.setSpeed)));
      for (const id of r.targets.length ? r.targets : [r.unit]) {
        t.speedFixed[id] = v;
        for (const sl of t.slots) if (sl.unit === id) sl.speed = v;
        ctx.events.push({ kind: 'note', text: `${name(s, id)} 的速度設為 ${v}` });
      }
    } else if ('endTurn' in e) {
      t.ended = true;
    } else if ('addSlot' in e) {
      const n = Math.max(1, Math.round(Number(e.addSlot.count ?? 1)));
      for (let i = 0; i < n; i++) {
        if (t.phase === 'between') (t.extraSlots[r.unit] ??= []).push(e.addSlot.skill ? { skill: e.addSlot.skill } : {});
        else if (t.phase === 'planning' && !t.slots.some((x) => x.plan)) {
          const k = t.slots.filter((x) => x.unit === r.unit).length + 1;
          const sl: Slot = { id: `${r.unit}#${k}`, unit: r.unit, n: k, speed: rollSpeed(ctx, r.unit), plan: null, ...(e.addSlot.skill ? { fixedSkill: e.addSlot.skill } : {}) };
          t.slots.push(sl);
          ctx.events.push({ kind: 'speed', slot: sl.id, unit: sl.unit, speed: sl.speed });
        } else ctx.events.push({ kind: 'note', text: `${name(s, r.unit)} 的追加行動格來不及加進這回合` });
      }
    } else if ('useSkill' in e) {
      // 立刻使用技能（例如閃避成功後反擊）
      const u = unit(s, r.unit);
      const tgt = r.targets[0] ?? randomFoe(ctx, r.unit);
      if (u.dead || !tgt || unit(s, tgt).dead) continue;
      const use: SkillUse = useSkill(ctx, r.unit, skill(s, e.useSkill));
      ctx.events.push({ kind: 'note', text: `${name(s, r.unit)} 立刻使用「${use.skillName}」` });
      beginUse(ctx, use, tgt);
      const extras = planExtras(ctx, null, use, tgt);
      resolveAttack(ctx, use, tgt, 0, { allowDefense: true, allowCounter: false });
      for (const x of extras) {
        if (u.dead) break;
        if (!unit(s, x).dead) resolveAttack(ctx, cloneUse(use), x, 0, { allowDefense: true, allowCounter: false });
      }
    }
  }
}

/** 給畫面用：每個敵人格的建議（輪替清單照順序，牌堆用亮出的第 1 張；目標選第一個我方格） */
export function suggestPlans(s: BattleState, side: 'ally' | 'enemy'): { slot: string; plan: Plan }[] {
  const t = s.turnState;
  const foes = t.slots.filter((x) => def(s, x.unit).side !== side && !unit(s, x.unit).dead);
  const out: { slot: string; plan: Plan }[] = [];
  const used: Record<string, number> = {};
  for (const sl of t.slots) {
    if (def(s, sl.unit).side !== side || sl.plan) continue;
    const i = used[sl.unit] ?? 0;
    used[sl.unit] = i + 1;
    let sk = sl.fixedSkill;
    if (!sk && usesPattern(s, sl.unit)) {
      const p = s.patterns[sl.unit]!;
      const rows = def(s, sl.unit).patterns?.[p.name] ?? [];
      sk = rows.length ? rows[p.index % rows.length]?.[i] : undefined;
    }
    if (!sk) sk = s.decks[sl.unit]?.pile[0] ?? def(s, sl.unit).skills[0];
    const mine = foes.filter((f) => canTarget(s, sl.unit, f.unit));
    const tgt = mine[out.length % Math.max(1, mine.length)];
    // 輪替清單裡也可以排防禦技能（例如這格固定閃避）
    if (sk && def(s, sl.unit).defenses.includes(sk) && !s.skills[sk]) out.push({ slot: sl.id, plan: { kind: 'defense', defense: sk } });
    else if (sk && tgt) out.push({ slot: sl.id, plan: { kind: 'skill', skill: sk, target: tgt.id } });
  }
  return out;
}
