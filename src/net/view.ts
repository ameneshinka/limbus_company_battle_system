// 給 PL 看的「公開畫面」：KP 端從完整戰鬥狀態算出來，只放 PL 該看到的東西
// （不放亂數種子、敵人還沒亮的牌、連結的鑰匙）
import { def, matchClashes, thresholdHp, type BattleState, type Plan } from '../engine';
import { describeAction, describeEvent, slotName, statusName } from '../ui/format';
import { planText, slotOptions, type SlotOptions } from '../ui/options';
import type { Session } from '../ui/session';

export interface ViewUnit {
  id: string;
  name: string;
  side: 'ally' | 'enemy';
  hp: number;
  maxHp: number;
  shield: number;
  sanity: number | null;
  speed: [number, number];
  flags: string[];
  statuses: { name: string; text: string; description: string }[];
  extras: string[];
  /** 失衡閾值：位置（%）與血量、是否用掉 */
  marks: { pct: number; hp: number; used: boolean }[];
}

export interface ViewSlot {
  id: string;
  unit: string;
  label: string;
  speed: number;
  side: 'ally' | 'enemy';
  /** 排好的計畫（給人看的文字） */
  planText: string;
  /** 排好的計畫（PL 端預先選好選單用） */
  plan: Plan | null;
}

export interface DeclStatus {
  /** 對應 PL 送出時的回合 */
  turn: number;
  /** 送出時間（PL 端時間戳，用來對應是哪一次送出） */
  at: number;
  ok: boolean;
  message: string;
}

export interface PublicView {
  format: 'clash-view@1';
  turn: number;
  phase: 'notStarted' | 'between' | 'planning' | 'resolved' | 'over';
  result: BattleState['result'];
  units: ViewUnit[];
  slots: ViewSlot[];
  /** 我方每個行動格可以選的技能、目標 */
  options: Record<string, SlotOptions>;
  /** 結算順序預覽 */
  preview: string[];
  /** 最近的紀錄，新的在前 */
  log: { title: string; lines: string[] }[];
  /** KP 端處理每位 PL 宣告的結果 */
  decls: Record<string, DeclStatus>;
}

export function viewUnit(s: BattleState, id: string): ViewUnit {
  const d = def(s, id);
  const u = s.units[id]!;
  return {
    id,
    name: d.name,
    side: d.side,
    hp: u.hp,
    maxHp: d.maxHp,
    shield: u.shield,
    sanity: d.sanity.enabled ? u.sp : null,
    speed: [d.speed[0], d.speed[1]],
    flags: [
      u.dead ? '倒下' : null,
      u.staggerLevel > 0 ? `失衡${'+'.repeat(u.staggerLevel - 1)}` : null,
      u.panicked ? '恐慌' : null,
      u.lowMorale ? '低落' : null,
      u.panicPending ? '下回合恐慌' : null,
    ].filter((x): x is string => !!x),
    statuses: Object.entries(u.statuses).map(([sid, st]) => {
      const sd = s.statusDefs[sid];
      return { name: statusName(s, sid), text: `${st.potency}${sd?.potencyOnly ? '' : `／${st.count}`}`, description: sd?.description ?? '' };
    }),
    extras: [
      ...Object.entries(u.resources).map(([k, v]) => `${k} ${v}`),
      ...Object.entries(u.counters).filter(([, v]) => v !== 0).map(([k, v]) => `計數 ${k} ${v}`),
      ...(s.activeSets[id]?.filter((x) => x !== '@base').map((x) => `技能組 ${s.skillSets[x]?.name ?? x}`) ?? []),
    ],
    marks: d.staggerThresholds.map((p) => ({ pct: p, hp: thresholdHp(d.maxHp, p), used: !u.thresholds.includes(p) })),
  };
}

export function phaseOf(s: BattleState): PublicView['phase'] {
  if (s.result !== 'ongoing') return 'over';
  if (s.turn === 0) return 'notStarted';
  return s.turnState.phase;
}

export const PHASE_LABEL: Record<PublicView['phase'], string> = {
  notStarted: '還沒開始',
  between: '回合之間',
  planning: '排技能中',
  resolved: '已結算',
  over: '戰鬥結束',
};

/** 從 KP 的工作階段算出公開畫面 */
export function buildView(ses: Pick<Session, 'battle' | 'states' | 'steps' | 'state'>, decls: Record<string, DeclStatus> = {}, logSteps = 30): PublicView {
  const s = ses.state;
  const planning = s.result === 'ongoing' && s.turnState.phase === 'planning';
  const slots = planning ? [...s.turnState.slots].sort((a, b) => b.speed - a.speed) : [];
  let preview: string[] = [];
  if (planning) {
    try {
      preview = matchClashes(s).map((e) => (e.kind === 'clash' ? `⚔ ${slotName(s, e.a)} 對 ${slotName(s, e.b)}（速度 ${e.speed}）` : `🗡 ${slotName(s, e.slot)} 單方面攻擊（速度 ${e.speed}）`));
    } catch {
      preview = [];
    }
  }
  const log: PublicView['log'] = [];
  const total = ses.battle.log.length;
  for (let i = total - 1; i >= Math.max(0, total - logSteps); i--) {
    const before = ses.states[i]!;
    const after = ses.states[i + 1]!;
    log.push({
      title: `${i + 1}. ${describeAction(before, ses.battle.log[i]!.action)}`,
      lines: ses.steps[i]!.events.map((e) => describeEvent(after, e)).filter((x): x is string => !!x),
    });
  }
  return {
    format: 'clash-view@1',
    turn: s.turn,
    phase: phaseOf(s),
    result: s.result,
    units: s.order.map((id) => viewUnit(s, id)),
    slots: slots.map((sl) => ({ id: sl.id, unit: sl.unit, label: slotName(s, sl.id), speed: sl.speed, side: def(s, sl.unit).side, planText: planText(s, sl.plan), plan: sl.plan })),
    options: Object.fromEntries(slots.filter((sl) => def(s, sl.unit).side === 'ally').map((sl) => [sl.id, slotOptions(s, sl.id)])),
    preview,
    log,
    decls,
  };
}
