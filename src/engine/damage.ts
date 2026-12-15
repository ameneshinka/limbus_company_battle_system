// 傷害公式（issue #7）與失衡（issue #8）
//
// 單枚傷害 = ⌊ 硬幣威力 ×（1 ＋ 靜態修正）×（1 ＋ 動態修正）⌋，不低於下限，最後加上固定傷害。

import type { DamageType, Modifiers } from './model';
import type { Settings } from './settings';
import type { Ctx } from './state';
import { def, unit } from './state';
import { thresholdHp } from './coc';
import { onDeath } from './sanity';
import { fire, fireHpBelow } from './passives';

export interface DamageInput {
  power: number;
  clashCount: number;
  crit: boolean;
  attacker: Modifiers;
  target: Modifiers;
  /** 目標目前的失衡等級（0～3） */
  targetStaggerLevel: number;
  damageType?: DamageType;
  /** 抗性模組：目標對這種傷害的倍率 */
  resistMultiplier?: number;
  /** 攻防等級模組 */
  offenseLevel?: number;
  defenseLevel?: number;
  /** 最後加上的固定傷害 */
  fixedExtra?: number;
}

export interface DamageResult {
  damage: number;
  staticMod: number;
  dynamicMod: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function computeDamage(inp: DamageInput, settings: Settings): DamageResult {
  const d = settings.damage;
  let staticMod = inp.clashCount * d.perClash;
  if (inp.crit) staticMod += d.crit + inp.attacker.critBonus;
  if (inp.targetStaggerLevel > 0) staticMod += settings.stagger.bonus[Math.min(3, inp.targetStaggerLevel) - 1] ?? 0;
  if (settings.modules.resist && inp.resistMultiplier !== undefined) staticMod += inp.resistMultiplier - 1;
  if (settings.modules.levels && inp.offenseLevel !== undefined && inp.defenseLevel !== undefined) {
    const diff = inp.offenseLevel - inp.defenseLevel;
    staticMod += diff / (Math.abs(diff) + 25);
  }
  const up = clamp((inp.attacker.damageUp - inp.attacker.damageDown) * d.damageUpPerStack, -d.damageUpCap, d.damageUpCap);
  const frag = clamp((inp.target.fragile - inp.target.protection) * d.fragilePerStack, -d.fragileCap, d.fragileCap);
  const dynamicMod = up + frag;
  const raw = Math.floor(inp.power * (1 + staticMod) * (1 + dynamicMod) + 1e-9);
  const floor = Math.max(d.minDamage, Math.floor(Math.max(0, inp.power) * d.minDamageRatio + 1e-9));
  const damage = Math.max(raw, floor) + Math.max(0, inp.fixedExtra ?? 0);
  return { damage, staticMod, dynamicMod };
}

export interface ApplyOptions {
  /** 造成傷害的單位（陣亡時給擊殺理智） */
  source: string | null;
  /** false＝這筆傷害不會觸發失衡（例如流血） */
  canStagger: boolean;
  /** true＝不被護盾擋（預設會被擋） */
  ignoreShield?: boolean;
  /** 對護盾的額外倍率（0.5＝對護盾多 50%） */
  shieldMult?: number;
}

export interface ApplyResult {
  toShield: number;
  toHp: number;
  staggered: boolean;
  killed: boolean;
}

/** 把傷害打到單位身上：先扣護盾，再扣血；檢查失衡與陣亡 */
export function applyDamage(ctx: Ctx, targetId: string, amount: number, opt: ApplyOptions): ApplyResult {
  const u = unit(ctx.s, targetId);
  if (u.dead || amount <= 0) return { toShield: 0, toHp: 0, staggered: false, killed: false };
  let rest = amount;
  let toShield = 0;
  if (!opt.ignoreShield && u.shield > 0) {
    const m = 1 + Math.max(0, opt.shieldMult ?? 0);
    // 對護盾倍率 m：1 點傷害打掉 m 點護盾
    const absorbed = Math.min(rest, Math.ceil(u.shield / m - 1e-9));
    toShield = Math.min(u.shield, Math.floor(absorbed * m + 1e-9));
    u.shield -= toShield;
    rest -= absorbed;
  }
  const before = u.hp;
  u.hp = Math.max(0, u.hp - rest);
  const toHp = before - u.hp;
  let staggered = false;
  if (opt.canStagger && toHp > 0 && u.hp > 0) staggered = checkStagger(ctx, targetId);
  if (toHp > 0) fireHpBelow(ctx, targetId, before, u.hp);
  let killed = false;
  if (u.hp <= 0 && !u.dead) {
    u.dead = true;
    u.actionsCancelled = true;
    killed = true;
    ctx.events.push({ kind: 'death', unit: targetId, by: opt.source });
    onDeath(ctx, targetId, opt.source);
    fire(ctx, 'death', { self: targetId, target: opt.source });
    if (opt.source && !unit(ctx.s, opt.source).dead) fire(ctx, 'kill', { self: opt.source, target: targetId });
    const side = def(ctx.s, targetId).side;
    for (const id of ctx.s.order) {
      if (id !== targetId && !unit(ctx.s, id).dead && def(ctx.s, id).side === side) fire(ctx, 'allyDeath', { self: id, target: targetId });
    }
  }
  return { toShield, toHp, staggered, killed };
}

/**
 * 檢查血量有沒有跨過失衡閾值。跨過的閾值用掉後消失；
 * 一次跨越多條，或已經失衡又再跨，等級往上加（封頂 失衡++）。
 */
export function checkStagger(ctx: Ctx, id: string): boolean {
  const u = unit(ctx.s, id);
  const d = def(ctx.s, id);
  const crossed = u.thresholds.filter((pct) => u.hp <= thresholdHp(d.maxHp, pct));
  if (crossed.length === 0) return false;
  u.thresholds = u.thresholds.filter((pct) => !crossed.includes(pct));
  // 「失衡時」的被動可以取消這次失衡（跨過的閾值仍然用掉）
  const staggerCancel = { cancel: false };
  fire(ctx, 'stagger', { self: id, staggerCancel });
  if (staggerCancel.cancel) {
    ctx.events.push({ kind: 'note', text: `${d.name} 的失衡被效果取消` });
    return false;
  }
  u.staggerLevel = Math.min(3, u.staggerLevel + crossed.length);
  u.staggerUntilTurn = ctx.s.turn + 1;
  u.actionsCancelled = true;
  ctx.events.push({ kind: 'stagger', unit: id, level: u.staggerLevel, thresholdPct: Math.min(...crossed) });
  return true;
}

/** 回合結束：失衡期滿的單位恢復 */
export function staggerTurnEnd(ctx: Ctx): void {
  for (const id of ctx.s.order) {
    const u = unit(ctx.s, id);
    if (u.staggerLevel > 0 && u.staggerUntilTurn !== null && ctx.s.turn >= u.staggerUntilTurn) {
      u.staggerLevel = 0;
      u.staggerUntilTurn = null;
      if (!u.dead) ctx.events.push({ kind: 'staggerRecover', unit: id });
    }
  }
}
