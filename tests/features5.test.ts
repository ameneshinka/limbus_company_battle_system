// 蜘蛛巢良秀需要的 5 條新功能：暴擊時增傷、動態攻擊容量、追加硬幣、無法拚點、移除失衡閾值
import { describe, expect, it } from 'vitest';
import { matchClashes, type Action, type AttackSkill, type Block, type Plan, type UnitDef } from '../src/engine';
import { arena, dummy, last, run, skill } from './helpers';

const T: Action = { type: 'turnStart' };
const R: Action = { type: 'resolveTurn' };
const P = (slot: string, sk: string, target: string): Action => ({ type: 'plan', slot, plan: { kind: 'skill', skill: sk, target } as Plan });
const ally = (id: string, speed: number, opts: Partial<UnitDef> = {}): UnitDef => dummy(id, { side: 'ally', name: id, speed: [speed, speed], ...opts });
const foe = (id: string, speed: number, opts: Partial<UnitDef> = {}): UnitDef => dummy(id, { name: id, speed: [speed, speed], ...opts });
const hits = (...ids: string[]): AttackSkill[] => ids.map((id) => skill(`${id}.hit`, 3, [3]));
const w = (units: UnitDef[], extra: AttackSkill[] = []) => arena(units, [...hits(...units.map((u) => u.id)), ...extra]).battle;
const ones = (n = 60) => Array.from({ length: n }, () => 1);
const hitEvents = (b: ReturnType<typeof run>) => last(b).events.filter((e) => e.kind === 'hit') as { kind: 'hit'; target: string; damage: number; coinIndex: number; crit: boolean }[];

/** e 用 sk 單方面打 a（a 沒有出手） */
function oneShot(sk: AttackSkill, eOpts: Partial<UnitDef> = {}, allies: UnitDef[] = [ally('a', 1)], pre: Action[] = []) {
  const b = w([...allies, foe('e', 9, { skills: [sk.id], pattern: 'p', patterns: { p: [[sk.id]] }, ...eOpts })], [sk]);
  return run(b, T, ...pre, P('e#1', sk.id, 'a#1'), [R, ones()]);
}

describe('暴擊時增傷（算式代號 crit）', () => {
  const sk = skill('cut', 10, [0]);
  const critUp: Block = { on: 'beforeHit', if: 'crit', do: [{ damageMult: 1 }] };
  const poise: Action = { type: 'addStatus', unit: 'e', status: 'poise', potency: 20, count: 5 };

  it('暴擊時傷害 +100%，沒暴擊不加', () => {
    const plain = hitEvents(oneShot(sk, {}, undefined, [poise]))[0]!;
    const up = hitEvents(oneShot(sk, { passives: [critUp] }, undefined, [poise]))[0]!;
    expect(plain.crit).toBe(true);
    expect(up.damage).toBe(Math.floor(plain.damage * 2));
    const noCrit = hitEvents(oneShot(sk, { passives: [critUp] }))[0]!;
    const base = hitEvents(oneShot(sk))[0]!;
    expect(noCrit.crit).toBe(false);
    expect(noCrit.damage).toBe(base.damage);
  });
});

describe('動態攻擊容量（效果 attackWeight、代號 attackWeight／targets）', () => {
  const three = [ally('a', 1), ally('b', 1), ally('c', 1)];

  it('使用技能時容量 +2：一招打 3 個人', () => {
    const sk = skill('wide', 5, [1], { effects: [{ on: 'useSkill', do: [{ attackWeight: 2 }] }] });
    const targets = new Set(hitEvents(oneShot(sk, {}, three)).map((e) => e.target));
    expect([...targets].sort()).toEqual(['a', 'b', 'c']);
  });

  it('容量高於目標數：每高 1 點傷害 +50%', () => {
    const bonus: Block = { on: 'beforeHit', do: [{ damageMult: 'max(0, attackWeight - targets) * 0.5' }] };
    const base = skill('big', 10, [0], { attackWeight: 3 });
    const plain = hitEvents(oneShot(base, {}, [ally('a', 1)]))[0]!;
    const sk = skill('big2', 10, [0], { attackWeight: 3, effects: [bonus] });
    const up = hitEvents(oneShot(sk, {}, [ally('a', 1)]))[0]!;
    // 容量 3、只有 1 個目標 → 高 2 點 → +100%
    expect(up.damage).toBe(Math.floor(plain.damage * 2));
  });

  it('使用技能時的威力加成也算進額外目標', () => {
    const sk = skill('wide2', 5, [0], { attackWeight: 2, effects: [{ on: 'useSkill', do: [{ power: 5, kind: 'final' }] }] });
    const hs = hitEvents(oneShot(sk, {}, [ally('a', 1), ally('b', 1)]));
    expect(hs).toHaveLength(2);
    expect(hs[0]!.damage).toBe(hs[1]!.damage);
  });
});

describe('追加硬幣（效果 extraCoin）', () => {
  it('在第 2 枚前面多用 2 次第 1 枚', () => {
    const sk = skill('rend', 5, [1, 2], { effects: [{ on: 'useSkill', do: [{ extraCoin: 2, copy: 1, before: 2 }] }] });
    expect(hitEvents(oneShot(sk)).map((e) => e.coinIndex)).toEqual([0, 0, 0, 1]);
  });

  it('複製的硬幣也有原本那枚的效果', () => {
    const sk = skill('rend2', 5, [{ power: 1 }, { power: 2 }], { effects: [{ on: 'useSkill', do: [{ extraCoin: 1 }] }] });
    sk.coins[0]!.effects = [{ on: 'hit', do: [{ status: 'bleed', potency: 1, count: 1, to: 'target' }] }];
    const s = last(oneShot(sk)).state;
    expect(s.units.a!.statuses.bleed?.potency).toBe(2);
  });
});

describe('無法拚點（traits.unclashable）', () => {
  it('互相瞄準也不拚點，雙方各自單方面攻擊', () => {
    const nc = skill('nc', 5, [1], { traits: { unclashable: true } });
    const b = run(w([ally('a', 5), foe('e', 9, { skills: ['nc'], pattern: 'p', patterns: { p: [['nc']] } })], [nc]), T, P('e#1', 'nc', 'a#1'), P('a#1', 'a.hit', 'e#1'));
    expect(matchClashes(last(b).state).map((x) => x.kind)).toEqual(['attack', 'attack']);
    const ev = last(run(b, [R, ones()])).events;
    expect(ev.some((e) => e.kind === 'clashStart')).toBe(false);
    expect(ev.filter((e) => e.kind === 'attackStart')).toHaveLength(2);
  });
});

describe('移除失衡閾值（效果 removeThreshold）與全部硬幣不可碎', () => {
  it('移除最前面的閾值', () => {
    const b = run(w([ally('a', 1), foe('e', 9, { staggerThresholds: [35, 65], passives: [{ on: 'turnStart', do: [{ removeThreshold: 1 }] }] })]), T);
    expect(last(b).state.units.e!.thresholds).toEqual([35]);
  });

  it('使用技能時給「硬幣不可碎」＝全部硬幣', () => {
    const sk = skill('hard', 1, [1, 1, 1], { effects: [{ on: 'useSkill', do: [{ unbreakable: true }] }] });
    const big = skill('big', 20, [9, 9, 9]);
    const b = run(
      w([ally('a', 5, { skills: ['big'] }), foe('e', 9, { skills: ['hard'], pattern: 'p', patterns: { p: [['hard']] } })], [sk, big]),
      T,
      P('e#1', 'hard', 'a#1'),
      P('a#1', 'big', 'e#1'),
      [R, ones()],
    );
    const broken = last(b).events.filter((e) => e.kind === 'coinBroken') as { unbreakable: boolean }[];
    expect(broken).toHaveLength(3);
    expect(broken.every((e) => e.unbreakable)).toBe(true);
  });
});

describe('追加使用的技能也照攻擊容量打多個目標', () => {
  it('回合結束追加使用容量 3 的技能：打到 3 個人', () => {
    const aoe = skill('aoe3', 5, [1], { attackWeight: 3, traits: { undefendable: true } });
    const b = run(
      w([ally('a', 1), ally('b', 1), ally('c', 1), foe('e', 9, { passives: [{ on: 'turnEnd', do: [{ useSkill: 'aoe3', target: { pick: 'random', from: 'enemies' } }] }] })], [aoe]),
      T,
      [{ type: 'turnEnd' }, ones()],
    );
    const targets = new Set(hitEvents(b).map((e) => e.target));
    expect(targets.size).toBe(3);
  });
});
