// 試打（issue #22）：從內容包挑兩個單位和技能，打一次看完整過程，或連打很多次看勝率和平均傷害。
//
// 每次試打都是一場全新的小戰鬥：只放這兩個單位，開第 1 回合，然後拚點（或單方面攻擊）。
// 用的是和正式戰鬥同一個引擎，所以數字一定和開戰時一樣。

import { replay, push, type BattleEvent, type BattleState, type ContentPack, type RollRecord } from '../engine';
import { setupBattle, withCocPcs } from './autoplay';

export interface TrialSetup {
  /** 出手的一方 */
  a: { unit: string; skill: string };
  /** 對手；skill 不填＝單方面攻擊 b（b 可以用防禦技能） */
  b: { unit: string; skill?: string };
  seed: number;
}

export interface TrialOutcome {
  /** 拚點贏家（單方面攻擊時是 null） */
  winner: string | null;
  clashCount: number;
  /** 各單位這次失去的血量 */
  hpLost: Record<string, number>;
  /** 各單位這次被護盾吸掉的傷害 */
  shieldLost: Record<string, number>;
  dead: string[];
  events: BattleEvent[];
  rolls: RollRecord[];
  /** 打完的狀態（用來把 id 換成名字） */
  state: BattleState;
}

export interface TrialStats {
  n: number;
  /** 拚點時各自贏幾次 */
  wins: Record<string, number>;
  avgClash: number;
  /** 平均失去的血量 */
  avgHpLost: Record<string, number>;
  minHpLost: Record<string, number>;
  maxHpLost: Record<string, number>;
  /** 被打倒的次數 */
  kills: Record<string, number>;
}

/** 試打要用的內容包：把 pcs 裡的 COC 角卡也換算進來 */
export function trialPack(pack: ContentPack): ContentPack {
  return pack.pcs?.length ? { ...withCocPcs(pack, pack.pcs), pcs: [] } : pack;
}

/** 打一次。overrides 用法和 KP 改骰子一樣：{ 第幾次擲骰: 值 }，硬幣 1＝正面 0＝反面 */
export function trialOnce(pack: ContentPack, t: TrialSetup, overrides?: Record<number, number>): TrialOutcome {
  const full = trialPack(pack);
  if (t.a.unit === t.b.unit) throw new Error('兩邊要挑不同的單位');
  let b = setupBattle(full, [t.a.unit, t.b.unit], t.seed);
  b = push(b, { action: { type: 'turnStart' } });
  const action = t.b.skill
    ? ({ type: 'clash', a: { unit: t.a.unit, skill: t.a.skill }, b: { unit: t.b.unit, skill: t.b.skill } } as const)
    : ({ type: 'attack', attacker: t.a.unit, skill: t.a.skill, target: t.b.unit } as const);
  b = push(b, { action, ...(overrides && Object.keys(overrides).length ? { overrides } : {}) });
  const r = replay(b);
  const before = stateBefore(b);
  const st = r.state;
  const events = r.steps.at(-1)!.events;
  const end = events.find((e) => e.kind === 'clashEnd');
  const hpLost: Record<string, number> = {};
  const shieldLost: Record<string, number> = {};
  for (const id of [t.a.unit, t.b.unit]) {
    hpLost[id] = before.units[id]!.hp - st.units[id]!.hp;
    shieldLost[id] = events.reduce((sum, e) => sum + (e.kind === 'hit' && e.target === id ? e.toShield : 0), 0);
  }
  return {
    winner: end?.kind === 'clashEnd' ? end.winner : null,
    clashCount: end?.kind === 'clashEnd' ? end.clashCount : 0,
    hpLost,
    shieldLost,
    dead: [t.a.unit, t.b.unit].filter((id) => st.units[id]!.dead),
    events,
    rolls: r.steps.at(-1)!.rolls,
    state: st,
  };
}

/** 回合開始後、出手前的狀態（回合開始可能有被動改血量） */
function stateBefore(b: ReturnType<typeof setupBattle>): BattleState {
  return replay({ ...b, log: b.log.slice(0, -1) }).state;
}

/** 連打 n 次，每次換一個種子（seed、seed+1、…） */
export function trialMany(pack: ContentPack, t: TrialSetup, n: number): TrialStats {
  const ids = [t.a.unit, t.b.unit];
  const zero = () => Object.fromEntries(ids.map((id) => [id, 0])) as Record<string, number>;
  const wins = zero();
  const kills = zero();
  const sum = zero();
  const min = Object.fromEntries(ids.map((id) => [id, Infinity])) as Record<string, number>;
  const max = zero();
  let clashSum = 0;
  const full = trialPack(pack);
  for (let i = 0; i < n; i++) {
    const o = trialOnce(full, { ...t, seed: t.seed + i });
    if (o.winner) wins[o.winner]! += 1;
    clashSum += o.clashCount;
    for (const id of ids) {
      sum[id]! += o.hpLost[id]!;
      min[id] = Math.min(min[id]!, o.hpLost[id]!);
      max[id] = Math.max(max[id]!, o.hpLost[id]!);
      if (o.dead.includes(id)) kills[id]! += 1;
    }
  }
  const avg = (x: number) => Math.round((x / Math.max(n, 1)) * 10) / 10;
  return {
    n,
    wins,
    avgClash: avg(clashSum),
    avgHpLost: Object.fromEntries(ids.map((id) => [id, avg(sum[id]!)])),
    minHpLost: Object.fromEntries(ids.map((id) => [id, n ? min[id]! : 0])),
    maxHpLost: max,
    kills,
  };
}

/** 「1,1,0 1」這種字串 → 擲骰覆寫；空白、逗號都可以分隔；寫 - 或 ? 代表這次不指定 */
export function parseForced(text: string): Record<number, number> {
  const out: Record<number, number> = {};
  const parts = text.split(/[\s,，、]+/).filter(Boolean);
  parts.forEach((p, i) => {
    if (p === '-' || p === '?') return;
    const v = Number(p);
    if (!Number.isFinite(v)) throw new Error(`「${p}」看不懂：硬幣寫 1（正面）或 0（反面），不指定寫 -`);
    out[i] = v;
  });
  return out;
}
