// 規則設定檔（issue #3）
//
// 所有規則數字都在這裡。預設值＝原作（查不到的照規格書第 11、14 節的預設）。
// 內容包可以只寫想改的那幾個值，其他沿用預設。

export interface Settings {
  sanity: {
    min: number;
    max: number;
    start: number;
    clashWin: number;
    kill: number;
    allyDeath: number;
    panicAt: number;
    /** 理智 ≤ 這個值時，回合開始有機率低落 */
    lowMoraleAt: number;
    /** 低落機率（%） */
    lowMoraleChance: number;
    /** PC 恐慌結束後理智回到多少 */
    panicRecoverTo: number;
  };
  clash: {
    /** 平手：reflip＝重擲且不碎幣 */
    tie: 'reflip';
    /** 攻防等級模組：每高幾級，拚點威力 +1 */
    levelStep: number;
    /** 一場拚點最多幾次交手（防止無限平手） */
    maxExchanges: number;
    /** 威力最低值 */
    powerFloor: number;
  };
  damage: {
    crit: number;
    perClash: number;
    damageUpPerStack: number;
    damageUpCap: number;
    fragilePerStack: number;
    fragileCap: number;
    minDamage: number;
    minDamageRatio: number;
  };
  stagger: {
    /** 失衡、失衡+、失衡++ 的傷害加成 */
    bonus: [number, number, number];
  };
  resist: {
    fatal: number;
    weak: number;
    normal: number;
    endure: number;
    ineffective: number;
    immune: number;
  };
  defense: {
    shieldRatio: number;
    /** 閃避平手：fail＝算失敗 */
    evadeTie: 'fail' | 'success';
  };
  deck: {
    /** 技能1、2、3 的預設權重 */
    weights: [number, number, number];
    reveal: number;
    pick: number;
  };
  slots: {
    pcStart: number;
    perTurn: number;
    maxPerUnit: number;
  };
  status: {
    defaultCap: number;
    chargeCap: number;
  };
  coc: CocSettings;
  postBattle: {
    /** 建議扣 COC 耐久 ＝ ⌊戰鬥損失血量 ÷ 這個數⌋ */
    hpDivisor: number;
  };
  sanLink: {
    center: number;
    divisor: number;
    clampMin: number;
    clampMax: number;
  };
  modules: {
    levels: boolean;
    resist: boolean;
    sanLink: boolean;
  };
}

export interface CocSettings {
  hpMultiplier: number;
  speedDexStep: number;
  speedWidth: number;
  basePowerStep: number;
  skill3BaseBonus: number;
  coinBase: number;
  coinWeaponDivisor: number;
  minCoinPower: number;
  extraCoinStep: number;
  evadeBaseStep: number;
  evadeCoinDexStep: number;
  guardBaseStep: number;
  staggerStartPct: number;
  staggerConFactor: number;
  staggerMinPct: number;
  staggerMaxPct: number;
  secondThresholdDivisor: number;
}

export const DEFAULT_SETTINGS: Settings = {
  sanity: {
    min: -45,
    max: 45,
    start: 0,
    clashWin: 10,
    kill: 10,
    allyDeath: -10,
    panicAt: -45,
    lowMoraleAt: -30,
    lowMoraleChance: 50,
    panicRecoverTo: 0,
  },
  clash: { tie: 'reflip', levelStep: 3, maxExchanges: 99, powerFloor: 0 },
  damage: {
    crit: 0.2,
    perClash: 0.03,
    damageUpPerStack: 0.1,
    damageUpCap: 1,
    fragilePerStack: 0.1,
    fragileCap: 1,
    minDamage: 1,
    minDamageRatio: 0.05,
  },
  stagger: { bonus: [1, 1.5, 2] },
  resist: { fatal: 2, weak: 1.5, normal: 1, endure: 0.5, ineffective: 0.25, immune: 0 },
  defense: { shieldRatio: 1, evadeTie: 'fail' },
  deck: { weights: [3, 2, 1], reveal: 2, pick: 1 },
  slots: { pcStart: 1, perTurn: 1, maxPerUnit: 3 },
  status: { defaultCap: 99, chargeCap: 20 },
  coc: {
    hpMultiplier: 1,
    speedDexStep: 20,
    speedWidth: 3,
    basePowerStep: 20,
    skill3BaseBonus: 1,
    coinBase: 2,
    coinWeaponDivisor: 4,
    minCoinPower: 1,
    extraCoinStep: 50,
    evadeBaseStep: 20,
    evadeCoinDexStep: 40,
    guardBaseStep: 20,
    staggerStartPct: 70,
    staggerConFactor: 0.5,
    staggerMinPct: 20,
    staggerMaxPct: 60,
    secondThresholdDivisor: 2,
  },
  postBattle: { hpDivisor: 10 },
  sanLink: { center: 50, divisor: 5, clampMin: -10, clampMax: 10 },
  modules: { levels: false, resist: false, sanLink: false },
};

/** 設定檔欄位的檢查規則 */
type Rule =
  | { type: 'number'; min?: number; max?: number; integer?: boolean }
  | { type: 'boolean' }
  | { type: 'enum'; values: readonly string[] }
  | { type: 'numberList'; length: number; min?: number };

const RULES: Record<string, Rule> = {
  'sanity.min': { type: 'number', max: 0, integer: true },
  'sanity.max': { type: 'number', min: 0, integer: true },
  'sanity.start': { type: 'number', integer: true },
  'sanity.clashWin': { type: 'number', integer: true },
  'sanity.kill': { type: 'number', integer: true },
  'sanity.allyDeath': { type: 'number', integer: true },
  'sanity.panicAt': { type: 'number', integer: true },
  'sanity.lowMoraleAt': { type: 'number', integer: true },
  'sanity.lowMoraleChance': { type: 'number', min: 0, max: 100 },
  'sanity.panicRecoverTo': { type: 'number', integer: true },
  'clash.tie': { type: 'enum', values: ['reflip'] },
  'clash.levelStep': { type: 'number', min: 1, integer: true },
  'clash.maxExchanges': { type: 'number', min: 1, max: 1000, integer: true },
  'clash.powerFloor': { type: 'number', integer: true },
  'damage.crit': { type: 'number', min: 0, max: 10 },
  'damage.perClash': { type: 'number', min: 0, max: 1 },
  'damage.damageUpPerStack': { type: 'number', min: 0, max: 1 },
  'damage.damageUpCap': { type: 'number', min: 0, max: 10 },
  'damage.fragilePerStack': { type: 'number', min: 0, max: 1 },
  'damage.fragileCap': { type: 'number', min: 0, max: 10 },
  'damage.minDamage': { type: 'number', min: 0, integer: true },
  'damage.minDamageRatio': { type: 'number', min: 0, max: 1 },
  'stagger.bonus': { type: 'numberList', length: 3, min: 0 },
  'resist.fatal': { type: 'number', min: 0 },
  'resist.weak': { type: 'number', min: 0 },
  'resist.normal': { type: 'number', min: 0 },
  'resist.endure': { type: 'number', min: 0 },
  'resist.ineffective': { type: 'number', min: 0 },
  'resist.immune': { type: 'number', min: 0 },
  'defense.shieldRatio': { type: 'number', min: 0, max: 10 },
  'defense.evadeTie': { type: 'enum', values: ['fail', 'success'] },
  'deck.weights': { type: 'numberList', length: 3, min: 0 },
  'deck.reveal': { type: 'number', min: 1, max: 10, integer: true },
  'deck.pick': { type: 'number', min: 1, max: 10, integer: true },
  'slots.pcStart': { type: 'number', min: 1, max: 10, integer: true },
  'slots.perTurn': { type: 'number', min: 0, max: 10, integer: true },
  'slots.maxPerUnit': { type: 'number', min: 1, max: 10, integer: true },
  'status.defaultCap': { type: 'number', min: 1, integer: true },
  'status.chargeCap': { type: 'number', min: 1, integer: true },
  'coc.hpMultiplier': { type: 'number', min: 0.1, max: 100 },
  'coc.speedDexStep': { type: 'number', min: 1 },
  'coc.speedWidth': { type: 'number', min: 0, integer: true },
  'coc.basePowerStep': { type: 'number', min: 1 },
  'coc.skill3BaseBonus': { type: 'number', integer: true },
  'coc.coinBase': { type: 'number', integer: true },
  'coc.coinWeaponDivisor': { type: 'number', min: 0.1 },
  'coc.minCoinPower': { type: 'number', integer: true },
  'coc.extraCoinStep': { type: 'number', min: 1 },
  'coc.evadeBaseStep': { type: 'number', min: 1 },
  'coc.evadeCoinDexStep': { type: 'number', min: 1 },
  'coc.guardBaseStep': { type: 'number', min: 1 },
  'coc.staggerStartPct': { type: 'number', min: 0, max: 100 },
  'coc.staggerConFactor': { type: 'number', min: 0 },
  'coc.staggerMinPct': { type: 'number', min: 0, max: 100 },
  'coc.staggerMaxPct': { type: 'number', min: 0, max: 100 },
  'coc.secondThresholdDivisor': { type: 'number', min: 1 },
  'postBattle.hpDivisor': { type: 'number', min: 1 },
  'sanLink.center': { type: 'number' },
  'sanLink.divisor': { type: 'number', min: 1 },
  'sanLink.clampMin': { type: 'number', integer: true },
  'sanLink.clampMax': { type: 'number', integer: true },
  'modules.levels': { type: 'boolean' },
  'modules.resist': { type: 'boolean' },
  'modules.sanLink': { type: 'boolean' },
};

export interface SettingsError {
  path: string;
  message: string;
}

function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/** 檢查一份完整的設定檔，回傳所有錯誤（空陣列＝沒問題） */
export function validateSettings(settings: unknown): SettingsError[] {
  const errors: SettingsError[] = [];
  for (const [path, rule] of Object.entries(RULES)) {
    const v = getPath(settings, path);
    const where = `設定檔 ${path}`;
    if (v === undefined) {
      errors.push({ path, message: `${where} 缺少這個值` });
      continue;
    }
    switch (rule.type) {
      case 'boolean':
        if (typeof v !== 'boolean') errors.push({ path, message: `${where} 要填 true 或 false，現在是 ${JSON.stringify(v)}` });
        break;
      case 'enum':
        if (typeof v !== 'string' || !rule.values.includes(v))
          errors.push({ path, message: `${where} 只能是 ${rule.values.join('、')}，現在是 ${JSON.stringify(v)}` });
        break;
      case 'number':
        checkNumber(errors, path, where, v, rule);
        break;
      case 'numberList':
        if (!Array.isArray(v) || v.length !== rule.length) {
          errors.push({ path, message: `${where} 要是 ${rule.length} 個數字的清單，現在是 ${JSON.stringify(v)}` });
        } else {
          v.forEach((item, i) => checkNumber(errors, `${path}[${i}]`, `${where} 第 ${i + 1} 個`, item, { min: rule.min }));
        }
        break;
    }
  }
  // 跨欄位檢查
  const s = settings as Settings;
  if (errors.length === 0) {
    if (s.sanity.min >= s.sanity.max) errors.push({ path: 'sanity.min', message: '設定檔 sanity.min 必須小於 sanity.max' });
    if (s.sanity.panicAt < s.sanity.min || s.sanity.panicAt > s.sanity.max)
      errors.push({ path: 'sanity.panicAt', message: '設定檔 sanity.panicAt 必須在理智範圍內' });
    if (s.sanity.start < s.sanity.min || s.sanity.start > s.sanity.max)
      errors.push({ path: 'sanity.start', message: '設定檔 sanity.start 必須在理智範圍內' });
    if (s.deck.pick > s.deck.reveal) errors.push({ path: 'deck.pick', message: '設定檔 deck.pick（挑幾張）不能大於 deck.reveal（亮幾張）' });
    if (s.coc.staggerMinPct > s.coc.staggerMaxPct)
      errors.push({ path: 'coc.staggerMinPct', message: '設定檔 coc.staggerMinPct 不能大於 coc.staggerMaxPct' });
    if (s.sanLink.clampMin > s.sanLink.clampMax)
      errors.push({ path: 'sanLink.clampMin', message: '設定檔 sanLink.clampMin 不能大於 sanLink.clampMax' });
  }
  return errors;
}

function checkNumber(errors: SettingsError[], path: string, where: string, v: unknown, rule: { min?: number; max?: number; integer?: boolean }) {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    errors.push({ path, message: `${where} 要填數字，現在是 ${JSON.stringify(v)}` });
    return;
  }
  if (rule.integer && !Number.isInteger(v)) errors.push({ path, message: `${where} 要填整數，現在是 ${v}` });
  if (rule.min !== undefined && v < rule.min) errors.push({ path, message: `${where} 不能小於 ${rule.min}，現在是 ${v}` });
  if (rule.max !== undefined && v > rule.max) errors.push({ path, message: `${where} 不能大於 ${rule.max}，現在是 ${v}` });
}

/** 深層合併：override 只寫想改的值。陣列整個取代。 */
export function mergeSettings(base: Settings, override: unknown): Settings {
  return deepMerge(structuredClone(base), override) as Settings;
}

function deepMerge(target: unknown, src: unknown): unknown {
  if (src === undefined) return target;
  if (src === null || typeof src !== 'object' || Array.isArray(src)) return structuredClone(src);
  const out: Record<string, unknown> =
    target && typeof target === 'object' && !Array.isArray(target) ? (target as Record<string, unknown>) : {};
  for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
    out[k] = deepMerge(out[k], v);
  }
  return out;
}

/** 檢查「預設＋覆寫」後的結果；覆寫裡打錯欄位名稱也會報出來 */
export function loadSettings(override?: unknown): { settings: Settings; errors: SettingsError[] } {
  const errors: SettingsError[] = [];
  if (override !== undefined) collectUnknownKeys(DEFAULT_SETTINGS, override, '', errors);
  const settings = mergeSettings(DEFAULT_SETTINGS, override);
  errors.push(...validateSettings(settings));
  return { settings, errors };
}

function collectUnknownKeys(ref: unknown, obj: unknown, prefix: string, errors: SettingsError[]) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return;
  if (ref === null || typeof ref !== 'object' || Array.isArray(ref)) return;
  for (const k of Object.keys(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (!(k in (ref as object))) {
      errors.push({ path, message: `設定檔沒有「${path}」這個欄位，可能是打錯字` });
    } else {
      collectUnknownKeys((ref as Record<string, unknown>)[k], (obj as Record<string, unknown>)[k], path, errors);
    }
  }
}
