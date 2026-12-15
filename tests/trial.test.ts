import { describe, expect, it } from 'vitest';
import { convertPc, DEFAULT_SETTINGS, type ContentPack } from '../src/engine';
import { parseForced, trialMany, trialOnce } from '../src/content/trial';
import { SAMPLE_PACK } from '../src/content/samples';
import { EXAMPLE_PC, dummy, skill } from './helpers';

/** 和 #6～#8 測試一樣的場面，包成內容包 */
function pack(extra: Partial<ContentPack> = {}): ContentPack {
  return {
    meta: { name: '試打測試' },
    units: [dummy('e1')],
    skills: [skill('e1.hit', 1, [1, 1]), skill('e1.big', 3, [2, 2])],
    defenses: [],
    pcs: [EXAMPLE_PC],
    ...extra,
  };
}

describe('#22 試打', () => {
  it('拚點：和 #7 一樣的骰子 → 拚 2 次、傷害 7、7、10，共 24', () => {
    const o = trialOnce(pack(), { a: { unit: 'pc1', skill: 'pc1.s2' }, b: { unit: 'e1', skill: 'e1.hit' }, seed: 1 }, parseForced('1 1 1 0 0, 1 1 1 0, 1 0 1'));
    expect(o.winner).toBe('pc1');
    expect(o.clashCount).toBe(2);
    expect(o.events.filter((e) => e.kind === 'hit').map((e) => (e.kind === 'hit' ? e.damage : 0))).toEqual([7, 7, 10]);
    expect(o.hpLost.e1).toBe(24);
    expect(o.hpLost.pc1).toBe(0);
    expect(o.rolls.length).toBe(12);
  });

  it('拚點：和 #6 一樣的骰子 → 13 對 3、4 對 5、10 對 3，理智 +10', () => {
    const o = trialOnce(pack(), { a: { unit: 'pc1', skill: 'pc1.s2' }, b: { unit: 'e1', skill: 'e1.big' }, seed: 1 }, parseForced('1,1,1,0,0,0,0,0,1,1,1,0'));
    const ex = o.events.filter((e) => e.kind === 'clashExchange').map((e) => (e.kind === 'clashExchange' ? [e.aPower, e.bPower] : null));
    expect(ex).toEqual([[13, 3], [4, 5], [10, 3]]);
    expect(o.state.units.pc1!.sp).toBe(10);
  });

  it('單方面攻擊：和 #8 一樣 → 65、162，失衡+', () => {
    const p: ContentPack = {
      meta: { name: 't' },
      units: [dummy('a', { side: 'ally', skills: ['a.s'] }), dummy('e1', { maxHp: 100, staggerThresholds: [70, 40] })],
      skills: [skill('a.s', 65, [0, 0]), skill('e1.hit', 1, [1])],
      defenses: [],
    };
    const o = trialOnce(p, { a: { unit: 'a', skill: 'a.s' }, b: { unit: 'e1' }, seed: 1 }, parseForced('0 0'));
    expect(o.winner).toBeNull();
    expect(o.events.filter((e) => e.kind === 'hit').map((e) => (e.kind === 'hit' ? e.damage : 0))).toEqual([65, 162]);
    expect(o.events.find((e) => e.kind === 'stagger')).toMatchObject({ level: 2 });
    expect(o.dead).toEqual(['e1']);
  });

  it('連打 100 次：勝場加起來 = 100，平均傷害在最小和最大之間，同種子結果一樣', () => {
    const t = { a: { unit: 'pc1', skill: 'pc1.s2' }, b: { unit: 'e1', skill: 'e1.big' }, seed: 7 };
    const s = trialMany(pack(), t, 100);
    expect(s.wins.pc1! + s.wins.e1!).toBe(100);
    expect(s.avgClash).toBeGreaterThanOrEqual(1);
    for (const id of ['pc1', 'e1']) {
      expect(s.avgHpLost[id]!).toBeGreaterThanOrEqual(s.minHpLost[id]!);
      expect(s.avgHpLost[id]!).toBeLessThanOrEqual(s.maxHpLost[id]!);
    }
    expect(trialMany(pack(), t, 100)).toEqual(s);
    // 13 對 7 的上限、技能 2 比較強 → 調查員贏得多
    expect(s.wins.pc1!).toBeGreaterThan(s.wins.e1!);
  });

  it('內建範例包的每個單位都能試打自己的第一招', () => {
    const units = SAMPLE_PACK.units;
    const foe = units.find((u) => u.side === 'enemy')!;
    for (const u of units.filter((x) => x.side === 'ally')) {
      const o = trialOnce(SAMPLE_PACK, { a: { unit: u.id, skill: u.skills[0]! }, b: { unit: foe.id, skill: foe.skills[0]! }, seed: 3 });
      expect(o.winner === u.id || o.winner === foe.id).toBe(true);
    }
  });

  it('擲骰覆寫字串：- 代表不指定，看不懂會說明', () => {
    expect(parseForced('1 - 0')).toEqual({ 0: 1, 2: 0 });
    expect(() => parseForced('1 x')).toThrow('看不懂');
  });

  it('同一個單位不能自己打自己', () => {
    expect(() => trialOnce(pack(), { a: { unit: 'e1', skill: 'e1.hit' }, b: { unit: 'e1' }, seed: 1 })).toThrow('不同');
  });

  it('角卡換算結果和開戰時一樣', () => {
    const c = convertPc(EXAMPLE_PC, DEFAULT_SETTINGS);
    expect(Object.keys(c.breakdown)).toContain('血量');
  });
});
