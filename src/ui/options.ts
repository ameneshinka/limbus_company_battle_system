// 一個行動格可以選什麼：KP 畫面和 PL 畫面共用
import { baseSkills, canTarget, def, patternSkills, revealed, usesPattern, type BattleState, type Plan } from '../engine';
import { skillName, slotName } from './format';

export interface SlotOptions {
  /** 攻擊技能（value 是技能 id） */
  skills: { id: string; label: string; detail: string }[];
  /** 防禦技能 */
  defenses: { id: string; label: string }[];
  /** 可以瞄準的行動格 */
  targets: { id: string; label: string }[];
  /** 這格不能行動的原因（空字串＝可以行動） */
  off: string;
}

export function skillDetail(s: BattleState, id: string): string {
  const sk = s.skills[id];
  if (!sk) return '';
  return `威力 ${sk.basePower}＋${sk.coins.map((c) => c.power).join('／')}${sk.attackWeight && sk.attackWeight > 1 ? `　打 ${sk.attackWeight} 人` : ''}${sk.description ? `　${sk.description}` : ''}`;
}

export function slotOptions(s: BattleState, slotId: string): SlotOptions {
  const sl = s.turnState.slots.find((x) => x.id === slotId);
  if (!sl) return { skills: [], defenses: [], targets: [], off: '找不到這個行動格' };
  const d = def(s, sl.unit);
  const u = s.units[sl.unit]!;
  const off = u.dead ? '倒下了' : u.actionsCancelled ? '這回合不能行動' : '';
  let skills: { id: string; label: string }[];
  if (sl.fixedSkill) skills = [{ id: sl.fixedSkill, label: `${skillName(s, sl.fixedSkill)}（專用格）` }];
  else if (usesPattern(s, sl.unit) || !s.decks[sl.unit]) {
    const idx = s.turnState.slots.filter((x) => x.unit === sl.unit).findIndex((x) => x.id === sl.id);
    const suggested = usesPattern(s, sl.unit) ? patternSkills(s, sl.unit)[idx] : undefined;
    const all = new Set([...(suggested ? [suggested] : []), ...baseSkills(s, sl.unit)]);
    skills = [...all].filter((id) => s.skills[id]).map((id) => ({ id, label: `${skillName(s, id)}${id === suggested ? ' ★輪替' : ''}` }));
  } else {
    const cards = [...revealed(s, sl.unit)];
    if (sl.card && !cards.includes(sl.card)) cards.unshift(sl.card);
    skills = [...new Set(cards)].map((id) => ({ id, label: `${skillName(s, id)}（亮出的牌）` }));
  }
  const targets = s.turnState.slots
    .filter((x) => def(s, x.unit).side !== d.side && !s.units[x.unit]!.dead && canTarget(s, sl.unit, x.unit))
    .map((x) => ({ id: x.id, label: `${slotName(s, x.id)}（速度 ${x.speed}）` }));
  return {
    skills: skills.map((x) => ({ ...x, detail: skillDetail(s, x.id) })),
    defenses: d.defenses.map((id) => ({ id, label: skillName(s, id) })),
    targets,
    off,
  };
}

/** 計畫 → 給人看的一句話 */
export function planText(s: BattleState, plan: Plan | null): string {
  if (!plan) return '還沒排';
  if (plan.kind === 'skill') return `${skillName(s, plan.skill)} → ${slotName(s, plan.target)}`;
  if (plan.kind === 'defense') return `防禦「${skillName(s, plan.defense)}」`;
  return '不行動';
}
