// 算式小幫手：下拉選單組出來的算式，引擎真的算得對；中文「讀作」翻得出來
import { describe, expect, it } from 'vitest';
import type { Action, Block } from '../src/engine';
import { SAMPLE_PACK } from '../src/content/samples';
import { appendVar, buildScaled, buildSimple, explainExpr, parseScaled, parseSimple, usedNames, varGroups } from '../src/ui/editor/exprhelp';
import { arena, dummy, last, run, skill } from './helpers';

const T: Action = { type: 'turnStart' };
const st = (unit: string, status: string, potency: number, count: number): Action => ({ type: 'addStatus', unit, status, potency, count });
const atk: Action = { type: 'attack', attacker: 'a', skill: 'a.hit', target: 'b' };

/** a 用一枚硬幣的技能打 b（不拚點）；硬幣擲反面，所以威力＝基礎 3＋加成 */
function hitPower(effects: Block[], setup: Action[]): number[] {
  const a = dummy('a', { side: 'ally' });
  const b = dummy('b');
  const ar = arena([a, b], [skill('a.hit', 3, [2, 2], { effects }), skill('b.hit', 1, [1])]);
  const bt = run(ar.battle, T, ...setup, [atk, [0, 0, 0, 0]]);
  return last(bt).events.filter((e) => e.kind === 'hit').map((e) => (e as { power: number }).power);
}

describe('原作技能的兩條寫法，引擎算得對', () => {
  // 第 1 條：[使用時] 若自身呼吸強度不低於 6，本技能每枚硬幣威力 +1
  const line1: Block = { on: 'useSkill', if: 'self.status.poise.potency >= 6', do: [{ power: 1, kind: 'coin' }] };
  it('呼吸 6 → 每枚硬幣 +1；呼吸 5 → 不加', () => {
    // 擲骰順序：硬幣、暴擊判定、硬幣、暴擊判定；兩枚都擲正面、都不暴擊
    const a = dummy('a', { side: 'ally' });
    const b = dummy('b');
    const ar = arena([a, b], [skill('a.hit', 3, [2, 2], { effects: [line1] }), skill('b.hit', 1, [1])]);
    const p = (poise: number) => last(run(ar.battle, T, st('a', 'poise', poise, 1), [atk, [1, 0, 1, 0]])).events.filter((e) => e.kind === 'hit').map((e) => (e as { power: number }).power);
    expect(p(6)).toEqual([6, 9]); // 3 +3 → 6，再 +3 → 9
    expect(p(5)).toEqual([5, 7]);
  });

  // 第 2 條：[使用時] 目標燒傷＋流血強度之和每有 6，最終威力 +1（最多 +2）
  const expr2 = 'min(2, floor((target.status.burn.potency + target.status.bleed.potency) / 6))';
  const line2: Block = { on: 'useSkill', do: [{ power: expr2, kind: 'final' }] };
  it('燒傷 4＋流血 9＝13 → +2；5 → +0；6 → +1；30 → 最多 +2', () => {
    expect(hitPower([line2], [st('b', 'burn', 4, 1), st('b', 'bleed', 9, 1)])).toEqual([5, 5]);
    expect(hitPower([line2], [st('b', 'burn', 3, 1), st('b', 'bleed', 2, 1)])).toEqual([3, 3]);
    expect(hitPower([line2], [st('b', 'burn', 6, 1)])).toEqual([4, 4]);
    expect(hitPower([line2], [st('b', 'burn', 15, 1), st('b', 'bleed', 15, 1)])).toEqual([5, 5]);
  });

  it('小幫手組出來的就是這兩條算式', () => {
    expect(buildSimple({ v: 'self.status.poise.potency', op: '>=', n: '6' })).toBe('self.status.poise.potency >= 6');
    expect(buildScaled({ vars: ['target.status.burn.potency', 'target.status.bleed.potency'], per: '6', times: '1', cap: '2' })).toBe(expr2);
  });
});

describe('算式小幫手', () => {
  const pack = SAMPLE_PACK;
  it('簡單條件拆得開也組得回去', () => {
    expect(parseSimple('self.sp >= 20')).toEqual({ v: 'self.sp', op: '>=', n: '20' });
    expect(parseSimple('self.sp >= 20 && x')).toBeNull();
  });
  it('每 N 點加多少：拆得開也組得回去', () => {
    const cases = [
      { vars: ['self.sp'], per: '1', times: '1', cap: '' },
      { vars: ['self.sp'], per: '5', times: '1', cap: '' },
      { vars: ['self.sp', 'target.hp'], per: '6', times: '2', cap: '4' },
      { vars: ['target.status.burn.potency'], per: '1', times: '3', cap: '' },
    ];
    for (const c of cases) expect(parseScaled(buildScaled(c))).toEqual(c);
    expect(parseScaled('self.sp * 2 + 1')).toBeNull();
  });
  it('讀作：翻成中文', () => {
    expect(explainExpr('self.status.poise.potency >= 6', pack)).toBe('自己的呼吸強度 ≥ 6');
    expect(explainExpr('min(2, floor((target.status.burn.potency + target.status.bleed.potency) / 6))', pack)).toBe('取較小(2, 無條件捨去((目標的燒傷強度 + 目標的流血強度) ÷ 6))');
    expect(explainExpr('counter.lostLast >= 2', pack)).toBe('計數器「lostLast」 ≥ 2');
  });
  it('下拉清單有自己、目標、狀態強度，和內容包用過的計數器、資源', () => {
    const all = varGroups(pack).flatMap((g) => g.opts.map(([v]) => v));
    expect(all).toContain('self.sp');
    expect(all).toContain('target.status.bleed.potency');
    expect(all).toContain('self.resource.phase');
    expect(all).toContain('counter.lostLast');
    expect(usedNames(pack).counters).toContain('sinceP2');
  });
  it('插入代號：空的直接換掉，有東西就接上', () => {
    expect(appendVar(undefined, 'self.sp')).toBe('self.sp');
    expect(appendVar(3, 'self.sp')).toBe('self.sp');
    expect(appendVar('self.hp', 'self.sp')).toBe('self.hp + self.sp');
    expect(appendVar('self.hp *', 'self.sp')).toBe('self.hp * self.sp');
  });
});
