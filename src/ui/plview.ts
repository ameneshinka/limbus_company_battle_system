// PL 畫面（issue #19）：看戰況、排自己的行動格、送出宣告，等 KP 結算。手機也能用。
import type { Plan } from '../engine';
import type { PlRoom } from '../net/room';
import { PHASE_LABEL, type PublicView, type ViewSlot, type ViewUnit } from '../net/view';
import { h } from './dom';
import { safeRedraw } from './online';

interface Draft {
  turn: number;
  /** 行動格 id → 選單裡的值：技能 id、def:防禦 id、pass */
  choice: Record<string, string>;
  target: Record<string, string>;
}

let draft: Draft = { turn: -1, choice: {}, target: {} };
let sending = false;
let note = '';

export function renderPl(root: HTMLElement, pr: PlRoom): void {
  const rerender = () => renderPl(root, pr);
  pr.onUpdate = () => safeRedraw(rerender);
  const v = pr.view;
  const me = v?.units.find((u) => u.id === pr.seat);
  const name = me?.name ?? pr.seat;

  root.replaceChildren(
    h(
      'header',
      { class: 'top pl-top' },
      h('h1', {}, name),
      v ? h('span', { class: 'badge' }, `第 ${v.turn} 回合・${PHASE_LABEL[v.phase]}`) : null,
      h('span', { class: `badge ${pr.connected ? 'ok' : 'warn'}` }, pr.connected ? '已連線' : '斷線中'),
    ),
    pr.lastError ? h('div', { class: 'error' }, `連線有問題：${pr.lastError}`) : document.createTextNode(''),
    !v ? h('p', {}, '等 KP 那邊的戰鬥畫面…') : body(v, pr, rerender),
  );
}

function body(v: PublicView, pr: PlRoom, rerender: () => void): HTMLElement {
  const wrap = h('div', { class: 'pl' });
  if (v.phase === 'over') wrap.append(h('section', { class: 'card result' }, h('h2', {}, v.result === 'allyWin' ? '調查員勝利' : '敵方勝利')));
  if (v.phase === 'planning') wrap.append(myTurn(v, pr, rerender));
  else if (v.phase !== 'over') wrap.append(h('p', { class: 'card' }, v.phase === 'resolved' ? '這回合結算完了，看下面的紀錄；等 KP 開始下一回合。' : '等 KP 開始回合。'));
  wrap.append(
    h('div', { class: 'sides' }, side(v, 'ally', '調查員', pr.seat), side(v, 'enemy', '敵方', pr.seat)),
    v.phase === 'planning' ? others(v, pr.seat) : document.createTextNode(''),
    logView(v),
  );
  return wrap;
}

function myTurn(v: PublicView, pr: PlRoom, rerender: () => void): HTMLElement {
  if (draft.turn !== v.turn) {
    draft = { turn: v.turn, choice: {}, target: {} };
    note = '';
  }
  const mine = v.slots.filter((s) => s.unit === pr.seat);
  if (!mine.length) return h('section', { class: 'card' }, h('h2', {}, '你的行動'), h('p', {}, '你這回合沒有行動格（可能倒下或不能行動）。'));

  const rows = mine.map((sl) => {
    const o = v.options[sl.id];
    if (!o) return h('div', { class: 'slot ally off' }, sl.label);
    if (o.off) return h('div', { class: 'slot ally off' }, h('strong', {}, `${sl.label}（速度 ${sl.speed}）`), h('div', { class: 'sub' }, o.off));
    const { choice, target } = current(v, sl);
    const isSkill = !!choice && choice !== 'pass' && !choice.startsWith('def:');
    const detail = o.skills.find((x) => x.id === choice)?.detail ?? '';
    return h(
      'div',
      { class: `slot ally ${choice ? 'planned' : ''}` },
      h('div', { class: 'slot-head' }, h('strong', {}, sl.label), h('span', { class: 'sub' }, `速度 ${sl.speed}`)),
      h(
        'div',
        { class: 'pl-pick' },
        h(
          'select',
          {
            'aria-label': `${sl.label} 的技能`,
            onchange: (e: Event) => {
              draft.choice[sl.id] = (e.target as HTMLSelectElement).value;
              rerender();
            },
          },
          h('option', { value: '', selected: !choice }, '— 選技能 —'),
          o.skills.map((x) => h('option', { value: x.id, selected: x.id === choice }, x.label)),
          o.defenses.map((x) => h('option', { value: `def:${x.id}`, selected: choice === `def:${x.id}` }, `防禦：${x.label}`)),
          h('option', { value: 'pass', selected: choice === 'pass' }, '不行動'),
        ),
        isSkill
          ? h(
              'select',
              {
                'aria-label': `${sl.label} 的目標`,
                onchange: (e: Event) => {
                  draft.target[sl.id] = (e.target as HTMLSelectElement).value;
                  rerender();
                },
              },
              o.targets.map((t) => h('option', { value: t.id, selected: t.id === target }, `→ ${t.label}`)),
            )
          : null,
      ),
      detail ? h('div', { class: 'sub small-text' }, detail) : null,
      h('div', { class: 'small-text' }, `KP 那邊目前：${sl.planText}`),
    );
  });

  const plans: Record<string, Plan> = {};
  let missing = 0;
  for (const sl of mine) {
    const o = v.options[sl.id];
    if (!o || o.off) continue;
    const { choice: c, target: t } = current(v, sl);
    if (!c) missing++;
    else if (c === 'pass') plans[sl.id] = { kind: 'pass' };
    else if (c.startsWith('def:')) plans[sl.id] = { kind: 'defense', defense: c.slice(4) };
    else if (t) plans[sl.id] = { kind: 'skill', skill: c, target: t };
    else missing++;
  }

  const st = pr.myStatus();
  const status = sending
    ? '送出中…'
    : note
      ? note
      : !pr.myDecl || pr.myDecl.turn !== v.turn
        ? '還沒送出'
        : !st
          ? '已送出，等 KP 那邊收到…'
          : st.ok
            ? `${st.message}，等 KP 結算`
            : `KP 那邊沒辦法套用：${st.message}`;

  return h(
    'section',
    { class: 'card my-turn' },
    h('h2', {}, '你的行動'),
    h('div', { class: 'slots' }, rows),
    h(
      'div',
      { class: 'row' },
      h(
        'button',
        {
          class: 'primary big',
          disabled: sending || missing > 0,
          onclick: async () => {
            sending = true;
            note = '';
            rerender();
            note = (await pr.submit(plans)) ?? '';
            sending = false;
            rerender();
          },
        },
        missing > 0 ? `還有 ${missing} 格沒選` : '送出給 KP',
      ),
      h('span', { class: `small-text ${st && !st.ok ? 'bad' : ''}` }, status),
    ),
    h('p', { class: 'sub small-text' }, '送出後還可以改，再按一次送出就好；KP 按結算前都算數。'),
  );
}

/** 這格目前選的技能和目標：自己改過的優先，其次是 KP 那邊已排的，目標預設打「瞄準我的敵人」 */
function current(v: PublicView, sl: ViewSlot): { choice: string; target: string } {
  const o = v.options[sl.id];
  const fromPlan = sl.plan ? (sl.plan.kind === 'skill' ? sl.plan.skill : sl.plan.kind === 'defense' ? `def:${sl.plan.defense}` : 'pass') : '';
  const planTarget = sl.plan?.kind === 'skill' ? sl.plan.target : '';
  const aimedAtMe = v.slots.find((x) => x.side === 'enemy' && x.plan?.kind === 'skill' && x.plan.target === sl.id)?.id;
  let target = draft.target[sl.id] ?? (planTarget || aimedAtMe || o?.targets[0]?.id || '');
  if (o && !o.targets.some((x) => x.id === target)) target = o.targets[0]?.id ?? '';
  return { choice: draft.choice[sl.id] ?? fromPlan, target };
}

function others(v: PublicView, seat: string): HTMLElement {
  const list = v.slots.filter((s) => s.unit !== seat);
  return h(
    'section',
    { class: 'card' },
    h('h2', {}, '大家的行動'),
    h('ul', { class: 'plain' }, list.map((s) => h('li', { class: s.side }, `${s.label}（速度 ${s.speed}）：${s.planText}`))),
    v.preview.length ? h('div', {}, h('h3', {}, '結算順序預覽'), h('ol', { class: 'preview' }, v.preview.map((x) => h('li', {}, x)))) : null,
  );
}

function side(v: PublicView, which: 'ally' | 'enemy', title: string, seat: string): HTMLElement {
  return h('section', { class: 'side' }, h('h2', {}, title), v.units.filter((u) => u.side === which).map((u) => unitCard(u, u.id === seat)));
}

function unitCard(u: ViewUnit, mine: boolean): HTMLElement {
  const pct = Math.max(0, Math.min(100, (u.hp / u.maxHp) * 100));
  return h(
    'div',
    { class: `unit ${u.flags.includes('倒下') ? 'dead' : ''} ${u.flags.some((f) => f.startsWith('失衡')) ? 'staggered' : ''} ${mine ? 'mine' : ''}` },
    h('div', { class: 'unit-head' }, h('strong', {}, u.name), u.flags.length ? h('span', { class: 'flags' }, u.flags.join('・')) : null),
    h(
      'div',
      { class: 'bar' },
      h('div', { class: 'fill', style: `width:${pct}%` }),
      u.marks.map((m) => h('div', { class: `mark ${m.used ? 'used' : ''}`, style: `left:${m.pct}%`, title: `失衡閾值 ${m.pct}%（${m.hp} 血）` })),
      h('span', { class: 'bar-text' }, `${u.hp} / ${u.maxHp}${u.shield ? `　護盾 ${u.shield}` : ''}`),
    ),
    h('div', { class: 'stats' }, u.sanity === null ? '無理智' : `理智 ${u.sanity}`, `　速度 ${u.speed[0]}～${u.speed[1]}`),
    u.statuses.length ? h('div', { class: 'chips' }, u.statuses.map((s) => h('span', { class: 'chip', title: s.description }, `${s.name} ${s.text}`))) : null,
    u.extras.length ? h('div', { class: 'sub small-text' }, u.extras.join('・')) : null,
  );
}

function logView(v: PublicView): HTMLElement {
  return h(
    'section',
    { class: 'card log' },
    h('h2', {}, '戰鬥紀錄（新的在上面）'),
    v.log.length ? h('div', { class: 'log-list' }, v.log.map((x) => h('div', { class: 'log-item' }, h('div', { class: 'log-action' }, x.title), x.lines.length ? h('pre', { class: 'log-lines' }, x.lines.join('\n')) : null))) : h('p', { class: 'sub' }, '還沒有紀錄'),
  );
}
