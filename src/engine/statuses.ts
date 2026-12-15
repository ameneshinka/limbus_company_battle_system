// 內建狀態詞條（issue #12，規格書第 9 節）
//
// 每個狀態都是「強度＋次數＋觸發規則」，全部用資料（積木）定義，不寫專用程式。
// 內容包可以用同樣的 id 寫一份變體蓋過去，例如「拚點勝時提前觸發的燒傷」。

import type { StatusDef } from './model';

const turnMod = (id: string, name: string, mods: StatusDef['mods'], description: string): StatusDef => ({
  id,
  name,
  duration: 'turn',
  potencyOnly: true,
  mods,
  description,
});

export const BUILTIN_STATUSES: StatusDef[] = [
  {
    id: 'burn',
    name: '燒傷',
    damaging: true,
    description: '回合結束時受到＝強度的固定傷害，次數 −1',
    blocks: [{ on: 'turnEnd', do: [{ fixedDamage: 'potency', to: 'self' }, { status: 'burn', count: -1, to: 'self' }] }],
  },
  {
    id: 'bleed',
    name: '流血',
    damaging: true,
    noStagger: true,
    description: '自己用攻擊技能擲硬幣時（拚點每輪一次、攻擊每枚一次）受到＝強度的固定傷害，次數 −1；不會觸發失衡',
    blocks: [{ on: 'coinFlip', do: [{ fixedDamage: 'potency', to: 'self' }, { status: 'bleed', count: -1, to: 'self' }] }],
  },
  {
    id: 'rupture',
    name: '破裂',
    damaging: true,
    description: '被擊中時受到＝強度的固定傷害，次數 −1',
    blocks: [{ on: 'hitTaken', do: [{ fixedDamage: 'potency', to: 'self' }, { status: 'rupture', count: -1, to: 'self' }] }],
  },
  {
    id: 'sinking',
    name: '沉淪',
    damaging: true,
    description: '被擊中時理智 −強度（沒有理智的單位改受固定傷害），次數 −1',
    blocks: [
      { on: 'hitTaken', if: 'self.hasSanity', do: [{ sp: '-potency', to: 'self' }] },
      { on: 'hitTaken', if: '!self.hasSanity', do: [{ fixedDamage: 'potency', to: 'self' }] },
      { on: 'hitTaken', do: [{ status: 'sinking', count: -1, to: 'self' }] },
    ],
  },
  {
    id: 'poise',
    name: '呼吸',
    description: '暴擊率＝強度 × 5%；暴擊時次數 −1，回合結束次數 −1',
    mods: { critChance: 'potency * 0.05' },
    blocks: [
      { on: 'crit', do: [{ status: 'poise', count: -1, to: 'self' }] },
      { on: 'turnEnd', do: [{ status: 'poise', count: -1, to: 'self' }] },
    ],
  },
  {
    id: 'charge',
    name: '充能',
    description: '不會自己觸發，給技能消耗；上限 20；回合結束次數 −1',
    blocks: [{ on: 'turnEnd', do: [{ status: 'charge', count: -1, to: 'self' }] }],
  },
  {
    id: 'tremor',
    name: '震顫',
    description: '被引爆時（效果「引爆狀態：tremor」），失衡閾值上移＝強度 %，次數 −1；回合結束次數 −1',
    blocks: [
      { on: 'burst', do: [{ raiseThreshold: 'potency', to: 'self' }, { status: 'tremor', count: -1, to: 'self' }] },
      { on: 'turnEnd', do: [{ status: 'tremor', count: -1, to: 'self' }] },
    ],
  },
  turnMod('haste', '加速', { speed: 'potency' }, '本回合速度 +強度'),
  turnMod('bind', '束縛', { speed: '-potency' }, '本回合速度 −強度'),
  turnMod('powerUp', '威力提升', { finalPower: 'potency' }, '本回合技能最終威力 +強度'),
  turnMod('powerDown', '威力下降', { finalPower: '-potency' }, '本回合技能最終威力 −強度'),
  turnMod('basePowerUp', '基礎威力提升', { basePower: 'potency' }, '本回合基礎威力 +強度'),
  turnMod('basePowerDown', '基礎威力下降', { basePower: '-potency' }, '本回合基礎威力 −強度'),
  turnMod('coinPowerUp', '硬幣威力提升', { coinPower: 'potency' }, '本回合硬幣威力 +強度'),
  turnMod('coinPowerDown', '硬幣威力下降', { coinPower: '-potency' }, '本回合硬幣威力 −強度'),
  turnMod('clashPowerUp', '拚點威力提升', { clashPower: 'potency' }, '本回合拚點威力 +強度'),
  turnMod('clashPowerDown', '拚點威力下降', { clashPower: '-potency' }, '本回合拚點威力 −強度'),
  turnMod('damageUp', '傷害增加', { damageUp: 'potency' }, '本回合造成的傷害 +強度 × 10%'),
  turnMod('damageDown', '傷害減少', { damageDown: 'potency' }, '本回合造成的傷害 −強度 × 10%'),
  turnMod('fragile', '易損', { fragile: 'potency' }, '本回合受到的傷害 +強度 × 10%'),
  turnMod('protection', '守護', { protection: 'potency' }, '本回合受到的傷害 −強度 × 10%'),
  { ...turnMod('slashFragile', '斬擊易損', { fragile: 'potency' }, '本回合受到的斬擊傷害 +強度 × 10%'), damageTypes: ['slash'] },
  { ...turnMod('pierceFragile', '突刺易損', { fragile: 'potency' }, '本回合受到的突刺傷害 +強度 × 10%'), damageTypes: ['pierce'] },
  { ...turnMod('bluntFragile', '打擊易損', { fragile: 'potency' }, '本回合受到的打擊傷害 +強度 × 10%'), damageTypes: ['blunt'] },
];
