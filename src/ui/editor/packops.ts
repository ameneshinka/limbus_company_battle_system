// 編輯器的資料操作（不碰畫面，方便測試）：新增、刪除、改 id 時一起改引用、錯誤對應到欄位
import { validatePack, type ContentPack, type PackError } from '../../engine';

export type Kind = 'units' | 'skills' | 'defenses' | 'statuses' | 'skillSets' | 'encounters';

export const KINDS: Kind[] = ['units', 'skills', 'defenses', 'statuses', 'skillSets', 'encounters'];

export const KIND_LABEL: Record<Kind, string> = {
  units: '單位',
  skills: '攻擊技能',
  defenses: '防禦技能',
  statuses: '狀態',
  skillSets: '技能組',
  encounters: '關卡',
};

const ID_PREFIX: Record<Kind, string> = {
  units: 'unit',
  skills: 'skill',
  defenses: 'def',
  statuses: 'status',
  skillSets: 'set',
  encounters: 'stage',
};

export function emptyPack(name = '新內容包'): ContentPack {
  return { meta: { name }, skills: [], defenses: [], units: [], statuses: [], skillSets: [], encounters: [] };
}

export function clonePack(p: ContentPack): ContentPack {
  return JSON.parse(JSON.stringify(p)) as ContentPack;
}

export function list(p: ContentPack, kind: Kind): { id: string; name?: string }[] {
  return ((p[kind] ?? []) as { id: string; name?: string }[]);
}

function ensure(p: ContentPack, kind: Kind): { id: string }[] {
  if (!p[kind]) (p as unknown as Record<Kind, unknown[]>)[kind] = [];
  return p[kind] as { id: string }[];
}

/** 內容包裡所有用過的 id（不同種類也不能撞名，關卡除外） */
export function allIds(p: ContentPack): Set<string> {
  const s = new Set<string>();
  for (const k of ['units', 'skills', 'defenses', 'skillSets'] as Kind[]) for (const x of list(p, k)) s.add(x.id);
  for (const x of p.pcs ?? []) s.add(x.id);
  return s;
}

export function freshId(p: ContentPack, kind: Kind, base = ID_PREFIX[kind]): string {
  const used = kind === 'encounters' ? new Set(list(p, kind).map((x) => x.id)) : kind === 'statuses' ? new Set(list(p, kind).map((x) => x.id)) : allIds(p);
  for (let n = 1; ; n++) {
    const id = `${base}${n}`;
    if (!used.has(id)) return id;
  }
}

export function template(p: ContentPack, kind: Kind): Record<string, unknown> {
  const id = freshId(p, kind);
  switch (kind) {
    case 'units':
      return { id, name: '新敵人', side: 'enemy', maxHp: 100, speed: [3, 6], staggerThresholds: [50], sanity: { enabled: false }, skills: p.skills[0] ? [p.skills[0].id] : [], defenses: [] };
    case 'skills':
      return { id, name: '新技能', basePower: 4, coins: [{ power: 3 }], weight: 1 };
    case 'defenses':
      return { id, name: '新防禦', kind: 'guard', basePower: 4, coins: [{ power: 3 }] };
    case 'statuses':
      return { id, name: '新狀態', description: '' };
    case 'skillSets':
      return { id, name: '新技能組', skills: [] };
    case 'encounters':
      return { id, name: '新關卡', enemies: [] };
  }
}

export function addItem(p: ContentPack, kind: Kind, item?: Record<string, unknown>): number {
  const arr = ensure(p, kind);
  arr.push((item ?? template(p, kind)) as { id: string });
  return arr.length - 1;
}

export function duplicateItem(p: ContentPack, kind: Kind, index: number): number {
  const arr = ensure(p, kind);
  const copy = JSON.parse(JSON.stringify(arr[index])) as { id: string; name?: string };
  copy.id = freshId(p, kind, `${copy.id}_`);
  if (copy.name) copy.name = `${copy.name}（複製）`;
  arr.splice(index + 1, 0, copy);
  return index + 1;
}

export function moveItem(p: ContentPack, kind: Kind, index: number, delta: number): number {
  const arr = ensure(p, kind);
  const j = index + delta;
  if (j < 0 || j >= arr.length) return index;
  const [x] = arr.splice(index, 1);
  arr.splice(j, 0, x!);
  return j;
}

/** 還有誰引用這個 id（刪除前提醒用） */
export function usages(p: ContentPack, kind: Kind, id: string): string[] {
  const out: string[] = [];
  const name = (u: { id: string; name?: string }) => u.name || u.id;
  if (kind === 'skills' || kind === 'defenses') {
    for (const u of p.units) {
      if ((kind === 'skills' ? u.skills : u.defenses).includes(id)) out.push(`單位「${name(u)}」`);
      else if (Object.values(u.patterns ?? {}).some((rows) => rows.some((r) => r.includes(id)))) out.push(`單位「${name(u)}」的輪替清單`);
    }
    for (const s of p.skillSets ?? []) if (s.skills.includes(id)) out.push(`技能組「${name(s)}」`);
    for (const s of p.skills) if (s.enhances === id) out.push(`技能「${name(s)}」的強化來源`);
  }
  if (kind === 'units') for (const e of p.encounters ?? []) if (e.enemies.includes(id) || e.allies?.includes(id)) out.push(`關卡「${name(e)}」`);
  if (kind !== 'encounters' && kind !== 'units') {
    const text = JSON.stringify({ u: p.units.map((u) => u.passives), s: p.skills.map((s) => [s.effects, s.coins]), d: p.defenses.map((d) => [d.effects, d.coins]), st: p.statuses, ss: p.skillSets?.map((x) => x.passives) });
    if (text.includes(`"${id}"`) && out.length === 0) out.push('某些被動或效果');
  }
  return out;
}

/** 刪除，並把清單型的引用一起拿掉（被動裡的引用交給檢查器提醒） */
export function removeItem(p: ContentPack, kind: Kind, index: number): void {
  const arr = ensure(p, kind);
  const id = arr[index]?.id;
  arr.splice(index, 1);
  if (!id) return;
  if (kind === 'skills' || kind === 'defenses') {
    for (const u of p.units) {
      if (kind === 'skills') u.skills = u.skills.filter((x) => x !== id);
      else u.defenses = u.defenses.filter((x) => x !== id);
      for (const rows of Object.values(u.patterns ?? {})) for (const r of rows) for (let i = r.length - 1; i >= 0; i--) if (r[i] === id) r.splice(i, 1);
    }
    for (const s of p.skillSets ?? []) s.skills = s.skills.filter((x) => x !== id);
    for (const s of p.skills) if (s.enhances === id) delete s.enhances;
  }
  if (kind === 'units') {
    for (const e of p.encounters ?? []) {
      e.enemies = e.enemies.filter((x) => x !== id);
      if (e.allies) e.allies = e.allies.filter((x) => x !== id);
    }
  }
}

/** 把整個內容包裡的字串 from 換成 to（只換完全相等的字串值；物件的 key 不動） */
function replaceStrings(v: unknown, from: string, to: string): unknown {
  if (v === from) return to;
  if (Array.isArray(v)) return v.map((x) => replaceStrings(x, from, to));
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = replaceStrings(x, from, to);
    return o;
  }
  return v;
}

/** 改 id：其他地方的引用一起改。回傳錯誤訊息或 null */
export function renameId(p: ContentPack, kind: Kind, index: number, to: string): string | null {
  const arr = ensure(p, kind);
  const item = arr[index];
  if (!item) return '找不到這一項';
  const from = item.id;
  to = to.trim();
  if (to === from) return null;
  if (!/^[A-Za-z0-9_.\-]+$/.test(to)) return 'id 只能用英文字母、數字、底線、點、減號';
  const taken = kind === 'encounters' || kind === 'statuses' ? list(p, kind).some((x) => x.id === to) : allIds(p).has(to);
  if (taken) return `id「${to}」已經有人用了`;
  if (kind === 'encounters') {
    item.id = to;
    return null;
  }
  // 引用都是完全相同的字串，整包替換最不會漏（例如被動裡的 status、skillSet、資源名不會剛好跟 id 一樣）
  // 其他種類的 id、所有名稱都不能被換到（例如關卡 id 剛好和單位 id 同名）
  const keep = KINDS.map((k) => list(p, k).map((x) => ({ id: x.id, name: x.name })));
  const meta = p.meta;
  const replaced = replaceStrings({ ...p, meta: undefined }, from, to) as ContentPack;
  Object.assign(p, replaced, { meta });
  KINDS.forEach((k, ki) =>
    list(p, k).forEach((x, i) => {
      const old = keep[ki]![i]!;
      if (!(k === kind && i === index)) x.id = old.id;
      if (old.name !== undefined) x.name = old.name;
    }),
  );
  return null;
}

/** 某個項目（例如 units[2]）底下的錯誤 */
export function errorsUnder(errors: PackError[], prefix: string): PackError[] {
  return errors.filter((e) => e.path === prefix || e.path.startsWith(`${prefix}.`) || e.path.startsWith(`${prefix}[`));
}

export function check(p: ContentPack): PackError[] {
  return validatePack(p);
}

/** 檢查器路徑 → 種類與第幾項（用來在列表上標紅、點錯誤跳過去） */
export function locate(path: string): { kind: Kind; index: number } | null {
  const m = /^(units|skills|defenses|statuses|skillSets|encounters)\[(\d+)\]/.exec(path);
  return m ? { kind: m[1] as Kind, index: Number(m[2]) } : null;
}
