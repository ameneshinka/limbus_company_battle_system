// COC 7版 → 戰鬥數值換算（issue #5）
// 公式全部照「COC 7版換算公式」，常數放在設定檔 settings.coc。

import type { AttackSkill, Coin, CocSheet, CocWeapon, DefenseSkill, PcEntry, UnitDef } from './model';
import type { CocSettings, Settings } from './settings';
import { parseDiceAverage } from './validate';

const FIST: CocWeapon = { name: '拳頭', damage: '1D3', melee: true };

/** COC 7版體格表：STR + SIZ */
export function cocBuild(str: number, siz: number): number {
  const x = str + siz;
  if (x <= 64) return -2;
  if (x <= 84) return -1;
  if (x <= 124) return 0;
  if (x <= 164) return 1;
  if (x <= 204) return 2;
  return 2 + Math.ceil((x - 204) / 80);
}

export function cocHp(sheet: CocSheet, c: CocSettings): number {
  return Math.floor((sheet.CON + sheet.SIZ) * c.hpMultiplier);
}

export function cocSpeed(dex: number, c: CocSettings): [number, number] {
  const lo = 1 + Math.floor(dex / c.speedDexStep);
  return [lo, lo + c.speedWidth];
}

export function cocBasePower(skillValue: number, tier: 1 | 2 | 3, c: CocSettings): number {
  return 1 + Math.floor(skillValue / c.basePowerStep) + (tier === 3 ? c.skill3BaseBonus : 0);
}

export function cocCoinPower(weapon: CocWeapon, build: number, c: CocSettings): number {
  const avg = parseDiceAverage(weapon.damage);
  if (avg === null) throw new Error(`看不懂傷害骰「${weapon.damage}」`);
  const raw = c.coinBase + Math.floor(avg / c.coinWeaponDivisor) + (weapon.melee ? build : 0);
  return Math.max(c.minCoinPower, raw);
}

export function cocCoinCount(skillValue: number, tier: 1 | 2 | 3, c: CocSettings): number {
  return tier + Math.floor(skillValue / c.extraCoinStep);
}

/** 失衡閾值（%）：第一條 clamp(70 − ⌊CON×½⌋, 20, 60)，第二條 ⌊第一條 ÷ 2⌋ */
export function cocStaggerThresholds(con: number, c: CocSettings): number[] {
  const first = Math.min(c.staggerMaxPct, Math.max(c.staggerMinPct, c.staggerStartPct - Math.floor(con * c.staggerConFactor)));
  const second = Math.floor(first / c.secondThresholdDivisor);
  return second > 0 ? [first, second] : [first];
}

/** 閾值 % 換成血量（無條件捨去） */
export function thresholdHp(maxHp: number, pct: number): number {
  return Math.floor((maxHp * pct) / 100 + 1e-9);
}

/** SAN 連動模組：起始理智 */
export function sanLinkStart(san: number, s: Settings): number {
  const v = Math.floor((san - s.sanLink.center) / s.sanLink.divisor);
  return Math.min(s.sanLink.clampMax, Math.max(s.sanLink.clampMin, v));
}

/** 戰後建議扣的 COC 耐久 */
export function suggestedCocHpLoss(combatHpLost: number, s: Settings): number {
  return Math.floor(Math.max(0, combatHpLost) / s.postBattle.hpDivisor);
}

function coins(n: number, power: number): Coin[] {
  return Array.from({ length: Math.max(1, n) }, () => ({ power }));
}

export interface ConvertedPc {
  unit: UnitDef;
  skills: AttackSkill[];
  defenses: DefenseSkill[];
  /** 換算過程，給角卡預覽顯示 */
  breakdown: Record<string, string>;
}

/** 把一張 COC 角卡換成戰鬥單位與它的技能 */
export function convertPc(pc: PcEntry, settings: Settings): ConvertedPc {
  const c = settings.coc;
  const sh = pc.coc;
  const build = cocBuild(sh.STR, sh.SIZ);
  const hp = cocHp(sh, c);
  const speed = cocSpeed(sh.DEX, c);
  const thresholds = cocStaggerThresholds(sh.CON, c);
  const breakdown: Record<string, string> = {
    血量: `${sh.CON} + ${sh.SIZ} = ${hp}`,
    速度: `${speed[0]}～${speed[1]}`,
    體格: `${sh.STR} + ${sh.SIZ} → ${build >= 0 ? '+' : ''}${build}`,
    失衡閾值: thresholds.map((t) => `${t}%（${thresholdHp(hp, t)} 血）`).join('、'),
  };

  const skills: AttackSkill[] = pc.attacks.map((a, i) => {
    const base = cocBasePower(a.skillValue, a.tier, c);
    const power = cocCoinPower(a.weapon, build, c);
    const n = cocCoinCount(a.skillValue, a.tier, c);
    const name = a.name ?? `技能${a.tier}（${a.weapon.name}）`;
    breakdown[name] = `基礎 ${base} ／ 硬幣 +${power} × ${n}`;
    return {
      id: `${pc.id}.s${i + 1}`,
      name,
      basePower: base,
      coins: coins(n, power),
      weight: settings.deck.weights[a.tier - 1] ?? 1,
      ...(a.damageType ? { damageType: a.damageType } : {}),
      tags: [`tier${a.tier}`],
    };
  });

  let defense: DefenseSkill;
  if (pc.defense === 'evade') {
    const base = 1 + Math.floor((sh.dodge ?? Math.floor(sh.DEX / 2)) / c.evadeBaseStep);
    const power = c.coinBase + Math.floor(sh.DEX / c.evadeCoinDexStep);
    defense = { id: `${pc.id}.def`, name: '閃避', kind: 'evade', basePower: base, coins: coins(1, power) };
  } else if (pc.defense === 'guard') {
    const base = 1 + Math.floor(sh.CON / c.guardBaseStep);
    const power = Math.max(c.minCoinPower, c.coinBase + build);
    defense = { id: `${pc.id}.def`, name: '防守', kind: 'guard', basePower: base, coins: coins(1, power) };
  } else {
    const weapon = sh.fightingWeapon ?? FIST;
    const base = cocBasePower(sh.fighting ?? 25, 1, c);
    const power = cocCoinPower(weapon, build, c);
    defense = { id: `${pc.id}.def`, name: '反擊', kind: 'counter', basePower: base, coins: coins(1, power) };
  }
  breakdown[defense.name] = `基礎 ${defense.basePower} ／ 硬幣 +${defense.coins[0]!.power} × 1`;

  const start = settings.modules.sanLink && sh.SAN !== undefined ? sanLinkStart(sh.SAN, settings) : settings.sanity.start;

  const unit: UnitDef = {
    id: pc.id,
    name: pc.name,
    side: 'ally',
    maxHp: hp,
    speed,
    staggerThresholds: thresholds,
    sanity: { enabled: true, start, recoverTo: settings.sanity.panicRecoverTo },
    skills: skills.map((s) => s.id),
    defenses: [defense.id],
    dex: sh.DEX,
  };
  return { unit, skills, defenses: [defense], breakdown };
}
