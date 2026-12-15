// 內容包編輯器（issue #20）：用表單做 NPC、技能、狀態、技能組、關卡，存檔前跑檢查器
import { BUILTIN_STATUSES, type AttackSkill, type Coin, type ContentPack, type DefenseSkill, type Encounter, type SkillSet, type StatusDef, type UnitDef } from '../../engine';
import { SAMPLE_PACK } from '../../content/samples';
import { download, h, readFile } from '../dom';
import * as F from './fields';
import { blocksEditor, type BlockEnv } from './blocks';
import { cocTab, trialTab } from './trialview';
import { KIND_LABEL, addItem, check, clonePack, duplicateItem, emptyPack, errorsUnder, list, locate, moveItem, removeItem, renameId, usages, type Kind } from './packops';

const DRAFT_KEY = 'lcbs.packDraft';
type Tab = 'meta' | Kind | 'trial' | 'coc';
const TABS: Tab[] = ['meta', 'units', 'skills', 'defenses', 'statuses', 'skillSets', 'encounters', 'trial', 'coc'];
const EXTRA_LABEL = { meta: '內容包', trial: '試打', coc: '角卡預覽' } as const;
const isKind = (t: Tab): t is Kind => !(t in EXTRA_LABEL);

interface EdState {
  pack: ContentPack | null;
  tab: Tab;
  sel: Partial<Record<Kind, number>>;
  drafts: Map<string, { text: string; error: string }>;
  message: string;
  idError: string;
}

const es: EdState = { pack: loadDraft(), tab: 'units', sel: {}, drafts: new Map(), message: '', idError: '' };

export function loadDraft(): ContentPack | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as ContentPack) : null;
  } catch {
    return null;
  }
}

function saveDraft() {
  try {
    if (es.pack) localStorage.setItem(DRAFT_KEY, JSON.stringify(es.pack));
  } catch {
    es.message = '瀏覽器存不下草稿（可能是無痕模式），記得匯出 JSON';
  }
}

/** 積木編輯器的選項來源；單位的被動多帶這個單位的輪替清單名稱 */
function benv(pack: ContentPack, u?: UnitDef): BlockEnv {
  return { pack, patternNames: u ? Object.keys(u.patterns ?? {}) : [] };
}

const DMG: [string, string][] = [['slash', '斬擊'], ['pierce', '突刺'], ['blunt', '打擊']];

// 打完字直接點按鈕時，欄位先觸發 change → 畫面重畫 → 按鈕被換掉、那一下點擊就不見了。
// 所以滑鼠按著的時候先不重畫，等點擊跑完再畫。
// 點的是下拉選單時，選單打開期間也不能重畫（會把打開的選單換掉），等選好或離開再畫。
let pointerHeld = false;
let pendingRender: (() => void) | null = null;
const flushPending = () => {
  const r = pendingRender;
  pendingRender = null;
  r?.();
};
if (typeof document !== 'undefined') {
  let heldOn: EventTarget | null = null;
  document.addEventListener('pointerdown', (e) => { pointerHeld = true; heldOn = e.target; }, true);
  document.addEventListener('pointerup', () => {
    const target = heldOn;
    setTimeout(() => {
      pointerHeld = false;
      if (pendingRender && target instanceof HTMLSelectElement && target.isConnected) {
        // 選了選項會觸發 change 自己重畫；沒選就在離開選單時補畫
        target.addEventListener('blur', flushPending, { once: true });
        return;
      }
      flushPending();
    }, 0);
  }, true);
}

/** 重畫後把游標放回同一個位置的欄位（用 Tab 跳欄時不會跳回頁首） */
function keepFocus(root: HTMLElement, draw: () => void) {
  const sel = 'input, select, textarea, button';
  const active = document.activeElement;
  const idx = active && root.contains(active) ? Array.prototype.indexOf.call(root.querySelectorAll(sel), active) : -1;
  draw();
  if (idx >= 0) (root.querySelectorAll(sel)[idx] as HTMLElement | undefined)?.focus({ preventScroll: true });
}

export function renderEditor(root: HTMLElement, nav: { toSetup: (pack?: ContentPack) => void }): void {
  const rerender = () => {
    pendingRender = null;
    renderEditor(root, nav);
  };
  const header = h(
    'header',
    { class: 'top' },
    h('h1', {}, '內容包編輯器'),
    h('button', { class: 'small', onclick: () => nav.toSetup() }, '回開戰畫面'),
  );

  if (!es.pack) {
    root.replaceChildren(header, startScreen(rerender));
    return;
  }
  const pack = es.pack;
  const errors = check(pack);
  const ctx: F.Ctx = {
    errors,
    drafts: es.drafts,
    changed: () => {
      es.message = '';
      saveDraft();
      if (pointerHeld) pendingRender = rerender;
      else keepFocus(root, rerender);
    },
  };

  const tabs = h(
    'nav',
    { class: 'tabs' },
    TABS.map((t) => {
      const n = t === 'meta' ? errors.filter((e) => !locate(e.path)).length : isKind(t) ? errors.filter((e) => locate(e.path)?.kind === t).length : 0;
      const count = isKind(t) ? ` ${list(pack, t).length}` : '';
      return h('button', { class: `tab ${es.tab === t ? 'on' : ''} ${n ? 'has-error' : ''} ${isKind(t) || t === 'meta' ? '' : 'tool'}`, onclick: () => { es.tab = t; es.idError = ''; rerender(); } }, `${isKind(t) ? KIND_LABEL[t] : EXTRA_LABEL[t]}${count}${n ? ` ⚠${n}` : ''}`);
    }),
  );

  const bar = h(
    'div',
    { class: 'row' },
    h('button', { class: 'primary', disabled: errors.length > 0 || es.drafts.size > 0, onclick: () => nav.toSetup(clonePack(pack)) }, '用這個內容包開戰'),
    h('button', { onclick: () => download(`${pack.meta.name || '內容包'}.json`, JSON.stringify(pack, null, 2)) }, '匯出 JSON'),
    h('label', { class: 'file' }, '匯入 JSON', h('input', { type: 'file', accept: '.json,application/json', onchange: (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void importFile(f, rerender); } })),
    h('button', { class: 'danger', onclick: () => { if (confirm('關掉這份草稿、重新開始？沒匯出的內容會不見。')) { es.pack = null; localStorage.removeItem(DRAFT_KEY); rerender(); } } }, '重新開始'),
  );

  const status = errors.length || es.drafts.size
    ? h(
        'div',
        { class: 'error' },
        h('strong', {}, `還有 ${errors.length + es.drafts.size} 個問題，改好才能開戰：`),
        h(
          'ul',
          {},
          [...es.drafts.values()].map((d) => h('li', {}, d.error)),
          errors.slice(0, 12).map((e) => {
            const loc = locate(e.path);
            return h('li', {}, loc ? h('a', { href: '#', onclick: (ev: Event) => { ev.preventDefault(); es.tab = loc.kind; es.sel[loc.kind] = loc.index; rerender(); } }, `${KIND_LABEL[loc.kind]}「${list(pack, loc.kind)[loc.index]?.name ?? list(pack, loc.kind)[loc.index]?.id ?? ''}」`) : '內容包設定', `：${e.message}`);
          }),
          errors.length > 12 ? h('li', {}, `……還有 ${errors.length - 12} 個`) : null,
        ),
      )
    : h('div', { class: 'ok' }, '檢查通過，可以開戰。');

  const body =
    es.tab === 'meta'
      ? metaForm(pack, ctx)
      : es.tab === 'trial'
        ? trialTab(pack, rerender)
        : es.tab === 'coc'
          ? cocTab(pack, (msg) => { es.message = msg; saveDraft(); rerender(); }, rerender)
          : listAndForm(pack, es.tab, ctx, rerender);
  root.replaceChildren(header, bar, es.message ? h('div', { class: 'ok' }, es.message) : document.createTextNode(''), status, tabs, body);
}

function startScreen(rerender: () => void) {
  return h(
    'section',
    { class: 'card' },
    h('h2', {}, '從哪裡開始？'),
    h('p', { class: 'sub' }, '草稿會自動存在這個瀏覽器裡。要給別人用或備份，記得按「匯出 JSON」。'),
    h(
      'div',
      { class: 'row' },
      h('button', { class: 'primary', onclick: () => { es.pack = emptyPack(); withSamplePcs(es.pack); saveDraft(); es.tab = 'skills'; rerender(); } }, '從空白開始（附四位範例調查員）'),
      h('button', { onclick: () => { es.pack = clonePack(SAMPLE_PACK); es.pack.meta.name = `${SAMPLE_PACK.meta.name}（我的版本）`; saveDraft(); rerender(); } }, '複製內建範例來改'),
      h('label', { class: 'file' }, '匯入 JSON', h('input', { type: 'file', accept: '.json,application/json', onchange: (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void importFile(f, rerender); } })),
    ),
  );
}

/** 空白內容包也放進範例調查員（和他們的技能），才有人可以上場 */
export function withSamplePcs(p: ContentPack): void {
  const pcs = SAMPLE_PACK.units.filter((u) => u.side === 'ally');
  const skillIds = new Set(pcs.flatMap((u) => u.skills));
  const defIds = new Set(pcs.flatMap((u) => u.defenses));
  p.units.push(...clonePack({ ...SAMPLE_PACK, units: pcs }).units);
  p.skills.push(...SAMPLE_PACK.skills.filter((s) => skillIds.has(s.id)).map((s) => JSON.parse(JSON.stringify(s)) as AttackSkill));
  p.defenses.push(...SAMPLE_PACK.defenses.filter((s) => defIds.has(s.id)).map((s) => JSON.parse(JSON.stringify(s)) as DefenseSkill));
  // 範例調查員用到的自訂狀態
  const text = JSON.stringify([...p.units, ...p.skills, ...p.defenses]);
  for (const st of SAMPLE_PACK.statuses ?? []) if (text.includes(`"${st.id}"`)) (p.statuses ??= []).push(JSON.parse(JSON.stringify(st)) as StatusDef);
}

async function importFile(f: File, rerender: () => void) {
  try {
    const data = JSON.parse(await readFile(f)) as ContentPack;
    if (!data || typeof data !== 'object' || !Array.isArray(data.units)) throw new Error('這不像內容包（缺少 units）');
    es.pack = data;
    es.drafts.clear();
    es.sel = {};
    es.message = `已匯入「${data.meta?.name ?? f.name}」`;
    saveDraft();
  } catch (e) {
    es.message = `匯入失敗：${(e as Error).message}`;
  }
  rerender();
}

// ---------- 內容包資訊 ----------

function metaForm(pack: ContentPack, ctx: F.Ctx) {
  const meta = pack.meta as unknown as Record<string, unknown>;
  return h(
    'section',
    { class: 'card' },
    F.text(ctx, meta, 'name', 'meta', '內容包名稱', undefined, { required: true }),
    F.text(ctx, meta, 'version', 'meta', '版本', '例如 1.0'),
    F.json(ctx, meta, 'settings', 'meta', '設定覆寫', '只寫想改的規則數字，例如 {"clash":{"maxClashes":99}}；沒寫的照預設', {}),
  );
}

// ---------- 列表＋表單 ----------

function listAndForm(pack: ContentPack, kind: Kind, ctx: F.Ctx, rerender: () => void) {
  const items = list(pack, kind);
  let sel = es.sel[kind] ?? 0;
  if (sel >= items.length) sel = items.length - 1;
  es.sel[kind] = sel;
  const errors = ctx.errors;
  const side = h(
    'aside',
    { class: 'item-list' },
    h(
      'div',
      { class: 'row' },
      h('button', { class: 'primary small', onclick: () => { es.sel[kind] = addItem(pack, kind); ctx.changed(); } }, `＋ 新增${KIND_LABEL[kind]}`),
      kind === 'statuses'
        ? h(
            'select',
            {
              class: 'small',
              onchange: (e: Event) => {
                const id = (e.target as HTMLSelectElement).value;
                const b = BUILTIN_STATUSES.find((x) => x.id === id);
                if (!b) return;
                if (list(pack, 'statuses').some((x) => x.id === id)) { es.message = `「${b.name}」已經有變體了`; rerender(); return; }
                es.sel.statuses = addItem(pack, 'statuses', JSON.parse(JSON.stringify(b)) as Record<string, unknown>);
                ctx.changed();
              },
            },
            h('option', { value: '' }, '複製內建狀態來改…'),
            BUILTIN_STATUSES.map((b) => h('option', { value: b.id }, b.name)),
          )
        : null,
    ),
    items.length === 0 ? h('p', { class: 'hint' }, '還沒有東西，按上面的按鈕新增。') : null,
    items.map((it, i) =>
      h(
        'button',
        { class: `item ${i === sel ? 'on' : ''} ${errorsUnder(errors, `${kind}[${i}]`).length ? 'has-error' : ''}`, onclick: () => { es.sel[kind] = i; es.idError = ''; rerender(); } },
        h('span', {}, it.name || '（沒有名稱）'),
        kind === 'units' ? h('span', { class: 'hint' }, (it as UnitDef).side === 'ally' ? '我方' : '敵方') : h('span', { class: 'hint' }, it.id),
      ),
    ),
  );
  const item = items[sel] as Record<string, unknown> | undefined;
  if (!item) return h('div', { class: 'editor-body' }, side, h('section', { class: 'card form' }, h('p', { class: 'hint' }, '選一個項目來編輯。')));
  const path = `${kind}[${sel}]`;

  const tools = h(
    'div',
    { class: 'row' },
    h('button', { class: 'small', onclick: () => { es.sel[kind] = moveItem(pack, kind, sel, -1); ctx.changed(); } }, '↑'),
    h('button', { class: 'small', onclick: () => { es.sel[kind] = moveItem(pack, kind, sel, 1); ctx.changed(); } }, '↓'),
    h('button', { class: 'small', onclick: () => { es.sel[kind] = duplicateItem(pack, kind, sel); ctx.changed(); } }, '複製一份'),
    h(
      'button',
      {
        class: 'small danger',
        onclick: () => {
          const used = usages(pack, kind, item.id as string);
          const msg = used.length ? `「${item.name ?? item.id}」還被 ${used.join('、')} 用到。刪掉的話，清單裡的引用會一起拿掉。確定刪除？` : `確定刪除「${item.name ?? item.id}」？`;
          if (!confirm(msg)) return;
          removeItem(pack, kind, sel);
          ctx.changed();
        },
      },
      '刪除',
    ),
  );

  const idField = h(
    'div',
    { class: 'field' },
    h('label', { class: 'field-label' }, 'id', h('span', { class: 'hint' }, '程式內部用的代號（英文、數字、底線），改了會自動更新所有引用')),
    h('input', {
      type: 'text',
      value: item.id as string,
      onchange: (e: Event) => {
        const err = renameId(pack, kind, sel, (e.target as HTMLInputElement).value);
        es.idError = err ?? '';
        if (err) rerender();
        else ctx.changed();
      },
    }),
    es.idError ? h('div', { class: 'field-error' }, es.idError) : null,
    ...errorsUnder(ctx.errors, `${path}.id`).map((e) => h('div', { class: 'field-error' }, e.message)),
  );

  const form = (() => {
    switch (kind) {
      case 'units': return unitForm(pack, item as unknown as UnitDef, path, ctx);
      case 'skills': return skillForm(pack, item as unknown as AttackSkill, path, ctx);
      case 'defenses': return defenseForm(item as unknown as DefenseSkill, path, ctx);
      case 'statuses': return statusForm(item as unknown as StatusDef, path, ctx);
      case 'skillSets': return skillSetForm(pack, item as unknown as SkillSet, path, ctx);
      case 'encounters': return encounterForm(pack, item as unknown as Encounter, path, ctx);
    }
  })();
  return h('div', { class: 'editor-body' }, side, h('section', { class: 'card form' }, tools, idField, form));
}

type O = Record<string, unknown>;
const opts = (arr: { id: string; name?: string }[]): [string, string][] => arr.map((x) => [x.id, x.name ? `${x.name}` : x.id]);

// ---------- 單位 ----------

function unitForm(pack: ContentPack, u: UnitDef, p: string, ctx: F.Ctx) {
  const o = u as unknown as O;
  const sanity = (u.sanity ??= { enabled: false }) as unknown as O;
  const isEnemy = u.side === 'enemy';
  const speed = u.speed ?? [3, 6];
  return h(
    'div',
    {},
    h('div', { class: 'grid2' },
      F.text(ctx, o, 'name', p, '名稱', undefined, { required: true }),
      F.select(ctx, o, 'side', p, '陣營', [['enemy', '敵方'], ['ally', '我方（PC）']]),
      F.num(ctx, o, 'maxHp', p, '最大血量'),
      h('div', { class: 'field' },
        h('label', { class: 'field-label' }, '速度範圍', h('span', { class: 'hint' }, '每回合每格在這之間擲')),
        h('div', { class: 'row' },
          h('input', { type: 'number', class: 'short', value: speed[0], onchange: (e: Event) => { u.speed = [Number((e.target as HTMLInputElement).value), speed[1]]; ctx.changed(); } }),
          '～',
          h('input', { type: 'number', class: 'short', value: speed[1], onchange: (e: Event) => { u.speed = [speed[0], Number((e.target as HTMLInputElement).value)]; ctx.changed(); } }),
        ),
        ...errorsUnder(ctx.errors, `${p}.speed`).map((e) => h('div', { class: 'field-error' }, e.message)),
      ),
      F.numbers(ctx, o, 'staggerThresholds', p, '失衡閾值（%）', '血量掉到最大血量的幾 % 時失衡，例如 65, 35'),
      isEnemy ? F.num(ctx, o, 'slots', p, '每回合行動格', '不填＝1 格', { optional: true }) : F.num(ctx, o, 'dex', p, 'DEX', '同速時比大小', { optional: true }),
    ),
    h('h3', {}, '理智'),
    h('div', { class: 'grid2' },
      F.check(ctx, sanity, 'enabled', `${p}.sanity`, '有理智'),
      sanity.enabled ? F.check(ctx, sanity, 'fixed', `${p}.sanity`, '理智固定不變') : null,
      sanity.enabled ? F.num(ctx, sanity, 'start', `${p}.sanity`, '起始理智', '不填照設定檔', { optional: true }) : null,
      sanity.enabled ? F.num(ctx, sanity, 'panicAt', `${p}.sanity`, '恐慌門檻', '不填照設定檔', { optional: true }) : null,
    ),
    h('h3', {}, '技能'),
    F.picks(ctx, o, 'skills', p, '攻擊技能', opts(pack.skills), isEnemy && !u.pattern ? '沒有輪替清單的敵人會照權重抽牌' : '我方照權重放進牌堆'),
    F.picks(ctx, o, 'defenses', p, '防禦技能', opts(pack.defenses)),
    isEnemy ? patternEditor(pack, u, p, ctx) : null,
    h('h3', {}, '被動'),
    blocksEditor(o, 'passives', `${p}.passives`, '被動積木', benv(pack, u), ctx, { hint: '每條＝什麼時候＋如果＋就做什麼', defaultHook: 'battleStart', json: F.json(ctx, o, 'passives', p, '被動積木（JSON）') }),
    h('details', {}, h('summary', {}, '更多（模組欄位）'),
      h('div', { class: 'grid2' },
        F.num(ctx, o, 'offenseLevel', p, '攻擊等級', '攻防等級模組開啟時才用', { optional: true }),
        F.num(ctx, o, 'defenseLevel', p, '防禦等級', '攻防等級模組開啟時才用', { optional: true }),
      ),
      F.json(ctx, o, 'resist', p, '斬突打抗性', '例如 {"slash":"weak"}；抗性模組開啟時才用', {}),
    ),
  );
}

function patternEditor(pack: ContentPack, u: UnitDef, p: string, ctx: F.Ctx) {
  const names = Object.keys(u.patterns ?? {});
  const choices: [string, string][] = [...opts(pack.skills), ...opts(pack.defenses).map(([v, l]) => [v, `防禦：${l}`] as [string, string])];
  const cols = Math.max(1, u.slots ?? 1);
  return h(
    'div',
    { class: 'field' },
    h('label', { class: 'field-label' }, '輪替出招', h('span', { class: 'hint' }, '每回合用一列，從第 1 列輪到最後再從頭；沒有清單就照牌堆抽')),
    h('div', { class: 'row' },
      h('select', {
        onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v) u.pattern = v; else delete u.pattern; ctx.changed(); },
      }, h('option', { value: '', selected: !u.pattern }, '一開始：照牌堆抽'), names.map((n) => h('option', { value: n, selected: u.pattern === n }, `一開始：清單「${n}」`))),
      h('button', {
        class: 'small',
        onclick: () => {
          const n = prompt('新清單的名稱（英文或數字，轉階段時用這個名字指定）', `p${names.length + 1}`);
          if (!n) return;
          u.patterns ??= {};
          if (u.patterns[n]) return;
          u.patterns[n] = [Array.from({ length: cols }, () => u.skills[0] ?? '')];
          u.pattern ??= n;
          ctx.changed();
        },
      }, '＋ 新增清單'),
    ),
    names.map((n) =>
      h('div', { class: 'pattern' },
        h('div', { class: 'row' }, h('strong', {}, `清單「${n}」`),
          h('button', { class: 'small', onclick: () => { u.patterns![n]!.push(Array.from({ length: cols }, () => u.skills[0] ?? '')); ctx.changed(); } }, '＋ 一列'),
          h('button', { class: 'small danger', onclick: () => { if (!confirm(`刪除清單「${n}」？`)) return; delete u.patterns![n]; if (u.pattern === n) delete u.pattern; if (!Object.keys(u.patterns!).length) delete u.patterns; ctx.changed(); } }, '刪除清單'),
        ),
        h('table', { class: 'pattern-table' },
          h('tr', {}, h('th', {}, '回合'), Array.from({ length: cols }, (_, c) => h('th', {}, `第 ${c + 1} 格`)), h('th', {}, '')),
          u.patterns![n]!.map((row, r) =>
            h('tr', {},
              h('td', {}, String(r + 1)),
              Array.from({ length: cols }, (_, c) =>
                h('td', {}, h('select', { onchange: (e: Event) => { row[c] = (e.target as HTMLSelectElement).value; while (row.length && !row[row.length - 1]) row.pop(); ctx.changed(); } },
                  h('option', { value: '', selected: !row[c] }, '（照抽牌）'),
                  choices.map(([v, l]) => h('option', { value: v, selected: row[c] === v }, l)),
                )),
              ),
              h('td', {}, h('button', { class: 'small danger', onclick: () => { u.patterns![n]!.splice(r, 1); ctx.changed(); } }, '×')),
            ),
          ),
        ),
        ...errorsUnder(ctx.errors, `${p}.patterns.${n}`).map((e) => h('div', { class: 'field-error' }, e.message)),
      ),
    ),
    ...errorsUnder(ctx.errors, `${p}.pattern`).filter((e) => !e.path.startsWith(`${p}.patterns`)).map((e) => h('div', { class: 'field-error' }, e.message)),
  );
}

// ---------- 技能 ----------

function coinsEditor(coins: Coin[], p: string, ctx: F.Ctx) {
  return h(
    'div',
    { class: 'field' },
    h('label', { class: 'field-label' }, '硬幣', h('span', { class: 'hint' }, '每枚正面時加的威力；拚點輸了會從最後一枚開始碎')),
    h('table', { class: 'coins' },
      h('tr', {}, h('th', {}, ''), h('th', {}, '正面威力'), h('th', {}, '不可碎'), h('th', {}, '切除'), h('th', {}, '')),
      coins.map((c, i) =>
        h('tr', {},
          h('td', {}, `第 ${i + 1} 枚`),
          h('td', {}, h('input', { type: 'number', class: 'short', value: c.power, onchange: (e: Event) => { c.power = Number((e.target as HTMLInputElement).value); ctx.changed(); } })),
          h('td', {}, h('input', { type: 'checkbox', checked: !!c.unbreakable, onchange: (e: Event) => { if ((e.target as HTMLInputElement).checked) c.unbreakable = true; else delete c.unbreakable; ctx.changed(); } })),
          h('td', {}, h('input', { type: 'checkbox', checked: !!c.excision, onchange: (e: Event) => { if ((e.target as HTMLInputElement).checked) c.excision = true; else delete c.excision; ctx.changed(); } })),
          h('td', {}, h('button', { class: 'small danger', disabled: coins.length <= 1, onclick: () => { coins.splice(i, 1); ctx.changed(); } }, '×')),
        ),
      ),
    ),
    h('button', { class: 'small', onclick: () => { coins.push({ power: coins[coins.length - 1]?.power ?? 3 }); ctx.changed(); } }, '＋ 一枚硬幣'),
    ...errorsUnder(ctx.errors, `${p}.coins`).filter((e) => !/\.coins\[\d+\]\.(effects|table)/.test(e.path)).map((e) => h('div', { class: 'field-error' }, e.message)),
    h('details', { open: coins.some((c) => c.effects || c.table) }, h('summary', {}, '硬幣效果（進階）'),
      coins.map((c, i) => h('div', {},
        blocksEditor(c as unknown as O, 'effects', `${p}.coins[${i}].effects`, `第 ${i + 1} 枚：效果`, benv(es.pack!), ctx, { defaultHook: 'hit', json: F.json(ctx, c as unknown as O, 'effects', `${p}.coins[${i}]`, `第 ${i + 1} 枚：效果（JSON）`) }),
        F.json(ctx, c as unknown as O, 'table', `${p}.coins[${i}]`, `第 ${i + 1} 枚：隨機效果表`),
      )),
    ),
  );
}

function skillForm(pack: ContentPack, s: AttackSkill, p: string, ctx: F.Ctx) {
  const o = s as unknown as O;
  const traits = (s.traits ?? {}) as O;
  const traitCtx: F.Ctx = { ...ctx, changed: () => { if (Object.keys(traits).length) s.traits = traits as AttackSkill['traits']; else delete s.traits; ctx.changed(); } };
  const coins = (s.coins ??= [{ power: 3 }]);
  const max = s.basePower + coins.reduce((a, c) => a + Math.max(0, c.power), 0);
  return h(
    'div',
    {},
    h('div', { class: 'grid2' },
      F.text(ctx, o, 'name', p, '名稱', undefined, { required: true }),
      F.num(ctx, o, 'basePower', p, '基礎威力'),
      F.num(ctx, o, 'weight', p, '牌堆權重', '放幾張進牌堆（原作：技能1 三張、技能2 兩張、技能3 一張）'),
      F.select(ctx, o, 'damageType', p, '傷害類型', DMG, '抗性模組才會用到', { optional: true }),
      F.num(ctx, o, 'attackWeight', p, '攻擊權重（攻擊容量）', '一次打幾個目標，不填＝1；效果可以再加減', { optional: true }),
    ),
    coinsEditor(coins, p, ctx),
    h('p', { class: 'hint' }, `威力範圍：${s.basePower}～${max}`),
    F.text(ctx, o, 'description', p, '說明', '給 KP 和 PL 看的文字', { multiline: true }),
    h('h3', {}, '特性'),
    h('div', { class: 'grid2' },
      F.check(traitCtx, traits, 'ignoreSpeedForClash', `${p}.traits`, '無視速度攔截拚點'),
      F.check(traitCtx, traits, 'undefendable', `${p}.traits`, '無法被防禦'),
      F.check(traitCtx, traits, 'randomTargetPerCoin', `${p}.traits`, '每枚硬幣隨機換目標'),
      F.check(traitCtx, traits, 'unclashable', `${p}.traits`, '無法拚點'),
    ),
    F.select(ctx, o, 'enhances', p, '這是哪個技能的強化版', opts(pack.skills.filter((x) => x.id !== s.id)), undefined, { optional: true }),
    h('details', { open: !!(s.effects || s.cost || s.forceTarget || s.tags) }, h('summary', {}, '進階'),
      blocksEditor(o, 'effects', `${p}.effects`, '技能效果（積木）', benv(pack), ctx, { hint: '只在使用這個技能時有效', defaultHook: 'useSkill', json: F.json(ctx, o, 'effects', p, '技能效果（JSON）') }),
      F.json(ctx, o, 'cost', p, '消耗資源', '例如 {"ammo":1}', {}),
      F.json(ctx, o, 'forceTarget', p, '強制目標', '例如 {"lowest":"hp"}', {}),
      F.json(ctx, o, 'tags', p, '標籤', '例如 ["burn"]，給被動條件用'),
    ),
  );
}

function defenseForm(d: DefenseSkill, p: string, ctx: F.Ctx) {
  const o = d as unknown as O;
  return h(
    'div',
    {},
    h('div', { class: 'grid2' },
      F.text(ctx, o, 'name', p, '名稱', undefined, { required: true }),
      F.select(ctx, o, 'kind', p, '種類', [['guard', '防守（減傷）'], ['evade', '閃避'], ['counter', '反擊']]),
      F.num(ctx, o, 'basePower', p, '基礎威力'),
      F.select(ctx, o, 'damageType', p, '傷害類型', DMG, '反擊時用', { optional: true }),
    ),
    coinsEditor((d.coins ??= [{ power: 3 }]), p, ctx),
    F.text(ctx, o, 'description', p, '說明', undefined, { multiline: true }),
    h('details', { open: !!(d.effects || d.tags) }, h('summary', {}, '進階'),
      blocksEditor(o, 'effects', `${p}.effects`, '效果（積木）', benv(es.pack!), ctx, { defaultHook: 'defenseSuccess', json: F.json(ctx, o, 'effects', p, '效果（JSON）') }),
      F.json(ctx, o, 'tags', p, '標籤'),
    ),
  );
}

// ---------- 狀態、技能組、關卡 ----------

function statusForm(s: StatusDef, p: string, ctx: F.Ctx) {
  const o = s as unknown as O;
  const builtin = BUILTIN_STATUSES.find((b) => b.id === s.id);
  return h(
    'div',
    {},
    builtin ? h('p', { class: 'hint' }, `這是內建狀態「${builtin.name}」的變體，這個內容包裡會用這份設定取代內建的。`) : null,
    h('div', { class: 'grid2' },
      F.text(ctx, o, 'name', p, '名稱', undefined, { required: true }),
      F.num(ctx, o, 'cap', p, '強度／層數上限', '不填照設定檔', { optional: true }),
      F.select(ctx, o, 'duration', p, '持續', [['turn', '回合結束時移除']], undefined, { optional: true }),
    ),
    h('div', { class: 'grid2' },
      F.check(ctx, o, 'potencyOnly', p, '只看強度（不計層數）'),
      F.check(ctx, o, 'damaging', p, '會造成狀態傷害'),
      F.check(ctx, o, 'noStagger', p, '狀態傷害不觸發失衡'),
      F.check(ctx, o, 'onlyBySource', p, '只能被施加者打（獵物標記類）'),
    ),
    F.picks(ctx, o, 'damageTypes', p, '只對這些傷害類型生效', DMG, '不勾＝全部'),
    F.text(ctx, o, 'description', p, '說明', '滑鼠移到狀態上時顯示', { multiline: true }),
    h('details', { open: !!(s.mods || s.blocks) }, h('summary', {}, '效果（進階）'),
      F.json(ctx, o, 'mods', p, '數值修正', '例如 {"clashPower":"floor(potency / 3)"}', {}),
      blocksEditor(o, 'blocks', `${p}.blocks`, '觸發規則（積木）', benv(es.pack!), ctx, { hint: '算式裡用 potency、count 讀這個狀態的強度、層數', defaultHook: 'turnEnd', json: F.json(ctx, o, 'blocks', p, '觸發規則（JSON）') }),
    ),
  );
}

function skillSetForm(pack: ContentPack, s: SkillSet, p: string, ctx: F.Ctx) {
  const o = s as unknown as O;
  return h(
    'div',
    {},
    h('p', { class: 'hint' }, '轉階段時用被動的「換技能組」效果切過去，下回合開始生效；可以選取代或追加。'),
    F.text(ctx, o, 'name', p, '名稱'),
    F.picks(ctx, o, 'skills', p, '這組的攻擊技能', opts(pack.skills)),
    blocksEditor(o, 'passives', `${p}.passives`, '這組啟用時才有的被動（積木）', benv(pack), ctx, { defaultHook: 'turnStart', json: F.json(ctx, o, 'passives', p, '被動（JSON）') }),
  );
}

function encounterForm(pack: ContentPack, e: Encounter, p: string, ctx: F.Ctx) {
  const o = e as unknown as O;
  const enemies = pack.units.filter((u) => u.side === 'enemy');
  return h(
    'div',
    {},
    F.text(ctx, o, 'name', p, '關卡名稱', undefined, { required: true }),
    F.text(ctx, o, 'description', p, '說明', '開戰畫面上顯示', { multiline: true }),
    h('div', { class: 'field' },
      h('label', { class: 'field-label' }, '出場敵人', h('span', { class: 'hint' }, '依順序出場；同一個單位一場只能出場一次')),
      h('ol', {}, e.enemies.map((id, i) =>
        h('li', {}, h('div', { class: 'row' },
          h('select', { onchange: (ev: Event) => { e.enemies[i] = (ev.target as HTMLSelectElement).value; ctx.changed(); } }, enemies.map((u) => h('option', { value: u.id, selected: u.id === id }, u.name)), enemies.some((u) => u.id === id) ? null : h('option', { value: id, selected: true }, `${id}（不存在）`)),
          h('button', { class: 'small danger', onclick: () => { e.enemies.splice(i, 1); ctx.changed(); } }, '×'),
        )),
      )),
      h('button', { class: 'small', disabled: enemies.length === 0, onclick: () => { const next = enemies.find((u) => !e.enemies.includes(u.id)) ?? enemies[0]; if (next) e.enemies.push(next.id); ctx.changed(); } }, '＋ 加一個敵人'),
      ...errorsUnder(ctx.errors, `${p}.enemies`).map((x) => h('div', { class: 'field-error' }, x.message)),
    ),
    F.picks(ctx, o, 'allies', p, '建議出場的調查員', opts(pack.units.filter((u) => u.side === 'ally')), '開戰時 KP 還能改；不勾＝全部'),
  );
}
