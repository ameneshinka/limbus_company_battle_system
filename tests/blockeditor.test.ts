// #21 被動積木的下拉選單：範例 boss 的每一條積木，編輯器都認得、每個欄位都有地方改，新增出來的預設值也合法
import { describe, expect, it } from 'vitest';
import { validatePack, type Block, type Condition, type Effect } from '../src/engine';
import { SAMPLE_PACK } from '../src/content/samples';
import { clonePack } from '../src/ui/editor/packops';
import { COND_KINDS, EFFECTS, condKind, effectKey, newCond, type BlockEnv } from '../src/ui/editor/blocks';

const env = (): BlockEnv => ({ pack: clonePack(SAMPLE_PACK), patternNames: ['p1', 'p2'] });

/** 條件裡每個鍵，編輯器都有欄位 */
const COND_FIELDS: Record<string, string[]> = {
  hasStatus: ['hasStatus', 'who', 'min'],
  statusIs: ['statusIs'],
  coin: ['coin'],
  chance: ['chance'],
  damageType: ['damageType', 'who'],
  skillTag: ['skillTag', 'who'],
  all: ['all'],
  any: ['any'],
  not: ['not'],
};

function checkCond(c: Condition | undefined, where: string): void {
  if (c === undefined) return;
  const k = condKind(c);
  expect(k, `${where}：條件認不得`).not.toBe('');
  if (typeof c !== 'object') return;
  for (const key of Object.keys(c)) expect(COND_FIELDS[k], `${where}：條件欄位「${key}」編輯器沒有`).toContain(key);
  const o = c as Record<string, unknown>;
  if (k === 'all' || k === 'any') (o[k] as Condition[]).forEach((x, i) => checkCond(x, `${where}.${k}[${i}]`));
  if (k === 'not') checkCond(o.not as Condition, `${where}.not`);
}

function checkSelector(sel: unknown, where: string): void {
  if (sel === undefined || typeof sel === 'string') return;
  const o = sel as Record<string, unknown>;
  if ('unit' in o) return expect(Object.keys(o)).toEqual(['unit']);
  for (const key of Object.keys(o)) expect(['pick', 'from', 'n', 'where', 'fallback'], `${where}：對象欄位「${key}」`).toContain(key);
  checkCond(o.where as Condition | undefined, `${where}.where`);
  checkSelector(o.fallback, `${where}.fallback`);
}

function checkEffect(e: Effect, where: string): void {
  const k = effectKey(e);
  expect(k, `${where}：效果認不得 ${JSON.stringify(e)}`).not.toBe('');
  const fields = [k, ...EFFECTS[k]!.fields.map((f) => f.k)];
  for (const key of Object.keys(e)) expect(fields, `${where}：效果「${k}」的欄位「${key}」編輯器沒有`).toContain(key);
  const o = e as Record<string, unknown>;
  checkSelector(o.to, `${where}.to`);
  checkSelector(o.target, `${where}.target`);
  if (k === 'addSlot') for (const key of Object.keys(o.addSlot as object)) expect(['skill', 'count']).toContain(key);
}

function checkBlocks(list: Block[] | undefined, where: string): number {
  (list ?? []).forEach((b, i) => {
    for (const key of Object.keys(b)) expect(['name', 'on', 'pct', 'if', 'do', 'limit'], `${where}[${i}] 的「${key}」`).toContain(key);
    checkCond(b.if, `${where}[${i}].if`);
    b.do.forEach((e, j) => checkEffect(e, `${where}[${i}].do[${j}]`));
  });
  return list?.length ?? 0;
}

describe('被動積木編輯器（#21）', () => {
  it('千眼觀測者的全部被動：每條積木、每個欄位，下拉選單都做得出來', () => {
    const watcher = SAMPLE_PACK.units.find((u) => u.id === 'watcher')!;
    expect(checkBlocks(watcher.passives, 'watcher.passives')).toBeGreaterThanOrEqual(8);
  });

  it('範例內容包裡所有積木（被動、技能、硬幣、狀態、技能組）都做得出來', () => {
    let n = 0;
    for (const u of SAMPLE_PACK.units) n += checkBlocks(u.passives, `${u.id}.passives`);
    for (const s of SAMPLE_PACK.skills) {
      n += checkBlocks(s.effects, `${s.id}.effects`);
      s.coins.forEach((c, i) => (n += checkBlocks(c.effects, `${s.id}.coins[${i}]`)));
    }
    for (const d of SAMPLE_PACK.defenses) n += checkBlocks(d.effects, `${d.id}.effects`);
    for (const s of SAMPLE_PACK.statuses ?? []) n += checkBlocks(s.blocks, `${s.id}.blocks`);
    for (const s of SAMPLE_PACK.skillSets ?? []) n += checkBlocks(s.passives, `${s.id}.passives`);
    expect(n).toBeGreaterThan(20);
  });

  it('從下拉選單換成任何一種效果、任何一種條件，預設值都能通過檢查', () => {
    const e = env();
    const boss = e.pack.units.find((u) => u.id === 'watcher')!;
    for (const k of Object.keys(EFFECTS)) {
      boss.passives = [{ name: k, on: 'turnStart', do: [EFFECTS[k]!.init(e)] }];
      expect(validatePack(e.pack).filter((x) => x.path.startsWith('units')), `效果 ${k}`).toEqual([]);
    }
    for (const [k] of COND_KINDS) {
      boss.passives = [{ on: 'turnStart', if: newCond(k, e), do: [{ note: 'x' }] }];
      expect(validatePack(e.pack).filter((x) => x.path.startsWith('units')), `條件 ${k}`).toEqual([]);
    }
  });
});
