// 算式（規格書第 18 節 #4）
//
// 效果數值可以寫成算式字串，例如：
//   "floor(self.status.burn.potency / 5)"
//   "min(3, floor((100 - self.hpPct) / 15))"
//   "counter.lostClashesLastTurn * 2"
// 不使用 eval：只認數字、+ - * / %、括號、少數函數，和下面列出的變數。

export type Expr = number | string;

type Tok =
  | { t: 'num'; v: number }
  | { t: 'id'; v: string }
  | { t: 'op'; v: string }
  | { t: '('; v: '(' }
  | { t: ')'; v: ')' }
  | { t: ','; v: ',' };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
    } else if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j]!)) j++;
      const v = Number(src.slice(i, j));
      if (!Number.isFinite(v)) throw new ExprError(`看不懂數字「${src.slice(i, j)}」`);
      out.push({ t: 'num', v });
      i = j;
    } else if (/[A-Za-z_一-鿿]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_.一-鿿]/.test(src[j]!)) j++;
      out.push({ t: 'id', v: src.slice(i, j) });
      i = j;
    } else if ('+-*/%<>=!&|'.includes(c)) {
      const two = src.slice(i, i + 2);
      if (['<=', '>=', '==', '!=', '&&', '||'].includes(two)) {
        out.push({ t: 'op', v: two });
        i += 2;
      } else {
        out.push({ t: 'op', v: c });
        i++;
      }
    } else if (c === '(' || c === ')' || c === ',') {
      out.push({ t: c, v: c } as Tok);
      i++;
    } else throw new ExprError(`算式裡有看不懂的符號「${c}」`);
  }
  return out;
}

export class ExprError extends Error {}

type Node =
  | { k: 'num'; v: number }
  | { k: 'var'; name: string }
  | { k: 'neg'; a: Node }
  | { k: 'not'; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'call'; fn: string; args: Node[] };

const FUNCS: Record<string, (...a: number[]) => number> = {
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  abs: Math.abs,
  min: (...a) => Math.min(...a),
  max: (...a) => Math.max(...a),
  clamp: (x, lo, hi) => Math.min(hi ?? Infinity, Math.max(lo ?? -Infinity, x ?? 0)),
};

const PREC: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

function parse(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];

  function primary(): Node {
    const tk = next();
    if (!tk) throw new ExprError('算式不完整');
    if (tk.t === 'num') return { k: 'num', v: tk.v };
    if (tk.t === 'op' && tk.v === '-') return { k: 'neg', a: primary() };
    if (tk.t === 'op' && tk.v === '!') return { k: 'not', a: primary() };
    if (tk.t === '(') {
      const e = expr(0);
      if (next()?.t !== ')') throw new ExprError('括號沒有成對');
      return e;
    }
    if (tk.t === 'id') {
      if (peek()?.t === '(') {
        next();
        if (!FUNCS[tk.v]) throw new ExprError(`沒有「${tk.v}」這個函數，可用：${Object.keys(FUNCS).join('、')}`);
        const args: Node[] = [];
        if (peek()?.t !== ')') {
          for (;;) {
            args.push(expr(0));
            if (peek()?.t === ',') next();
            else break;
          }
        }
        if (next()?.t !== ')') throw new ExprError(`函數 ${tk.v} 的括號沒有成對`);
        return { k: 'call', fn: tk.v, args };
      }
      return { k: 'var', name: tk.v };
    }
    throw new ExprError(`算式在「${tk.v}」附近看不懂`);
  }

  function expr(minPrec: number): Node {
    let left = primary();
    for (;;) {
      const tk = peek();
      if (!tk || tk.t !== 'op') break;
      const prec = PREC[tk.v];
      if (prec === undefined || prec < minPrec) break;
      next();
      const right = expr(prec + 1);
      left = { k: 'bin', op: tk.v, a: left, b: right };
    }
    return left;
  }

  const root = expr(0);
  if (p !== toks.length) throw new ExprError(`算式在「${toks[p]!.v}」之後有多餘的東西`);
  return root;
}

const cache = new Map<string, Node>();

/** 變數查詢：給名稱（例如 self.hpPct）回傳數字；不認得就丟錯 */
export type Lookup = (name: string) => number;

export function evalExpr(e: Expr, lookup: Lookup): number {
  if (typeof e === 'number') return e;
  let node = cache.get(e);
  if (!node) {
    node = parse(e);
    cache.set(e, node);
  }
  return run(node, lookup);
}

/** 只檢查語法，給內容包檢查器用；回傳錯誤訊息或 null */
export function checkExpr(e: Expr): string | null {
  if (typeof e === 'number') return Number.isFinite(e) ? null : '不是有效的數字';
  try {
    parse(e);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

function run(n: Node, lookup: Lookup): number {
  switch (n.k) {
    case 'num':
      return n.v;
    case 'var':
      return lookup(n.name);
    case 'neg':
      return -run(n.a, lookup);
    case 'not':
      return run(n.a, lookup) ? 0 : 1;
    case 'call':
      return FUNCS[n.fn]!(...n.args.map((a) => run(a, lookup)));
    case 'bin': {
      const a = run(n.a, lookup);
      if (n.op === '&&') return a ? (run(n.b, lookup) ? 1 : 0) : 0;
      if (n.op === '||') return a ? 1 : run(n.b, lookup) ? 1 : 0;
      const b = run(n.b, lookup);
      switch (n.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return b === 0 ? 0 : a / b;
        case '%': return b === 0 ? 0 : a % b;
        case '<': return a < b ? 1 : 0;
        case '>': return a > b ? 1 : 0;
        case '<=': return a <= b ? 1 : 0;
        case '>=': return a >= b ? 1 : 0;
        case '==': return a === b ? 1 : 0;
        case '!=': return a !== b ? 1 : 0;
      }
      throw new ExprError(`不認得運算 ${n.op}`);
    }
  }
}
