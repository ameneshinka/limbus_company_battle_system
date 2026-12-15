// KP 戰鬥畫面（issue #17）
import {
  canTarget,
  def,
  matchClashes,
  patternSkills,
  revealed,
  suggestedCocHpLoss,
  thresholdHp,
  usesPattern,
  baseSkills,
  type Action,
  type BattleState,
  type Plan,
  type Slot,
  type UnitState,
} from '../engine';
import { autoAllies, autoTurn, declareEnemies } from './actions';
import { download, h } from './dom';
import { describeAction, describeEvent, skillName, slotName, statusName, unitName } from './format';
import type { Session } from './session';

interface ViewState {
  error: string;
  editing: string | null;
  showAllLog: boolean;
  openRolls: Set<number>;
}

const vs: ViewState = { error: '', editing: null, showAllLog: false, openRolls: new Set() };

export function renderBattle(root: HTMLElement, ses: Session, leave: () => void): void {
  const rerender = () => renderBattle(root, ses, leave);
  const s = ses.state;
  const t = s.turnState;

  const act = (a: Action) => {
    vs.error = ses.do(a) ?? '';
    rerender();
  };
  const run = (f: (ses: Session) => string | null) => {
    vs.error = f(ses) ?? '';
    rerender();
  };

  const phaseLabel = s.result !== 'ongoing' ? '戰鬥結束' : s.turn === 0 ? '還沒開始' : t.phase === 'planning' ? '排技能中' : t.phase === 'resolved' ? '已結算' : '回合之間';

  // ---------- 主要按鈕 ----------
  const main: HTMLElement[] = [];
  if (s.result === 'ongoing') {
    if (t.phase === 'between' || s.turn === 0) main.push(h('button', { class: 'primary', onclick: () => act({ type: 'turnStart' }) }, `開始第 ${s.turn + 1} 回合`));
    if (t.phase === 'planning') {
      main.push(
        h('button', { onclick: () => run(declareEnemies) }, '敵人照輪替宣告'),
        h('button', { onclick: () => run(autoAllies) }, 'PC 自動排（試打用）'),
        h('button', { class: 'primary', onclick: () => act({ type: 'resolveTurn' }) }, '結算'),
      );
    }
    if (t.phase === 'resolved') main.push(h('button', { class: 'primary', onclick: () => act({ type: 'turnEnd' }) }, '結束回合'));
    main.push(h('button', { onclick: () => run(autoTurn) }, '自動打一回合'));
  }

  const tools = h(
    'div',
    { class: 'row' },
    h('button', { disabled: !ses.canUndo(), onclick: () => { ses.undo(); vs.error = ''; rerender(); } }, '回上一步'),
    h('button', { onclick: () => download(`戰鬥紀錄-第${s.turn}回合.json`, JSON.stringify(ses.battle)) }, '匯出紀錄'),
    h('button', { onclick: () => { if (confirm('回到開戰設定？這場戰鬥會保留在「上次的戰鬥」裡。')) leave(); } }, '回開戰設定'),
  );

  root.replaceChildren(
    h('header', { class: 'top' }, h('h1', {}, `第 ${s.turn} 回合`), h('span', { class: 'badge' }, phaseLabel)),
    h('div', { class: 'row actions' }, main),
    tools,
    vs.error ? h('div', { class: 'error' }, vs.error) : document.createTextNode(''),
    s.result !== 'ongoing' ? postBattle(ses) : document.createTextNode(''),
    h('div', { class: 'sides' }, sideBlock(s, 'ally', '調查員'), sideBlock(s, 'enemy', '敵方')),
    t.phase === 'planning' && s.result === 'ongoing' ? planning(s, act) : document.createTextNode(''),
    logBlock(ses, rerender),
  );

  // ---------- 單位 ----------
  function sideBlock(s: BattleState, side: 'ally' | 'enemy', title: string) {
    const ids = s.order.filter((id) => def(s, id).side === side);
    return h('section', { class: 'side' }, h('h2', {}, title), ids.map((id) => unitCard(s, id)));
  }

  function unitCard(s: BattleState, id: string) {
    const d = def(s, id);
    const u = s.units[id]!;
    const pct = Math.max(0, Math.min(100, (u.hp / d.maxHp) * 100));
    const marks = d.staggerThresholds.length ? d.staggerThresholds.map((p) => ({ p, used: !u.thresholds.includes(p) })) : [];
    const flags = [
      u.dead ? '倒下' : null,
      u.staggerLevel > 0 ? `失衡${'+'.repeat(u.staggerLevel - 1)}` : null,
      u.panicked ? '恐慌' : null,
      u.lowMorale ? '低落' : null,
      u.panicPending ? '下回合恐慌' : null,
    ].filter(Boolean);
    const statuses = Object.entries(u.statuses).map(([sid, st]) => {
      const sd = s.statusDefs[sid];
      return h('span', { class: 'chip', title: sd?.description ?? '' }, `${statusName(s, sid)} ${st.potency}${sd?.potencyOnly ? '' : `／${st.count}`}`);
    });
    const extras = [
      ...Object.entries(u.resources).map(([k, v]) => `${k} ${v}`),
      ...Object.entries(u.counters).filter(([, v]) => v !== 0).map(([k, v]) => `計數 ${k} ${v}`),
      ...(s.activeSets[id]?.filter((x) => x !== '@base').map((x) => `技能組 ${s.skillSets[x]?.name ?? x}`) ?? []),
      ...(s.patterns[id] ? [patternLabel(s, id)] : []),
    ];
    return h(
      'div',
      { class: `unit ${u.dead ? 'dead' : ''} ${u.staggerLevel > 0 ? 'staggered' : ''}` },
      h('div', { class: 'unit-head' }, h('strong', {}, d.name), flags.length ? h('span', { class: 'flags' }, flags.join('・')) : null, h('button', { class: 'small', onclick: () => { vs.editing = vs.editing === id ? null : id; rerender(); } }, vs.editing === id ? '收起' : 'KP 修改')),
      h(
        'div',
        { class: 'bar' },
        h('div', { class: 'fill', style: `width:${pct}%` }),
        marks.map((m) => h('div', { class: `mark ${m.used ? 'used' : ''}`, style: `left:${m.p}%`, title: `失衡閾值 ${m.p}%（${thresholdHp(d.maxHp, m.p)} 血）` })),
        h('span', { class: 'bar-text' }, `${u.hp} / ${d.maxHp}${u.shield ? `　護盾 ${u.shield}` : ''}`),
      ),
      h('div', { class: 'stats' }, d.sanity.enabled ? `理智 ${u.sp}` : '無理智', `　速度 ${d.speed[0]}～${d.speed[1]}`),
      statuses.length ? h('div', { class: 'chips' }, statuses) : null,
      extras.length ? h('div', { class: 'sub small-text' }, extras.join('・')) : null,
      vs.editing === id ? editPanel(s, id, u) : null,
    );
  }

  function editPanel(s: BattleState, id: string, u: UnitState) {
    const num = (label: string, field: 'hp' | 'sp' | 'shield', value: number) =>
      h('label', {}, label, h('input', { type: 'number', class: 'short', value, onchange: (e: Event) => act({ type: 'kpSet', unit: id, field, value: Number((e.target as HTMLInputElement).value) }) }));
    let sid = Object.keys(s.statusDefs)[0] ?? '';
    let pot = 1;
    let cnt = 1;
    return h(
      'div',
      { class: 'edit' },
      h('div', { class: 'row' }, num('血量', 'hp', u.hp), s.defs[id]!.sanity.enabled ? num('理智', 'sp', u.sp) : null, num('護盾', 'shield', u.shield)),
      h(
        'div',
        { class: 'row' },
        h('select', { onchange: (e: Event) => (sid = (e.target as HTMLSelectElement).value) }, Object.values(s.statusDefs).map((d) => h('option', { value: d.id }, d.name))),
        h('label', {}, '強度', h('input', { type: 'number', value: 1, class: 'short', onchange: (e: Event) => (pot = Number((e.target as HTMLInputElement).value)) })),
        h('label', {}, '次數', h('input', { type: 'number', value: 1, class: 'short', onchange: (e: Event) => (cnt = Number((e.target as HTMLInputElement).value)) })),
        h('button', { onclick: () => act({ type: 'addStatus', unit: id, status: sid, potency: pot, count: cnt }) }, '加上狀態'),
      ),
      h('div', { class: 'row' }, h('button', { class: 'danger', onclick: () => act({ type: 'kpSet', unit: id, field: 'dead', value: !u.dead }) }, u.dead ? '復活' : '直接判定倒下')),
    );
  }
}

function patternLabel(s: BattleState, id: string): string {
  const p = s.patterns[id]!;
  const rows = def(s, id).patterns?.[p.name] ?? [];
  return `輪替清單「${p.name}」第 ${rows.length ? (p.index % rows.length) + 1 : 1}／${rows.length} 列`;
}

// ---------- 排技能 ----------

function planning(s: BattleState, act: (a: Action) => void) {
  const t = s.turnState;
  const slots = [...t.slots].sort((a, b) => b.speed - a.speed);
  let preview: HTMLElement;
  try {
    const ex = matchClashes(s);
    preview = h(
      'ol',
      { class: 'preview' },
      ex.map((e) =>
        e.kind === 'clash'
          ? h('li', {}, `⚔ ${slotName(s, e.a)} 對 ${slotName(s, e.b)}（速度 ${e.speed}）`)
          : h('li', {}, `🗡 ${slotName(s, e.slot)} 單方面攻擊（速度 ${e.speed}）`),
      ),
    );
  } catch {
    preview = h('p', {}, '');
  }
  return h(
    'section',
    { class: 'card' },
    h('h2', {}, '行動格（速度由快到慢）'),
    h('div', { class: 'slots' }, slots.map((sl) => slotRow(s, sl, act))),
    h('h3', {}, '結算順序預覽'),
    preview,
  );
}

function slotRow(s: BattleState, sl: Slot, act: (a: Action) => void) {
  const d = def(s, sl.unit);
  const u = s.units[sl.unit]!;
  const plan = sl.plan;
  const cantAct = u.dead || u.actionsCancelled;
  // 可選的技能
  let options: { id: string; label: string }[] = [];
  if (sl.fixedSkill) options = [{ id: sl.fixedSkill, label: `${skillName(s, sl.fixedSkill)}（專用格）` }];
  else if (usesPattern(s, sl.unit) || !s.decks[sl.unit]) {
    const idx = s.turnState.slots.filter((x) => x.unit === sl.unit).findIndex((x) => x.id === sl.id);
    const suggested = usesPattern(s, sl.unit) ? patternSkills(s, sl.unit)[idx] : undefined;
    const all = new Set([...(suggested ? [suggested] : []), ...baseSkills(s, sl.unit)]);
    options = [...all].filter((id) => s.skills[id]).map((id) => ({ id, label: `${skillName(s, id)}${id === suggested ? ' ★輪替' : ''}` }));
  } else {
    const cards = [...revealed(s, sl.unit)];
    if (sl.card && !cards.includes(sl.card)) cards.unshift(sl.card);
    options = [...new Set(cards)].map((id) => ({ id, label: `${skillName(s, id)}（亮出的牌）` }));
  }
  const curSkill = plan?.kind === 'skill' ? plan.skill : plan?.kind === 'defense' ? `def:${plan.defense}` : plan?.kind === 'pass' ? 'pass' : '';
  const curTarget = plan?.kind === 'skill' ? plan.target : '';
  const foes = s.turnState.slots.filter((x) => def(s, x.unit).side !== d.side && !s.units[x.unit]!.dead && canTarget(s, sl.unit, x.unit));

  let chosen = curSkill;
  let target = curTarget || foes.find((f) => f.plan?.kind === 'skill' && f.plan.target === sl.id)?.id || foes[0]?.id || '';
  const commit = () => {
    if (!chosen) return;
    let p: Plan;
    if (chosen === 'pass') p = { kind: 'pass' };
    else if (chosen.startsWith('def:')) p = { kind: 'defense', defense: chosen.slice(4) };
    else {
      if (!target) return;
      p = { kind: 'skill', skill: chosen, target };
    }
    act({ type: 'plan', slot: sl.id, plan: p });
  };
  const sk = plan?.kind === 'skill' ? s.skills[plan.skill] : undefined;
  return h(
    'div',
    { class: `slot ${d.side} ${plan ? 'planned' : ''} ${cantAct ? 'off' : ''}` },
    h('div', { class: 'slot-head' }, h('strong', {}, slotName(s, sl.id)), h('label', { class: 'speed' }, '速度', h('input', { type: 'number', class: 'short', value: sl.speed, onchange: (e: Event) => act({ type: 'setSpeed', slot: sl.id, speed: Number((e.target as HTMLInputElement).value) }) }))),
    cantAct
      ? h('div', { class: 'sub' }, u.dead ? '倒下了' : '這回合不能行動')
      : h(
          'div',
          { class: 'row' },
          h(
            'select',
            { onchange: (e: Event) => { chosen = (e.target as HTMLSelectElement).value; commit(); } },
            h('option', { value: '', selected: !curSkill }, '— 選技能 —'),
            options.map((o) => h('option', { value: o.id, selected: o.id === curSkill }, o.label)),
            d.defenses.map((id) => h('option', { value: `def:${id}`, selected: curSkill === `def:${id}` }, `防禦：${skillName(s, id)}`)),
            h('option', { value: 'pass', selected: curSkill === 'pass' }, '不行動'),
          ),
          h(
            'select',
            { onchange: (e: Event) => { target = (e.target as HTMLSelectElement).value; commit(); } },
            foes.map((f) => h('option', { value: f.id, selected: f.id === target }, `→ ${slotName(s, f.id)}（速度 ${f.speed}）`)),
          ),
        ),
    sk ? h('div', { class: 'sub small-text' }, `威力 ${sk.basePower}＋${sk.coins.map((c) => c.power).join('／')}${sk.attackWeight && sk.attackWeight > 1 ? `　打 ${sk.attackWeight} 人` : ''}${sk.description ? `　${sk.description}` : ''}`) : null,
  );
}

// ---------- 紀錄 ----------

function logBlock(ses: Session, rerender: () => void) {
  const items: HTMLElement[] = [];
  const total = ses.battle.log.length;
  const from = vs.showAllLog ? 0 : Math.max(0, total - 40);
  for (let i = total - 1; i >= from; i--) {
    const before = ses.states[i]!;
    const after = ses.states[i + 1]!;
    const stepv = ses.steps[i]!;
    const entry = ses.battle.log[i]!;
    const lines = stepv.events.map((e) => describeEvent(after, e)).filter((x): x is string => !!x);
    const rolls = stepv.rolls;
    items.push(
      h(
        'div',
        { class: `log-item ${entry.action.type === 'resolveTurn' ? 'resolve' : ''}` },
        h('div', { class: 'log-action' }, `${i + 1}. ${describeAction(before, entry.action)}`),
        lines.length ? h('pre', { class: 'log-lines' }, lines.join('\n')) : null,
        rolls.length
          ? h(
              'details',
              { open: vs.openRolls.has(i), ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open) vs.openRolls.add(i); else vs.openRolls.delete(i); } },
              h('summary', {}, `擲骰 ${rolls.length} 次（點一下可以改結果）`),
              h(
                'div',
                { class: 'rolls' },
                rolls.map((r) => {
                  const text = r.kind === 'int' ? `${r.value}` : r.value ? (r.kind === 'coin' ? '正' : '成功') : r.kind === 'coin' ? '反' : '失敗';
                  return h(
                    'button',
                    {
                      class: `roll ${r.overridden ? 'overridden' : ''} ${r.kind === 'coin' ? (r.value ? 'heads' : 'tails') : ''}`,
                      title: r.label,
                      onclick: () => {
                        let v: number;
                        if (r.kind === 'int') {
                          const ans = prompt(`${r.label}\n改成多少？（${r.min ?? ''}～${r.max ?? ''}）`, String(r.value));
                          if (ans === null) return;
                          v = Number(ans);
                        } else v = r.value ? 0 : 1;
                        vs.error = ses.override(i, r.index, v) ?? '';
                        rerender();
                      },
                    },
                    `${r.label}：${text}`,
                  );
                }),
              ),
            )
          : null,
      ),
    );
  }
  return h(
    'section',
    { class: 'card log' },
    h('h2', {}, '戰鬥紀錄（新的在上面）'),
    total > 40 ? h('button', { class: 'small', onclick: () => { vs.showAllLog = !vs.showAllLog; rerender(); } }, vs.showAllLog ? '只看最近 40 步' : `顯示全部 ${total} 步`) : null,
    h('div', { class: 'log-list' }, items),
  );
}

// ---------- 戰後 ----------

function postBattle(ses: Session) {
  const s = ses.state;
  const init = ses.battle.initial;
  const pcs = s.order.filter((id) => def(s, id).side === 'ally');
  return h(
    'section',
    { class: 'card result' },
    h('h2', {}, s.result === 'allyWin' ? '調查員勝利' : '敵方勝利'),
    h(
      'table',
      {},
      h('tr', {}, h('th', {}, '調查員'), h('th', {}, '戰鬥損失血量'), h('th', {}, '建議扣 COC 耐久'), h('th', {}, '理智')),
      pcs.map((id) => {
        const lost = Math.max(0, (init.units[id]?.hp ?? 0) - s.units[id]!.hp);
        return h('tr', {}, h('td', {}, unitName(s, id)), h('td', {}, lost), h('td', {}, suggestedCocHpLoss(lost, s.settings)), h('td', {}, s.units[id]!.sp));
      }),
    ),
    h('p', { class: 'sub' }, `建議扣耐久＝⌊損失血量 ÷ ${s.settings.postBattle.hpDivisor}⌋（設定檔可改）。要不要扣、怎麼扣由 KP 決定。`),
  );
}
