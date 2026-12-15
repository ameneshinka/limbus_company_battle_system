// 被動積木引擎（issue #11）與狀態的施加、移除、修正（issue #12）

import type { Block, Condition, Effect, HookName, Selector } from './blocks';
import { FLOW_EFFECTS } from './blocks';
import { evalExpr, ExprError, type Expr } from './expr';
import type { DamageType, Modifiers, StatusDef } from './model';
import { emptyModifiers } from './model';
import type { BattleState, Ctx } from './state';
import { def, unit, name } from './state';
import type { CoinSlot, SkillUse } from './combat';
import { addSp } from './sanity';
import { applyDamage, checkStagger } from './damage';
import { thresholdHp } from './coc';

/** 觸發時的現場：誰的被動（self）、對手是誰（target）、正在用的技能、硬幣、這一擊…… */
export interface HookScope {
  self: string;
  target?: string | null;
  use?: SkillUse;
  oppUse?: SkillUse;
  coin?: CoinSlot;
  heads?: boolean;
  /** 本枚硬幣額外威力（coinPower 效果加在這裡） */
  coinExtra?: { power: number };
  clashCount?: number;
  power?: number;
  damage?: number;
  /** 這一擊是暴擊（命中前就已經決定） */
  crit?: boolean;
  /** 這一擊來自不可碎的硬幣 */
  hitUnbreakable?: boolean;
  /** 這一擊的額外修正（damageMult、shieldDamageMult 加在這裡） */
  hit?: { mult: number; shieldMult: number };
  /** 狀態相關觸發：哪個狀態 */
  statusId?: string;
  /** 失衡時：可以取消這次失衡 */
  staggerCancel?: { cancel: boolean };
  /** 防禦成功時：用的是哪個防禦技能 */
  defenseKind?: string;
}

/** 回合流程類效果，交給回合流程處理 */
export interface FlowRequest {
  unit: string;
  effect: Effect;
  /** 已經選好的對象 */
  targets: string[];
}

const MAX_DEPTH = 24;

// ---------- 狀態 ----------

export function statusDef(s: BattleState, id: string): StatusDef {
  const d = s.statusDefs[id];
  if (!d) throw new Error(`找不到狀態「${id}」`);
  return d;
}

function statusCap(s: BattleState, d: StatusDef): number {
  if (d.cap !== undefined) return d.cap;
  if (d.id === 'charge') return s.settings.status.chargeCap;
  return s.settings.status.defaultCap;
}

/**
 * 狀態、計數器、資源的所有增減都走這幾個函式，每次有變就記一筆事件，
 * 戰鬥紀錄才能逐筆顯示（任何狀態都一樣，包括內容包自訂的）。
 */
function logStatus(ctx: Ctx, unitId: string, statusId: string, prevPotency: number, prevCount: number): void {
  const now = unit(ctx.s, unitId).statuses[statusId];
  const potency = now?.potency ?? 0;
  const count = now?.count ?? 0;
  if (potency === prevPotency && count === prevCount) return;
  ctx.events.push({ kind: 'status', unit: unitId, status: statusId, potency, count, prevPotency, prevCount });
}

/** 設定計數器的值；有變就記一筆 */
export function setCounter(ctx: Ctx, unitId: string, name: string, value: number): void {
  const u = unit(ctx.s, unitId);
  const from = u.counters[name] ?? 0;
  u.counters[name] = value;
  if (value !== from) ctx.events.push({ kind: 'counterChange', unit: unitId, counter: name, from, to: value });
}

/** 設定資源的值；有變就記一筆 */
export function setResource(ctx: Ctx, unitId: string, name: string, value: number, reason?: string): void {
  const u = unit(ctx.s, unitId);
  const from = u.resources[name] ?? 0;
  u.resources[name] = value;
  if (value !== from) ctx.events.push({ kind: 'resourceChange', unit: unitId, resource: name, from, to: value, ...(reason ? { reason } : {}) });
}

/** 施加（或減少）狀態。新施加時：只給強度就層數 1，只給層數就強度 1 */
export function addStatus(ctx: Ctx, unitId: string, statusId: string, potency: number, count: number, source?: string): void {
  const s = ctx.s;
  const u = unit(s, unitId);
  if (u.dead) return;
  const d = statusDef(s, statusId);
  const cap = statusCap(s, d);
  const cur = u.statuses[statusId];
  potency = Math.trunc(potency);
  count = Math.trunc(count);
  if (!cur) {
    if (potency <= 0 && count <= 0) return;
    const p = Math.min(cap, potency > 0 ? potency : 1);
    const c = d.potencyOnly ? 1 : Math.min(cap, count > 0 ? count : 1);
    u.statuses[statusId] = { potency: p, count: c, ...(source ? { source } : {}) };
    logStatus(ctx, unitId, statusId, 0, 0);
    fire(ctx, 'statusApplied', { self: unitId, statusId });
    return;
  }
  const before = { p: cur.potency, c: cur.count };
  if (source) cur.source = source;
  cur.potency = Math.min(cap, cur.potency + potency);
  if (!d.potencyOnly) cur.count = Math.min(cap, cur.count + count);
  if (cur.potency <= 0 || cur.count <= 0) {
    // 減到 0：直接記「消失」這一筆，不另外記一筆 0
    cur.potency = before.p;
    cur.count = before.c;
    removeStatus(ctx, unitId, statusId);
    return;
  }
  logStatus(ctx, unitId, statusId, before.p, before.c);
  if (potency > 0 || count > 0) fire(ctx, 'statusApplied', { self: unitId, statusId });
}

export function setStatus(ctx: Ctx, unitId: string, statusId: string, potency: number | undefined, count: number | undefined): void {
  const u = unit(ctx.s, unitId);
  const cur = u.statuses[statusId];
  if (!cur) {
    addStatus(ctx, unitId, statusId, potency ?? 1, count ?? 1);
    return;
  }
  const cap = statusCap(ctx.s, statusDef(ctx.s, statusId));
  const nextP = potency !== undefined ? Math.min(cap, Math.trunc(potency)) : cur.potency;
  const nextC = count !== undefined && !statusDef(ctx.s, statusId).potencyOnly ? Math.min(cap, Math.trunc(count)) : cur.count;
  if (nextP <= 0 || nextC <= 0) {
    removeStatus(ctx, unitId, statusId);
    return;
  }
  const before = { p: cur.potency, c: cur.count };
  cur.potency = nextP;
  cur.count = nextC;
  logStatus(ctx, unitId, statusId, before.p, before.c);
}

export function removeStatus(ctx: Ctx, unitId: string, statusId: string): void {
  const u = unit(ctx.s, unitId);
  const cur = u.statuses[statusId];
  if (!cur) return;
  delete u.statuses[statusId];
  logStatus(ctx, unitId, statusId, cur.potency, cur.count);
  fire(ctx, 'statusZero', { self: unitId, statusId });
}

/** 預約下回合發放 */
export function queueStatus(ctx: Ctx, unitId: string, statusId: string, potency: number, count: number, source?: string): void {
  statusDef(ctx.s, statusId);
  unit(ctx.s, unitId).pending.push({ status: statusId, potency, count, ...(source ? { source } : {}) });
}

/** 回合開始：發放預約的狀態 */
export function releasePending(ctx: Ctx): void {
  for (const id of ctx.s.order) {
    const u = unit(ctx.s, id);
    const list = u.pending;
    u.pending = [];
    for (const p of list) addStatus(ctx, id, p.status, p.potency, p.count, p.source);
  }
}

/** 回合結束：只持續一回合的狀態移除 */
export function expireTurnStatuses(ctx: Ctx): void {
  for (const id of ctx.s.order) {
    const u = unit(ctx.s, id);
    for (const sid of Object.keys(u.statuses)) {
      if (ctx.s.statusDefs[sid]?.duration === 'turn') removeStatus(ctx, id, sid);
    }
  }
}

/** 單位目前的數值修正＝基本修正＋身上狀態給的修正（傷害類型限定的狀態只在對應傷害時算） */
export function modsOf(s: BattleState, unitId: string, damageType?: DamageType): Modifiers {
  const u = unit(s, unitId);
  const m: Modifiers = { ...emptyModifiers(), ...u.mods };
  for (const [sid, st] of Object.entries(u.statuses)) {
    const d = s.statusDefs[sid];
    if (!d?.mods) continue;
    if (d.damageTypes && (!damageType || !d.damageTypes.includes(damageType))) continue;
    for (const [k, e] of Object.entries(d.mods) as [keyof Modifiers, Expr][]) {
      m[k] += evalExpr(e, (n) => (n === 'potency' ? st.potency : n === 'count' ? st.count : badVar(n)));
    }
  }
  return m;
}

function badVar(n: string): never {
  throw new ExprError(`狀態修正的算式只能用 potency、count，不能用「${n}」`);
}

// ---------- 觸發 ----------

interface Source {
  key: string;
  block: Block;
  /** 狀態的積木：綁定這個狀態的強度與層數 */
  statusId?: string;
}

function collect(s: BattleState, scope: HookScope, hook: HookName): Source[] {
  const out: Source[] = [];
  const u = s.units[scope.self];
  const d = s.defs[scope.self];
  if (!u || !d) return out;
  const add = (prefix: string, blocks: Block[] | undefined, statusId?: string) =>
    blocks?.forEach((b, i) => {
      if (b.on === hook) out.push({ key: `${scope.self}|${prefix}|${i}`, block: b, ...(statusId ? { statusId } : {}) });
    });
  add('passive', d.passives);
  for (const setId of s.activeSets[scope.self] ?? []) add(`set:${setId}`, s.skillSets[setId]?.passives);
  if (scope.use && scope.use.unit === scope.self) {
    const sk = s.skills[scope.use.skillId] ?? s.defenses[scope.use.skillId];
    add(`skill:${scope.use.skillId}`, sk?.effects);
    if (scope.coin) add(`coin:${scope.use.skillId}:${scope.coin.index}`, scope.coin.coin.effects);
  }
  for (const sid of Object.keys(u.statuses)) add(`status:${sid}`, s.statusDefs[sid]?.blocks, sid);
  return out;
}

/** 觸發某個掛鉤點：跑 self 身上所有符合的積木 */
export function fire(ctx: Ctx, hook: HookName, scope: HookScope): void {
  const s = ctx.s;
  if (!s.units[scope.self] || (s.units[scope.self]!.dead && hook !== 'death')) return;
  ctx.depth = (ctx.depth ?? 0) + 1;
  try {
    if (ctx.depth > MAX_DEPTH) {
      ctx.events.push({ kind: 'note', text: `被動連鎖太深，停止觸發（${hook}），請 KP 確認` });
      return;
    }
    for (const src of collect(s, scope, hook)) {
      runBlock(ctx, src, scope);
      if (s.units[scope.self]!.dead && hook !== 'death') break;
    }
  } finally {
    ctx.depth -= 1;
  }
}

/** 對每個活著的單位觸發一次（回合開始、回合結束這類全場掛鉤） */
export function fireAll(ctx: Ctx, hook: HookName): void {
  for (const id of ctx.s.order) if (!unit(ctx.s, id).dead) fire(ctx, hook, { self: id });
}

/** 血量跨過 X% 的被動 */
export function fireHpBelow(ctx: Ctx, unitId: string, before: number, after: number): void {
  const s = ctx.s;
  const d = def(s, unitId);
  const candidates = [...(d.passives ?? []), ...(s.activeSets[unitId] ?? []).flatMap((id) => s.skillSets[id]?.passives ?? [])];
  if (!candidates.some((b) => b.on === 'hpBelow')) return;
  for (const src of collect(s, { self: unitId }, 'hpBelow')) {
    const pct = src.block.pct ?? 50;
    const line = (d.maxHp * pct) / 100;
    if (before > line && after <= line) runBlock(ctx, src, { self: unitId });
  }
}

function runBlock(ctx: Ctx, src: Source, scope: HookScope): void {
  const s = ctx.s;
  const u = unit(s, scope.self);
  const b = src.block;
  const binding = src.statusId ? u.statuses[src.statusId] : undefined;
  if (src.statusId && !binding) return;
  const sc: HookScope = src.statusId ? { ...scope, statusId: src.statusId } : scope;
  if (b.limit) {
    const t = u.triggers[src.key];
    const turnN = t && t.turn === s.turn ? t.n : 0;
    if (b.limit.perTurn !== undefined && turnN >= b.limit.perTurn) return;
    if (b.limit.perBattle !== undefined && (t?.total ?? 0) >= b.limit.perBattle) return;
  }
  if (b.if !== undefined && !test(ctx, b.if, sc, binding)) return;
  if (b.limit) {
    const t = u.triggers[src.key];
    const turnN = t && t.turn === s.turn ? t.n : 0;
    u.triggers[src.key] = { turn: s.turn, n: turnN + 1, total: (t?.total ?? 0) + 1 };
  }
  for (const e of b.do) {
    if (u.dead && b.on !== 'death') break;
    runEffect(ctx, e, sc, binding);
  }
}

// ---------- 數值與條件 ----------

type Binding = { potency: number; count: number } | undefined;

function unitStat(ctx: Ctx, id: string | null | undefined, path: string[]): number {
  if (!id) return 0;
  const s = ctx.s;
  const u = s.units[id];
  const d = s.defs[id];
  if (!u || !d) return 0;
  const [head, a, b] = path;
  switch (head) {
    case 'hp': return u.hp;
    case 'maxHp': return d.maxHp;
    case 'hpPct': return (u.hp / d.maxHp) * 100;
    case 'missingHpPct': return 100 - (u.hp / d.maxHp) * 100;
    case 'sp': return u.sp;
    case 'shield': return u.shield;
    case 'staggerLevel': return u.staggerLevel;
    case 'staggered': return u.staggerLevel > 0 ? 1 : 0;
    case 'dead': return u.dead ? 1 : 0;
    case 'panicked': return u.panicked ? 1 : 0;
    case 'hasSanity': return d.sanity.enabled ? 1 : 0;
    case 'isAlly': return d.side === 'ally' ? 1 : 0;
    case 'isEnemy': return d.side === 'enemy' ? 1 : 0;
    case 'speed': return s.speeds[id] ?? 0;
    case 'status': {
      if (!a) break;
      const st = u.statuses[a];
      if (b === 'has') return st ? 1 : 0;
      if (b === 'count') return st?.count ?? 0;
      return st?.potency ?? 0;
    }
    case 'counter': return a ? (u.counters[a] ?? 0) : 0;
    case 'resource': return a ? (u.resources[a] ?? 0) : 0;
  }
  throw new ExprError(`不認得「${path.join('.')}」，可用：hp、maxHp、hpPct、missingHpPct、sp、shield、staggerLevel、speed、status.狀態.potency／count／has、counter.名稱、resource.名稱`);
}

function lookupFor(ctx: Ctx, scope: HookScope, binding: Binding) {
  return (n: string): number => {
    if (n === 'potency') return binding?.potency ?? 0;
    if (n === 'count') return binding?.count ?? 0;
    if (n === 'turn') return ctx.s.turn;
    if (n === 'clashCount') return scope.clashCount ?? 0;
    if (n === 'power') return scope.power ?? 0;
    if (n === 'damage') return scope.damage ?? 0;
    if (n === 'heads') return scope.heads ? 1 : 0;
    if (n === 'coinIndex') return scope.coin ? scope.coin.index + 1 : 0;
    if (n === 'crit') return scope.crit ? 1 : 0;
    if (n === 'unbreakable') return scope.hitUnbreakable ? 1 : 0;
    if (n === 'attackWeight') return (scope.use ?? scope.oppUse)?.weight ?? 0;
    if (n === 'targets') return (scope.use ?? scope.oppUse)?.targetCount ?? 0;
    const parts = n.split('.');
    if (parts[0] === 'self') return unitStat(ctx, scope.self, parts.slice(1));
    if (parts[0] === 'target') return unitStat(ctx, scope.target, parts.slice(1));
    if (parts[0] === 'counter') return unit(ctx.s, scope.self).counters[parts[1] ?? ''] ?? 0;
    if (parts[0] === 'resource') return unit(ctx.s, scope.self).resources[parts[1] ?? ''] ?? 0;
    throw new ExprError(`算式裡不認得「${n}」`);
  };
}

export function value(ctx: Ctx, e: Expr | undefined, scope: HookScope, binding?: Binding): number {
  if (e === undefined) return 0;
  return evalExpr(e, lookupFor(ctx, scope, binding));
}

function test(ctx: Ctx, c: Condition, scope: HookScope, binding: Binding): boolean {
  if (typeof c === 'number' || typeof c === 'string') return value(ctx, c, scope, binding) !== 0;
  if ('all' in c) return c.all.every((x) => test(ctx, x, scope, binding));
  if ('any' in c) return c.any.some((x) => test(ctx, x, scope, binding));
  if ('not' in c) return !test(ctx, c.not, scope, binding);
  if ('hasStatus' in c) {
    const who = c.who === 'target' ? scope.target : scope.self;
    const st = who ? ctx.s.units[who]?.statuses[c.hasStatus] : undefined;
    return !!st && st.potency >= (c.min !== undefined ? value(ctx, c.min, scope, binding) : 1);
  }
  if ('coin' in c) return c.coin === 'heads' ? scope.heads === true : scope.heads === false;
  if ('chance' in c) return ctx.roller.chance(value(ctx, c.chance, scope, binding) / 100, `${name(ctx.s, scope.self)} 被動機率判定`);
  if ('skillTag' in c) {
    const use = c.who === 'target' ? scope.oppUse : scope.use;
    if (!use) return false;
    const sk = ctx.s.skills[use.skillId] ?? ctx.s.defenses[use.skillId];
    return !!sk?.tags?.includes(c.skillTag);
  }
  if ('statusIs' in c) return scope.statusId === c.statusIs;
  if ('damageType' in c) {
    const use = c.who === 'target' ? scope.oppUse : scope.use;
    return use?.damageType === c.damageType;
  }
  return false;
}

// ---------- 對象 ----------

function pool(ctx: Ctx, self: string, p: string): string[] {
  const s = ctx.s;
  const side = def(s, self).side;
  const alive = s.order.filter((id) => !unit(s, id).dead);
  switch (p) {
    case 'allies': return alive.filter((id) => def(s, id).side === side);
    case 'alliesExceptSelf': return alive.filter((id) => def(s, id).side === side && id !== self);
    case 'enemies': return alive.filter((id) => def(s, id).side !== side);
    default: return alive;
  }
}

export function resolveTargets(ctx: Ctx, sel: Selector | undefined, scope: HookScope, binding?: Binding): string[] {
  const s = ctx.s;
  const sl = sel ?? 'self';
  if (sl === 'self') return [scope.self];
  if (sl === 'target') return scope.target && s.units[scope.target] && !unit(s, scope.target).dead ? [scope.target] : [];
  if (typeof sl === 'string') return pool(ctx, scope.self, sl);
  if ('unit' in sl) return s.units[sl.unit] && !unit(s, sl.unit).dead ? [sl.unit] : [];
  let cands = pool(ctx, scope.self, sl.from);
  if (sl.where) cands = cands.filter((id) => test(ctx, sl.where!, { ...scope, target: id }, binding));
  const n = Math.max(1, sl.n ?? 1);
  let picked: string[] = [];
  const hpPct = (id: string) => unit(s, id).hp / def(s, id).maxHp;
  if (cands.length > 0) {
    switch (sl.pick) {
      case 'random': {
        const left = [...cands];
        while (picked.length < n && left.length > 0) {
          const i = left.length === 1 ? 0 : ctx.roller.int(0, left.length - 1, `${name(s, scope.self)} 隨機選對象`);
          picked.push(left.splice(i, 1)[0]!);
        }
        break;
      }
      case 'lowestHp': picked = [...cands].sort((a, b) => unit(s, a).hp - unit(s, b).hp).slice(0, n); break;
      case 'highestHp': picked = [...cands].sort((a, b) => unit(s, b).hp - unit(s, a).hp).slice(0, n); break;
      case 'lowestHpPct': picked = [...cands].sort((a, b) => hpPct(a) - hpPct(b)).slice(0, n); break;
      case 'highestHpPct': picked = [...cands].sort((a, b) => hpPct(b) - hpPct(a)).slice(0, n); break;
    }
  }
  if (picked.length === 0 && sl.fallback) return resolveTargets(ctx, sl.fallback, scope, binding);
  return picked;
}

// ---------- 效果 ----------

function runEffect(ctx: Ctx, e: Effect, scope: HookScope, binding: Binding): void {
  const s = ctx.s;
  const v = (x: Expr | undefined) => value(ctx, x, scope, binding);
  const to = (sel: Selector | undefined) => resolveTargets(ctx, sel, scope, binding);

  if ('status' in e) {
    const p = v(e.potency);
    const c = v(e.count);
    for (const id of to(e.to)) {
      if (e.nextTurn) queueStatus(ctx, id, e.status, p, c, scope.self);
      else addStatus(ctx, id, e.status, p, c, scope.self);
    }
  } else if ('setStatus' in e) {
    const p = e.potency !== undefined ? v(e.potency) : undefined;
    const c = e.count !== undefined ? v(e.count) : undefined;
    for (const id of to(e.to)) setStatus(ctx, id, e.setStatus, p, c);
  } else if ('removeStatus' in e) {
    for (const id of to(e.to)) removeStatus(ctx, id, e.removeStatus);
  } else if ('clearStatuses' in e) {
    for (const id of to(e.to)) {
      for (const sid of Object.keys(unit(s, id).statuses)) if (!e.keep?.includes(sid)) removeStatus(ctx, id, sid);
    }
  } else if ('swapStatus' in e) {
    const [from, into] = e.swapStatus;
    for (const id of to(e.to)) {
      const st = unit(s, id).statuses[from];
      if (!st) continue;
      const { potency, count } = st;
      delete unit(s, id).statuses[from];
      logStatus(ctx, id, from, potency, count);
      addStatus(ctx, id, into, potency, count);
    }
  } else if ('triggerStatus' in e) {
    const d = statusDef(s, e.triggerStatus);
    for (const id of to(e.to)) {
      const st = unit(s, id).statuses[e.triggerStatus];
      if (!st) continue;
      const hook = e.hook ?? 'burst';
      d.blocks?.forEach((b, i) => {
        if (b.on === hook) runBlock(ctx, { key: `${id}|status:${d.id}|${i}`, block: b, statusId: d.id }, { self: id, target: scope.self });
      });
    }
  } else if ('power' in e) {
    if (scope.use) scope.use.extra[e.kind] += v(e.power);
  } else if ('coinPower' in e) {
    if (scope.coinExtra) scope.coinExtra.power += v(e.coinPower);
  } else if ('unbreakable' in e) {
    // 擲幣、命中這類一枚一枚的時機：這一枚；使用技能時這類整個技能的時機：全部硬幣
    if (scope.coin) scope.coin.unbreakable = true;
    else if (scope.use) for (const c of scope.use.coins) c.unbreakable = true;
  } else if ('extraCoin' in e) {
    const use = scope.use;
    const n = Math.floor(v(e.extraCoin));
    if (use && n > 0) {
      const from = (e.copy ?? 1) - 1;
      const src = use.coins.find((c) => c.index === from && !c.copy);
      if (src) {
        const before = (e.before ?? from + 2) - 1;
        let at = use.coins.findIndex((c) => c.index === before && !c.copy);
        if (at < 0) at = use.coins.length;
        const copies = Array.from({ length: n }, () => ({ coin: src.coin, index: src.index, status: 'active' as const, copy: true, ...(src.unbreakable ? { unbreakable: true } : {}) }));
        use.coins.splice(at, 0, ...copies);
        ctx.events.push({ kind: 'note', text: `${name(s, use.unit)}「${use.skillName}」追加 ${n} 枚第 ${from + 1} 枚硬幣` });
      }
    }
  } else if ('attackWeight' in e) {
    if (scope.use) {
      const n = Math.trunc(v(e.attackWeight));
      scope.use.weight = Math.max(1, scope.use.weight + n);
      if (n !== 0) ctx.events.push({ kind: 'note', text: `${name(s, scope.use.unit)}「${scope.use.skillName}」攻擊容量 ${n > 0 ? '+' : ''}${n}（現在 ${scope.use.weight}）` });
    }
  } else if ('fixedDamage' in e) {
    const amount = Math.floor(v(e.fixedDamage));
    for (const id of to(e.to)) dealFixed(ctx, id, amount, scope, e.canStagger);
  } else if ('heal' in e) {
    const amount = Math.floor(v(e.heal));
    for (const id of to(e.to)) {
      const u = unit(s, id);
      const before = u.hp;
      u.hp = Math.min(def(s, id).maxHp, u.hp + Math.max(0, amount));
      if (u.hp !== before) ctx.events.push({ kind: 'heal', unit: id, amount: u.hp - before });
    }
  } else if ('shield' in e) {
    const amount = Math.floor(v(e.shield));
    for (const id of to(e.to)) {
      unit(s, id).shield = Math.max(0, unit(s, id).shield + amount);
      ctx.events.push({ kind: 'shield', unit: id, amount });
    }
  } else if ('damageMult' in e) {
    if (scope.hit) scope.hit.mult += v(e.damageMult);
  } else if ('shieldDamageMult' in e) {
    if (scope.hit) scope.hit.shieldMult += v(e.shieldDamageMult);
  } else if ('sp' in e) {
    const amount = Math.trunc(v(e.sp));
    for (const id of to(e.to)) addSp(ctx, id, amount, '效果');
  } else if ('raiseThreshold' in e) {
    const amount = v(e.raiseThreshold);
    for (const id of to(e.to)) {
      const u = unit(s, id);
      if (u.thresholds.length === 0) continue;
      u.thresholds = u.thresholds.map((t) => Math.min(99, Math.max(0, t + amount)));
      ctx.events.push({ kind: 'note', text: `${name(s, id)} 的失衡閾值 ${amount >= 0 ? '+' : ''}${amount}%` });
      if (amount > 0 && u.thresholds.some((t) => u.hp <= thresholdHp(def(s, id).maxHp, t))) checkStagger(ctx, id);
    }
  } else if ('removeThreshold' in e) {
    const n = Math.floor(v(e.removeThreshold));
    for (const id of to(e.to)) {
      const u = unit(s, id);
      if (n <= 0 || u.thresholds.length === 0) continue;
      const gone = u.thresholds.slice(0, n);
      u.thresholds = u.thresholds.slice(n);
      ctx.events.push({ kind: 'note', text: `${name(s, id)} 的失衡閾值 ${gone.map((t) => `${t}%`).join('、')} 被移除` });
    }
  } else if ('cancelStagger' in e) {
    if (scope.staggerCancel) scope.staggerCancel.cancel = true;
  } else if ('recoverStagger' in e) {
    for (const id of to(e.to)) {
      const u = unit(s, id);
      if (u.staggerLevel === 0) continue;
      u.staggerLevel = 0;
      u.staggerUntilTurn = null;
      u.actionsCancelled = u.dead || u.panicked;
      ctx.events.push({ kind: 'staggerRecover', unit: id });
    }
  } else if ('counter' in e) {
    const u = unit(s, scope.self);
    const cur = u.counters[e.counter] ?? 0;
    setCounter(ctx, scope.self, e.counter, e.set !== undefined ? v(e.set) : cur + (e.add !== undefined ? v(e.add) : 1));
    if (e.scope === 'turn' && !u.turnCounters.includes(e.counter)) u.turnCounters.push(e.counter);
  } else if ('resource' in e) {
    for (const id of to(e.to)) {
      const u = unit(s, id);
      const cur = u.resources[e.resource] ?? 0;
      let next = e.set !== undefined ? v(e.set) : cur + v(e.add ?? 1);
      if (e.max !== undefined) next = Math.min(v(e.max), next);
      setResource(ctx, id, e.resource, Math.max(0, Math.floor(next)));
    }
  } else if ('note' in e) {
    ctx.events.push({ kind: 'note', text: `${name(s, scope.self)}：${e.note}` });
  } else if (FLOW_EFFECTS.some((k) => k in e)) {
    const sel = 'to' in e ? e.to : 'target' in e ? e.target : undefined;
    const targets = sel ? to(sel as Selector) : [];
    ctx.requests.push({ unit: scope.self, effect: resolveFlowValues(ctx, e, scope, binding), targets });
  }
}

/** 回合流程效果裡的算式先算成數字 */
function resolveFlowValues(ctx: Ctx, e: Effect, scope: HookScope, binding: Binding): Effect {
  if ('setSpeed' in e) return { ...e, setSpeed: value(ctx, e.setSpeed, scope, binding) };
  if ('addSlot' in e) return { addSlot: { ...e.addSlot, count: value(ctx, e.addSlot.count ?? 1, scope, binding) } };
  return e;
}

/** 固定傷害；如果來自會造成傷害的狀態，先套狀態傷害修正 */
export function dealFixed(ctx: Ctx, targetId: string, amount: number, scope: HookScope, canStagger?: boolean): void {
  const s = ctx.s;
  if (amount <= 0 || unit(s, targetId).dead) return;
  const sd = scope.statusId ? s.statusDefs[scope.statusId] : undefined;
  let final = amount;
  let stagger = canStagger ?? true;
  let source = '效果';
  if (sd?.damaging) {
    const hit = { mult: 0, shieldMult: 0 };
    fire(ctx, 'beforeStatusDamage', { self: targetId, statusId: sd.id, hit, damage: amount });
    final = Math.max(0, Math.floor(amount * (1 + hit.mult) + 1e-9));
    if (sd.noStagger) stagger = false;
    source = sd.name;
  }
  if (final <= 0) return;
  ctx.events.push({ kind: 'fixedDamage', unit: targetId, amount: final, source });
  applyDamage(ctx, targetId, final, { source: sd ? null : scope.self === targetId ? null : scope.self, canStagger: stagger });
}

/** 攻擊者能不能打這個目標：目標身上有「只能被施加者打」的狀態，而施加者還活著、不是攻擊者 → 不能 */
export function canTarget(s: BattleState, attacker: string, target: string): boolean {
  const u = unit(s, target);
  for (const [sid, st] of Object.entries(u.statuses)) {
    if (!st.source || st.source === attacker) continue;
    const d = s.statusDefs[sid];
    if (d?.onlyBySource && s.units[st.source] && !s.units[st.source]!.dead) return false;
  }
  return true;
}
