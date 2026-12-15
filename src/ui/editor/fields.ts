// 編輯器的表單欄位：每個欄位直接改物件，改完呼叫 changed()
import type { PackError } from '../../engine';
import { h } from '../dom';

export interface Ctx {
  errors: PackError[];
  changed: () => void;
  /** 打到一半、還不是合法 JSON 的文字（key＝欄位路徑） */
  drafts: Map<string, { text: string; error: string }>;
}

type O = Record<string, unknown>;

function errs(ctx: Ctx, path: string) {
  const mine = ctx.errors.filter((e) => e.path === path || e.path.startsWith(`${path}[`) || e.path.startsWith(`${path}.`));
  return mine.length ? h('div', { class: 'field-error' }, mine.map((e) => h('div', {}, e.message))) : null;
}

function wrap(label: string, hint: string | undefined, input: HTMLElement, ctx: Ctx, path: string) {
  return h('div', { class: 'field' }, h('label', { class: 'field-label' }, label, hint ? h('span', { class: 'hint' }, hint) : null), input, errs(ctx, path));
}

function setOrDelete(o: O, k: string, v: unknown) {
  if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0 && k !== 'skills' && k !== 'defenses' && k !== 'staggerThresholds' && k !== 'coins' && k !== 'enemies')) delete o[k];
  else o[k] = v;
}

export function text(ctx: Ctx, o: O, k: string, path: string, label: string, hint?: string, opts: { required?: boolean; multiline?: boolean } = {}) {
  // 打字時先存進資料但不重畫（游標才不會跑掉），離開欄位時再重畫、檢查
  const commit = (e: Event) => {
    const v = (e.target as HTMLInputElement).value;
    if (opts.required) o[k] = v;
    else setOrDelete(o, k, v);
  };
  const on = (e: Event) => {
    commit(e);
    ctx.changed();
  };
  const input = opts.multiline
    ? h('textarea', { class: 'short-area', value: (o[k] as string) ?? '', oninput: commit, onchange: on })
    : h('input', { type: 'text', value: (o[k] as string) ?? '', oninput: commit, onchange: on });
  return wrap(label, hint, input, ctx, `${path}.${k}`);
}

export function num(ctx: Ctx, o: O, k: string, path: string, label: string, hint?: string, opts: { optional?: boolean; step?: string } = {}) {
  const v = o[k];
  return wrap(
    label,
    hint,
    h('input', {
      type: 'number',
      class: 'short',
      step: opts.step ?? '1',
      value: v === undefined || v === null ? '' : String(v),
      placeholder: opts.optional ? '不填' : '',
      oninput: (e: Event) => {
        const raw = (e.target as HTMLInputElement).value;
        if (raw === '' && opts.optional) delete o[k];
        else if (raw !== '') o[k] = Number(raw);
      },
      onchange: (e: Event) => {
        const raw = (e.target as HTMLInputElement).value;
        if (raw === '' && opts.optional) delete o[k];
        else o[k] = Number(raw);
        ctx.changed();
      },
    }),
    ctx,
    `${path}.${k}`,
  );
}

export function check(ctx: Ctx, o: O, k: string, path: string, label: string, hint?: string) {
  return h(
    'div',
    { class: 'field check' },
    h('label', {}, h('input', { type: 'checkbox', checked: !!o[k], onchange: (e: Event) => { if ((e.target as HTMLInputElement).checked) o[k] = true; else delete o[k]; ctx.changed(); } }), label, hint ? h('span', { class: 'hint' }, hint) : null),
    errs(ctx, `${path}.${k}`),
  );
}

export function select(ctx: Ctx, o: O, k: string, path: string, label: string, options: [string, string][], hint?: string, opts: { optional?: boolean } = {}) {
  return wrap(
    label,
    hint,
    h(
      'select',
      { onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v === '' && opts.optional) delete o[k]; else o[k] = v; ctx.changed(); } },
      opts.optional ? h('option', { value: '', selected: o[k] === undefined }, '（不設定）') : null,
      options.map(([v, l]) => h('option', { value: v, selected: o[k] === v }, l)),
    ),
    ctx,
    `${path}.${k}`,
  );
}

/** 從清單裡勾選（結果是 id 陣列） */
export function picks(ctx: Ctx, o: O, k: string, path: string, label: string, options: [string, string][], hint?: string) {
  const cur = new Set((o[k] as string[]) ?? []);
  const known = new Set(options.map(([v]) => v));
  const missing = [...cur].filter((v) => !known.has(v));
  return wrap(
    label,
    hint,
    h(
      'div',
      { class: 'picks' },
      options.length === 0 ? h('span', { class: 'hint' }, '（還沒有可以選的項目）') : null,
      [...options, ...missing.map((v) => [v, `${v}（不存在）`] as [string, string])].map(([v, l]) =>
        h(
          'label',
          { class: `pick ${cur.has(v) ? 'on' : ''} ${known.has(v) ? '' : 'bad'}` },
          h('input', {
            type: 'checkbox',
            checked: cur.has(v),
            onchange: (e: Event) => {
              const arr = ((o[k] as string[]) ?? []).filter((x) => x !== v);
              if ((e.target as HTMLInputElement).checked) arr.push(v);
              o[k] = arr;
              if (arr.length === 0 && k !== 'skills' && k !== 'defenses' && k !== 'enemies') delete o[k];
              ctx.changed();
            },
          }),
          l,
        ),
      ),
    ),
    ctx,
    `${path}.${k}`,
  );
}

/** 一串數字，用逗號或空白分開 */
export function numbers(ctx: Ctx, o: O, k: string, path: string, label: string, hint?: string) {
  const v = (o[k] as number[]) ?? [];
  return wrap(
    label,
    hint,
    h('input', {
      type: 'text',
      value: v.join(', '),
      onchange: (e: Event) => {
        const raw = (e.target as HTMLInputElement).value.trim();
        o[k] = raw === '' ? [] : raw.split(/[,，\s]+/).filter(Boolean).map(Number);
        ctx.changed();
      },
    }),
    ctx,
    `${path}.${k}`,
  );
}

/** 進階欄位：直接寫 JSON（被動積木在 #21 會換成下拉選單） */
export function json(ctx: Ctx, o: O, k: string, path: string, label: string, hint?: string, empty: unknown = []) {
  const key = `${path}.${k}`;
  const draft = ctx.drafts.get(key);
  const value = draft ? draft.text : o[k] === undefined ? '' : JSON.stringify(o[k], null, 2);
  return h(
    'div',
    { class: 'field' },
    h('label', { class: 'field-label' }, label, h('span', { class: 'hint' }, hint ?? '進階：直接寫 JSON，不需要就留空')),
    h('textarea', {
      class: `json ${draft ? 'bad' : ''}`,
      spellcheck: false,
      value,
      placeholder: JSON.stringify(empty),
      rows: Math.min(14, Math.max(2, value.split('\n').length)),
      onchange: (e: Event) => {
        const t = (e.target as HTMLTextAreaElement).value;
        if (t.trim() === '') {
          ctx.drafts.delete(key);
          delete o[k];
        } else {
          try {
            o[k] = JSON.parse(t);
            ctx.drafts.delete(key);
          } catch (err) {
            ctx.drafts.set(key, { text: t, error: `JSON 寫法有誤：${(err as Error).message}` });
          }
        }
        ctx.changed();
      },
    }),
    draft ? h('div', { class: 'field-error' }, draft.error, '（這格還沒存進去）') : null,
    errs(ctx, key),
  );
}
