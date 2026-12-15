// 種子亂數與擲骰紀錄（issue #2）
//
// 比喻：種子就像一副事先洗好、順序固定的骰子。同一顆種子，每次擲出的結果都一樣，
// 所以可以回放、回上一步、除錯。KP 想改某一次擲骰的結果，用「覆寫」指定第幾次擲骰改成多少。

/** 擲骰的種類，給紀錄與 KP 畫面看 */
export type RollKind = 'coin' | 'int' | 'chance';

export interface RollRecord {
  /** 這個動作裡的第幾次擲骰（從 0 開始），KP 覆寫時用這個編號 */
  index: number;
  kind: RollKind;
  /** 給人看的說明，例如「A 的技能2 第 1 枚硬幣」 */
  label: string;
  /** 結果：硬幣 1＝正面、0＝反面；整數就是點數；機率 1＝成功、0＝失敗 */
  value: number;
  /** 這次是不是被 KP 覆寫的 */
  overridden: boolean;
  /** 硬幣、機率的成功率（0～1），整數擲骰的範圍 */
  chance?: number;
  min?: number;
  max?: number;
}

/** mulberry32：很小、很快、可以存成一個整數的種子亂數 */
export function nextRandom(state: number): { value: number; state: number } {
  let s = (state + 0x6d2b79f5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, state: s };
}

/** 把任意文字或數字變成種子 */
export function seedFrom(input: string | number): number {
  if (typeof input === 'number') return input >>> 0;
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 一個動作期間用的擲骰器。
 * - 依序從種子亂數取值。
 * - overrides：{ 擲骰編號: 值 }，KP 改結果時用。被覆寫的那次仍會消耗一次亂數，
 *   這樣後面的擲骰不會因為 KP 改了一顆骰子而全部位移。
 */
export class Roller {
  private state: number;
  private readonly overrides: Readonly<Record<number, number>>;
  readonly records: RollRecord[] = [];

  constructor(state: number, overrides: Readonly<Record<number, number>> = {}) {
    this.state = state >>> 0;
    this.overrides = overrides;
  }

  /** 目前的亂數狀態，動作結束後存回戰鬥狀態 */
  get rngState(): number {
    return this.state;
  }

  private draw(): number {
    const r = nextRandom(this.state);
    this.state = r.state;
    return r.value;
  }

  private take(): { raw: number; override: number | undefined; index: number } {
    const index = this.records.length;
    const raw = this.draw();
    return { raw, override: this.overrides[index], index };
  }

  /** 擲一枚硬幣；chance 是正面機率（0～1）。回傳 true＝正面 */
  coin(chance: number, label: string): boolean {
    const p = clamp01(chance);
    const { raw, override, index } = this.take();
    const heads = override !== undefined ? override !== 0 : raw < p;
    this.records.push({ index, kind: 'coin', label, value: heads ? 1 : 0, overridden: override !== undefined, chance: p });
    return heads;
  }

  /** 機率判定（例如暴擊、低落）；回傳 true＝成功 */
  chance(chance: number, label: string): boolean {
    const p = clamp01(chance);
    const { raw, override, index } = this.take();
    const ok = override !== undefined ? override !== 0 : raw < p;
    this.records.push({ index, kind: 'chance', label, value: ok ? 1 : 0, overridden: override !== undefined, chance: p });
    return ok;
  }

  /** 擲 min～max 的整數（含兩端），例如速度 */
  int(min: number, max: number, label: string): number {
    const lo = Math.min(min, max);
    const hi = Math.max(min, max);
    const { raw, override, index } = this.take();
    const value = override !== undefined ? Math.round(override) : lo + Math.floor(raw * (hi - lo + 1));
    this.records.push({ index, kind: 'int', label, value, overridden: override !== undefined, min: lo, max: hi });
    return value;
  }
}

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.min(1, Math.max(0, x));
}
