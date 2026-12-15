// issue #13 牌堆與出招模式
import { describe, expect, it } from 'vitest';
import { revealed, patternSkills, step, type Action, type Block, type UnitDef } from '../src/engine';
import { arena, dummy, last, run, skill } from './helpers';

const T: Action = { type: 'turnStart' };
const E: Action = { type: 'turnEnd' };
const pc = (opts: Partial<UnitDef> = {}): UnitDef => dummy('p', { side: 'ally', skills: ['s1', 's2', 's3'], ...opts });
const deckSkills = [skill('s1', 4, [3], { weight: 3 }), skill('s2', 4, [3, 3], { weight: 2 }), skill('s3', 4, [3, 3, 3], { weight: 1 }), skill('s3+', 6, [4, 4, 4], { weight: 1, enhances: 's3' }), skill('e.hit', 1, [1])];
const world = (p: UnitDef = pc()) => arena([p, dummy('e', { skills: ['e.hit'] })], deckSkills).battle;

describe('#13 牌堆', () => {
  it('回合開始建好牌堆：亮出 2 張', () => {
    const s = last(run(world(), T)).state;
    expect(revealed(s, 'p')).toHaveLength(2);
    expect(s.decks.p!.pile).toHaveLength(6);
  });

  it('3：2：1 牌堆抽 600 次，比例 3：2：1；每副洗牌順序不同', () => {
    let s = last(run(world(), T)).state;
    const count: Record<string, number> = { s1: 0, s2: 0, s3: 0 };
    const orders = new Set<string>();
    for (let i = 0; i < 600; i++) {
      if (i % 6 === 0) orders.add(s.decks.p!.pile.slice(0, 6).join(','));
      const card = revealed(s, 'p')[0]!;
      count[card]! += 1;
      s = step(s, { action: { type: 'pickCard', unit: 'p', skill: card } }).state;
    }
    expect(count).toEqual({ s1: 300, s2: 200, s3: 100 });
    expect(orders.size).toBeGreaterThan(5);
  });

  it('沒選的牌留在最前面', () => {
    const b = run(world(), T);
    const [first, second] = revealed(last(b).state, 'p');
    const s = last(run(b, { type: 'pickCard', unit: 'p', skill: second! })).state;
    expect(revealed(s, 'p')[0]).toBe(first);
  });

  it('挑沒亮出的牌會報錯', () => {
    const b = run(world({ ...pc(), skills: ['s1'] }), T);
    expect(() => last(run(b, { type: 'pickCard', unit: 'p', skill: 's3' }))).toThrow(/亮出的牌裡沒有/);
  });

  it('強化（取代模式）：牌堆裡沒有原技能，張數不變；重洗後也是', () => {
    let b = run(world(), T, { type: 'enhance', unit: 'p', skill: 's3+' });
    let s = last(b).state;
    expect(s.decks.p!.pile).not.toContain('s3');
    expect(s.decks.p!.pile.filter((c) => c === 's3+')).toHaveLength(1);
    for (let i = 0; i < 12; i++) b = run(b, { type: 'pickCard', unit: 'p', skill: revealed(last(b).state, 'p')[0]! });
    s = last(b).state;
    expect(s.decks.p!.pile).not.toContain('s3');
    expect(s.decks.p!.pile).toContain('s3+');
  });

  it('強化（加牌模式）：原技能保留，多 2 張強化版', () => {
    const s = last(run(world(), T, { type: 'enhance', unit: 'p', skill: 's3+', mode: 'add', count: 2 })).state;
    expect(s.decks.p!.pile.filter((c) => c === 's3')).toHaveLength(1);
    expect(s.decks.p!.pile.filter((c) => c === 's3+')).toHaveLength(2);
    expect(s.decks.p!.pile).toHaveLength(8);
  });

  it('被動可以觸發強化：血量低於 50% 時三技能強化', () => {
    const p: Block = { on: 'hpBelow', pct: 50, do: [{ enhance: 's3+' }] };
    const b = run(world(pc({ passives: [p] })), T, { type: 'fixedDamage', unit: 'p', amount: 120, source: 'KP' });
    expect(last(b).state.decks.p!.pile).toContain('s3+');
  });
});

describe('#13 固定輪替', () => {
  const boss = (): UnitDef =>
    dummy('e', {
      skills: ['e.hit'],
      pattern: 'normal',
      patterns: { normal: [['s1', 's2'], ['s3']], rage: [['s3', 's3']] },
      passives: [{ on: 'allyDeath', do: [{ pattern: 'rage' }] }],
    });
  const w = () => arena([pc(), boss(), dummy('m', { maxHp: 1, skills: ['e.hit'] })], deckSkills).battle;

  it('每回合照清單出招，用完從頭', () => {
    const s1 = last(run(w(), T)).state;
    expect(patternSkills(s1, 'e')).toEqual(['s1', 's2']);
    expect(s1.decks.e).toBeUndefined();
    expect(patternSkills(last(run(w(), T, E, T)).state, 'e')).toEqual(['s3']);
    expect(patternSkills(last(run(w(), T, E, T, E, T)).state, 'e')).toEqual(['s1', 's2']);
  });

  it('隊友陣亡後下回合換清單', () => {
    const b = run(w(), T, { type: 'fixedDamage', unit: 'm', amount: 5, source: 'KP' });
    expect(patternSkills(last(b).state, 'e')).toEqual(['s1', 's2']);
    expect(patternSkills(last(run(b, E, T)).state, 'e')).toEqual(['s3', 's3']);
  });
});
