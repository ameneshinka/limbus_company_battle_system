// 編輯器的「試打」和「角卡預覽」分頁（issue #22）
import { DEFAULT_SETTINGS, convertPc, mergeSettings, type AttackSkill, type ContentPack, type DefenseKind, type PcEntry } from '../../engine';
import { parseForced, trialMany, trialOnce, trialPack, type TrialOutcome, type TrialStats } from '../../content/trial';
import { describeEvent } from '../format';
import { h } from '../dom';
import { EXAMPLE_PC } from '../setup';

// ---------- 試打 ----------

interface TrialUi {
  a: { unit: string; skill: string };
  b: { unit: string; skill: string };
  seed: number;
  forced: string;
  n: number;
  once: TrialOutcome | null;
  many: TrialStats | null;
  error: string;
}

const tv: TrialUi = { a: { unit: '', skill: '' }, b: { unit: '', skill: '' }, seed: 1, forced: '', n: 100, once: null, many: null, error: '' };

function coinText(s: AttackSkill): string {
  const coins = s.coins.map((c) => `${c.power >= 0 ? '+' : ''}${c.power}${c.unbreakable ? '（不可碎）' : ''}`).join(' ');
  return `基礎 ${s.basePower}，硬幣 ${coins}`;
}

export function trialTab(pack: ContentPack, rerender: () => void): HTMLElement {
  let full: ContentPack;
  try {
    full = trialPack(pack);
  } catch (e) {
    return h('section', { class: 'card' }, h('div', { class: 'error' }, `角卡換算失敗：${(e as Error).message}`));
  }
  const units = full.units;
  if (units.length < 2) return h('section', { class: 'card' }, h('p', {}, '至少要有兩個單位才能試打。先到「單位」分頁新增。'));

  // 選的單位不見了（被刪或改名）就換成預設
  if (!units.some((u) => u.id === tv.a.unit)) tv.a.unit = (units.find((u) => u.side === 'ally') ?? units[0]!).id;
  if (!units.some((u) => u.id === tv.b.unit) || tv.b.unit === tv.a.unit) tv.b.unit = (units.find((u) => u.side === 'enemy' && u.id !== tv.a.unit) ?? units.find((u) => u.id !== tv.a.unit)!).id;
  const skillOf = (id: string) => full.skills.find((s) => s.id === id);
  const fixSkill = (side: { unit: string; skill: string }, allowNone: boolean) => {
    const u = units.find((x) => x.id === side.unit)!;
    if (allowNone && side.skill === '') return;
    if (!skillOf(side.skill)) side.skill = u.skills.find((s) => skillOf(s)) ?? (allowNone ? '' : full.skills[0]?.id ?? '');
  };
  fixSkill(tv.a, false);
  fixSkill(tv.b, true);

  const clear = () => {
    tv.once = null;
    tv.many = null;
    tv.error = '';
  };
  const unitSelect = (side: { unit: string; skill: string }) =>
    h(
      'select',
      { onchange: (e: Event) => { side.unit = (e.target as HTMLSelectElement).value; side.skill = 'x'; clear(); rerender(); } },
      units.map((u) => h('option', { value: u.id, selected: u.id === side.unit }, `${u.name}（${u.side === 'ally' ? '我方' : '敵方'}，血量 ${u.maxHp}）`)),
    );
  const skillSelect = (side: { unit: string; skill: string }, allowNone: boolean) => {
    const u = units.find((x) => x.id === side.unit)!;
    const own = u.skills.map(skillOf).filter((s): s is AttackSkill => !!s);
    const others = full.skills.filter((s) => !u.skills.includes(s.id));
    const opt = (s: AttackSkill) => h('option', { value: s.id, selected: s.id === side.skill }, `${s.name}（${coinText(s)}）`);
    return h(
      'select',
      { onchange: (e: Event) => { side.skill = (e.target as HTMLSelectElement).value; clear(); rerender(); } },
      allowNone ? h('option', { value: '', selected: side.skill === '' }, '不拚點（只挨打，會用防禦技能）') : null,
      h('optgroup', { label: '自己的技能' }, own.map(opt)),
      others.length ? h('optgroup', { label: '其他技能（轉階段、強化後的技能等）' }, others.map(opt)) : null,
    );
  };

  const setup = () => ({ a: { ...tv.a }, b: tv.b.skill ? { ...tv.b } : { unit: tv.b.unit }, seed: tv.seed });
  const runOnce = () => {
    clear();
    try {
      tv.once = trialOnce(full, setup(), parseForced(tv.forced));
    } catch (e) {
      tv.error = (e as Error).message;
    }
    rerender();
  };
  const runMany = () => {
    clear();
    try {
      tv.many = trialMany(full, setup(), Math.min(Math.max(1, Math.floor(tv.n) || 1), 2000));
    } catch (e) {
      tv.error = (e as Error).message;
    }
    rerender();
  };

  const nameOf = (id: string) => units.find((u) => u.id === id)?.name ?? id;
  const controls = h(
    'section',
    { class: 'card form' },
    h('h2', {}, '試打'),
    h('p', { class: 'sub' }, '挑兩個單位和技能，在新的一場戰鬥第 1 回合打一次。用的是開戰時同一套計算，所以數字和實戰一樣。'),
    h('div', { class: 'field' }, h('label', { class: 'field-label' }, '出手的一方'), unitSelect(tv.a), skillSelect(tv.a, false)),
    h('div', { class: 'field' }, h('label', { class: 'field-label' }, '對手'), unitSelect(tv.b), skillSelect(tv.b, true)),
    h(
      'div',
      { class: 'field' },
      h('label', { class: 'field-label' }, '指定擲骰', h('span', { class: 'hint' }, '不填就照種子擲。照順序寫，1＝正面、0＝反面、- ＝不指定，例如「1 1 1 0 0」')),
      h('input', { type: 'text', value: tv.forced, oninput: (e: Event) => (tv.forced = (e.target as HTMLInputElement).value) }),
    ),
    h(
      'div',
      { class: 'row' },
      h('label', {}, '種子 ', h('input', { type: 'number', class: 'short', value: String(tv.seed), onchange: (e: Event) => { tv.seed = Number((e.target as HTMLInputElement).value) || 0; } })),
      h('button', { class: 'primary', onclick: runOnce }, '打一次，看過程'),
      h('label', {}, '連打 ', h('input', { type: 'number', class: 'short', min: '1', max: '2000', value: String(tv.n), onchange: (e: Event) => { tv.n = Number((e.target as HTMLInputElement).value) || 100; } }), ' 次'),
      h('button', { onclick: runMany }, '連打，看勝率'),
    ),
    tv.error ? h('div', { class: 'error' }, tv.error) : null,
  );

  const out: HTMLElement[] = [controls];
  if (tv.once) {
    const o = tv.once;
    const ids = [tv.a.unit, tv.b.unit];
    out.push(
      h(
        'section',
        { class: 'card' },
        h('h3', {}, o.winner ? `${nameOf(o.winner)} 拚點勝（拚了 ${o.clashCount} 次）` : '單方面攻擊'),
        h(
          'table',
          { class: 'grid' },
          h('tr', {}, h('th', {}, ''), h('th', {}, '失去血量'), h('th', {}, '護盾吸收'), h('th', {}, '打完血量'), h('th', {}, '理智')),
          ids.map((id) =>
            h('tr', {}, h('td', {}, nameOf(id)), h('td', {}, String(o.hpLost[id])), h('td', {}, String(o.shieldLost[id])), h('td', {}, `${o.state.units[id]!.hp}${o.dead.includes(id) ? '（倒下）' : ''}`), h('td', {}, String(o.state.units[id]!.sp))),
          ),
        ),
        h('h4', {}, '過程'),
        h('ul', { class: 'plain log' }, o.events.map((e) => describeEvent(o.state, e)).filter((x): x is string => !!x).map((x) => h('li', {}, x))),
        h(
          'details',
          {},
          h('summary', {}, `擲骰明細（${o.rolls.length} 次）`),
          h(
            'ol',
            { start: '0' },
            o.rolls.map((r) => h('li', {}, `${r.label}：${r.kind === 'coin' ? (r.value ? '正面' : '反面') : r.value}${r.chance !== undefined && r.kind === 'coin' ? `（正面率 ${Math.round(r.chance * 100)}%）` : ''}${r.overridden ? '，指定的' : ''}`)),
          ),
          h('p', { class: 'sub' }, '想重現這次結果，把上面每一行的正反依序抄進「指定擲骰」就好（編號從 0 開始）。'),
        ),
      ),
    );
  }
  if (tv.many) {
    const m = tv.many;
    const ids = [tv.a.unit, tv.b.unit];
    const clash = !!tv.b.skill;
    out.push(
      h(
        'section',
        { class: 'card' },
        h('h3', {}, `連打 ${m.n} 次的結果`),
        clash ? h('p', {}, `平均拚了 ${m.avgClash} 次。`) : null,
        h(
          'table',
          { class: 'grid' },
          h('tr', {}, h('th', {}, ''), clash ? h('th', {}, '拚點勝率') : null, h('th', {}, '平均失去血量'), h('th', {}, '最少～最多'), h('th', {}, '被打倒')),
          ids.map((id) =>
            h(
              'tr',
              {},
              h('td', {}, nameOf(id)),
              clash ? h('td', {}, `${Math.round((m.wins[id]! / m.n) * 100)}%`) : null,
              h('td', {}, String(m.avgHpLost[id])),
              h('td', {}, `${m.minHpLost[id]}～${m.maxHpLost[id]}`),
              h('td', {}, `${m.kills[id]} 次`),
            ),
          ),
        ),
        h('p', { class: 'sub' }, `種子用 ${tv.seed}～${tv.seed + m.n - 1}，每次都是新的一場、雙方滿血、理智照起始值。`),
      ),
    );
  }
  return h('div', {}, out);
}

// ---------- 角卡預覽 ----------

const DEF_LABEL: Record<DefenseKind, string> = { guard: '格擋', evade: '閃避', counter: '反擊' };

const cv: { pc: PcEntry; message: string } = { pc: structuredClone(EXAMPLE_PC), message: '' };

export function cocTab(pack: ContentPack, onAdded: (msg: string) => void, rerender: () => void): HTMLElement {
  const pc = cv.pc;
  const settings = mergeSettings(DEFAULT_SETTINGS, pack.meta.settings);
  const result = h('div', { class: 'coc-result' });

  const draw = () => {
    try {
      const c = convertPc(pc, settings);
      result.replaceChildren(
        h('h3', {}, `${pc.name || '（沒有名字）'} 換算結果`),
        h('table', { class: 'grid' }, Object.entries(c.breakdown).map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v)))),
        h('p', { class: 'sub' }, `理智起始 ${c.unit.sanity.start ?? settings.sanity.start}。公式在「內容包 → 設定覆寫」的 coc 段可以改。`),
      );
    } catch (e) {
      result.replaceChildren(h('div', { class: 'error' }, `還不能換算：${(e as Error).message}`));
    }
  };
  draw();

  const numIn = (o: Record<string, unknown>, k: string, label: string, optional = false) =>
    h(
      'label',
      { class: 'coc-num' },
      label,
      h('input', {
        type: 'number',
        class: 'short',
        value: o[k] === undefined ? '' : String(o[k]),
        placeholder: optional ? '不填' : '',
        oninput: (e: Event) => {
          const raw = (e.target as HTMLInputElement).value;
          if (raw === '') delete o[k];
          else o[k] = Number(raw);
          draw();
        },
      }),
    );
  const textIn = (o: Record<string, unknown>, k: string, label: string) =>
    h('label', { class: 'coc-num' }, label, h('input', { type: 'text', value: (o[k] as string) ?? '', oninput: (e: Event) => { o[k] = (e.target as HTMLInputElement).value; draw(); } }));

  const sheet = pc.coc as unknown as Record<string, unknown>;
  const attacks = pc.attacks.map((a, i) => {
    const ao = a as unknown as Record<string, unknown>;
    const wo = a.weapon as unknown as Record<string, unknown>;
    return h(
      'fieldset',
      { class: 'coc-attack' },
      h('legend', {}, `技能 ${a.tier}`),
      textIn(ao, 'skillName', '綁定的 COC 技能'),
      numIn(ao, 'skillValue', '技能值'),
      textIn(wo, 'name', '武器'),
      textIn(wo, 'damage', '傷害骰'),
      h('label', { class: 'coc-num' }, h('input', { type: 'checkbox', checked: a.weapon.melee, onchange: (e: Event) => { a.weapon.melee = (e.target as HTMLInputElement).checked; draw(); } }), '近戰（加體格）'),
      pc.attacks.length > 1 ? h('button', { class: 'small', onclick: () => { pc.attacks.splice(i, 1); pc.attacks.forEach((x, j) => (x.tier = (j + 1) as 1 | 2 | 3)); rerender(); } }, '刪掉') : null,
    );
  });

  const add = () => {
    try {
      const c = convertPc(pc, settings);
      const taken = new Set([...pack.units.map((u) => u.id), ...pack.skills.map((s) => s.id), ...pack.defenses.map((d) => d.id)]);
      const clash = [c.unit.id, ...c.skills.map((s) => s.id), ...c.defenses.map((d) => d.id)].find((id) => taken.has(id));
      if (clash) throw new Error(`id「${clash}」已經有了，先把上面的 id 改成別的`);
      pack.units.push(c.unit);
      pack.skills.push(...c.skills);
      pack.defenses.push(...c.defenses);
      cv.message = '';
      onAdded(`已把「${pc.name}」加進單位，技能和防禦也一起加了，之後可以在各分頁再改。`);
    } catch (e) {
      cv.message = (e as Error).message;
      rerender();
    }
  };

  return h(
    'section',
    { class: 'card form' },
    h('h2', {}, '角卡預覽'),
    h('p', { class: 'sub' }, '填 COC 7版角卡的數字，下面即時顯示換成戰鬥數值的結果。滿意的話可以直接加進內容包。'),
    h('div', { class: 'row' }, textIn(pc as unknown as Record<string, unknown>, 'name', '名字'), textIn(pc as unknown as Record<string, unknown>, 'id', 'id（英數）')),
    h(
      'div',
      { class: 'row' },
      numIn(sheet, 'STR', '力量'),
      numIn(sheet, 'CON', '體質'),
      numIn(sheet, 'SIZ', '體型'),
      numIn(sheet, 'DEX', '敏捷'),
      numIn(sheet, 'POW', '意志', true),
      numIn(sheet, 'SAN', '理智', true),
      numIn(sheet, 'dodge', '閃避', true),
      numIn(sheet, 'fighting', '格鬥', true),
    ),
    h(
      'label',
      { class: 'coc-num' },
      '防禦方式',
      h('select', { onchange: (e: Event) => { pc.defense = (e.target as HTMLSelectElement).value as DefenseKind; draw(); } }, (Object.keys(DEF_LABEL) as DefenseKind[]).map((k) => h('option', { value: k, selected: pc.defense === k }, DEF_LABEL[k]))),
    ),
    attacks,
    pc.attacks.length < 3
      ? h('button', { class: 'small', onclick: () => { pc.attacks.push({ tier: (pc.attacks.length + 1) as 1 | 2 | 3, skillName: '格鬥（鬥毆）', skillValue: 50, weapon: { name: '拳頭', damage: '1D3', melee: true } }); rerender(); } }, '＋ 加一個技能')
      : null,
    result,
    h(
      'div',
      { class: 'row' },
      h('button', { class: 'primary', onclick: add }, '加進內容包'),
      h('button', { onclick: () => { cv.pc = structuredClone(EXAMPLE_PC); cv.message = ''; rerender(); } }, '換回範例'),
    ),
    cv.message ? h('div', { class: 'error' }, cv.message) : null,
  );
}
