// 自動打完一場（給驗收回放測試、以及之後 KP 畫面的「快速試打」用）
//
// 策略很單純：敵人照輪替清單／建議宣告；PL 每格拿亮出的第一張牌，
// 優先打「正在瞄準自己」的敵人格（形成拚點），否則打第一個打得到的敵人格。

import {
  DEFAULT_SETTINGS,
  canTarget,
  convertPc,
  createBattleState,
  def,
  mergeSettings,
  newBattle,
  revealed,
  step,
  suggestPlans,
  type Action,
  type Battle,
  type BattleEvent,
  type BattleState,
  type ContentPack,
  type PcEntry,
  type Plan,
} from '../engine';

export interface AutoResult {
  battle: Battle;
  state: BattleState;
  events: BattleEvent[];
  turns: number;
}

/** 把匯入的 COC 角卡換算後加進內容包（回傳新的內容包，不改原本的） */
export function withCocPcs(pack: ContentPack, pcs: PcEntry[]): ContentPack {
  const settings = mergeSettings(DEFAULT_SETTINGS, pack.meta.settings);
  const out: ContentPack = { ...pack, units: [...pack.units], skills: [...pack.skills], defenses: [...pack.defenses] };
  for (const pc of pcs) {
    const c = convertPc(pc, settings);
    out.units.push(c.unit);
    out.skills.push(...c.skills);
    out.defenses.push(...c.defenses);
  }
  return out;
}

/** 從內容包挑出場單位，建一場戰鬥 */
export function setupBattle(pack: ContentPack, unitIds: string[], seed: number): Battle {
  const settings = mergeSettings(DEFAULT_SETTINGS, pack.meta.settings);
  const units = unitIds.map((id) => {
    const u = pack.units.find((x) => x.id === id);
    if (!u) throw new Error(`內容包裡沒有單位「${id}」`);
    return u;
  });
  return newBattle(
    createBattleState({
      settings,
      units,
      skills: pack.skills,
      defenses: pack.defenses,
      seed,
      ...(pack.statuses ? { statuses: pack.statuses } : {}),
      ...(pack.skillSets ? { skillSets: pack.skillSets } : {}),
    }),
  );
}

/** 下一個還沒排的 PL 格要怎麼排（一次一格，因為拿牌後亮出的牌會變） */
export function nextAllyPlan(s: BattleState): { slot: string; plan: Plan } | null {
  const t = s.turnState;
  for (const sl of t.slots) {
    if (def(s, sl.unit).side !== 'ally' || sl.plan || s.units[sl.unit]!.dead) continue;
    const card = sl.fixedSkill ?? revealed(s, sl.unit)[0];
    const foes = t.slots.filter((x) => def(s, x.unit).side === 'enemy' && !s.units[x.unit]!.dead && canTarget(s, sl.unit, x.unit));
    const taken = (x: string) => t.slots.some((o) => o.plan?.kind === 'skill' && o.plan.target === x && def(s, o.unit).side === 'ally');
    const aimingAtMe = foes.find((x) => x.plan?.kind === 'skill' && x.plan.target === sl.id && !taken(x.id));
    const tgt = aimingAtMe ?? foes[0];
    if (!card || !tgt) return { slot: sl.id, plan: { kind: 'pass' } };
    return { slot: sl.id, plan: { kind: 'skill', skill: card, target: tgt.id } };
  }
  return null;
}

/** 從第 1 回合自動打到分出勝負（或到回合上限） */
export function autoplay(start: Battle, maxTurns = 30): AutoResult {
  let state = start.initial;
  const log: Battle['log'] = [...start.log];
  const events: BattleEvent[] = [];
  const go = (action: Action) => {
    const r = step(state, { action });
    state = r.state;
    events.push(...r.events);
    log.push({ action });
  };
  for (const e of start.log) state = step(state, e).state;
  let turns = 0;
  while (state.result === 'ongoing' && turns < maxTurns) {
    turns++;
    go({ type: 'turnStart' });
    for (const p of suggestPlans(state, 'enemy')) go({ type: 'plan', slot: p.slot, plan: p.plan });
    for (let p = nextAllyPlan(state); p; p = nextAllyPlan(state)) go({ type: 'plan', slot: p.slot, plan: p.plan });
    go({ type: 'resolveTurn' });
    if (state.result !== 'ongoing') break;
    go({ type: 'turnEnd' });
  }
  return { battle: { ...start, log }, state, events, turns };
}
