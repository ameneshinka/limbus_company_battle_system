// 算式小幫手：把常用的算式代號做成下拉選單，並把算式翻成中文
//
// 純函數，不碰畫面，方便測試。畫面在 blocks.ts。
import { BUILTIN_STATUSES, type ContentPack } from '../../engine';

export type Opt = [string, string];
export interface VarGroup { label: string; opts: Opt[] }

/** 每個單位都有的數值 */
const UNIT_STATS: Opt[] = [
  ['hp', '血量'],
  ['hpPct', '血量 %'],
  ['missingHpPct', '已損失血量 %'],
  ['maxHp', '最大血量'],
  ['sp', '理智'],
  ['shield', '護盾'],
  ['speed', '速度'],
  ['staggerLevel', '失衡層級'],
  ['staggered', '是否失衡（是＝1）'],
];

/** 只在特定時機有意義的數值 */
const MOMENT: Opt[] = [
  ['turn', '現在第幾回合'],
  ['clashCount', '這次拚了幾次'],
  ['coinIndex', '這是第幾枚硬幣'],
  ['heads', '這枚是正面（是＝1）'],
  ['crit', '這一擊是暴擊（是＝1）'],
  ['unbreakable', '這一擊來自不可碎的硬幣（是＝1）'],
  ['attackWeight', '這次攻擊容量'],
  ['targets', '這次打幾個目標'],
  ['power', '這次的威力'],
  ['damage', '這次的傷害'],
  ['potency', '這個狀態的強度（狀態自己的積木用）'],
  ['count', '這個狀態的層數（狀態自己的積木用）'],
];

const WHO: Opt[] = [['self', '自己'], ['target', '目標']];

export function statusNames(pack: ContentPack): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of BUILTIN_STATUSES) m.set(s.id, s.name);
  for (const s of pack.statuses ?? []) m.set(s.id, s.name ?? s.id);
  return m;
}

/** 掃整個內容包，找出用過的計數器和資源名稱 */
export function usedNames(pack: ContentPack): { counters: string[]; resources: string[] } {
  const counters = new Set<string>();
  const resources = new Set<string>();
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      if (typeof o.counter === 'string' && o.counter) counters.add(o.counter);
      if (typeof o.resource === 'string' && o.resource) resources.add(o.resource);
      Object.values(o).forEach(walk);
    } else if (typeof x === 'string') {
      for (const m of x.matchAll(/(?:^|[^.\w])counter\.([A-Za-z_]\w*)/g)) counters.add(m[1]!);
      for (const m of x.matchAll(/resource\.([A-Za-z_]\w*)/g)) resources.add(m[1]!);
    }
  };
  walk(pack);
  return { counters: [...counters].sort(), resources: [...resources].sort() };
}

/** 下拉選單用的變數清單，分組 */
export function varGroups(pack: ContentPack): VarGroup[] {
  const st = statusNames(pack);
  const { counters, resources } = usedNames(pack);
  const groups: VarGroup[] = [];
  for (const [who, whoL] of WHO) {
    const opts: Opt[] = UNIT_STATS.map(([k, l]) => [`${who}.${k}`, `${whoL}的${l}`]);
    for (const [id, name] of st) {
      opts.push([`${who}.status.${id}.potency`, `${whoL}的${name}強度`]);
      opts.push([`${who}.status.${id}.count`, `${whoL}的${name}層數`]);
    }
    for (const r of resources) opts.push([`${who}.resource.${r}`, `${whoL}的資源「${r}」`]);
    groups.push({ label: whoL, opts });
  }
  if (counters.length) groups.push({ label: '計數器（自己的）', opts: counters.map((c) => [`counter.${c}`, `計數器「${c}」`]) });
  groups.push({ label: '這個時機', opts: MOMENT });
  return groups;
}

export const CMPS: Opt[] = [['>=', '≥ 至少'], ['>', '> 大於'], ['<=', '≤ 最多'], ['<', '< 小於'], ['==', '= 等於'], ['!=', '≠ 不等於']];

export interface Simple { v: string; op: string; n: string }

/** 「變數 比較 數字」這種簡單條件，拆成三塊；不是這種形式就回傳 null */
export function parseSimple(src: unknown): Simple | null {
  if (typeof src !== 'string') return null;
  const m = /^\s*([A-Za-z_][\w.]*)\s*(>=|<=|==|!=|>|<)\s*(-?\d+(?:\.\d+)?)\s*$/.exec(src);
  return m ? { v: m[1]!, op: m[2]!, n: m[3]! } : null;
}

export function buildSimple(s: Simple): string {
  return `${s.v} ${s.op} ${s.n === '' ? 0 : s.n}`;
}

const FN_NAMES: Record<string, string> = {
  floor: '無條件捨去', ceil: '無條件進位', round: '四捨五入', abs: '絕對值', min: '取較小', max: '取較大', clamp: '限制在範圍內',
};
const OP_NAMES: Record<string, string> = {
  '>=': '≥', '<=': '≤', '==': '=', '!=': '≠', '&&': '而且', '||': '或', '*': '×', '/': '÷', '%': '除以後的餘數',
};

/** 一個代號翻成中文；不認得就回傳原文 */
export function nameOf(id: string, pack: ContentPack): string {
  const st = statusNames(pack);
  const parts = id.split('.');
  const who = parts[0] === 'self' ? '自己' : parts[0] === 'target' ? '目標' : null;
  if (who) {
    const [, head, a, b] = parts;
    const stat = UNIT_STATS.find(([k]) => k === head);
    if (stat && parts.length === 2) return `${who}的${stat[1]}`;
    if (head === 'status' && a) {
      const n = st.get(a) ?? a;
      return b === 'count' ? `${who}的${n}層數` : b === 'has' ? `${who}有沒有${n}（有＝1）` : `${who}的${n}強度`;
    }
    if (head === 'resource' && a) return `${who}的資源「${a}」`;
    if (head === 'counter' && a) return `${who}的計數器「${a}」`;
    return id;
  }
  if (parts[0] === 'counter' && parts[1]) return `計數器「${parts[1]}」`;
  if (parts[0] === 'resource' && parts[1]) return `自己的資源「${parts[1]}」`;
  const mo = MOMENT.find(([k]) => k === id);
  if (mo) return mo[1].replace(/（.*）$/, '');
  return FN_NAMES[id] ?? id;
}

/** 把算式翻成中文，給「讀作」那一行用 */
export function explainExpr(src: unknown, pack: ContentPack): string {
  if (typeof src !== 'string') return '';
  return src
    .replace(/[A-Za-z_][\w.]*/g, (id) => nameOf(id, pack))
    .replace(/>=|<=|==|!=|&&|\|\||[*/%]/g, (op) => ` ${OP_NAMES[op] ?? op} `)
    .replace(/\s+/g, ' ')
    .replace(/\( /g, '(')
    .replace(/ \)/g, ')')
    .trim();
}

/** 在算式後面接上一個變數：空的或只有數字就整個換掉 */
export function appendVar(cur: unknown, id: string): string {
  const s = cur === undefined ? '' : String(cur).trim();
  if (s === '' || /^-?\d+(\.\d+)?$/.test(s)) return id;
  // 結尾已經是運算符號或左括號（例如「min(3, 」「x * 」），直接接上
  if (/(?:[-+*/%(,<>=!&|])\s*$/.test(s)) return `${s} ${id}`.replace(/\(\s+/g, '(');
  return `${s} + ${id}`;
}

/** 「（幾項加總）每 N 點，加 X，最多 Y」 */
export interface Scaled { vars: string[]; per: string; times: string; cap: string }

const NUM = String.raw`-?\d+(?:\.\d+)?`;
const ID = /^[A-Za-z_][\w.]*$/;

export function buildScaled(s: Scaled): string {
  const vars = s.vars.filter(Boolean);
  const sum = vars.join(' + ');
  const per = Number(s.per) || 1;
  const times = s.times.trim() === '' ? '1' : s.times.trim();
  const group = (x: string) => (vars.length > 1 ? `(${x})` : x);
  let v = per !== 1 ? `floor(${group(sum)} / ${per})` : sum;
  if (times !== '1') v = `${per !== 1 ? v : group(v)} * ${times}`;
  return s.cap.trim() !== '' ? `min(${s.cap.trim()}, ${v})` : v;
}

/** buildScaled 的反向；不是這種形式就回傳 null */
export function parseScaled(src: unknown): Scaled | null {
  if (typeof src !== 'string') return null;
  let rest = src.trim();
  let cap = '';
  let times = '1';
  let per = '1';
  let m = new RegExp(`^min\\(\\s*(${NUM})\\s*,\\s*(.*)\\)$`).exec(rest);
  if (m) { cap = m[1]!; rest = m[2]!.trim(); }
  m = new RegExp(`^(.*?)\\s*\\*\\s*(${NUM})$`).exec(rest);
  if (m) { times = m[2]!; rest = m[1]!.trim(); }
  m = new RegExp(`^floor\\((.*)\\s*/\\s*(${NUM})\\)$`).exec(rest);
  if (m) { per = m[2]!; rest = m[1]!.trim(); }
  if (rest.startsWith('(') && rest.endsWith(')')) rest = rest.slice(1, -1).trim();
  const vars = rest.split(/\s*\+\s*/);
  if (!vars.length || !vars.every((v) => ID.test(v))) return null;
  return { vars, per, times, cap };
}
