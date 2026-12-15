// 驗收用範例內容包（issue #16）
//
// 三個「原創」首領，複雜度對標原作育父等級，但名稱、技能文字全部自己寫：
//   - 千眼觀測者（預知之眼型）：預知／過熱互換、轉階段後每三回合放大招
//   - 發令官（指令標記型）：標記獵物、強制目標、手下會裝填彈藥
//   - 殘像舞者（殘影累積型）：閃避累積殘影、閃避後反擊、硬幣隨機換武器
// 加上四位原創調查員當 PL。
// 規格書第 18 節的 22 項能力，在這個包裡每項至少用到一次（見 tests/samples.test.ts）。

import type { AttackSkill, ContentPack, DefenseSkill, StatusDef, UnitDef } from '../engine';

// ---------- 調查員 ----------

const pcSanity = { enabled: true } as const;

const investigators: UnitDef[] = [
  {
    id: 'lin',
    name: '林巡官',
    side: 'ally',
    maxHp: 90,
    speed: [3, 6],
    dex: 60,
    staggerThresholds: [50, 25],
    sanity: pcSanity,
    skills: ['lin.baton', 'lin.cuff', 'lin.rush'],
    defenses: ['pc.guard'],
  },
  {
    id: 'su',
    name: '蘇記者',
    side: 'ally',
    maxHp: 70,
    speed: [4, 7],
    dex: 75,
    staggerThresholds: [50, 25],
    sanity: pcSanity,
    skills: ['su.flash', 'su.lighter', 'su.molotov'],
    defenses: ['pc.dodge'],
  },
  {
    id: 'chen',
    name: '陳醫師',
    side: 'ally',
    maxHp: 75,
    speed: [2, 5],
    dex: 55,
    staggerThresholds: [50, 25],
    sanity: { enabled: true, start: 10 },
    skills: ['chen.scalpel', 'chen.bandage', 'chen.incise'],
    defenses: ['pc.guard'],
  },
  {
    id: 'wang',
    name: '王船長',
    side: 'ally',
    maxHp: 100,
    speed: [2, 4],
    dex: 45,
    staggerThresholds: [55, 30],
    sanity: pcSanity,
    skills: ['wang.hook', 'wang.anchor', 'wang.harpoon'],
    defenses: ['pc.guard'],
  },
];

const pcSkills: AttackSkill[] = [
  { id: 'lin.baton', name: '警棍', basePower: 4, coins: [{ power: 3 }], weight: 3, damageType: 'blunt' },
  { id: 'lin.cuff', name: '壓制', basePower: 4, coins: [{ power: 2 }, { power: 2 }], weight: 2, damageType: 'blunt', effects: [{ on: 'hit', do: [{ status: 'bind', potency: 1, to: 'target', nextTurn: true }] }] },
  {
    id: 'lin.rush',
    name: '衝撞',
    basePower: 5,
    coins: [{ power: 3 }, { power: 3 }],
    weight: 1,
    damageType: 'blunt',
    traits: { ignoreSpeedForClash: true },
    description: '無視速度強行拚點',
  },
  { id: 'su.flash', name: '閃光燈', basePower: 3, coins: [{ power: 3 }], weight: 3, damageType: 'pierce', effects: [{ on: 'hit', do: [{ status: 'tremor', potency: 2, count: 1, to: 'target' }] }] },
  { id: 'su.lighter', name: '打火機', basePower: 4, coins: [{ power: 2 }, { power: 2 }], weight: 2, damageType: 'slash', tags: ['burn'], effects: [{ on: 'hit', do: [{ status: 'burn', potency: 2, count: 1, to: 'target' }] }] },
  { id: 'su.molotov', name: '汽油彈', basePower: 5, coins: [{ power: 3 }, { power: 3 }], weight: 1, damageType: 'blunt', tags: ['burn'], attackWeight: 2, effects: [{ on: 'hit', do: [{ status: 'burn', potency: 3, count: 2, to: 'target' }] }] },
  { id: 'chen.scalpel', name: '手術刀', basePower: 4, coins: [{ power: 2 }, { power: 2 }], weight: 3, damageType: 'slash', effects: [{ on: 'hit', do: [{ status: 'bleed', potency: 2, count: 1, to: 'target' }] }] },
  { id: 'chen.bandage', name: '緊急包紮', basePower: 3, coins: [{ power: 2 }], weight: 2, damageType: 'blunt', effects: [{ on: 'useSkill', do: [{ shield: 10, to: { pick: 'lowestHpPct', from: 'allies' } }] }] },
  { id: 'chen.incise', name: '切開', basePower: 5, coins: [{ power: 3 }, { power: 3 }], weight: 1, damageType: 'slash', effects: [{ on: 'hit', do: [{ status: 'bleed', potency: 3, count: 2, to: 'target' }] }] },
  { id: 'wang.hook', name: '鐵鉤', basePower: 4, coins: [{ power: 3 }], weight: 3, damageType: 'pierce' },
  { id: 'wang.anchor', name: '船錨', basePower: 5, coins: [{ power: 2 }, { power: 2 }], weight: 2, damageType: 'blunt', effects: [{ on: 'hit', do: [{ status: 'sinking', potency: 2, count: 2, to: 'target' }] }] },
  { id: 'wang.harpoon', name: '魚叉', basePower: 6, coins: [{ power: 4 }, { power: 4, unbreakable: true }], weight: 1, damageType: 'pierce' },
];

const pcDefenses: DefenseSkill[] = [
  { id: 'pc.guard', name: '格擋', kind: 'guard', basePower: 4, coins: [{ power: 2 }] },
  { id: 'pc.dodge', name: '閃身', kind: 'evade', basePower: 4, coins: [{ power: 3 }] },
];

// ---------- 原創狀態 ----------

const statuses: StatusDef[] = [
  {
    id: 'foresight',
    name: '預知',
    cap: 10,
    description: '拚點威力 +⌊強度 ÷ 3⌋；每次拚點結束次數 −1，用完變成過熱',
    mods: { clashPower: 'floor(potency / 3)' },
    blocks: [{ name: '預知消耗', on: 'clashEnd', do: [{ setStatus: 'foresight', count: 'count - 1', to: 'self' }] }],
  },
  {
    id: 'overheat',
    name: '過熱',
    cap: 10,
    description: '易損 +強度；回合結束次數 −1，用完換回預知',
    mods: { fragile: 'potency' },
    blocks: [{ name: '過熱冷卻', on: 'turnEnd', do: [{ setStatus: 'overheat', count: 'count - 1', to: 'self' }] }],
  },
  {
    id: 'prey',
    name: '獵物',
    cap: 5,
    onlyBySource: true,
    description: '只能被標記者攻擊；易損 +強度；回合結束次數 −1',
    mods: { fragile: 'potency' },
    blocks: [{ name: '獵物時效', on: 'turnEnd', do: [{ setStatus: 'prey', count: 'count - 1', to: 'self' }] }],
  },
  {
    id: 'afterimage',
    name: '殘影',
    cap: 10,
    potencyOnly: true,
    description: '閃避成功時累積；強度越高，鏡像斬越痛',
  },
];

// ---------- 首領一：千眼觀測者（預知之眼型） ----------

const watcher: UnitDef = {
  id: 'watcher',
  name: '千眼觀測者',
  side: 'enemy',
  maxHp: 520,
  speed: [3, 6],
  slots: 2,
  staggerThresholds: [65, 35],
  sanity: { enabled: false },
  skills: ['w.gaze', 'w.pierce', 'w.glare', 'w.starfall'],
  defenses: [],
  pattern: 'p1',
  patterns: {
    p1: [
      ['w.gaze', 'w.pierce'],
      ['w.glare', 'w.gaze'],
    ],
    p2: [
      ['w.glare', 'w.pierce'],
      ['w.gaze', 'w.glare'],
      ['w.starfall', 'w.gaze'],
    ],
  },
  passives: [
    { name: '開眼', on: 'battleStart', do: [{ status: 'foresight', potency: 6, count: 3, to: 'self' }] },
    { name: '預知耗盡', on: 'statusZero', if: { statusIs: 'foresight' }, do: [{ status: 'overheat', potency: 2, count: 2, to: 'self' }, { note: '觀測者的眼睛過熱了' }] },
    { name: '冷卻完成', on: 'statusZero', if: { statusIs: 'overheat' }, do: [{ status: 'foresight', potency: 6, count: 3, to: 'self' }] },
    { name: '記下敗場', on: 'clashLose', do: [{ counter: 'lostNow', add: 1, scope: 'turn' }] },
    { name: '整理敗場', on: 'turnEnd', do: [{ counter: 'lostLast', set: 'counter.lostNow' }] },
    { name: '吸取教訓', on: 'clashStart', if: 'counter.lostLast >= 2', do: [{ power: 'min(counter.lostLast, 3)', kind: 'clash' }] },
    {
      name: '看穿刀路',
      on: 'clashStart',
      if: { any: [{ damageType: 'slash', who: 'target' }, { damageType: 'pierce', who: 'target' }] },
      limit: { perTurn: 2 },
      do: [{ power: 1, kind: 'clash' }],
    },
    {
      name: '第二階段',
      on: 'hpBelow',
      pct: 50,
      do: [{ swapStatus: ['overheat', 'foresight'], to: 'self' }, { pattern: 'p2' }, { resource: 'phase', set: 2, to: 'self' }, { note: '觀測者睜開了所有眼睛' }],
    },
    { name: '第二階段計時', on: 'turnStart', if: 'self.resource.phase >= 2', do: [{ counter: 'sinceP2', add: 1 }] },
    { name: '星落前兆', on: 'afterSpeed', if: 'self.resource.phase >= 2 && counter.sinceP2 % 3 == 0', do: [{ setSpeed: 20, to: 'self' }, { note: '觀測者的眼睛全部對準了你們' }] },
  ],
};

const watcherSkills: AttackSkill[] = [
  { id: 'w.gaze', name: '凝視', basePower: 5, coins: [{ power: 3 }, { power: 3 }], weight: 1, damageType: 'pierce', effects: [{ on: 'hit', do: [{ fixedDamage: 'floor(self.status.foresight.potency / 2)', to: 'target' }] }] },
  { id: 'w.pierce', name: '視線穿刺', basePower: 4, coins: [{ power: 4 }], weight: 1, damageType: 'pierce', effects: [{ on: 'useSkill', do: [{ power: 'floor(self.missingHpPct / 15)', kind: 'base' }] }] },
  { id: 'w.glare', name: '強光', basePower: 6, coins: [{ power: 2 }, { power: 2 }, { power: 2 }], weight: 1, damageType: 'blunt', effects: [{ on: 'hit', do: [{ sp: -3, to: 'target' }] }] },
  {
    id: 'w.starfall',
    name: '星落',
    basePower: 10,
    coins: [{ power: 5 }, { power: 5 }],
    weight: 1,
    damageType: 'blunt',
    attackWeight: 4,
    traits: { undefendable: true },
    effects: [{ name: '星落後收手', on: 'useSkill', do: [{ endTurn: true }] }],
    description: '打全體、無法防禦，用完結束本回合',
  },
];

// ---------- 首領二：發令官（指令標記型） ----------

const herald: UnitDef = {
  id: 'herald',
  name: '發令官',
  side: 'enemy',
  maxHp: 220,
  speed: [4, 7],
  slots: 2,
  staggerThresholds: [60, 30],
  sanity: { enabled: true, start: 0, fixed: true },
  skills: ['h.execute', 'h.brand', 'h.order'],
  defenses: [],
  pattern: 'command',
  patterns: {
    command: [
      ['h.brand', 'h.execute'],
      ['h.order', 'h.execute'],
    ],
    alone: [['h.execute', 'h.execute']],
  },
  passives: [
    {
      name: '下令：標記獵物',
      on: 'turnStart',
      do: [
        {
          status: 'prey',
          potency: 2,
          count: 2,
          to: { pick: 'random', from: 'enemies', where: { all: ['target.hpPct >= 30', { not: { hasStatus: 'prey', who: 'target' } }] }, fallback: { pick: 'lowestHp', from: 'enemies' } },
        },
      ],
      limit: { perTurn: 1 },
    },
    { name: '燒穿護盾', on: 'beforeHit', do: [{ shieldDamageMult: 'target.status.burn.potency * 0.1' }] },
    { name: '孤軍', on: 'allyDeath', limit: { perBattle: 1 }, do: [{ pattern: 'alone' }, { note: '發令官不再下令，親自上陣' }] },
  ],
};

const soldier = (n: number): UnitDef => ({
  id: `soldier${n}`,
  name: `執令兵 ${n}`,
  side: 'enemy',
  maxHp: 60,
  speed: [2, 5],
  slots: 1,
  staggerThresholds: [50],
  sanity: { enabled: true, start: 0, recoverTo: null },
  skills: ['s.volley', 's.scatter'],
  defenses: [],
  pattern: 'fire',
  patterns: { fire: [['s.scatter'], ['s.volley']] },
  passives: [
    { name: '上膛', on: 'battleStart', do: [{ resource: 'ammo', set: 1, to: 'self' }] },
    { name: '裝填', on: 'turnStart', if: 'self.resource.ammo < 1', do: [{ resource: 'ammo', add: 2, max: 2, to: 'self' }, { note: `執令兵 ${n} 裝填彈藥` }] },
  ],
});

const heraldSkills: AttackSkill[] = [
  {
    id: 'h.execute',
    name: '處決令',
    basePower: 6,
    coins: [{ power: 3 }, { power: 3 }],
    weight: 1,
    damageType: 'slash',
    forceTarget: { pick: 'random', from: 'enemies', where: { hasStatus: 'prey', who: 'target' }, fallback: { pick: 'lowestHp', from: 'enemies' } },
    traits: { ignoreSpeedForClash: true },
    description: '強制打獵物；無視速度強行拚點',
  },
  { id: 'h.brand', name: '烙印', basePower: 5, coins: [{ power: 2 }, { power: 2 }], weight: 1, damageType: 'blunt', tags: ['burn'], effects: [{ on: 'hit', do: [{ status: 'burn', potency: 2, count: 2, to: 'target' }] }] },
  { id: 'h.order', name: '號令', basePower: 4, coins: [{ power: 3 }], weight: 1, damageType: 'pierce', effects: [{ on: 'useSkill', do: [{ status: 'haste', potency: 2, to: 'alliesExceptSelf', nextTurn: true }] }] },
  { id: 's.volley', name: '齊射', basePower: 3, coins: [{ power: 2 }, { power: 2 }], weight: 1, damageType: 'pierce', attackWeight: 2 },
  { id: 's.scatter', name: '亂射', basePower: 4, coins: [{ power: 2 }, { power: 2 }, { power: 2 }], weight: 1, damageType: 'pierce', cost: { ammo: 1 }, traits: { randomTargetPerCoin: true }, description: '消耗 1 發彈藥；每枚硬幣隨機換目標' },
];

// ---------- 首領三：殘像舞者（殘影累積型） ----------

const dancer: UnitDef = {
  id: 'dancer',
  name: '殘像舞者',
  side: 'enemy',
  maxHp: 300,
  speed: [5, 8],
  slots: 2,
  staggerThresholds: [60, 30],
  sanity: { enabled: true, start: 45, panicAt: -45, lowMoraleAt: -30, recoverTo: 0 },
  skills: ['d.mirror', 'd.shift', 'd.riposte', 'd.finisher'],
  defenses: ['d.sidestep'],
  pattern: 'waltz',
  patterns: {
    waltz: [
      ['d.mirror', 'd.sidestep'],
      ['d.shift', 'd.sidestep'],
      ['d.shift', 'd.mirror'],
    ],
    encore: [
      ['d.shift', 'd.sidestep'],
      ['d.mirror', 'd.finisher'],
    ],
  },
  passives: [
    { name: '留下殘影', on: 'evadeSuccess', do: [{ status: 'afterimage', potency: 1, to: 'self' }] },
    { name: '回身一刺', on: 'evadeSuccess', limit: { perTurn: 1 }, do: [{ useSkill: 'd.riposte', target: 'target' }] },
    { name: '殘影吸收衝擊', on: 'stagger', if: 'self.status.afterimage.potency >= 5', limit: { perBattle: 1 }, do: [{ cancelStagger: true }, { setStatus: 'afterimage', potency: 'self.status.afterimage.potency - 5', to: 'self' }] },
    { name: '重整舞步', on: 'turnStart', if: 'self.staggered && turn >= 4', limit: { perBattle: 1 }, do: [{ recoverStagger: true, to: 'self' }] },
    { name: '輕盈', on: 'beforeStatusDamage', do: [{ damageMult: -0.3 }] },
    { name: '怕火', on: 'beforeHitTaken', if: { skillTag: 'burn', who: 'target' }, do: [{ damageMult: 0.2 }] },
    { name: '亂舞', on: 'panic', do: [{ status: 'damageUp', potency: 2, to: 'self' }, { status: 'fragile', potency: 2, to: 'self' }] },
    { name: '嗅到血', on: 'hit', if: 'target.hpPct < 30', do: [{ counter: 'wounded', set: 1, scope: 'turn' }] },
    { name: '追擊', on: 'turnEnd', if: 'counter.wounded > 0', limit: { perTurn: 1 }, do: [{ addSlot: { skill: 'd.finisher' } }] },
    {
      name: '安可',
      on: 'hpBelow',
      pct: 50,
      do: [{ clearStatuses: true, keep: ['afterimage'], to: 'self' }, { skillSet: 'encore', mode: 'add' }, { pattern: 'encore' }, { note: '舞者換上第二套舞步' }],
    },
  ],
};

const dancerSkills: AttackSkill[] = [
  {
    id: 'd.mirror',
    name: '鏡像斬',
    basePower: 4,
    coins: [{ power: 2 }, { power: 3 }],
    weight: 1,
    damageType: 'slash',
    effects: [
      { on: 'useSkill', do: [{ power: 'floor(self.status.afterimage.potency / 2)', kind: 'base' }] },
      { on: 'hit', do: [{ status: 'slashFragile', potency: 2, to: 'target', nextTurn: true }] },
    ],
  },
  {
    id: 'd.shift',
    name: '變換舞具',
    basePower: 4,
    coins: [0, 1, 2].map(() => ({
      power: 2,
      table: [
        { name: '短刀', weight: 2, damageType: 'slash' as const },
        { name: '細劍', weight: 2, damageType: 'pierce' as const },
        { name: '扇骨', weight: '1 + self.status.afterimage.potency', damageType: 'blunt' as const, power: 1 },
      ],
    })),
    weight: 1,
    description: '每枚硬幣隨機換一種舞具；殘影越多越容易抽到扇骨',
  },
  { id: 'd.riposte', name: '回身刺', basePower: 6, coins: [{ power: 3 }], weight: 1, damageType: 'pierce' },
  { id: 'd.finisher', name: '收尾一擊', basePower: 7, coins: [{ power: 4 }], weight: 1, damageType: 'slash', forceTarget: { pick: 'lowestHpPct', from: 'enemies' } },
];

const dancerDefenses: DefenseSkill[] = [{ id: 'd.sidestep', name: '錯步', kind: 'evade', basePower: 5, coins: [{ power: 3 }] }];

// ---------- 打包 ----------

const encounters = [
  { id: 'watcher', name: '千眼觀測者', description: '預知之眼型：預知與過熱互換，第二階段每三回合放一次全體大招', enemies: ['watcher'], allies: investigators.map((u) => u.id) },
  { id: 'herald', name: '發令官', description: '指令標記型：標記獵物、強制目標，手下會裝填彈藥', enemies: ['herald', 'soldier1', 'soldier2'], allies: investigators.map((u) => u.id) },
  { id: 'dancer', name: '殘像舞者', description: '殘影累積型：閃避後反擊、硬幣隨機換舞具', enemies: ['dancer'], allies: investigators.map((u) => u.id) },
];

export const SAMPLE_PACK: ContentPack = {
  meta: { name: '範例：三個原創首領', version: '1' },
  skills: [...pcSkills, ...watcherSkills, ...heraldSkills, ...dancerSkills],
  defenses: [...pcDefenses, ...dancerDefenses],
  units: [...investigators, watcher, herald, soldier(1), soldier(2), dancer],
  statuses,
  skillSets: [{ id: 'encore', name: '安可', skills: ['d.finisher'] }],
  encounters,
};

/** 三場範例戰鬥：每場出場的敵人 */
export const SAMPLE_ENCOUNTERS: Record<string, { name: string; enemies: string[] }> = Object.fromEntries(encounters.map((e) => [e.id, e]));

export const SAMPLE_PCS = investigators.map((u) => u.id);
