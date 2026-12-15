// 開戰設定：選內容包、關卡、出場的調查員（可匯入 COC 角卡）、種子
import { DEFAULT_SETTINGS, convertPc, mergeSettings, validatePack, type ContentPack, type PcEntry } from '../engine';
import { setupBattle, withCocPcs } from '../content/autoplay';
import { SAMPLE_PACK } from '../content/samples';
import { h, readFile } from './dom';
import { Session, parseBattle } from './session';

export const EXAMPLE_PC: PcEntry = {
  id: 'coc1',
  name: '新調查員',
  coc: { STR: 60, CON: 55, SIZ: 65, DEX: 70, POW: 60, dodge: 35, fighting: 60 },
  attacks: [
    { tier: 1, skillName: '格鬥（鬥毆）', skillValue: 60, weapon: { name: '小刀', damage: '1D4', melee: true } },
    { tier: 2, skillName: '格鬥（鬥毆）', skillValue: 60, weapon: { name: '小刀', damage: '1D4', melee: true } },
    { tier: 3, skillName: '射擊（手槍）', skillValue: 45, weapon: { name: '.38 手槍', damage: '1D10', melee: false } },
  ],
  defense: 'evade',
};

interface SetupState {
  pack: ContentPack;
  packErrors: string[];
  encounter: string;
  enemies: Set<string>;
  allies: Set<string>;
  cocPcs: PcEntry[];
  cocText: string;
  cocError: string;
  seed: number;
  error: string;
}

function freshState(pack: ContentPack): SetupState {
  const enc = pack.encounters?.[0];
  const allyIds = pack.units.filter((u) => u.side === 'ally').map((u) => u.id);
  return {
    pack,
    packErrors: [],
    encounter: enc?.id ?? '',
    enemies: new Set(enc?.enemies ?? pack.units.filter((u) => u.side === 'enemy').slice(0, 1).map((u) => u.id)),
    allies: new Set(enc?.allies ?? allyIds),
    cocPcs: [],
    cocText: '',
    cocError: '',
    seed: Math.floor(Math.random() * 1_000_000),
    error: '',
  };
}

let st: SetupState = freshState(SAMPLE_PACK);

/** 從編輯器帶內容包過來開戰 */
export function useSetupPack(pack: ContentPack): void {
  st = freshState(pack);
}

export function renderSetup(root: HTMLElement, start: (s: Session) => void, openEditor: () => void = () => {}): void {
  const rerender = () => renderSetup(root, start, openEditor);
  const { pack } = st;
  const enemiesAll = pack.units.filter((u) => u.side === 'enemy');
  const alliesAll = pack.units.filter((u) => u.side === 'ally');
  const saved = Session.loadSaved();

  const loadPack = async (file: File) => {
    try {
      const data = JSON.parse(await readFile(file)) as ContentPack;
      const errs = validatePack(data);
      if (errs.length) {
        st.packErrors = errs.map((e) => `${e.path}：${e.message}`);
      } else {
        st = freshState(data);
      }
    } catch (e) {
      st.packErrors = [`讀不懂這個檔案：${(e as Error).message}`];
    }
    rerender();
  };

  const loadBattle = async (file: File) => {
    try {
      start(new Session(parseBattle(await readFile(file))));
    } catch (e) {
      st.error = (e as Error).message;
      rerender();
    }
  };

  const addCoc = () => {
    try {
      const parsed = JSON.parse(st.cocText) as PcEntry | PcEntry[];
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const settings = mergeSettings(DEFAULT_SETTINGS, pack.meta.settings);
      for (const pc of list) {
        if (pack.units.some((u) => u.id === pc.id) || st.cocPcs.some((p) => p.id === pc.id)) throw new Error(`id「${pc.id}」已經有人用了，換一個`);
        convertPc(pc, settings); // 換算不過會丟錯誤
        st.cocPcs.push(pc);
        st.allies.add(pc.id);
      }
      st.cocText = '';
      st.cocError = '';
    } catch (e) {
      st.cocError = `角卡讀不懂：${(e as Error).message}`;
    }
    rerender();
  };

  const begin = () => {
    try {
      const full = withCocPcs(pack, st.cocPcs);
      const ids = [...full.units.filter((u) => u.side === 'ally' && st.allies.has(u.id)).map((u) => u.id), ...[...st.enemies]];
      if (!ids.some((id) => full.units.find((u) => u.id === id)?.side === 'ally')) throw new Error('至少要選一位調查員');
      if (st.enemies.size === 0) throw new Error('至少要選一個敵人');
      Session.clearSaved();
      const s = new Session(setupBattle(full, ids, st.seed));
      s.save();
      start(s);
    } catch (e) {
      st.error = (e as Error).message;
      rerender();
    }
  };

  const settings = mergeSettings(DEFAULT_SETTINGS, pack.meta.settings);

  root.replaceChildren(
    ...[
    h('header', { class: 'top' }, h('h1', {}, '拚點戰鬥引擎'), h('span', { class: 'sub' }, 'KP 戰鬥畫面')),
    saved
      ? h(
          'section',
          { class: 'card resume' },
          h('strong', {}, '上次的戰鬥還在'),
          h('span', { class: 'sub' }, `第 ${saved.log.filter((e) => e.action.type === 'turnStart').length} 回合，共 ${saved.log.length} 步`),
          h('button', { class: 'primary', onclick: () => start(new Session(saved)) }, '繼續上次的戰鬥'),
        )
      : null,
    h(
      'section',
      { class: 'card' },
      h('h2', {}, '1. 內容包'),
      h('p', {}, `目前：${pack.meta.name}`),
      h('label', { class: 'file' }, '換一個內容包（.json）', h('input', { type: 'file', accept: '.json,application/json', onchange: (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void loadPack(f); } })),
      h('div', { class: 'row' },
        pack !== SAMPLE_PACK ? h('button', { onclick: () => { st = freshState(SAMPLE_PACK); rerender(); } }, '換回內建範例') : null,
        h('button', { onclick: openEditor }, '打開內容包編輯器'),
      ),
      st.packErrors.length ? h('div', { class: 'error' }, h('strong', {}, '內容包有錯，沒有載入：'), h('ul', {}, st.packErrors.slice(0, 20).map((m) => h('li', {}, m)))) : null,
    ),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, '2. 關卡與敵人'),
      pack.encounters?.length
        ? h(
            'div',
            { class: 'choices' },
            pack.encounters.map((e) =>
              h(
                'label',
                { class: `choice ${st.encounter === e.id ? 'on' : ''}` },
                h('input', {
                  type: 'radio',
                  name: 'enc',
                  checked: st.encounter === e.id,
                  onchange: () => {
                    st.encounter = e.id;
                    st.enemies = new Set(e.enemies);
                    if (e.allies) st.allies = new Set([...e.allies, ...st.cocPcs.map((p) => p.id)]);
                    rerender();
                  },
                }),
                h('strong', {}, e.name),
                e.description ? h('span', { class: 'sub' }, e.description) : null,
              ),
            ),
          )
        : null,
      h('details', {}, h('summary', {}, '自己挑敵人'), checkList(enemiesAll.map((u) => [u.id, `${u.name}（血量 ${u.maxHp}）`]), st.enemies, rerender)),
    ),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, '3. 出場的調查員'),
      checkList(
        [
          ...alliesAll.map((u) => [u.id, `${u.name}（血量 ${u.maxHp}）`] as [string, string]),
          ...st.cocPcs.map((p) => {
            const c = convertPc(p, settings);
            return [p.id, `${p.name}（COC 匯入，血量 ${c.unit.maxHp}，速度 ${c.unit.speed[0]}～${c.unit.speed[1]}）`] as [string, string];
          }),
        ],
        st.allies,
        rerender,
      ),
      h(
        'details',
        {},
        h('summary', {}, '匯入 COC 7版角卡'),
        h('p', { class: 'sub' }, '貼上角卡資料（JSON），會用設定檔的換算公式轉成戰鬥數值。可以先按「填入範例」照著改。'),
        h('textarea', { rows: 10, value: st.cocText, oninput: (e: Event) => (st.cocText = (e.target as HTMLTextAreaElement).value) }),
        h('div', { class: 'row' }, h('button', { onclick: () => { st.cocText = JSON.stringify(EXAMPLE_PC, null, 2); rerender(); } }, '填入範例'), h('button', { onclick: addCoc }, '加入')),
        st.cocError ? h('div', { class: 'error' }, st.cocError) : null,
      ),
    ),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, '4. 開戰'),
      h(
        'label',
        {},
        '種子（同一個種子＋同樣的操作，結果一定一樣）：',
        h('input', { type: 'number', value: st.seed, onchange: (e: Event) => (st.seed = Number((e.target as HTMLInputElement).value) || 0) }),
      ),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: begin }, '開戰'), h('label', { class: 'file' }, '讀取戰鬥紀錄檔', h('input', { type: 'file', accept: '.json,application/json', onchange: (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void loadBattle(f); } }))),
      st.error ? h('div', { class: 'error' }, st.error) : null,
    ),
    ].filter((x): x is HTMLElement => !!x),
  );
}

function checkList(items: [string, string][], set: Set<string>, rerender: () => void): HTMLElement {
  return h(
    'div',
    { class: 'choices' },
    items.map(([id, label]) =>
      h(
        'label',
        { class: `choice ${set.has(id) ? 'on' : ''}` },
        h('input', {
          type: 'checkbox',
          checked: set.has(id),
          onchange: (e: Event) => {
            if ((e.target as HTMLInputElement).checked) set.add(id);
            else set.delete(id);
            rerender();
          },
        }),
        label,
      ),
    ),
  );
}
