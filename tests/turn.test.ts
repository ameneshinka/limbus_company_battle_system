// issue #14 回合流程與拚點配對、#15 boss 轉階段
import { describe, expect, it } from 'vitest';
import { matchClashes, revealed, step, suggestPlans, type Action, type AttackSkill, type BattleState, type Plan, type UnitDef } from '../src/engine';
import { arena, dummy, last, run, skill } from './helpers';

const T: Action = { type: 'turnStart' };
const E: Action = { type: 'turnEnd' };
const R: Action = { type: 'resolveTurn' };
const P = (slot: string, sk: string, target: string, extra?: Partial<Extract<Plan, { kind: 'skill' }>>): Action => ({ type: 'plan', slot, plan: { kind: 'skill', skill: sk, target, ...extra } });
const ally = (id: string, speed: number, opts: Partial<UnitDef> = {}): UnitDef => dummy(id, { side: 'ally', name: id, speed: [speed, speed], ...opts });
const foe = (id: string, speed: number, opts: Partial<UnitDef> = {}): UnitDef => dummy(id, { name: id, speed: [speed, speed], ...opts });
const hits = (...ids: string[]): AttackSkill[] => ids.map((id) => skill(`${id}.hit`, 3, [3]));
const w = (units: UnitDef[], extra: AttackSkill[] = []) => arena(units, [...hits(...units.map((u) => u.id)), ...extra]).battle;

describe('#14 行動格與速度', () => {
  it('第 1 回合每人 1 格；之後全隊每回合 +1 格輪流給，每人上限 3', () => {
    let b = w([ally('a', 5), ally('b', 5), foe('e', 5, { slots: 2 })]);
    const count = (s: BattleState, u: string) => s.turnState.slots.filter((x) => x.unit === u).length;
    b = run(b, T);
    let s = last(b).state;
    expect([count(s, 'a'), count(s, 'b'), count(s, 'e')]).toEqual([1, 1, 2]);
    const seen: number[][] = [];
    for (let i = 0; i < 5; i++) {
      b = run(b, E, T);
      s = last(b).state;
      seen.push([count(s, 'a'), count(s, 'b')]);
    }
    expect(seen).toEqual([[2, 1], [2, 2], [3, 2], [3, 3], [3, 3]]);
  });

  it('每格各自擲速度，加速在擲速度時生效', () => {
    const b = w([ally('a', 4, { speed: [1, 9] }), foe('e', 5)]);
    const s = last(run(b, [T, [7]])).state;
    expect(s.turnState.slots.find((x) => x.unit === 'a')!.speed).toBe(7);
    const h = last(run(b, { type: 'addStatus', unit: 'a', status: 'haste', potency: 2, count: 1 }, E, [T, [7]])).state;
    // 回合結束移除了加速，所以不加
    expect(h.turnState.slots.find((x) => x.unit === 'a')!.speed).toBe(7);
  });
});

describe('#14 拚點配對', () => {
  it('互相瞄準一定拚點，就算比較慢', () => {
    const s = last(run(w([ally('a', 2), foe('e', 8)]), T, P('a#1', 'a.hit', 'e#1'), P('e#1', 'e.hit', 'a#1'))).state;
    expect(matchClashes(s)).toEqual([{ kind: 'clash', a: 'a#1', b: 'e#1', speed: 8 }]);
  });

  it('速度比較快可以攔截打隊友的敵人格；比較慢就只是單方面攻擊', () => {
    const fast = last(run(w([ally('a', 6), ally('b', 2), foe('e', 5)]), T, P('a#1', 'a.hit', 'e#1'), P('e#1', 'e.hit', 'b#1'))).state;
    expect(matchClashes(fast)).toEqual([{ kind: 'clash', a: 'a#1', b: 'e#1', speed: 6 }]);
    const slow = last(run(w([ally('a', 4), ally('b', 2), foe('e', 5)]), T, P('a#1', 'a.hit', 'e#1'), P('e#1', 'e.hit', 'b#1'))).state;
    expect(matchClashes(slow).map((x) => x.kind)).toEqual(['attack', 'attack']);
  });

  it('無視速度的技能也能攔截', () => {
    const b = w([ally('a', 1, { skills: ['force'] }), ally('b', 2), foe('e', 5)], [skill('force', 3, [3], { traits: { ignoreSpeedForClash: true } })]);
    const s = last(run(b, T, P('a#1', 'force', 'e#1'), P('e#1', 'e.hit', 'b#1'))).state;
    expect(matchClashes(s)).toEqual([{ kind: 'clash', a: 'a#1', b: 'e#1', speed: 5 }]);
  });

  it('多人搶同一格時最快的拿到，其他人單方面攻擊', () => {
    const s = last(run(w([ally('a', 6), ally('b', 7), ally('c', 1), foe('e', 5)]), T, P('a#1', 'a.hit', 'e#1'), P('b#1', 'b.hit', 'e#1'), P('e#1', 'e.hit', 'c#1'))).state;
    const m = matchClashes(s);
    expect(m.find((x) => x.kind === 'clash')).toEqual({ kind: 'clash', a: 'b#1', b: 'e#1', speed: 7 });
    expect(m.filter((x) => x.kind === 'attack').map((x) => x.kind === 'attack' && x.slot)).toEqual(['a#1']);
  });

  it('結算依速度由快到慢；同速比 DEX', () => {
    const s = last(run(w([ally('a', 3, { dex: 40 }), ally('b', 3, { dex: 80 }), foe('e', 9), foe('f', 1)]), T, P('a#1', 'a.hit', 'f#1'), P('b#1', 'b.hit', 'f#1'), P('e#1', 'e.hit', 'a#1'))).state;
    expect(matchClashes(s).map((x) => (x.kind === 'attack' ? x.slot : `${x.a}x${x.b}`))).toEqual(['e#1', 'b#1', 'a#1']);
  });
});

describe('#14 結算', () => {
  it('一回合打完：拚點、單方面攻擊都會發生', () => {
    const b = run(w([ally('a', 6), ally('b', 2), foe('e', 5)]), T, P('a#1', 'a.hit', 'e#1'), P('b#1', 'b.hit', 'e#1'), P('e#1', 'e.hit', 'a#1'), R);
    const ev = last(b).events;
    expect(ev.filter((e) => e.kind === 'clashStart')).toHaveLength(1);
    expect(ev.filter((e) => e.kind === 'attackStart').length).toBeGreaterThanOrEqual(2);
  });

  it('失衡的單位這回合剩下的格取消', () => {
    const big = skill('big', 40, [1]);
    const b = run(
      w([ally('a', 9, { skills: ['big'] }), foe('e', 5, { staggerThresholds: [90], slots: 2 })], [big]),
      T,
      P('a#1', 'big', 'e#1'),
      P('e#1', 'e.hit', 'a#1'),
      P('e#2', 'e.hit', 'a#1'),
      [R, [0, 0, 0]],
    );
    const ev = last(b).events;
    // a 拚贏（e 的硬幣反面），打到 e 失衡，e#2 不出手
    expect(ev.some((e) => e.kind === 'stagger')).toBe(true);
    expect(ev.filter((e) => e.kind === 'attackStart' && e.attacker === 'e')).toHaveLength(0);
  });

  it('攻擊權重 3：同一招打 3 個人', () => {
    const aoe = skill('aoe', 5, [1], { attackWeight: 3 });
    const b = run(w([ally('a', 1), ally('b', 1), ally('c', 1), foe('e', 9, { skills: ['aoe'], pattern: 'p', patterns: { p: [['aoe']] } })], [aoe]), T, P('e#1', 'aoe', 'a#1'), R);
    const s = last(b).state;
    expect(['a', 'b', 'c'].map((id) => s.units[id]!.hp < 200)).toEqual([true, true, true]);
  });

  it('每枚硬幣隨機換目標', () => {
    const rnd = skill('rnd', 5, [1, 1, 1], { traits: { randomTargetPerCoin: true } });
    const b = run(w([ally('a', 1), ally('b', 1), foe('e', 9, { skills: ['rnd'], pattern: 'p', patterns: { p: [['rnd']] } })], [rnd]), T, P('e#1', 'rnd', 'a#1'), R);
    const targets = last(b).events.filter((e) => e.kind === 'hit').map((e) => e.kind === 'hit' && e.target);
    expect(targets).toHaveLength(3);
  });

  it('硬幣隨機效果表：抽到的傷害類型套用到這一擊', () => {
    const tbl = skill('tbl', 10, [{ power: 0, table: [{ name: '刀', weight: 1, damageType: 'slash' }, { name: '槌', weight: 0, damageType: 'blunt' }] } as never]);
    const b = run(
      w([ally('a', 1), foe('e', 9, { skills: ['tbl'], pattern: 'p', patterns: { p: [['tbl']] } })], [tbl]),
      T,
      { type: 'addStatus', unit: 'a', status: 'slashFragile', potency: 5, count: 1 },
      P('e#1', 'tbl', 'a#1'),
      R,
    );
    expect(last(b).state.units.a!.hp).toBe(185);
  });

  it('強制目標：鎖定血量最低者', () => {
    const lock = skill('lock', 5, [1], { forceTarget: { pick: 'lowestHp', from: 'enemies' } });
    const b = run(
      w([ally('a', 1), ally('b', 1), foe('e', 9, { skills: ['lock'], pattern: 'p', patterns: { p: [['lock']] } })], [lock]),
      { type: 'kpSet', unit: 'b', field: 'hp', value: 30 },
      T,
      P('e#1', 'lock', 'a#1'),
    );
    expect(last(b).state.turnState.slots.find((x) => x.id === 'e#1')!.plan).toMatchObject({ target: 'b#1' });
  });

  it('結束本回合：之後的行動取消', () => {
    const fin = skill('fin', 5, [1], { effects: [{ on: 'attackEnd', do: [{ endTurn: true }] }] });
    const b = run(w([ally('a', 1), foe('e', 9, { slots: 2, skills: ['fin'], pattern: 'p', patterns: { p: [['fin', 'fin']] } })], [fin]), T, P('e#1', 'fin', 'a#1'), P('e#2', 'fin', 'a#1'), R);
    const ev = last(b).events;
    expect(ev.filter((e) => e.kind === 'attackStart')).toHaveLength(1);
    expect(ev.some((e) => e.kind === 'note' && e.text.includes('本回合被效果結束'))).toBe(true);
  });

  it('閃避成功後立刻使用技能反擊', () => {
    const units = [ally('a', 1, { defenses: ['dodge'], passives: [{ on: 'evadeSuccess', limit: { perTurn: 1 }, do: [{ useSkill: 'a.hit', target: 'target' }] }] }), foe('e', 9)];
    const b = arena(units, hits('a', 'e'), [{ id: 'dodge', name: '閃避', kind: 'evade', basePower: 10, coins: [] }]).battle;
    const r = run(b, T, P('e#1', 'e.hit', 'a#1'), { type: 'plan', slot: 'a#1', plan: { kind: 'defense', defense: 'dodge' } }, [R, [0]]);
    const ev = last(r).events;
    expect(ev.some((e) => e.kind === 'evade' && e.success)).toBe(true);
    expect(ev.some((e) => e.kind === 'attackStart' && e.attacker === 'a')).toBe(true);
  });

  it('追加行動格：回合開始時多一格專用技能', () => {
    const units = [ally('a', 1, { passives: [{ on: 'turnStart', if: 'turn >= 2', do: [{ addSlot: { skill: 'a.hit' } }] }] }), foe('e', 9)];
    const b = run(w(units), T, E, T);
    const s = last(b).state;
    expect(s.turnState.slots.filter((x) => x.unit === 'a')).toHaveLength(3);
    expect(s.turnState.slots.find((x) => x.id === 'a#3')!.fixedSkill).toBe('a.hit');
  });

  it('技能消耗資源：不夠就取消，裝填後可用', () => {
    const gun = skill('gun', 10, [1], { cost: { ammo: 1 } });
    const units = [foe('e', 1), ally('a', 9, { skills: ['gun'], passives: [{ on: 'turnStart', if: 'turn == 2', do: [{ resource: 'ammo', add: 1 }] }] })];
    let b = run(w(units, [gun]), T, P('a#1', 'gun', 'e#1'), R);
    expect(last(b).events.some((e) => e.kind === 'note' && e.text.includes('不夠'))).toBe(true);
    b = run(b, E, T, P('a#1', 'gun', 'e#1'), R);
    expect(last(b).state.units.a!.resources.ammo).toBe(0);
    expect(last(b).events.some((e) => e.kind === 'attackStart' && e.attacker === 'a')).toBe(true);
  });

  it('排計畫時改主意：牌放回去', () => {
    const b = run(w([ally('a', 1, { skills: ['a.hit', 'x'] }), foe('e', 9)], [skill('x', 1, [1], { weight: 3 })]), T);
    const before = last(b).state.decks.a!.pile.length;
    const card = revealed(last(b).state, 'a')[0]!;
    const once = run(b, P('a#1', card, 'e#1'));
    const twice = run(once, P('a#1', card, 'e#1'));
    expect(last(once).state.decks.a!.pile.length).toBe(before - 1);
    expect(last(twice).state.decks.a!.pile.length).toBe(before - 1);
  });
});

describe('#15 boss 轉階段', () => {
  it('血量跨 55% 時，下回合才換成新技能組，這回合照舊', () => {
    const boss = foe('boss', 1, {
      maxHp: 100,
      skills: ['old'],
      pattern: 'p1',
      patterns: { p1: [['old']], p2: [['new']] },
      passives: [{ on: 'hpBelow', pct: 55, do: [{ skillSet: 'phase2', mode: 'replace' }, { pattern: 'p2' }, { clearStatuses: true }] }],
    });
    const units = [ally('a', 9, { skills: ['big'] }), boss];
    const skills = [skill('big', 50, [1]), skill('old', 1, [1]), skill('new', 9, [9])];
    const settings = arena(units, skills).battle;
    const b0 = { ...settings, initial: { ...settings.initial, skillSets: { phase2: { id: 'phase2', name: '第二階段', skills: ['new'] } } } };
    let b = run(b0, T, { type: 'addStatus', unit: 'boss', status: 'fragile', potency: 0.5 as never, count: 1 }, P('a#1', 'big', 'boss#1'), P('boss#1', 'old', 'a#1'), [R, [0, 0, 0]]);
    let s = last(b).state;
    expect(s.units.boss!.hp).toBeLessThanOrEqual(55);
    expect(s.activeSets.boss).toBeUndefined();
    expect(s.turnState.slots.find((x) => x.unit === 'boss')!.plan).toMatchObject({ skill: 'old' });
    b = run(b, E, T);
    s = last(b).state;
    expect(s.activeSets.boss).toEqual(['phase2']);
    expect(suggestPlans(s, 'enemy')[0]!.plan).toMatchObject({ skill: 'new' });
  });
});

describe('#14 驗收：4 PC 對 1 boss 打完一整場', () => {
  it('從第 1 回合跑到分出勝負', () => {
    const pcs = ['p1', 'p2', 'p3', 'p4'].map((id, i) => ally(id, 3 + i, { skills: [`${id}.s1`, `${id}.s2`, `${id}.s3`], dex: 50 + i, maxHp: 80, staggerThresholds: [50] }));
    const boss = foe('boss', 4, {
      maxHp: 400,
      slots: 2,
      speed: [2, 6],
      staggerThresholds: [60, 30],
      skills: ['b.a', 'b.b'],
      pattern: 'main',
      patterns: { main: [['b.a', 'b.b'], ['b.b', 'b.a']] },
      passives: [{ on: 'hit', do: [{ status: 'burn', potency: 1, count: 1, to: 'target' }] }],
    });
    const skills: AttackSkill[] = [
      ...pcs.flatMap((p) => [skill(`${p.id}.s1`, 4, [3], { weight: 3 }), skill(`${p.id}.s2`, 4, [3, 3], { weight: 2 }), skill(`${p.id}.s3`, 4, [3, 3, 3], { weight: 1 })]),
      skill('b.a', 6, [4, 4]),
      skill('b.b', 5, [3, 3, 3], { attackWeight: 2 }),
    ];
    let state = arena([...pcs, boss], skills).battle.initial;
    const go = (a: Action) => (state = step(state, { action: a }).state);
    let turns = 0;
    while (state.result === 'ongoing' && turns < 40) {
      turns++;
      go(T);
      for (const sp of suggestPlans(state, 'enemy')) go({ type: 'plan', slot: sp.slot, plan: sp.plan });
      for (const sl of state.turnState.slots.filter((x) => x.unit !== 'boss')) {
        const card = revealed(state, sl.unit)[0]!;
        go({ type: 'plan', slot: sl.id, plan: { kind: 'skill', skill: card, target: 'boss#1' } });
      }
      go(R);
      go(E);
    }
    expect(state.result).not.toBe('ongoing');
    expect(turns).toBeGreaterThan(1);
  });
});

describe('#15 轉階段的其他觸發', () => {
  const setup = (units: UnitDef[], skills: AttackSkill[], sets: Record<string, string[]>) => {
    const b = arena(units, [...hits(...units.map((u) => u.id)), ...skills]).battle;
    const skillSets = Object.fromEntries(Object.entries(sets).map(([id, sk]) => [id, { id, name: id, skills: sk }]));
    return { ...b, initial: { ...b.initial, skillSets } };
  };

  it('第 3 回合加組：牌堆下回合重洗並包含新技能，舊的也留著', () => {
    const units = [foe('e', 1), ally('a', 5, { skills: ['a.hit'], passives: [{ on: 'turnStart', if: 'turn == 2', limit: { perBattle: 1 }, do: [{ skillSet: 'extra', mode: 'add' }] }] })];
    let b = run(setup(units, [skill('ult', 9, [9])], { extra: ['ult'] }), T, E, T);
    expect(last(b).state.decks.a!.pile).not.toContain('ult');
    b = run(b, E, T);
    const s = last(b).state;
    expect(s.activeSets.a).toEqual(['@base', 'extra']);
    const all = [...s.decks.a!.pile];
    expect(all).toContain('ult');
    expect(all).toContain('a.hit');
  });

  it('隊友倒下時轉階段，並清除自己的狀態、重設資源', () => {
    const units = [
      foe('e1', 1, { maxHp: 1 }),
      foe('boss', 1, {
        skills: ['boss.hit'],
        passives: [
          { on: 'turnStart', do: [{ resource: 'rage', add: 2 }] },
          { on: 'allyDeath', limit: { perBattle: 1 }, do: [{ skillSet: 'p2', mode: 'replace' }, { clearStatuses: true }, { resource: 'rage', set: 0 }] },
        ],
      }),
      ally('a', 9, { skills: ['a.hit'] }),
    ];
    let b = run(setup(units, [skill('fury', 9, [9])], { p2: ['fury'] }), T, { type: 'addStatus', unit: 'boss', status: 'bleed', potency: 3, count: 3 }, P('a#1', 'a.hit', 'e1#1'), R);
    const s = last(b).state;
    expect(s.units.e1!.dead).toBe(true);
    expect(s.units.boss!.statuses.bleed).toBeUndefined();
    expect(s.units.boss!.resources.rage).toBe(0);
    expect(s.activeSets.boss).toBeUndefined();
    b = run(b, E, T);
    expect(last(b).state.activeSets.boss).toEqual(['p2']);
    expect(revealed(last(b).state, 'boss')).toContain('fury');
  });
});

describe('#16 補上的引擎能力', () => {
  it('只能被施加者打：其他人不能瞄準，施加者倒下後失效', () => {
    const prey = { id: 'prey', name: '獵物', onlyBySource: true };
    const units = [ally('a', 5), foe('hunter', 5, { passives: [{ on: 'battleStart', do: [{ status: 'prey', potency: 1, count: 9, to: { unit: 'a' } }] }] }), foe('other', 5)];
    const base = arena(units, hits('a', 'hunter', 'other')).battle;
    const b = { ...base, initial: { ...base.initial, statusDefs: { ...base.initial.statusDefs, prey } } };
    const started = run(b, T);
    expect(() => last(run(started, P('other#1', 'other.hit', 'a#1'))).state).toThrow('只能被特定的人攻擊');
    expect(last(run(started, P('hunter#1', 'hunter.hit', 'a#1'))).state.turnState.slots.find((x) => x.id === 'hunter#1')!.plan).toBeTruthy();
    const killed = run(b, T, { type: 'kpSet', unit: 'hunter', field: 'dead', value: true }, P('other#1', 'other.hit', 'a#1'));
    expect(last(killed).state.turnState.slots.find((x) => x.id === 'other#1')!.plan).toBeTruthy();
  });

  it('輪替清單裡可以排防禦技能', () => {
    const units = [ally('a', 5), foe('e', 5, { slots: 2, defenses: ['dodge'], pattern: 'p', patterns: { p: [['e.hit', 'dodge']] } })];
    const b = arena(units, hits('a', 'e'), [{ id: 'dodge', name: '閃避', kind: 'evade', basePower: 5, coins: [] }]).battle;
    const s = last(run(b, T)).state;
    expect(suggestPlans(s, 'enemy').map((p) => p.plan.kind)).toEqual(['skill', 'defense']);
  });
});
