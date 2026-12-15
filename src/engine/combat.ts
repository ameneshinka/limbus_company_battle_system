// 擲幣與拚點（issue #6）、單方面攻擊（issue #7）、防禦技能（issue #10）

import type { AttackSkill, Coin, DamageType, DefenseSkill, SkillTraits } from './model';
import type { Ctx } from './state';
import { canAct, def, defense, name, unit } from './state';
import { headsChance, addSp } from './sanity';
import { applyDamage, computeDamage } from './damage';

export type CoinStatus = 'active' | 'broken' | 'spentUnbreakable';

export interface CoinSlot {
  coin: Coin;
  /** 原本是第幾枚（0 起算） */
  index: number;
  status: CoinStatus;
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
  };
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
  const m = unit(ctx.s, use.unit).mods;
  let p = use.basePower + m.basePower + m.clashPower + levelClashBonus(ctx, use.unit, other);
  for (const slot of use.coins) {
    if (slot.status !== 'active') continue;
    if (flip(ctx, use, slot, '拚點')) p += slot.coin.power + m.coinPower;
  }
  return floorPower(ctx, p);
}

function activeCount(use: SkillUse): number {
  return use.coins.filter((c) => c.status === 'active').length;
}

/** 輸方碎 1 枚（最前面那枚）。不可碎硬幣不會真的碎，除非贏家有切除硬幣 */
function breakOne(ctx: Ctx, loser: SkillUse, winner: SkillUse): void {
  const slot = loser.coins.find((c) => c.status === 'active');
  if (!slot) return;
  const excision = winner.coins.some((c) => c.status === 'active' && c.coin.excision);
  if (slot.coin.unbreakable && !excision) slot.status = 'spentUnbreakable';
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
  let clashCount = 0;
  while (activeCount(a) > 0 && activeCount(b) > 0) {
    if (clashCount >= s.settings.clash.maxExchanges) {
      ctx.events.push({ kind: 'note', text: `拚點超過 ${s.settings.clash.maxExchanges} 次仍未分勝負，判先出手方勝，請 KP 確認` });
      for (const c of b.coins) if (c.status === 'active') c.status = 'broken';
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
  }
  const winner = activeCount(a) > 0 ? a : b;
  const loser = winner === a ? b : a;
  ctx.events.push({ kind: 'clashEnd', winner: winner.unit, loser: loser.unit, clashCount });
  addSp(ctx, winner.unit, s.settings.sanity.clashWin, '拚點勝');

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

  const defend = opt.allowDefense && !use.traits.undefendable;
  const armed = s.armedDefenses[targetId] ?? [];
  const evadeId = defend ? armed.find((id) => defense(s, id).kind === 'evade') : undefined;
  const guardId = defend ? armed.find((id) => defense(s, id).kind === 'guard') : undefined;
  let evadeFailed = false;

  // 防守：被攻擊時先擲一次，產生護盾
  if (guardId) {
    const g = useSkill(ctx, targetId, defense(s, guardId));
    let gp = g.basePower + tgt.mods.basePower;
    for (const slot of g.coins) if (flip(ctx, g, slot, '防守')) gp += slot.coin.power + tgt.mods.coinPower;
    gp = floorPower(ctx, gp + tgt.mods.finalPower);
    const amount = Math.floor(gp * s.settings.defense.shieldRatio + 1e-9);
    tgt.shield += amount;
    ctx.events.push({ kind: 'shield', unit: targetId, amount });
    consumeDefense(ctx, targetId, guardId);
  }

  let running = use.basePower + atk.mods.basePower;
  for (const slot of coins) {
    if (atk.dead || tgt.dead) break;
    if (flip(ctx, use, slot, '攻擊')) running += slot.coin.power + atk.mods.coinPower;
    const power = opt.fixedPowerOne ? 1 : floorPower(ctx, running + atk.mods.finalPower);

    if (evadeId && !evadeFailed) {
      const e = useSkill(ctx, targetId, defense(s, evadeId));
      let ep = e.basePower + tgt.mods.basePower;
      for (const es of e.coins) if (flip(ctx, e, es, '閃避')) ep += es.coin.power + tgt.mods.coinPower;
      ep = floorPower(ctx, ep + tgt.mods.finalPower);
      const success = ep > power || (ep === power && s.settings.defense.evadeTie === 'success');
      ctx.events.push({ kind: 'evade', target: targetId, coinIndex: slot.index, evadePower: ep, attackPower: power, success });
      if (success) continue;
      evadeFailed = true;
    }

    let crit = false;
    if (atk.mods.critChance > 0) crit = ctx.roller.chance(atk.mods.critChance, `${name(s, use.unit)} 暴擊判定`);
    const tdef = def(s, targetId);
    const resistTier = use.damageType ? tdef.resist?.[use.damageType] : undefined;
    const { damage } = computeDamage(
      {
        power,
        clashCount,
        crit,
        attacker: atk.mods,
        target: tgt.mods,
        targetStaggerLevel: tgt.staggerLevel,
        ...(use.damageType ? { damageType: use.damageType } : {}),
        ...(resistTier ? { resistMultiplier: s.settings.resist[resistTier] } : {}),
        ...(def(s, use.unit).offenseLevel !== undefined ? { offenseLevel: def(s, use.unit).offenseLevel } : {}),
        ...(tdef.defenseLevel !== undefined ? { defenseLevel: tdef.defenseLevel } : {}),
      },
      s.settings,
    );
    const r = applyDamage(ctx, targetId, damage, { source: use.unit, canStagger: true });
    ctx.events.push({ kind: 'hit', attacker: use.unit, target: targetId, coinIndex: slot.index, power, damage, toShield: r.toShield, toHp: r.toHp, crit });
  }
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
