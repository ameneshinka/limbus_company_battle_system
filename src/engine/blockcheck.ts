// 積木檢查（issue #11）：內容包裡的被動、技能效果、狀態，寫錯時說清楚是哪一條哪一欄

import { EFFECT_LABELS, HOOKS } from './blocks';
import { checkExpr } from './expr';

type Err = (path: string, message: string) => void;
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

const POOLS = ['allies', 'alliesExceptSelf', 'enemies', 'all'];
const SIMPLE_SELECTORS = ['self', 'target', ...POOLS];
const PICKS = ['random', 'lowestHp', 'highestHp', 'lowestHpPct', 'highestHpPct'];
const EXPR_FIELDS = ['potency', 'count', 'power', 'coinPower', 'fixedDamage', 'heal', 'shield', 'damageMult', 'shieldDamageMult', 'sp', 'raiseThreshold', 'removeThreshold', 'extraCoin', 'attackWeight', 'add', 'set', 'max', 'setSpeed'];
const STATUS_FIELDS = ['status', 'setStatus', 'removeStatus', 'triggerStatus'];

export interface BlockCheckEnv {
  statusIds: Set<string>;
  /** 計數器、資源不用事先宣告，這裡不檢查 */
}

function checkExprAt(v: unknown, path: string, err: Err) {
  if (typeof v !== 'number' && typeof v !== 'string') return err(path, '要填數字或算式');
  const m = checkExpr(v);
  if (m) err(path, `算式有問題：${m}`);
}

function checkCondition(c: unknown, path: string, err: Err, env: BlockCheckEnv) {
  if (typeof c === 'number' || typeof c === 'string') return checkExprAt(c, path, err);
  if (!isObj(c)) return err(path, '條件要是算式，或 all／any／not／hasStatus／coin／chance／skillTag／damageType／statusIs 其中一種');
  if (Array.isArray(c.all)) return c.all.forEach((x, i) => checkCondition(x, `${path}.all[${i}]`, err, env));
  if (Array.isArray(c.any)) return c.any.forEach((x, i) => checkCondition(x, `${path}.any[${i}]`, err, env));
  if ('not' in c) return checkCondition(c.not, `${path}.not`, err, env);
  if ('hasStatus' in c) {
    if (typeof c.hasStatus !== 'string' || !env.statusIds.has(c.hasStatus)) err(`${path}.hasStatus`, `沒有叫「${String(c.hasStatus)}」的狀態`);
    if (c.min !== undefined) checkExprAt(c.min, `${path}.min`, err);
    return;
  }
  if ('coin' in c) {
    if (c.coin !== 'heads' && c.coin !== 'tails') err(`${path}.coin`, '硬幣條件要填 heads（正面）或 tails（反面）');
    return;
  }
  if ('chance' in c) return checkExprAt(c.chance, `${path}.chance`, err);
  if ('statusIs' in c) {
    if (typeof c.statusIs !== 'string' || !env.statusIds.has(c.statusIs)) err(`${path}.statusIs`, `沒有叫「${String(c.statusIs)}」的狀態`);
    return;
  }
  if ('skillTag' in c || 'damageType' in c) return;
  err(path, '看不懂這個條件');
}

function checkSelector(s: unknown, path: string, err: Err, env: BlockCheckEnv) {
  if (s === undefined) return;
  if (typeof s === 'string') {
    if (!SIMPLE_SELECTORS.includes(s)) err(path, `對象「${s}」不存在，可用：${SIMPLE_SELECTORS.join('、')}，或 { pick, from }`);
    return;
  }
  if (!isObj(s)) return err(path, '對象寫法不對');
  if ('unit' in s) return;
  if (!PICKS.includes(String(s.pick))) err(`${path}.pick`, `挑選方式要是 ${PICKS.join('、')} 其中一種`);
  if (!POOLS.includes(String(s.from))) err(`${path}.from`, `候選範圍要是 ${POOLS.join('、')} 其中一種`);
  if (s.n !== undefined && (!Number.isInteger(s.n) || (s.n as number) < 1)) err(`${path}.n`, '人數要填 1 以上的整數');
  if (s.where !== undefined) checkCondition(s.where, `${path}.where`, err, env);
  if (s.fallback !== undefined) checkSelector(s.fallback, `${path}.fallback`, err, env);
}

function checkEffect(e: unknown, path: string, err: Err, env: BlockCheckEnv) {
  if (!isObj(e)) return err(path, '效果要是一個物件');
  const kind = Object.keys(EFFECT_LABELS).find((k) => k in e);
  if (!kind) return err(path, `看不懂這個效果，可用的效果：${Object.keys(EFFECT_LABELS).join('、')}`);
  for (const f of STATUS_FIELDS) {
    if (f in e && (typeof e[f] !== 'string' || !env.statusIds.has(e[f] as string))) err(`${path}.${f}`, `沒有叫「${String(e[f])}」的狀態`);
  }
  if (Array.isArray(e.swapStatus)) {
    e.swapStatus.forEach((id, i) => {
      if (typeof id !== 'string' || !env.statusIds.has(id)) err(`${path}.swapStatus[${i}]`, `沒有叫「${String(id)}」的狀態`);
    });
  }
  for (const f of EXPR_FIELDS) if (f in e && e[f] !== undefined) checkExprAt(e[f], `${path}.${f}`, err);
  if (kind === 'power' && !['base', 'coin', 'clash', 'final'].includes(String(e.kind))) err(`${path}.kind`, '威力種類要是 base、coin、clash、final 其中一種');
  if (kind === 'extraCoin') {
    for (const k of ['copy', 'before'])
      if (e[k] !== undefined && (!Number.isInteger(e[k]) || (e[k] as number) < 1)) err(`${path}.${k}`, '第幾枚硬幣要填 1 以上的整數');
  }
  if (kind === 'triggerStatus' && e.hook !== undefined && !(String(e.hook) in HOOKS)) err(`${path}.hook`, `沒有叫「${String(e.hook)}」的觸發時機`);
  checkSelector(e.to, `${path}.to`, err, env);
  if (kind === 'useSkill') checkSelector(e.target, `${path}.target`, err, env);
}

export function checkBlocks(blocks: unknown, path: string, err: Err, env: BlockCheckEnv) {
  if (blocks === undefined) return;
  if (!Array.isArray(blocks)) return err(path, '要是一串積木（清單 [ ... ]）');
  blocks.forEach((b, i) => {
    const p = `${path}[${i}]`;
    if (!isObj(b)) return err(p, '積木要是一個物件');
    const label = typeof b.name === 'string' ? `積木「${b.name}」` : '這條積木';
    if (typeof b.on !== 'string' || !(b.on in HOOKS)) err(`${p}.on`, `${label}的觸發時機「${String(b.on)}」不存在，可用：${Object.keys(HOOKS).join('、')}`);
    if (b.on === 'hpBelow' && (typeof b.pct !== 'number' || b.pct <= 0 || b.pct >= 100)) err(`${p}.pct`, `${label}是「血量跨過 X%」，要填 1～99 的 pct`);
    if (b.if !== undefined) checkCondition(b.if, `${p}.if`, err, env);
    if (!Array.isArray(b.do) || b.do.length === 0) err(`${p}.do`, `${label}沒有效果（do 要至少一個）`);
    else b.do.forEach((e, j) => checkEffect(e, `${p}.do[${j}]`, err, env));
    if (b.limit !== undefined) {
      if (!isObj(b.limit)) err(`${p}.limit`, '次數上限寫法：{ "perTurn": 2 } 或 { "perBattle": 1 }');
      else
        for (const k of ['perTurn', 'perBattle'])
          if (b.limit[k] !== undefined && (!Number.isInteger(b.limit[k]) || (b.limit[k] as number) < 1)) err(`${p}.limit.${k}`, '次數上限要填 1 以上的整數');
    }
  });
}
