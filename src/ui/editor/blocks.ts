// 被動積木的下拉選單編輯器（issue #21）
//
// 一條積木＝觸發（on）＋條件（if）＋效果（do）＋對象（效果裡的 to）＋次數上限（limit）。
// 每個欄位直接改積木物件，改完呼叫 ctx.changed()；看不懂的欄位原樣保留。
import { BUILTIN_STATUSES, EFFECT_LABELS, HOOKS, checkExpr, type Block, type Condition, type ContentPack, type Effect, type Selector } from '../../engine';
import { h } from '../dom';
import type { Ctx } from './fields';
import { CMPS, appendVar, buildScaled, buildSimple, explainExpr, parseScaled, parseSimple, varGroups, type Scaled } from './exprhelp';

type O = Record<string, unknown>;
type Opt = [string, string];

/** 編輯器需要的選項來源 */
export interface BlockEnv {
  pack: ContentPack;
  /** 這個單位的輪替清單名稱（「換出招模式」用） */
  patternNames?: string[];
}

const SIDES: Opt[] = [['self', '自己'], ['target', '對方（目標）']];
const DMG: Opt[] = [['slash', '斬擊'], ['pierce', '突刺'], ['blunt', '打擊']];
const POWER_KIND: Opt[] = [['clash', '拚點威力'], ['base', '基礎威力'], ['coin', '每枚硬幣威力'], ['final', '最終威力']];
const SIMPLE_SEL: Opt[] = [
  ['self', '自己'],
  ['target', '目標'],
  ['allies', '我方全體（含自己）'],
  ['alliesExceptSelf', '其他隊友'],
  ['enemies', '敵方全體'],
  ['all', '場上所有人'],
];
const POOLS: Opt[] = [['enemies', '敵方'], ['allies', '我方（含自己）'], ['alliesExceptSelf', '其他隊友'], ['all', '所有人']];
const PICKS: Opt[] = [['random', '隨機'], ['lowestHp', '血量最少'], ['highestHp', '血量最多'], ['lowestHpPct', '血量 % 最低'], ['highestHpPct', '血量 % 最高']];

function statusOpts(env: BlockEnv): Opt[] {
  const seen = new Map<string, string>();
  for (const s of BUILTIN_STATUSES) seen.set(s.id, s.name);
  for (const s of env.pack.statuses ?? []) seen.set(s.id, s.name ?? s.id);
  return [...seen].map(([id, name]) => [id, name]);
}
const skillOpts = (env: BlockEnv): Opt[] => env.pack.skills.map((s) => [s.id, s.name]);
const unitOpts = (env: BlockEnv): Opt[] => env.pack.units.map((u) => [u.id, u.name]);
const setOpts = (env: BlockEnv): Opt[] => (env.pack.skillSets ?? []).map((s) => [s.id, s.name ?? s.id]);

// ---------- 小零件 ----------

function selectEl(value: string | undefined, options: Opt[], on: (v: string) => void, blank?: string) {
  const known = options.some(([v]) => v === value);
  return h(
    'select',
    { onchange: (e: Event) => on((e.target as HTMLSelectElement).value) },
    blank !== undefined ? h('option', { value: '', selected: value === undefined || value === '' }, blank) : null,
    value !== undefined && value !== '' && !known ? h('option', { value, selected: true }, `${value}（不存在）`) : null,
    options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)),
  );
}

/** 數字或算式：純數字存成數字，其他存成字串 */
function exprInput(o: O, k: string, ctx: Ctx, opts: { optional?: boolean; placeholder?: string; env?: BlockEnv; noPicker?: boolean; noRead?: boolean; scaled?: boolean } = {}) {
  const cur = o[k];
  const bad = cur !== undefined && checkExpr(cur as never);
  const commit = (value: string) => {
    const raw = value.trim();
    if (raw === '') {
      if (opts.optional) delete o[k];
      else o[k] = 0;
    } else o[k] = /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
  };
  return h(
    'span',
    { class: 'expr' },
    h('input', {
      type: 'text',
      class: `expr-in ${bad ? 'bad' : ''}`,
      value: cur === undefined ? '' : String(cur),
      placeholder: opts.placeholder ?? (opts.optional ? '不填' : '數字或算式'),
      spellcheck: false,
      // 打字時就先存進資料（不重畫，免得游標跑掉）；離開欄位時再重畫、檢查
      oninput: (e: Event) => commit((e.target as HTMLInputElement).value),
      onchange: (e: Event) => {
        commit((e.target as HTMLInputElement).value);
        ctx.changed();
      },
    }),
    opts.env && !opts.noPicker ? varPicker(opts.env, (id) => { o[k] = appendVar(o[k], id); ctx.changed(); }) : null,
    opts.env && opts.scaled ? scaledBuilder(o, k, ctx, opts.env) : null,
    bad ? h('span', { class: 'field-error inline' }, bad) : null,
    !bad && opts.env && !opts.noRead && typeof cur === 'string' ? h('span', { class: 'expr-read' }, `讀作：${explainExpr(cur, opts.env.pack)}`) : null,
  );
}

/** 代號下拉選單：選了就呼叫 on(代號) */
function varPicker(env: BlockEnv, on: (id: string) => void, blank = '＋ 代號…', value?: string) {
  return h(
    'select',
    { class: 'var-pick', title: '從清單挑一個代號放進算式', onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v) on(v); } },
    h('option', { value: '', selected: !value }, blank),
    varGroups(env.pack).map((g) => h('optgroup', { label: g.label }, g.opts.map(([v, l]) => h('option', { value: v, selected: v === value }, l)))),
  );
}

/** 「（幾項加總）每 N 點，加 X，最多 Y」用選的組；組好直接寫進算式 */
function scaledBuilder(o: O, k: string, ctx: Ctx, env: BlockEnv) {
  const parsed = parseScaled(o[k]);
  const st: Scaled = parsed ?? { vars: [], per: '1', times: '1', cap: '' };
  const write = () => { if (st.vars.length) { o[k] = buildScaled(st); ctx.changed(); } };
  const num = (key: 'per' | 'times' | 'cap', placeholder: string) => h('input', {
    type: 'number', class: 'short', value: st[key], placeholder,
    oninput: (e: Event) => { st[key] = (e.target as HTMLInputElement).value; if (st.vars.length) o[k] = buildScaled(st); },
    onchange: (e: Event) => { st[key] = (e.target as HTMLInputElement).value; write(); },
  });
  const rows = st.vars.map((v, i) => h('span', { class: 'scaled-var' },
    i > 0 ? h('span', {}, '＋') : null,
    varPicker(env, (nv) => { st.vars[i] = nv; write(); }, '— 挑一項 —', v),
    st.vars.length > 1 ? h('button', { class: 'small', title: '拿掉這項', onclick: () => { st.vars.splice(i, 1); write(); } }, '×') : null,
  ));
  return h(
    'details',
    { class: 'scaled', open: !!parsed && typeof o[k] === 'string' },
    h('summary', {}, '用選的組公式（加總、每幾點、最多）'),
    h('div', { class: 'scaled-body' },
      h('div', { class: 'scaled-row' }, h('span', { class: 'bf-l' }, '把'), ...rows,
        varPicker(env, (nv) => { st.vars.push(nv); write(); }, st.vars.length ? '＋ 再加一項…' : '— 挑要看什麼 —')),
      h('div', { class: 'scaled-row' },
        h('span', { class: 'bf-l' }, '每'), num('per', '1'), h('span', { class: 'bf-l' }, '點，算'), num('times', '1'),
        h('span', { class: 'bf-l' }, '，最多'), num('cap', '不限')),
      h('span', { class: 'hint' }, '例：目標燒傷強度＋目標流血強度，每 6 點算 1，最多 2'),
    ),
  );
}

/** 「誰的什麼 ≥ 多少」三格下拉，直接組出算式；複雜的算式照樣可以在下面手寫 */
function simpleCondBuilder(holder: O, key: string, env: BlockEnv, ctx: Ctx) {
  const cur = holder[key];
  const parsed = parseSimple(cur);
  const st = parsed ?? { v: '', op: '>=', n: '1' };
  const write = () => { if (st.v) { holder[key] = buildSimple(st); ctx.changed(); } };
  const known = !!parsed && varGroups(env.pack).some((g) => g.opts.some(([v]) => v === parsed.v));
  return h(
    'span',
    { class: 'cond-builder' },
    varPicker(env, (v) => { st.v = v; write(); }, parsed && !known ? `（${parsed.v}）` : '— 挑要看什麼 —', known ? st.v : undefined),
    h('select', { onchange: (e: Event) => { st.op = (e.target as HTMLSelectElement).value; write(); } }, CMPS.map(([v, l]) => h('option', { value: v, selected: v === st.op }, l))),
    h('input', {
      type: 'number', class: 'short', value: st.n,
      oninput: (e: Event) => { st.n = (e.target as HTMLInputElement).value; if (st.v) holder[key] = buildSimple(st); },
      onchange: (e: Event) => { st.n = (e.target as HTMLInputElement).value; write(); },
    }),
    !parsed && typeof cur === 'string' && cur.trim() !== '' ? h('span', { class: 'hint' }, '目前是手寫的複雜算式；用上面的選單會整條換掉') : null,
  );
}

function labeled(label: string, ...el: (Node | null)[]) {
  return h('label', { class: 'bf' }, h('span', { class: 'bf-l' }, label), ...el);
}

function checkbox(o: O, k: string, label: string, ctx: Ctx) {
  return h('label', { class: 'bf' }, h('input', { type: 'checkbox', checked: !!o[k], onchange: (e: Event) => { if ((e.target as HTMLInputElement).checked) o[k] = true; else delete o[k]; ctx.changed(); } }), label);
}

function textIn(o: O, k: string, ctx: Ctx, placeholder = '') {
  const commit = (v: string) => { if (v === '') delete o[k]; else o[k] = v; };
  return h('input', { type: 'text', value: (o[k] as string) ?? '', placeholder, oninput: (e: Event) => commit((e.target as HTMLInputElement).value), onchange: (e: Event) => { commit((e.target as HTMLInputElement).value); ctx.changed(); } });
}

function pick(o: O, k: string, options: Opt[], ctx: Ctx, blank?: string) {
  return selectEl(o[k] as string | undefined, options, (v) => { if (v === '' && blank !== undefined) delete o[k]; else o[k] = v; ctx.changed(); }, blank);
}

// ---------- 對象 ----------

function selectorKind(s: Selector | undefined): string {
  if (s === undefined) return '';
  if (typeof s === 'string') return s;
  return 'unit' in s ? 'unit' : 'pick';
}

/** 對象選單。holder[key] 是 Selector；def 是沒填時引擎用的預設（只拿來顯示） */
export function selectorEditor(holder: O, key: string, env: BlockEnv, ctx: Ctx, def = '自己'): HTMLElement {
  const s = holder[key] as Selector | undefined;
  const kind = selectorKind(s);
  const options: Opt[] = [...SIMPLE_SEL, ['unit', '指定某個單位'], ['pick', '從一群人裡挑']];
  const top = selectEl(kind, options, (v) => {
    if (v === '') delete holder[key];
    else if (v === 'unit') holder[key] = { unit: env.pack.units[0]?.id ?? '' };
    else if (v === 'pick') holder[key] = { pick: 'random', from: 'enemies' };
    else holder[key] = v;
    ctx.changed();
  }, `（不填＝${def}）`);
  const parts: (Node | null)[] = [top];
  if (s && typeof s === 'object' && 'unit' in s) parts.push(pick(s as unknown as O, 'unit', unitOpts(env), ctx));
  if (s && typeof s === 'object' && 'pick' in s) {
    const o = s as unknown as O;
    parts.push(
      pick(o, 'from', POOLS, ctx),
      pick(o, 'pick', PICKS, ctx),
      labeled('挑幾個', exprInputNum(o, 'n', ctx)),
      h('details', { class: 'blk-sub', open: !!(o.where || o.fallback) }, h('summary', {}, '條件、選不到人時'),
        labeled('只挑符合條件的（條件裡的「對方」＝候選者）'),
        conditionEditor(o, 'where', env, ctx),
        labeled('選不到人時改用'),
        selectorEditor(o, 'fallback', env, ctx, '不做'),
      ),
    );
  }
  return h('span', { class: 'sel' }, ...parts);
}

function exprInputNum(o: O, k: string, ctx: Ctx) {
  const commit = (v: string) => { if (v === '') delete o[k]; else o[k] = Number(v); };
  return h('input', { type: 'number', class: 'short', value: o[k] === undefined ? '' : String(o[k]), placeholder: '1', oninput: (e: Event) => commit((e.target as HTMLInputElement).value), onchange: (e: Event) => { commit((e.target as HTMLInputElement).value); ctx.changed(); } });
}

// ---------- 條件 ----------

export const COND_KINDS: Opt[] = [
  ['expr', '數值比較（例如 自己的理智 ≥ 20）'],
  ['hasStatus', '身上有某個狀態'],
  ['statusIs', '觸發的是某個狀態'],
  ['coin', '這枚硬幣是正面／反面'],
  ['chance', '機率'],
  ['damageType', '技能是某種傷害類型'],
  ['skillTag', '技能有某個標籤'],
  ['all', '以下全部成立'],
  ['any', '以下任一成立'],
  ['not', '以下不成立'],
];

export function condKind(c: Condition | undefined): string {
  if (c === undefined) return '';
  if (typeof c === 'string' || typeof c === 'number') return 'expr';
  return Object.keys(c).find((k) => COND_KINDS.some(([v]) => v === k)) ?? 'expr';
}

export function newCond(kind: string, env: BlockEnv): Condition {
  const st = statusOpts(env)[0]?.[0] ?? 'burn';
  switch (kind) {
    case 'hasStatus': return { hasStatus: st, who: 'self' };
    case 'statusIs': return { statusIs: st };
    case 'coin': return { coin: 'heads' };
    case 'chance': return { chance: 50 };
    case 'damageType': return { damageType: 'slash', who: 'target' };
    case 'skillTag': return { skillTag: '', who: 'self' };
    case 'all': return { all: [] };
    case 'any': return { any: [] };
    case 'not': return { not: 'self.sp >= 0' };
    default: return 'self.sp >= 0';
  }
}

/** 條件編輯器：holder[key] 是 Condition */
export function conditionEditor(holder: O, key: string, env: BlockEnv, ctx: Ctx, blank = '（沒有條件，一定觸發）', onBlank?: () => void): HTMLElement {
  const c = holder[key] as Condition | undefined;
  const kind = condKind(c);
  const top = selectEl(kind, COND_KINDS, (v) => { if (v === '') { if (onBlank) onBlank(); else delete holder[key]; } else holder[key] = newCond(v, env); ctx.changed(); }, blank);
  const body: (Node | null)[] = [];
  if (kind === 'expr') {
    body.push(
      h('span', { class: 'cond-expr' },
        simpleCondBuilder(holder, key, env, ctx),
        h('details', { class: 'expr-adv', open: parseSimple(holder[key]) === null && typeof holder[key] === 'string' && (holder[key] as string).trim() !== '' },
          h('summary', {}, '手寫算式（進階）'),
          exprInput(holder, key, ctx, { placeholder: 'self.sp >= 20', env, noRead: true }),
        ),
        typeof holder[key] === 'string' && !checkExpr(holder[key] as never) ? h('span', { class: 'expr-read' }, `讀作：${explainExpr(holder[key], env.pack)}`) : null,
      ),
    );
  } else if (c && typeof c === 'object') {
    const o = c as unknown as O;
    switch (kind) {
      case 'hasStatus':
        body.push(pick(o, 'who', SIDES, ctx, '自己'), pick(o, 'hasStatus', statusOpts(env), ctx), labeled('強度至少', exprInput(o, 'min', ctx, { optional: true, placeholder: '1', env })));
        break;
      case 'statusIs':
        body.push(pick(o, 'statusIs', statusOpts(env), ctx));
        break;
      case 'coin':
        body.push(pick(o, 'coin', [['heads', '正面'], ['tails', '反面']], ctx));
        break;
      case 'chance':
        body.push(labeled('機率（%）', exprInput(o, 'chance', ctx, { placeholder: '50', env })));
        break;
      case 'damageType':
        body.push(pick(o, 'who', SIDES, ctx, '自己'), pick(o, 'damageType', DMG, ctx));
        break;
      case 'skillTag':
        body.push(pick(o, 'who', SIDES, ctx, '自己'), textIn(o, 'skillTag', ctx, '標籤，例如 burn'));
        break;
      case 'all':
      case 'any': {
        const arr = o[kind] as Condition[];
        body.push(
          h('div', { class: 'cond-list' },
            arr.map((_, i) => h('div', { class: 'cond-row' },
              conditionEditor(arr as unknown as O, String(i), env, ctx, '（刪掉這個條件）', () => arr.splice(i, 1)),
            )),
            h('button', { class: 'small', onclick: () => { arr.push('self.sp >= 0'); ctx.changed(); } }, '＋ 條件'),
          ),
        );
        break;
      }
      case 'not':
        body.push(h('div', { class: 'cond-list' }, conditionEditor(o, 'not', env, ctx, '（請選一個條件）')));
        break;
    }
  }
  return h('span', { class: 'cond' }, top, ...body);
}

// ---------- 效果 ----------

export type FieldKind = 'expr' | 'exprOpt' | 'status' | 'statusOpt' | 'statuses' | 'to' | 'target' | 'check' | 'text' | 'skill' | 'skillOpt' | 'set' | 'pattern' | 'powerKind' | 'scope' | 'mode' | 'hook' | 'int';
export interface FieldSpec { k: string; label: string; kind: FieldKind; def?: string }

export const EFFECTS: Record<string, { fields: FieldSpec[]; init: (env: BlockEnv) => Effect; hint?: string }> = {
  status: { init: (e) => ({ status: statusOpts(e)[0]![0], potency: 1, count: 1, to: 'target' }), fields: [{ k: 'status', label: '狀態', kind: 'status' }, { k: 'potency', label: '強度', kind: 'exprOpt' }, { k: 'count', label: '層數', kind: 'exprOpt' }, { k: 'to', label: '給誰', kind: 'to', def: '自己' }, { k: 'nextTurn', label: '下回合才生效', kind: 'check' }] },
  setStatus: { init: (e) => ({ setStatus: statusOpts(e)[0]![0], potency: 1, count: 1 }), hint: '直接設成這個數字，不是累加', fields: [{ k: 'setStatus', label: '狀態', kind: 'status' }, { k: 'potency', label: '強度', kind: 'exprOpt' }, { k: 'count', label: '層數', kind: 'exprOpt' }, { k: 'to', label: '給誰', kind: 'to', def: '自己' }] },
  removeStatus: { init: (e) => ({ removeStatus: statusOpts(e)[0]![0] }), fields: [{ k: 'removeStatus', label: '狀態', kind: 'status' }, { k: 'to', label: '誰', kind: 'to', def: '自己' }] },
  clearStatuses: { init: () => ({ clearStatuses: true }), fields: [{ k: 'keep', label: '保留這些', kind: 'statuses' }, { k: 'to', label: '誰', kind: 'to', def: '自己' }] },
  swapStatus: { init: () => ({ swapStatus: ['burn', 'bleed'] }), hint: '把前一個狀態的強度和層數搬到後一個', fields: [{ k: 'swapStatus', label: '狀態', kind: 'statusOpt' }, { k: 'to', label: '誰', kind: 'to', def: '自己' }] },
  triggerStatus: { init: () => ({ triggerStatus: 'tremor' }), hint: '讓狀態立刻觸發一次（例如引爆震顫）', fields: [{ k: 'triggerStatus', label: '狀態', kind: 'status' }, { k: 'hook', label: '觸發哪一條', kind: 'hook' }, { k: 'to', label: '誰', kind: 'to', def: '自己' }] },
  power: { init: () => ({ power: 1, kind: 'clash' }), hint: '只影響這次使用的技能', fields: [{ k: 'kind', label: '加在', kind: 'powerKind' }, { k: 'power', label: '加多少', kind: 'expr' }] },
  coinPower: { init: () => ({ coinPower: 1 }), hint: '只加在「這一枚」硬幣，用在擲幣後、命中時這類一枚一枚觸發的時機；要讓整個技能每枚硬幣都加，請改用「威力加減」→「每枚硬幣威力」', fields: [{ k: 'coinPower', label: '加多少', kind: 'expr' }] },
  unbreakable: { init: () => ({ unbreakable: true }), hint: '放在擲幣、命中這類一枚一枚的時機＝只有這一枚；放在「使用技能時」＝這次全部硬幣', fields: [] },
  extraCoin: { init: () => ({ extraCoin: 1, copy: 1, before: 2 }), hint: '只在「使用技能時」有效：把某一枚硬幣複製幾枚，插進硬幣順序裡（複製的硬幣也有原本那枚的效果）', fields: [{ k: 'extraCoin', label: '追加幾枚', kind: 'expr' }, { k: 'copy', label: '複製第幾枚', kind: 'int' }, { k: 'before', label: '插在第幾枚前面（不填＝緊接在後）', kind: 'int' }] },
  attackWeight: { init: () => ({ attackWeight: 1 }), hint: '只在「使用技能時」有效：這次的攻擊容量（一次打幾個目標）加減。算式裡可用「這次攻擊容量」「這次打幾個目標」', fields: [{ k: 'attackWeight', label: '加多少', kind: 'expr' }] },
  fixedDamage: { init: () => ({ fixedDamage: 5, to: 'target' }), fields: [{ k: 'fixedDamage', label: '傷害', kind: 'expr' }, { k: 'to', label: '對誰', kind: 'to', def: '自己' }, { k: 'canStagger', label: '可以觸發失衡', kind: 'check' }] },
  heal: { init: () => ({ heal: 5 }), fields: [{ k: 'heal', label: '回多少', kind: 'expr' }, { k: 'to', label: '誰', kind: 'to', def: '自己' }] },
  shield: { init: () => ({ shield: 5 }), fields: [{ k: 'shield', label: '護盾', kind: 'expr' }, { k: 'to', label: '誰', kind: 'to', def: '自己' }] },
  damageMult: { init: () => ({ damageMult: 0.2 }), hint: '0.2＝傷害 +20%，−0.3＝傷害 −30%', fields: [{ k: 'damageMult', label: '倍率加減', kind: 'expr' }] },
  shieldDamageMult: { init: () => ({ shieldDamageMult: 0.5 }), hint: '0.5＝對護盾傷害 +50%', fields: [{ k: 'shieldDamageMult', label: '倍率加減', kind: 'expr' }] },
  sp: { init: () => ({ sp: 5 }), fields: [{ k: 'sp', label: '理智加減', kind: 'expr' }, { k: 'to', label: '誰', kind: 'to', def: '自己' }] },
  raiseThreshold: { init: () => ({ raiseThreshold: 5 }), fields: [{ k: 'raiseThreshold', label: '上移幾 %', kind: 'expr' }, { k: 'to', label: '誰', kind: 'to', def: '自己' }] },
  removeThreshold: { init: () => ({ removeThreshold: 1 }), hint: '從最前面（血量最高、最先會觸發）的失衡閾值開始移除', fields: [{ k: 'removeThreshold', label: '移除幾個', kind: 'expr' }, { k: 'to', label: '誰', kind: 'to', def: '自己' }] },
  cancelStagger: { init: () => ({ cancelStagger: true }), hint: '這一下不會失衡', fields: [] },
  recoverStagger: { init: () => ({ recoverStagger: true }), fields: [{ k: 'to', label: '誰', kind: 'to', def: '自己' }] },
  counter: { init: () => ({ counter: 'n', add: 1 }), hint: '算式裡用 counter.名稱 讀取', fields: [{ k: 'counter', label: '名稱', kind: 'text' }, { k: 'add', label: '加', kind: 'exprOpt' }, { k: 'set', label: '設成', kind: 'exprOpt' }, { k: 'scope', label: '保留到', kind: 'scope' }] },
  resource: { init: () => ({ resource: 'ammo', add: 1 }), hint: '算式裡用 self.resource.名稱 讀取；技能的消耗資源也用它', fields: [{ k: 'resource', label: '名稱', kind: 'text' }, { k: 'add', label: '加', kind: 'exprOpt' }, { k: 'set', label: '設成', kind: 'exprOpt' }, { k: 'max', label: '上限', kind: 'exprOpt' }, { k: 'to', label: '誰', kind: 'to', def: '自己' }] },
  setSpeed: { init: () => ({ setSpeed: 10 }), fields: [{ k: 'setSpeed', label: '速度', kind: 'expr' }, { k: 'to', label: '誰', kind: 'to', def: '自己' }] },
  useSkill: { init: (e) => ({ useSkill: e.pack.skills[0]?.id ?? '' }), fields: [{ k: 'useSkill', label: '技能', kind: 'skill' }, { k: 'target', label: '打誰', kind: 'target', def: '目標' }] },
  addSlot: { init: () => ({ addSlot: { count: 1 } }), hint: '本回合多幾格行動', fields: [] },
  endTurn: { init: () => ({ endTurn: true }), fields: [] },
  enhance: { init: (e) => ({ enhance: e.pack.skills[0]?.id ?? '' }), hint: '把手上的牌換成強化版（下回合起）', fields: [{ k: 'enhance', label: '強化版技能', kind: 'skill' }, { k: 'replaces', label: '取代哪張', kind: 'skillOpt' }, { k: 'mode', label: '方式', kind: 'mode' }, { k: 'count', label: '幾張', kind: 'int' }] },
  skillSet: { init: (e) => ({ skillSet: setOpts(e)[0]?.[0] ?? '', mode: 'replace' }), hint: '下回合開始換', fields: [{ k: 'skillSet', label: '技能組', kind: 'set' }, { k: 'mode', label: '方式', kind: 'mode' }] },
  pattern: { init: (e) => ({ pattern: e.patternNames?.[0] ?? '' }), hint: '下回合開始用新的輪替清單', fields: [{ k: 'pattern', label: '輪替清單', kind: 'pattern' }] },
  note: { init: () => ({ note: '' }), hint: '在戰鬥紀錄顯示一行字', fields: [{ k: 'note', label: '文字', kind: 'text' }] },
};

export function effectKey(e: Effect): string {
  return Object.keys(EFFECTS).find((k) => k in e) ?? '';
}

function fieldEl(f: FieldSpec, o: O, env: BlockEnv, ctx: Ctx): HTMLElement {
  switch (f.kind) {
    case 'expr': return labeled(f.label, exprInput(o, f.k, ctx, { env, scaled: true }));
    case 'exprOpt': return labeled(f.label, exprInput(o, f.k, ctx, { optional: true, env, scaled: true }));
    case 'int': return labeled(f.label, exprInputNum(o, f.k, ctx));
    case 'status': return labeled(f.label, pick(o, f.k, statusOpts(env), ctx));
    case 'statusOpt': {
      // swapStatus：兩個狀態
      const pair = o[f.k] as [string, string];
      const one = (i: 0 | 1) => selectEl(pair[i], statusOpts(env), (v) => { pair[i] = v; ctx.changed(); });
      return labeled(f.label, one(0), h('span', {}, ' → '), one(1));
    }
    case 'statuses': {
      const cur = new Set((o[f.k] as string[]) ?? []);
      return labeled(f.label, h('span', { class: 'picks' }, statusOpts(env).map(([v, l]) => h('label', { class: `pick ${cur.has(v) ? 'on' : ''}` },
        h('input', { type: 'checkbox', checked: cur.has(v), onchange: (e: Event) => { const arr = ((o[f.k] as string[]) ?? []).filter((x) => x !== v); if ((e.target as HTMLInputElement).checked) arr.push(v); if (arr.length) o[f.k] = arr; else delete o[f.k]; ctx.changed(); } }), l))));
    }
    case 'to':
    case 'target': return labeled(f.label, selectorEditor(o, f.k, env, ctx, f.def));
    case 'check': return checkbox(o, f.k, f.label, ctx);
    case 'text': return labeled(f.label, textIn(o, f.k, ctx));
    case 'skill': return labeled(f.label, pick(o, f.k, skillOpts(env), ctx));
    case 'skillOpt': return labeled(f.label, pick(o, f.k, skillOpts(env), ctx, '（不指定）'));
    case 'set': return labeled(f.label, pick(o, f.k, setOpts(env), ctx));
    case 'pattern': return labeled(f.label, env.patternNames?.length ? pick(o, f.k, env.patternNames.map((n) => [n, n]), ctx) : textIn(o, f.k, ctx, '清單名稱'));
    case 'powerKind': return labeled(f.label, pick(o, f.k, POWER_KIND, ctx));
    case 'scope': return labeled(f.label, pick(o, f.k, [['turn', '這回合結束'], ['battle', '整場戰鬥']], ctx, '整場戰鬥'));
    case 'mode': return labeled(f.label, pick(o, f.k, [['replace', '取代'], ['add', '追加']], ctx, f.k === 'mode' && 'enhance' in o ? '取代' : undefined));
    case 'hook': return labeled(f.label, pick(o, f.k, hookOpts(), ctx, '被引爆時'));
  }
}

const hookOpts = (): Opt[] => Object.entries(HOOKS).map(([k, v]) => [k, v]);

function effectRow(arr: Effect[], i: number, env: BlockEnv, ctx: Ctx): HTMLElement {
  const e = arr[i]!;
  const o = e as unknown as O;
  const key = effectKey(e);
  const spec = EFFECTS[key];
  const kindSel = selectEl(key, Object.keys(EFFECTS).map((k) => [k, EFFECT_LABELS[k] ?? k]), (v) => { arr[i] = EFFECTS[v]!.init(env); ctx.changed(); });
  const fields: HTMLElement[] = spec ? spec.fields.map((f) => fieldEl(f, o, env, ctx)) : [h('span', { class: 'hint' }, '這種效果只能用 JSON 改')];
  if (key === 'addSlot') {
    const a = o.addSlot as O;
    fields.push(labeled('幾格', exprInput(a, 'count', ctx, { optional: true, placeholder: '1' })), labeled('固定用技能', pick(a, 'skill', skillOpts(env), ctx, '（照平常選）')));
  }
  return h(
    'div',
    { class: 'effect-row' },
    h('div', { class: 'effect-head' },
      kindSel,
      h('span', { class: 'row-btns' },
        h('button', { class: 'small', disabled: i === 0, onclick: () => { [arr[i - 1], arr[i]] = [arr[i]!, arr[i - 1]!]; ctx.changed(); } }, '↑'),
        h('button', { class: 'small', disabled: i === arr.length - 1, onclick: () => { [arr[i + 1], arr[i]] = [arr[i]!, arr[i + 1]!]; ctx.changed(); } }, '↓'),
        h('button', { class: 'small danger', onclick: () => { arr.splice(i, 1); ctx.changed(); } }, '×'),
      ),
    ),
    spec?.hint ? h('div', { class: 'hint' }, spec.hint) : null,
    h('div', { class: 'effect-fields' }, fields),
  );
}

// ---------- 一條積木 ----------

function blockCard(arr: Block[], i: number, path: string, env: BlockEnv, ctx: Ctx, opts: { hooks?: Opt[]; onEmpty: () => void }): HTMLElement {
  const b = arr[i]!;
  const o = b as unknown as O;
  const lim = (b.limit ?? {}) as O;
  const setLimit = () => { if (lim.perTurn === undefined && lim.perBattle === undefined) delete o.limit; else o.limit = lim; };
  const limitNum = (k: string, label: string) => labeled(label, h('input', { type: 'number', class: 'short', min: 1, value: lim[k] === undefined ? '' : String(lim[k]), placeholder: '不限', oninput: (e: Event) => { const v = (e.target as HTMLInputElement).value; if (v === '') delete lim[k]; else lim[k] = Number(v); setLimit(); }, onchange: () => ctx.changed() }));
  const mine = ctx.errors.filter((e) => e.path === `${path}[${i}]` || e.path.startsWith(`${path}[${i}].`) || e.path.startsWith(`${path}[${i}][`));
  const hooks = opts.hooks ?? hookOpts();
  const setName = (v: string) => { if (v) b.name = v; else delete b.name; };
  return h(
    'div',
    { class: `block-card ${mine.length ? 'has-error' : ''}` },
    h('div', { class: 'block-head' },
      h('input', { type: 'text', class: 'block-name', value: b.name ?? '', placeholder: `第 ${i + 1} 條（可以取名字）`, oninput: (e: Event) => setName((e.target as HTMLInputElement).value), onchange: (e: Event) => { setName((e.target as HTMLInputElement).value); ctx.changed(); } }),
      h('span', { class: 'row-btns' },
        h('button', { class: 'small', disabled: i === 0, onclick: () => { [arr[i - 1], arr[i]] = [arr[i]!, arr[i - 1]!]; ctx.changed(); } }, '↑'),
        h('button', { class: 'small', disabled: i === arr.length - 1, onclick: () => { [arr[i + 1], arr[i]] = [arr[i]!, arr[i + 1]!]; ctx.changed(); } }, '↓'),
        h('button', { class: 'small', onclick: () => { arr.splice(i + 1, 0, JSON.parse(JSON.stringify(b)) as Block); ctx.changed(); } }, '複製'),
        h('button', { class: 'small danger', onclick: () => { if (confirm(`刪除「${b.name ?? `第 ${i + 1} 條`}」？`)) { arr.splice(i, 1); if (!arr.length) opts.onEmpty(); ctx.changed(); } } }, '刪除'),
      ),
    ),
    h('div', { class: 'block-line' },
      h('span', { class: 'bl' }, '什麼時候'),
      selectEl(b.on, hooks, (v) => { b.on = v as Block['on']; if (v !== 'hpBelow') delete b.pct; else b.pct ??= 50; ctx.changed(); }),
      b.on === 'hpBelow' ? labeled('跨過', exprInputNum(o, 'pct', ctx), h('span', {}, '%')) : null,
    ),
    h('div', { class: 'block-line' }, h('span', { class: 'bl' }, '如果'), conditionEditor(o, 'if', env, ctx)),
    h('div', { class: 'block-line col' },
      h('span', { class: 'bl' }, '就'),
      h('div', { class: 'effects' },
        b.do.map((_, j) => effectRow(b.do, j, env, ctx)),
        h('button', { class: 'small', onclick: () => { b.do.push(EFFECTS.status!.init(env)); ctx.changed(); } }, '＋ 效果'),
      ),
    ),
    h('div', { class: 'block-line' }, h('span', { class: 'bl' }, '次數上限'), limitNum('perTurn', '每回合'), limitNum('perBattle', '每場')),
    mine.length ? h('div', { class: 'field-error' }, mine.map((e) => h('div', {}, e.message))) : null,
  );
}

/**
 * 一整串積木（被動、技能效果、硬幣效果、狀態的觸發規則）。
 * holder[key] 是 Block[]；下面附一個 JSON 開關，給下拉選單做不到的寫法。
 */
export function blocksEditor(holder: O, key: string, path: string, label: string, env: BlockEnv, ctx: Ctx, opts: { hint?: string; hooks?: Opt[]; json: HTMLElement; defaultHook?: Block['on'] }): HTMLElement {
  const arr = (holder[key] as Block[] | undefined) ?? [];
  const ensure = () => { if (!holder[key]) holder[key] = arr; return arr; };
  const draftBad = ctx.drafts.has(`${path}`);
  return h(
    'div',
    { class: 'field blocks' },
    h('label', { class: 'field-label' }, label, opts.hint ? h('span', { class: 'hint' }, opts.hint) : null),
    arr.map((_, i) => blockCard(arr, i, path, env, ctx, { ...opts, onEmpty: () => delete holder[key] })),
    h('button', { class: 'small', onclick: () => { ensure().push({ on: opts.defaultHook ?? 'clashWin', do: [EFFECTS.status!.init(env)] }); ctx.changed(); } }, '＋ 一條積木'),
    h('details', { class: 'blk-sub', open: draftBad }, h('summary', {}, '用 JSON 看／改（進階）'), opts.json),
  );
}
