// issue #11 被動積木、#12 內建狀態
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  createBattleState,
  mergeSettings,
  newBattle,
  validatePack,
  evalExpr,
  checkExpr,
  type Action,
  type AttackSkill,
  type Battle,
  type Block,
  type StatusDef,
  type UnitDef,
} from '../src/engine';
import { arena, dummy, last, run, skill } from './helpers';

function world(units: UnitDef[], skills: AttackSkill[], statuses: StatusDef[] = []): Battle {
  const settings = mergeSettings(DEFAULT_SETTINGS, {});
  return newBattle(createBattleState({ settings, units, skills, defenses: [], seed: 7, statuses }));
}

const ally = (id: string, opts: Partial<UnitDef> = {}): UnitDef => dummy(id, { side: 'ally', name: `我方${id}`, ...opts });
const T: Action = { type: 'turnStart' };
const E: Action = { type: 'turnEnd' };
const clashAB: Action = { type: 'clash', a: { unit: 'a', skill: 'a.hit' }, b: { unit: 'b', skill: 'b.hit' } };
const st = (unit: string, status: string, potency: number, count: number): Action => ({ type: 'addStatus', unit, status, potency, count });

describe('#11 被動積木', () => {
  const bleedOnWin: Block = {
    name: '勝則放血',
    on: 'clashWin',
    if: 'self.sp >= 20',
    do: [{ status: 'bleed', potency: 2, count: 1, to: 'target' }],
    limit: { perTurn: 2 },
  };
  // a 一枚硬幣、b 一枚硬幣；擲骰順序：a 拚點、b 拚點、a 攻擊
  const skills = [skill('a.hit', 3, [3]), skill('b.hit', 3, [3])];

  it('拚點勝時，若理智 ≥ 20，給對方 2 層流血', () => {
    const b = world([ally('a', { sanity: { enabled: true, start: 15 }, passives: [bleedOnWin] }), dummy('b')], skills);
    const { state } = last(run(b, T, [clashAB, [1, 0, 1]]));
    expect(state.units.a!.sp).toBe(25);
    expect(state.units.b!.statuses.bleed).toMatchObject({ potency: 2, count: 1 });
  });

  it('理智不到 20 就不觸發', () => {
    const b = world([ally('a', { sanity: { enabled: true, start: 0 }, passives: [bleedOnWin] }), dummy('b')], skills);
    const { state } = last(run(b, T, [clashAB, [1, 0, 1]]));
    expect(state.units.b!.statuses.bleed).toBeUndefined();
  });

  it('同一條積木每回合最多觸發 2 次，下回合重算', () => {
    // 用燒傷（回合結束才觸發）來數次數；流血會在 b 拚點擲幣時自己扣掉，不好數
    const burnOnWin: Block = { ...bleedOnWin, do: [{ status: 'burn', potency: 2, count: 1, to: 'target' }] };
    const b = world([ally('a', { sanity: { enabled: true, start: 15 }, passives: [burnOnWin] }), dummy('b')], skills);
    const three = run(b, T, [clashAB, [1, 0, 1]], [clashAB, [1, 0, 1]], [clashAB, [1, 0, 1]]);
    expect(last(three).state.units.b!.statuses.burn).toMatchObject({ potency: 4, count: 2 });
    const next = run(three, E, T, [clashAB, [1, 0, 1]]);
    expect(last(next).state.units.b!.statuses.burn!.potency).toBe(6);
  });

  it('每場一次', () => {
    const once: Block = { on: 'clashWin', do: [{ sp: 5 }], limit: { perBattle: 1 } };
    const b = world([ally('a', { passives: [once] }), dummy('b')], skills);
    const { state } = last(run(b, T, [clashAB, [1, 0, 1]], E, T, [clashAB, [1, 0, 1]]));
    expect(state.units.a!.sp).toBe(25); // 10 + 5 + 10
  });

  it('條件可以用且／或／非與狀態判斷', () => {
    const p: Block = {
      on: 'clashWin',
      if: { all: [{ hasStatus: 'poise', min: 3 }, { not: { hasStatus: 'burn', who: 'target' } }, { any: ['turn == 99', 'clashCount >= 1'] }] },
      do: [{ shield: 7 }],
    };
    const b = world([ally('a', { passives: [p] }), dummy('b')], skills);
    const ok = last(run(b, T, st('a', 'poise', 3, 1), [clashAB, [1, 0, 1]])).state;
    expect(ok.units.a!.shield).toBe(7);
    const no = last(run(b, T, st('a', 'poise', 3, 1), st('b', 'burn', 1, 1), [clashAB, [1, 0, 1]])).state;
    expect(no.units.a!.shield).toBe(0);
  });

  it('算式：數值可以用狀態、血量、計數器', () => {
    const p: Block = {
      on: 'hit',
      do: [
        { counter: 'hits', add: 1 },
        { fixedDamage: 'counter.hits * 2 + floor(self.status.charge.potency / 2)', to: 'target', canStagger: false },
      ],
    };
    const b = world([ally('a', { passives: [p] }), dummy('b')], [skill('a.hit', 1, [1, 1]), skill('b.hit', 1, [1])]);
    const { state } = last(run(b, T, st('a', 'charge', 4, 1), [{ type: 'attack', attacker: 'a', skill: 'a.hit', target: 'b' }, [0, 0]]));
    // 兩擊各 1 點，額外固定傷害 2+2、4+2
    expect(state.units.a!.counters.hits).toBe(2);
    expect(state.units.b!.hp).toBe(200 - 1 - 4 - 1 - 6);
  });

  it('本回合計數器在回合開始歸零', () => {
    const p: Block = { on: 'clashLose', do: [{ counter: 'lost', add: 1, scope: 'turn' }] };
    const b = world([dummy('b', { passives: [p] }), ally('a')], skills);
    const after = run(b, T, [clashAB, [1, 0, 1]]);
    expect(last(after).state.units.b!.counters.lost).toBe(1);
    expect(last(run(after, E, T)).state.units.b!.counters.lost).toBe(0);
  });

  it('對象選擇：最低血量、排除條件、選不到時的後備', () => {
    const p: Block = {
      on: 'turnStart',
      do: [
        { status: 'fragile', potency: 1, to: { pick: 'lowestHp', from: 'enemies' } },
        { status: 'burn', potency: 1, to: { pick: 'random', from: 'enemies', where: 'target.status.burn.has', fallback: 'self' } },
      ],
    };
    const b = world([ally('a', { passives: [p] }), dummy('b'), dummy('c')], [skill('a.hit', 1, [1]), skill('b.hit', 1, [1]), skill('c.hit', 1, [1])]);
    const { state } = last(run(b, { type: 'kpSet', unit: 'c', field: 'hp', value: 50 }, T));
    expect(state.units.c!.statuses.fragile).toBeDefined();
    expect(state.units.b!.statuses.fragile).toBeUndefined();
    // 沒有敵人身上有燒傷 → 後備給自己
    expect(state.units.a!.statuses.burn).toBeDefined();
  });

  it('隨機對象用擲骰決定，可以被 KP 改', () => {
    const p: Block = { on: 'turnStart', do: [{ status: 'burn', potency: 1, to: { pick: 'random', from: 'enemies' } }] };
    const b = world([ally('a', { passives: [p] }), dummy('b'), dummy('c')], [skill('a.hit', 1, [1]), skill('b.hit', 1, [1]), skill('c.hit', 1, [1])]);
    expect(last(run(b, [T, [0]])).state.units.b!.statuses.burn).toBeDefined();
    expect(last(run(b, [T, [1]])).state.units.c!.statuses.burn).toBeDefined();
  });

  it('技能效果：正面時這枚硬幣威力 +2；技能使用時基礎威力 +1', () => {
    const sk = skill('a.hit', 3, [{ power: 2, effects: [{ on: 'coinHeads', do: [{ coinPower: 2 }] }] } as never], {
      effects: [{ on: 'useSkill', do: [{ power: 1, kind: 'base' }] }],
    });
    const b = world([ally('a'), dummy('b')], [sk, skill('b.hit', 1, [1])]);
    const { events } = last(run(b, T, [{ type: 'attack', attacker: 'a', skill: 'a.hit', target: 'b' }, [1]]));
    const hit = events.find((e) => e.kind === 'hit');
    expect(hit && hit.kind === 'hit' && hit.power).toBe(3 + 1 + 2 + 2);
  });

  it('這一擊傷害倍率', () => {
    const p: Block = { on: 'beforeHit', if: 'target.staggerLevel == 0', do: [{ damageMult: 0.5 }] };
    const b = world([ally('a', { passives: [p] }), dummy('b')], [skill('a.hit', 10, [1]), skill('b.hit', 1, [1])]);
    const { state } = last(run(b, T, [{ type: 'attack', attacker: 'a', skill: 'a.hit', target: 'b' }, [0]]));
    expect(state.units.b!.hp).toBe(200 - 15);
  });

  it('血量跨過 50% 時觸發一次', () => {
    const p: Block = { on: 'hpBelow', pct: 50, do: [{ shield: 30 }] };
    const b = world([ally('a'), dummy('b', { passives: [p] })], [skill('a.hit', 60, [1]), skill('b.hit', 1, [1])]);
    const atk: Action = { type: 'attack', attacker: 'a', skill: 'a.hit', target: 'b' };
    const s1 = last(run(b, T, [atk, [0]])).state;
    expect(s1.units.b!.shield).toBe(0);
    const s2 = last(run(b, T, [atk, [0]], [atk, [0]])).state;
    expect(s2.units.b!.hp).toBe(80);
    expect(s2.units.b!.shield).toBe(30);
  });

  it('擊殺與隊友陣亡觸發', () => {
    const b = world(
      [ally('a', { passives: [{ on: 'kill', do: [{ heal: 10 }] }] }), dummy('b', { maxHp: 5 }), dummy('c', { passives: [{ on: 'allyDeath', do: [{ status: 'powerUp', potency: 2 }] }] })],
      [skill('a.hit', 10, [1]), skill('b.hit', 1, [1]), skill('c.hit', 1, [1])],
    );
    const { state } = last(run(b, T, { type: 'kpSet', unit: 'a', field: 'hp', value: 100 }, [{ type: 'attack', attacker: 'a', skill: 'a.hit', target: 'b' }, [0]]));
    expect(state.units.b!.dead).toBe(true);
    expect(state.units.a!.hp).toBe(110);
    expect(state.units.c!.statuses.powerUp!.potency).toBe(2);
  });

  it('失衡時可以取消失衡', () => {
    const p: Block = { on: 'stagger', limit: { perBattle: 1 }, do: [{ cancelStagger: true }] };
    const b = world([ally('a'), dummy('b', { staggerThresholds: [50, 25], passives: [p] })], [skill('a.hit', 110, [1]), skill('b.hit', 1, [1])]);
    const atk: Action = { type: 'attack', attacker: 'a', skill: 'a.hit', target: 'b' };
    const s1 = last(run(b, T, [atk, [0]])).state;
    expect(s1.units.b!.staggerLevel).toBe(0);
    expect(s1.units.b!.thresholds).toEqual([25]);
  });

  it('回合流程效果：設定速度', () => {
    const b = world([ally('a', { passives: [{ on: 'turnStart', do: [{ setSpeed: 9 }] }] }), dummy('b')], skills);
    const { state } = last(run(b, T));
    expect(state.turnState.slots.find((x) => x.unit === 'a')!.speed).toBe(9);
  });

  it('被動連鎖不會無限循環', () => {
    const loop: Block = { on: 'statusApplied', do: [{ status: 'charge', count: 1 }] };
    const b = world([ally('a', { passives: [loop] }), dummy('b')], skills);
    const { events } = last(run(b, T, st('a', 'charge', 1, 1)));
    expect(events.some((e) => e.kind === 'note' && e.text.includes('連鎖太深'))).toBe(true);
  });
});

describe('#11 算式', () => {
  it('四則、比較、函數、且或非', () => {
    const v = (e: string, vars: Record<string, number> = {}) => evalExpr(e, (n) => vars[n] ?? 0);
    expect(v('1 + 2 * 3')).toBe(7);
    expect(v('(1 + 2) * 3')).toBe(9);
    expect(v('floor(7 / 2) + ceil(0.1) + max(1, 5) - min(2, 3)')).toBe(3 + 1 + 5 - 2);
    expect(v('clamp(15, 0, 10)')).toBe(10);
    expect(v('self.sp >= 20 && !dead', { 'self.sp': 25 })).toBe(1);
    expect(v('-x + 1', { x: 3 })).toBe(-2);
    expect(v('5 / 0')).toBe(0);
  });
  it('寫錯時有中文訊息', () => {
    expect(checkExpr('1 +')).toMatch(/./);
    expect(checkExpr('foo(1)')).toMatch(/./);
    expect(checkExpr('a $ b')).toMatch(/看不懂的符號/);
    expect(checkExpr('floor(self.hp / 2)')).toBeNull();
  });
});

describe('#11 內容包檢查', () => {
  const basePack = () => ({
    meta: { name: 't' },
    skills: [{ id: 's', name: 's', basePower: 1, weight: 1, coins: [{ power: 1 }] }],
    defenses: [],
    units: [{ id: 'u', name: 'u', side: 'enemy', maxHp: 10, speed: [1, 2], staggerThresholds: [], sanity: { enabled: false }, skills: ['s'], defenses: [], passives: [] as unknown[] }],
  });
  it('觸發時機、狀態、算式、對象寫錯都會列出來', () => {
    const p = basePack();
    p.units[0]!.passives = [
      { on: 'clashWon', do: [{ status: 'bleed', potency: 1 }] },
      { on: 'clashWin', do: [{ status: 'bleeding', potency: '2 +', to: 'enemy' }] },
      { on: 'hit', do: [] },
    ];
    const errs = validatePack(p);
    const msg = errs.map((e) => `${e.path}: ${e.message}`).join('\n');
    expect(msg).toContain('units[0].passives[0].on');
    expect(msg).toContain('觸發時機「clashWon」不存在');
    expect(msg).toContain('沒有叫「bleeding」的狀態');
    expect(msg).toContain('units[0].passives[1].do[0].potency');
    expect(msg).toContain('對象「enemy」不存在');
    expect(msg).toContain('沒有效果');
  });
  it('自訂狀態可以被引用', () => {
    const p = { ...basePack(), statuses: [{ id: 'mark', name: '標記', blocks: [{ on: 'hitTaken', do: [{ fixedDamage: 'potency' }] }] }] };
    p.units[0]!.passives = [{ on: 'hit', do: [{ status: 'mark', potency: 1, to: 'target' }] }];
    expect(validatePack(p)).toEqual([]);
  });
});

describe('#12 內建狀態', () => {
  const two = (aOpts: Partial<UnitDef> = {}, bOpts: Partial<UnitDef> = {}, aSkill = skill('a.hit', 5, [2, 2]), statuses: StatusDef[] = []) =>
    world([ally('a', aOpts), dummy('b', bOpts)], [aSkill, skill('b.hit', 1, [1])], statuses);
  const atk: Action = { type: 'attack', attacker: 'a', skill: 'a.hit', target: 'b' };

  it('燒傷：回合結束扣血並減 1 次', () => {
    const { state } = last(run(two(), T, st('b', 'burn', 3, 2), E));
    expect(state.units.b!.hp).toBe(197);
    expect(state.units.b!.statuses.burn).toMatchObject({ potency: 3, count: 1 });
    const s2 = last(run(two(), T, st('b', 'burn', 3, 2), E, T, E)).state;
    expect(s2.units.b!.hp).toBe(194);
    expect(s2.units.b!.statuses.burn).toBeUndefined();
  });

  it('流血：自己每擲一枚攻擊硬幣受傷，不會失衡', () => {
    const b = two({ staggerThresholds: [99] });
    const { state } = last(run(b, T, st('a', 'bleed', 4, 3), [atk, [0, 0]]));
    expect(state.units.a!.hp).toBe(200 - 8);
    expect(state.units.a!.statuses.bleed).toMatchObject({ potency: 4, count: 1 });
    expect(state.units.a!.staggerLevel).toBe(0);
  });

  it('流血：拚點每擲一輪雙方各扣一次，輸家也會扣', () => {
    // a 5+[2,2] 對 b 1+[1]：第 1 輪 a 贏，b 的唯一硬幣碎 → 拚點只有 1 輪，接著 a 擲 2 枚攻擊
    const b = two({ staggerThresholds: [] }, { staggerThresholds: [] });
    const { state, events } = last(run(b, T, st('a', 'bleed', 2, 5), st('b', 'bleed', 3, 5), [clashAB, [1, 1, 0, 1, 1]]));
    expect(state.units.b!.statuses.bleed).toMatchObject({ potency: 3, count: 4 });
    expect(state.units.a!.statuses.bleed).toMatchObject({ potency: 2, count: 2 });
    expect(state.units.a!.hp).toBe(200 - 2 * 3);
    const bleeds = events.filter((e) => e.kind === 'fixedDamage' && e.source === '流血');
    expect(bleeds).toHaveLength(4);
  });

  it('流血可以在拚點中把人打倒，拚點就此結束', () => {
    const b = two({}, { maxHp: 3 });
    const { state, events } = last(run(b, T, st('b', 'bleed', 5, 5), [clashAB, [1, 1, 0]]));
    expect(state.units.b!.dead).toBe(true);
    expect(events.some((e) => e.kind === 'clashExchange')).toBe(false);
  });

  it('破裂：被擊中時受傷', () => {
    const { state } = last(run(two(), T, st('b', 'rupture', 5, 2), [atk, [0, 0]]));
    // 兩擊各 5、5，加破裂 5、5
    expect(state.units.b!.hp).toBe(200 - 20);
    expect(state.units.b!.statuses.rupture).toBeUndefined();
  });

  it('沉淪：有理智扣理智，沒理智改扣血', () => {
    const s1 = last(run(two(), T, st('b', 'sinking', 3, 5), [atk, [0, 0]])).state;
    expect(s1.units.b!.sp).toBe(-6);
    expect(s1.units.b!.hp).toBe(190);
    const s2 = last(run(two({}, { sanity: { enabled: false } }), T, st('b', 'sinking', 3, 5), [atk, [0, 0]])).state;
    expect(s2.units.b!.hp).toBe(200 - 10 - 6);
    expect(s2.units.b!.statuses.sinking!.count).toBe(3);
  });

  it('呼吸：暴擊率＝強度 × 5%，暴擊時次數 −1', () => {
    // 擲骰：硬幣1、暴擊、硬幣2、暴擊
    const { state, events } = last(run(two(), T, st('a', 'poise', 10, 3), [atk, [0, 1, 0, 0]]));
    const hits = events.filter((e) => e.kind === 'hit');
    expect(hits.map((h) => h.kind === 'hit' && h.crit)).toEqual([true, false]);
    expect(hits[0]!.kind === 'hit' && hits[0]!.damage).toBe(6); // 5 × 1.2
    expect(state.units.a!.statuses.poise).toMatchObject({ potency: 10, count: 2 });
    expect(last(run(two(), T, st('a', 'poise', 10, 1), E)).state.units.a!.statuses.poise).toBeUndefined();
  });

  it('充能：上限 20，回合結束 −1 次', () => {
    const s = last(run(two(), T, st('a', 'charge', 30, 5), E)).state;
    expect(s.units.a!.statuses.charge).toMatchObject({ potency: 20, count: 4 });
  });

  it('震顫：被引爆時失衡閾值上移＝強度 %', () => {
    const burst = skill('a.hit', 5, [{ power: 0, effects: [{ on: 'hit', do: [{ triggerStatus: 'tremor', to: 'target' }] }] } as never]);
    const b = two({}, { staggerThresholds: [50] }, burst);
    const s = last(run(b, T, { type: 'kpSet', unit: 'b', field: 'hp', value: 110 }, st('b', 'tremor', 10, 2), [atk, [0]])).state;
    // 105 HP，閾值 50%→60%（120），跨過 → 失衡
    expect(s.units.b!.hp).toBe(105);
    expect(s.units.b!.staggerLevel).toBe(1);
    expect(s.units.b!.statuses.tremor!.count).toBe(1);
  });

  it('加速、束縛改速度修正；回合結束移除', async () => {
    const { modsOf } = await import('../src/engine');
    const s = last(run(two(), T, st('a', 'haste', 3, 1), st('a', 'bind', 1, 1))).state;
    expect(modsOf(s, 'a').speed).toBe(2);
    const s2 = last(run(two(), T, st('a', 'haste', 3, 1), E)).state;
    expect(s2.units.a!.statuses.haste).toBeUndefined();
  });

  it('威力提升影響拚點；威力下降可抵消', () => {
    const b = two({}, {}, skill('a.hit', 3, [3]));
    const s = last(run(b, T, st('a', 'powerUp', 2, 1), [clashAB, [0, 1]]));
    const ex = s.events.find((e) => e.kind === 'clashExchange');
    expect(ex && ex.kind === 'clashExchange' && ex.aPower).toBe(5);
  });

  it('傷害增加、易損、守護', () => {
    const b = two({}, {}, skill('a.hit', 10, [1]));
    const hp = (...acts: Action[]) => last(run(b, T, ...acts, [atk, [0]])).state.units.b!.hp;
    expect(hp(st('a', 'damageUp', 2, 1))).toBe(188);
    expect(hp(st('b', 'fragile', 3, 1))).toBe(187);
    expect(hp(st('b', 'fragile', 3, 1), st('b', 'protection', 3, 1))).toBe(190);
  });

  it('斬擊易損只對斬擊傷害生效', () => {
    const slash = two({}, {}, skill('a.hit', 10, [1], { damageType: 'slash' }));
    const blunt = two({}, {}, skill('a.hit', 10, [1], { damageType: 'blunt' }));
    expect(last(run(slash, T, st('b', 'slashFragile', 5, 1), [atk, [0]])).state.units.b!.hp).toBe(185);
    expect(last(run(blunt, T, st('b', 'slashFragile', 5, 1), [atk, [0]])).state.units.b!.hp).toBe(190);
  });

  it('預約佇列：下回合開始才給', () => {
    const b = two({ passives: [{ on: 'clashWin', do: [{ status: 'damageUp', potency: 2, to: 'self', nextTurn: true }] }] }, {}, skill('a.hit', 3, [3]));
    const now = run(b, T, [clashAB, [1, 0, 1]]);
    expect(last(now).state.units.a!.statuses.damageUp).toBeUndefined();
    expect(last(run(now, E, T)).state.units.a!.statuses.damageUp!.potency).toBe(2);
  });

  it('狀態傷害修正：受到燒傷傷害減半', () => {
    const b = two({}, { passives: [{ on: 'beforeStatusDamage', if: { hasStatus: 'burn' }, do: [{ damageMult: -0.5 }] }] });
    expect(last(run(b, T, st('b', 'burn', 9, 1), E)).state.units.b!.hp).toBe(196);
  });

  it('狀態歸零觸發、狀態互換、清除狀態', () => {
    const b = two({}, { passives: [{ on: 'statusZero', do: [{ shield: 5 }] }] });
    expect(last(run(b, T, st('b', 'burn', 2, 1), E)).state.units.b!.shield).toBe(5);
    const s = last(run(two({ passives: [{ on: 'turnStart', do: [{ swapStatus: ['burn', 'bleed'] }] }] }), st('a', 'burn', 4, 2), T)).state;
    expect(s.units.a!.statuses.burn).toBeUndefined();
    expect(s.units.a!.statuses.bleed).toMatchObject({ potency: 4, count: 2 });
    const c = last(run(two({ passives: [{ on: 'turnStart', do: [{ clearStatuses: true, keep: ['charge'] }] }] }), st('a', 'burn', 4, 2), st('a', 'charge', 3, 1), T)).state;
    expect(Object.keys(c.units.a!.statuses)).toEqual(['charge']);
  });

  it('自訂狀態可以蓋過內建（例：燒傷改成回合開始觸發）', () => {
    const early: StatusDef = { id: 'burn', name: '燒傷', damaging: true, blocks: [{ on: 'turnStart', do: [{ fixedDamage: 'potency', to: 'self' }, { status: 'burn', count: -1, to: 'self' }] }] };
    const s = last(run(two({}, {}, undefined, [early]), st('b', 'burn', 5, 1), T)).state;
    expect(s.units.b!.hp).toBe(195);
  });
});

describe('#11 戰鬥開始／結束觸發', () => {
  it('第 1 回合開始前觸發「戰鬥開始」，只觸發一次', () => {
    const b = arena([dummy('a', { side: 'ally', passives: [{ on: 'battleStart', do: [{ status: 'poise', potency: 3, count: 3, to: 'self' }] }] }), dummy('e')], [skill('a.hit', 3, [3]), skill('e.hit', 3, [3])]).battle;
    let r = run(b, { type: 'turnStart' });
    expect(last(r).state.units.a!.statuses.poise).toMatchObject({ potency: 3, count: 3 });
    r = run(r, { type: 'turnEnd' }, { type: 'turnStart' });
    expect(last(r).state.units.a!.statuses.poise!.potency).toBe(3);
  });
});
