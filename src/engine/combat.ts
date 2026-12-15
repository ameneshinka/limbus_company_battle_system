// 擲幣與拚點（issue #6）、單方面攻擊（issue #7）、防禦技能（issue #10）

import type { AttackSkill, Coin, CoinTableEntry, DamageType, DefenseSkill, SkillTraits } from './model';
import type { PowerKind } from './blocks';
import type { Ctx } from './state';
import { canAct, def, defense, name, unit } from './state';
import { headsChance, addSp } from './sanity';
import { applyDamage, computeDamage } from './damage';
import { canTarget, fire, modsOf, value } from './passives';

export type CoinStatus = 'active' | 'broken' | 'spentUnbreakable';

export interface CoinSlot {
  coin: Coin;
  /** 原本是第幾枚（0 起算） */
  index: number;
  status: CoinStatus;
  /** 效果讓這枚硬幣這次變成不可碎 */
  unbreakable?: boolean;
  /** 效果追加的複製硬幣 */
  copy?: boolean;
}

/** 一次「使用技能」：誰、用哪個技能、硬幣現在的狀況 */
export interface SkillUse {
  unit: string;
  skillId: string;
  skillName: string;
  basePower: number;
  coins: CoinSlot[];
  damageType?: DamageType;
  traits: SkillTraits;
  /** 防禦技能（防守、閃避、反擊）：擲硬幣不算「攻擊擲幣」，不觸發流血 */
  defenseSkill?: boolean;
  /** 被動或技能效果給的額外威力（只對這次使用有效） */
  extra: Record<PowerKind, number>;
  /** 這次的攻擊容量（攻擊權重；效果可以加減） */
  weight: number;
  /** 這次實際要打幾個目標 */
  targetCount: number;
}

export function useSkill(ctx: Ctx, unitId: string, sk: AttackSkill | DefenseSkill): SkillUse {
  return {
    unit: unitId,
    skillId: sk.id,
    skillName: sk.name,
    basePower: sk.basePower,
    coins: sk.coins.map((coin, index) => ({ coin, index, status: 'active' as CoinStatus })),
    ...(sk.damageType ? { damageType: sk.damageType } : {}),
    traits: 'traits' in sk && sk.traits ? sk.traits : {},
    ...('kind' in sk ? { defenseSkill: true } : {}),
    extra: { base: 0, coin: 0, clash: 0, final: 0 },
    weight: Math.max(1, ('attackWeight' in sk ? sk.attackWeight : undefined) ?? 1),
    targetCount: 1,
  };
}

/** 同一次使用打額外目標：沿用這次的威力加成、追加硬幣與不可碎，拚點碎掉的硬幣不出手 */
export function cloneUse(use: SkillUse): SkillUse {
  return {
    ...use,
    coins: use.coins.filter((c) => c.status !== 'broken').map((c) => ({ ...c, status: 'active' as CoinStatus })),
    extra: { ...use.extra },
  };
}

/** 宣告使用技能：觸發「使用技能時」 */
export function beginUse(ctx: Ctx, use: SkillUse, target: string | null, opp?: SkillUse): void {
  fire(ctx, 'useSkill', { self: use.unit, target, use, ...(opp ? { oppUse: opp } : {}) });
}

function floorPower(ctx: Ctx, p: number): number {
  return Math.max(ctx.s.settings.clash.powerFloor, p);
}

/** 擲一枚硬幣（正面率 = 50% + 理智%） */
function flip(ctx: Ctx, use: SkillUse, slot: CoinSlot, what: string): boolean {
  const u = unit(ctx.s, use.unit);
  const label = `${name(ctx.s, use.unit)}「${use.skillName}」第 ${slot.index + 1} 枚硬幣（${what}）`;
  const heads = ctx.roller.coin(headsChance(u.sp), label);
  ctx.events.push({ kind: 'coin', unit: use.unit, label, heads, rollIndex: ctx.roller.records.length - 1 });
  return heads;
}

/** 攻防等級模組：等級每高 levelStep 級，拚點威力 +1 */
function levelClashBonus(ctx: Ctx, me: string, other: string): number {
  if (!ctx.s.settings.modules.levels) return 0;
  const diff = (def(ctx.s, me).offenseLevel ?? 0) - (def(ctx.s, other).offenseLevel ?? 0);
  return diff > 0 ? Math.floor(diff / ctx.s.settings.clash.levelStep) : 0;
}

/** 擲所有剩下的硬幣，算出這一下的拚點威力 */
function clashPower(ctx: Ctx, use: SkillUse, other: string): number {
  const m = modsOf(ctx.s, use.unit);
  const x = use.extra;
  let p = use.basePower + m.basePower + x.base + m.clashPower + x.clash + levelClashBonus(ctx, use.unit, other);
  for (const slot of use.coins) {
    if (slot.status !== 'active') continue;
    if (flip(ctx, use, slot, '拚點')) p += slot.coin.power + m.coinPower + x.coin;
  }
  return floorPower(ctx, p + m.finalPower + x.final);
}

function activeCount(use: SkillUse): number {
  return use.coins.filter((c) => c.status === 'active').length;
}

/** 輸方碎 1 枚（最前面那枚）。不可碎硬幣不會真的碎，除非贏家有切除硬幣 */
function breakOne(ctx: Ctx, loser: SkillUse, winner: SkillUse): void {
  const slot = loser.coins.find((c) => c.status === 'active');
  if (!slot) return;
  const excision = winner.coins.some((c) => c.status === 'active' && c.coin.excision);
  if ((slot.coin.unbreakable || slot.unbreakable) && !excision) slot.status = 'spentUnbreakable';
  else slot.status = 'broken';
  ctx.events.push({ kind: 'coinBroken', unit: loser.unit, coinIndex: slot.index, unbreakable: slot.status === 'spentUnbreakable' });
}

export interface ClashResult {
  winner: SkillUse;
  loser: SkillUse;
  clashCount: number;
}

/**
 * 拚點：雙方擲所有剩下的硬幣比威力，輸的碎 1 枚，平手重擲；直到一方硬幣全碎。
 * 贏家理智 +10，然後用剩下的硬幣單方面攻擊；輸家的不可碎硬幣接著以威力 1 出手。
 */
export function resolveClash(ctx: Ctx, a: SkillUse, b: SkillUse): ClashResult {
  const s = ctx.s;
  ctx.events.push({ kind: 'clashStart', a: a.unit, b: b.unit, aSkill: a.skillName, bSkill: b.skillName });
  const scopeOf = (me: SkillUse, opp: SkillUse, extra: object = {}) => ({ self: me.unit, target: opp.unit, use: me, oppUse: opp, ...extra });
  fire(ctx, 'clashStart', scopeOf(a, b));
  fire(ctx, 'clashStart', scopeOf(b, a));
  let clashCount = 0;
  while (activeCount(a) > 0 && activeCount(b) > 0) {
    if (clashCount >= s.settings.clash.maxExchanges) {
      ctx.events.push({ kind: 'note', text: `拚點超過 ${s.settings.clash.maxExchanges} 次仍未分勝負，判先出手方勝，請 KP 確認` });
      for (const c of b.coins) if (c.status === 'active') c.status = 'broken';
      break;
    }
    // 流血之類「擲攻擊硬幣時」的效果：拚點每擲一輪，雙方各觸發一次（原作：輸、平手也算）
    fire(ctx, 'coinFlip', scopeOf(a, b, { clashCount: clashCount + 1 }));
    fire(ctx, 'coinFlip', scopeOf(b, a, { clashCount: clashCount + 1 }));
    if (unit(s, a.unit).dead || unit(s, b.unit).dead) {
      // 被流血打倒：倒下的一方剩下的硬幣全碎，拚點結束
      for (const u of [a, b]) if (unit(s, u.unit).dead) for (const c of u.coins) if (c.status === 'active') c.status = 'broken';
      break;
    }
    const pa = clashPower(ctx, a, b.unit);
    const pb = clashPower(ctx, b, a.unit);
    clashCount++;
    const winner = pa > pb ? a : pb > pa ? b : null;
    ctx.events.push({ kind: 'clashExchange', n: clashCount, aPower: pa, bPower: pb, winner: winner ? winner.unit : null });
    if (winner === a) breakOne(ctx, b, a);
    else if (winner === b) breakOne(ctx, a, b);
    // 平手：都不碎，重擲（settings.clash.tie = 'reflip'）
    fire(ctx, 'clashFlip', scopeOf(a, b, { clashCount, power: pa }));
    fire(ctx, 'clashFlip', scopeOf(b, a, { clashCount, power: pb }));
    if (unit(s, a.unit).dead || unit(s, b.unit).dead) break;
  }
  const winner = activeCount(a) > 0 ? a : b;
  const loser = winner === a ? b : a;
  ctx.events.push({ kind: 'clashEnd', winner: winner.unit, loser: loser.unit, clashCount });
  addSp(ctx, winner.unit, s.settings.sanity.clashWin, '拚點勝');
  fire(ctx, 'clashWin', scopeOf(winner, loser, { clashCount }));
  fire(ctx, 'clashLose', scopeOf(loser, winner, { clashCount }));
  fire(ctx, 'clashEnd', scopeOf(a, b, { clashCount }));
  fire(ctx, 'clashEnd', scopeOf(b, a, { clashCount }));

  const target = loser.unit;
  resolveAttack(ctx, winner, target, clashCount, { allowDefense: false });
  // 輸家的不可碎硬幣仍會出手，威力固定 1
  const spent = loser.coins.filter((c) => c.status === 'spentUnbreakable');
  if (spent.length > 0 && !unit(s, loser.unit).dead && !unit(s, winner.unit).dead) {
    const leftover: SkillUse = { ...loser, coins: spent.map((c) => ({ ...c, status: 'active' as CoinStatus })) };
    resolveAttack(ctx, leftover, winner.unit, clashCount, { allowDefense: false, fixedPowerOne: true });
  }
  return { winner, loser, clashCount };
}

export interface AttackOptions {
  /** 目標可以用已啟動的防禦技能（單方面攻擊才會） */
  allowDefense: boolean;
  /** 不可碎硬幣被打完後出手：每枚威力固定 1 */
  fixedPowerOne?: boolean;
  /** 允許觸發反擊（反擊本身不能再被反擊） */
  allowCounter?: boolean;
}

/**
 * 單方面攻擊：硬幣一枚一枚擲，第 n 枚威力 = 基礎 + 第 1～n 枚正面硬幣的威力總和。
 * 每一枚都是一次命中，各自算傷害。中途失衡的加成從下一枚開始。
 */
export function resolveAttack(ctx: Ctx, use: SkillUse, targetId: string, clashCount: number, opt: AttackOptions): void {
  const s = ctx.s;
  const atk = unit(s, use.unit);
  const tgt = unit(s, targetId);
  const coins = use.coins.filter((c) => c.status === 'active');
  if (coins.length === 0 || atk.dead || tgt.dead) return;
  ctx.events.push({ kind: 'attackStart', attacker: use.unit, target: targetId, skill: use.skillName, coins: coins.length });
  fire(ctx, 'attackStart', { self: use.unit, target: targetId, use, clashCount });

  const defend = opt.allowDefense && !use.traits.undefendable;
  const armed = s.armedDefenses[targetId] ?? [];
  const evadeId = defend ? armed.find((id) => defense(s, id).kind === 'evade') : undefined;
  const guardId = defend ? armed.find((id) => defense(s, id).kind === 'guard') : undefined;
  let evadeFailed = false;

  // 防守：被攻擊時先擲一次，產生護盾
  if (guardId) {
    const g = useSkill(ctx, targetId, defense(s, guardId));
    const tm = modsOf(s, targetId);
    let gp = g.basePower + tm.basePower;
    for (const slot of g.coins) if (flip(ctx, g, slot, '防守')) gp += slot.coin.power + tm.coinPower;
    gp = floorPower(ctx, gp + tm.finalPower);
    const amount = Math.floor(gp * s.settings.defense.shieldRatio + 1e-9);
    tgt.shield += amount;
    ctx.events.push({ kind: 'shield', unit: targetId, amount });
    consumeDefense(ctx, targetId, guardId);
    fire(ctx, 'defenseSuccess', { self: targetId, target: use.unit, use: g, oppUse: use, defenseKind: 'guard' });
  }

  let running = 0;
  for (const slot0 of coins) {
    if (atk.dead) break;
    // 每枚硬幣隨機換目標，或固定打原本的目標
    const tid = use.traits.randomTargetPerCoin ? randomFoe(ctx, use.unit) : targetId;
    if (!tid) break;
    const tg = unit(s, tid);
    if (tg.dead) break;
    // 硬幣隨機效果表：這一枚抽一種效果（傷害類型、威力、命中效果）
    const entry = slot0.coin.table ? pickTableEntry(ctx, use, slot0, tid) : undefined;
    const slot: CoinSlot = entry
      ? { ...slot0, coin: { ...slot0.coin, power: slot0.coin.power + (entry.power ?? 0), effects: [...(slot0.coin.effects ?? []), ...(entry.effects ?? [])] } }
      : slot0;
    const dtype = entry?.damageType ?? use.damageType;
    const am = modsOf(s, use.unit);
    const base = use.basePower + am.basePower + use.extra.base;
    // 流血之類「擲攻擊硬幣時」的效果（防禦技能的反擊不算）
    if (!use.defenseSkill) fire(ctx, 'coinFlip', { self: use.unit, target: tid, use, coin: slot, clashCount });
    if (atk.dead) break;
    const heads = flip(ctx, use, slot, '攻擊');
    const coinExtra = { power: 0 };
    fire(ctx, heads ? 'coinHeads' : 'coinTails', { self: use.unit, target: tid, use, coin: slot, heads, coinExtra, clashCount });
    if (heads) running += slot.coin.power + am.coinPower + use.extra.coin + coinExtra.power;
    const power = opt.fixedPowerOne ? 1 : floorPower(ctx, base + running + am.finalPower + use.extra.final);

    if (evadeId && !evadeFailed && tid === targetId) {
      const e = useSkill(ctx, tid, defense(s, evadeId));
      const tm = modsOf(s, tid);
      let ep = e.basePower + tm.basePower;
      for (const es of e.coins) if (flip(ctx, e, es, '閃避')) ep += es.coin.power + tm.coinPower;
      ep = floorPower(ctx, ep + tm.finalPower);
      const success = ep > power || (ep === power && s.settings.defense.evadeTie === 'success');
      ctx.events.push({ kind: 'evade', target: tid, coinIndex: slot.index, evadePower: ep, attackPower: power, success });
      if (success) {
        fire(ctx, 'evadeSuccess', { self: tid, target: use.unit, use: e, oppUse: use, power: ep, defenseKind: 'evade' });
        fire(ctx, 'defenseSuccess', { self: tid, target: use.unit, use: e, oppUse: use, power: ep, defenseKind: 'evade' });
        continue;
      }
      evadeFailed = true;
    }

    const atkMods = modsOf(s, use.unit);
    let crit = false;
    if (atkMods.critChance > 0) crit = ctx.roller.chance(Math.min(1, atkMods.critChance), `${name(s, use.unit)} 暴擊判定`);
    const hit = { mult: 0, shieldMult: 0 };
    const hitUnbreakable = !!(slot.coin.unbreakable || slot.unbreakable);
    const hitScope = { self: use.unit, target: tid, use, coin: slot, heads, power, clashCount, hit, crit, hitUnbreakable };
    fire(ctx, 'beforeHit', hitScope);
    fire(ctx, 'beforeHitTaken', { ...hitScope, self: tid, target: use.unit, use: undefined, oppUse: use, coin: undefined });
    if (atk.dead || tg.dead) continue;
    const tdef = def(s, tid);
    const resistTier = dtype ? tdef.resist?.[dtype] : undefined;
    const { damage: baseDamage } = computeDamage(
      {
        power,
        clashCount,
        crit,
        attacker: atkMods,
        target: modsOf(s, tid, dtype),
        targetStaggerLevel: tg.staggerLevel,
        ...(dtype ? { damageType: dtype } : {}),
        ...(resistTier ? { resistMultiplier: s.settings.resist[resistTier] } : {}),
        ...(def(s, use.unit).offenseLevel !== undefined ? { offenseLevel: def(s, use.unit).offenseLevel } : {}),
        ...(tdef.defenseLevel !== undefined ? { defenseLevel: tdef.defenseLevel } : {}),
      },
      s.settings,
    );
    const damage = hit.mult === 0 ? baseDamage : Math.max(0, Math.floor(baseDamage * (1 + hit.mult) + 1e-9));
    // 「命中」要排在這一下造成的失衡、倒下之前，紀錄才讀得通
    const at = ctx.events.length;
    const r = applyDamage(ctx, tid, damage, { source: use.unit, canStagger: true, shieldMult: hit.shieldMult });
    ctx.events.splice(at, 0, { kind: 'hit', attacker: use.unit, target: tid, coinIndex: slot.index, power, damage, toShield: r.toShield, toHp: r.toHp, crit });
    const after = { self: use.unit, target: tid, use, coin: slot, heads, power, damage, clashCount, crit, hitUnbreakable };
    if (crit) fire(ctx, 'crit', after);
    fire(ctx, 'hit', after);
    fire(ctx, 'hitTaken', { ...after, self: tid, target: use.unit, use: undefined, oppUse: use, coin: undefined });
  }
  fire(ctx, 'attackEnd', { self: use.unit, target: targetId, use, clashCount });
  if (evadeId) consumeDefense(ctx, targetId, evadeId);

  // 反擊：被單方面攻擊後，用反擊技能打回去
  const counterId = defend && opt.allowCounter !== false ? armed.find((id) => defense(s, id).kind === 'counter') : undefined;
  if (counterId && canAct(tgt) && !atk.dead) {
    consumeDefense(ctx, targetId, counterId);
    const c = useSkill(ctx, targetId, defense(s, counterId));
    ctx.events.push({ kind: 'counter', unit: targetId, target: use.unit, skill: c.skillName });
    resolveAttack(ctx, c, use.unit, 0, { allowDefense: true, allowCounter: false });
  }
}

function consumeDefense(ctx: Ctx, unitId: string, defenseId: string): void {
  const list = ctx.s.armedDefenses[unitId];
  if (!list) return;
  const i = list.indexOf(defenseId);
  if (i >= 0) list.splice(i, 1);
}

/** 隨機一個還活著的敵對單位 */
export function randomFoe(ctx: Ctx, unitId: string): string | null {
  const s = ctx.s;
  const side = def(s, unitId).side;
  const foes = s.order.filter((id) => def(s, id).side !== side && !unit(s, id).dead && canTarget(s, unitId, id));
  if (foes.length === 0) return null;
  if (foes.length === 1) return foes[0]!;
  return foes[ctx.roller.int(0, foes.length - 1, `${name(s, unitId)} 隨機目標`)]!;
}

function pickTableEntry(ctx: Ctx, use: SkillUse, slot: CoinSlot, targetId: string): CoinTableEntry | undefined {
  const table = slot.coin.table ?? [];
  const scope = { self: use.unit, target: targetId, use, coin: slot };
  const weights = table.map((e) => Math.max(0, value(ctx, e.weight, scope)));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return undefined;
  const r = (ctx.roller.int(0, 9999, `${name(ctx.s, use.unit)} 第 ${slot.index + 1} 枚硬幣隨機效果`) / 10000) * total;
  let acc = 0;
  for (let i = 0; i < table.length; i++) {
    acc += weights[i]!;
    if (r < acc) {
      ctx.events.push({ kind: 'note', text: `${name(ctx.s, use.unit)} 第 ${slot.index + 1} 枚硬幣抽到「${table[i]!.name ?? i + 1}」` });
      return table[i];
    }
  }
  return table[table.length - 1];
}
