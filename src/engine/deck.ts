// 牌堆與出招模式（issue #13，規格書 3.4、第 18 節 #1）
//
// 每個單位一副牌堆：依權重放牌、洗牌；牌堆最上面幾張是「待用清單」，
// 每個行動格亮出 reveal 張、挑 1 張，沒選的留在最前面。不夠亮的時候，把新洗好的一整副接在後面。
// 敵人也可以改用「固定輪替清單」：每回合照清單上的技能出招，清單可被效果切換。

import type { Ctx, BattleState } from './state';
import { def, name, skill, unit } from './state';

export interface DeckState {
  /** 還沒用掉的牌，第 0 張在最上面 */
  pile: string[];
  /** 強化：原技能 → 強化版（取代模式） */
  replaced: Record<string, string>;
  /** 加牌模式加進來的強化版：技能 → 每副幾張 */
  added: Record<string, number>;
  /** 洗了幾副（給 KP 看） */
  shuffles: number;
}

export interface PatternState {
  name: string;
  /** 下一回合要用第幾列 */
  index: number;
  /** 效果要求切換的清單，下回合開始生效 */
  next: string | null;
}

/** 這個單位目前可以放進牌堆的技能（技能組啟用時用技能組的） */
/** activeSets 裡代表「角色本身技能」的記號 */
export const BASE_SET = '@base';

export function baseSkills(s: BattleState, unitId: string): string[] {
  const sets = s.activeSets[unitId];
  if (sets && sets.length > 0) {
    const out: string[] = [];
    for (const id of sets) for (const k of id === BASE_SET ? def(s, unitId).skills : s.skillSets[id]?.skills ?? []) if (!out.includes(k)) out.push(k);
    return out;
  }
  return def(s, unitId).skills;
}

function emptyDeck(): DeckState {
  return { pile: [], replaced: {}, added: {}, shuffles: 0 };
}

/** 依權重組一副牌（套用強化），然後洗牌 */
function freshDeck(ctx: Ctx, unitId: string, d: DeckState): string[] {
  const s = ctx.s;
  const cards: string[] = [];
  for (const id of baseSkills(s, unitId)) {
    const n = Math.max(0, Math.round(skill(s, id).weight));
    const real = d.replaced[id] ?? id;
    for (let i = 0; i < n; i++) cards.push(real);
  }
  for (const [id, n] of Object.entries(d.added)) for (let i = 0; i < n; i++) cards.push(id);
  d.shuffles += 1;
  return shuffle(ctx, cards, `${name(s, unitId)} 洗牌`);
}

function shuffle(ctx: Ctx, cards: string[], label: string): string[] {
  const a = [...cards];
  for (let i = a.length - 1; i > 0; i--) {
    const j = ctx.roller.int(0, i, label);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

function deckOf(ctx: Ctx, unitId: string): DeckState {
  return (ctx.s.decks[unitId] ??= emptyDeck());
}

/** 確保牌堆至少有 reveal 張可以亮；不夠就把新洗的一副接在後面 */
export function ensureRevealable(ctx: Ctx, unitId: string): void {
  const d = deckOf(ctx, unitId);
  const need = ctx.s.settings.deck.reveal;
  let guard = 0;
  while (d.pile.length < need && guard++ < 10) {
    const fresh = freshDeck(ctx, unitId, d);
    if (fresh.length === 0) break;
    d.pile.push(...fresh);
    ctx.events.push({ kind: 'note', text: `${name(ctx.s, unitId)} 的牌堆重洗` });
  }
}

/** 目前亮出來的牌（不改狀態） */
export function revealed(s: BattleState, unitId: string): string[] {
  return (s.decks[unitId]?.pile ?? []).slice(0, s.settings.deck.reveal);
}

/** 從亮出的牌裡挑一張用掉；沒選的留在最前面 */
export function pickCard(ctx: Ctx, unitId: string, skillId: string): void {
  ensureRevealable(ctx, unitId);
  const d = deckOf(ctx, unitId);
  const i = d.pile.slice(0, ctx.s.settings.deck.reveal).indexOf(skillId);
  if (i < 0) throw new Error(`${name(ctx.s, unitId)} 亮出的牌裡沒有「${skillId}」，亮出的是：${revealed(ctx.s, unitId).join('、') || '（沒有）'}`);
  d.pile.splice(i, 1);
  ensureRevealable(ctx, unitId);
}

/** 強化技能：取代（預設）或加牌 */
export function enhance(ctx: Ctx, unitId: string, newId: string, opts: { replaces?: string; mode?: 'replace' | 'add'; count?: number }): void {
  const s = ctx.s;
  const sk = skill(s, newId);
  const d = deckOf(ctx, unitId);
  const mode = opts.mode ?? 'replace';
  if (mode === 'replace') {
    const old = opts.replaces ?? sk.enhances;
    if (!old) throw new Error(`強化「${newId}」沒有寫要取代哪個技能（replaces，或技能的 enhances）`);
    d.replaced[old] = newId;
    d.pile = d.pile.map((c) => (c === old ? newId : c));
    ctx.events.push({ kind: 'note', text: `${name(s, unitId)} 的「${skill(s, old).name}」強化成「${sk.name}」` });
  } else {
    const n = Math.max(1, Math.round(opts.count ?? sk.weight ?? 1));
    d.added[newId] = (d.added[newId] ?? 0) + n;
    for (let k = 0; k < n; k++) {
      const pos = ctx.roller.int(0, d.pile.length, `${name(s, unitId)} 強化牌插入位置`);
      d.pile.splice(pos, 0, newId);
    }
    ctx.events.push({ kind: 'note', text: `${name(s, unitId)} 的牌堆加入 ${n} 張「${sk.name}」` });
  }
}

/** 技能組換了：牌堆整副重洗 */
export function rebuildDeck(ctx: Ctx, unitId: string): void {
  const d = deckOf(ctx, unitId);
  d.pile = [];
  ensureRevealable(ctx, unitId);
}

// ---------- 固定輪替 ----------

export function usesPattern(s: BattleState, unitId: string): boolean {
  return !!s.patterns[unitId];
}

/** 這回合照輪替清單要出的技能 */
export function patternSkills(s: BattleState, unitId: string): string[] {
  const p = s.patterns[unitId];
  if (!p) return [];
  const rows = def(s, unitId).patterns?.[p.name] ?? [];
  if (rows.length === 0) return [];
  return rows[p.index % rows.length] ?? [];
}

export function requestPattern(ctx: Ctx, unitId: string, patternName: string): void {
  if (!def(ctx.s, unitId).patterns?.[patternName]) throw new Error(`${name(ctx.s, unitId)} 沒有叫「${patternName}」的輪替清單`);
  const p = (ctx.s.patterns[unitId] ??= { name: patternName, index: 0, next: null });
  p.next = patternName;
}

/** 回合開始：套用切換；回合結束：往下一列 */
export function patternTurnStart(ctx: Ctx): void {
  for (const [id, p] of Object.entries(ctx.s.patterns)) {
    if (p.next) {
      if (p.next !== p.name) ctx.events.push({ kind: 'note', text: `${name(ctx.s, id)} 換成輪替清單「${p.next}」` });
      p.name = p.next;
      p.index = 0;
      p.next = null;
    }
  }
}

export function patternTurnEnd(ctx: Ctx): void {
  for (const p of Object.values(ctx.s.patterns)) p.index += 1;
}

/** 回合開始：還沒有牌堆的單位建牌堆（用輪替的不用） */
export function decksTurnStart(ctx: Ctx): void {
  for (const id of ctx.s.order) {
    if (unit(ctx.s, id).dead || usesPattern(ctx.s, id)) continue;
    ensureRevealable(ctx, id);
  }
}
