// 被動積木的格式（issue #11，規格書第 10 節＋第 18 節）
//
// 一條被動＝觸發（on）＋條件（if）＋效果（do）＋對象（每個效果的 to）。
// 例：「拚點勝時，如果自己理智 ≥ 20，給對方 2 層流血」
//   { "on": "clashWin", "if": "self.sp >= 20", "do": [{ "status": "bleed", "potency": 2, "count": 1, "to": "target" }] }

import type { DamageType } from './model';
import type { Expr } from './expr';

export const HOOKS = {
  battleStart: '戰鬥開始',
  battleEnd: '戰鬥結束',
  turnStart: '回合開始',
  afterSpeed: '速度擲完後',
  afterDeclare: '敵人宣告後',
  afterSelect: '技能選定後',
  turnEnd: '回合結束',
  useSkill: '使用技能時',
  clashStart: '拚點開始',
  clashFlip: '每次拚點擲幣後',
  clashWin: '拚點勝',
  clashLose: '拚點敗',
  clashEnd: '拚點結束',
  attackStart: '攻擊開始',
  coinFlip: '擲硬幣時（拚點每輪、攻擊每枚）',
  coinHeads: '擲出正面',
  coinTails: '擲出反面',
  beforeHit: '命中前（攻擊方）',
  beforeHitTaken: '被命中前（防守方）',
  hit: '命中時',
  hitTaken: '被命中時',
  crit: '暴擊時',
  attackEnd: '攻擊結束',
  evadeSuccess: '閃避成功',
  defenseSuccess: '防禦成功',
  beforeStatusDamage: '受到狀態傷害前',
  stagger: '失衡時',
  panic: '恐慌時',
  kill: '擊殺時',
  death: '陣亡時',
  allyDeath: '隊友陣亡時',
  statusApplied: '狀態被施加時',
  statusZero: '狀態歸零或被移除時',
  hpBelow: '血量跨過 X% 時',
  burst: '被引爆時（只由「引爆狀態」效果觸發）',
} as const;

export type HookName = keyof typeof HOOKS;

/** 條件：可以直接寫算式字串（非 0 就成立），或用下面的物件組合 */
export type Condition =
  | Expr
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { hasStatus: string; who?: 'self' | 'target'; min?: Expr }
  | { coin: 'heads' | 'tails' }
  | { chance: Expr }
  | { skillTag: string; who?: 'self' | 'target' }
  | { damageType: DamageType; who?: 'self' | 'target' }
  /** 狀態相關觸發（狀態被施加、歸零、引爆、受到狀態傷害前）：是不是這個狀態 */
  | { statusIs: string };

export type Pool = 'allies' | 'alliesExceptSelf' | 'enemies' | 'all';

/** 對象 */
export type Selector =
  | 'self'
  | 'target'
  | 'allies'
  | 'alliesExceptSelf'
  | 'enemies'
  | 'all'
  | { unit: string }
  | {
      pick: 'random' | 'lowestHp' | 'highestHp' | 'lowestHpPct' | 'highestHpPct';
      from: Pool;
      n?: number;
      /** 只留下符合條件的候選者（條件裡的 target＝候選者） */
      where?: Condition;
      /** 選不到人時改用這個 */
      fallback?: Selector;
    };

export type PowerKind = 'base' | 'coin' | 'clash' | 'final';

export type Effect =
  // 狀態
  | { status: string; potency?: Expr; count?: Expr; to?: Selector; nextTurn?: boolean }
  | { setStatus: string; potency?: Expr; count?: Expr; to?: Selector }
  | { removeStatus: string; to?: Selector }
  | { clearStatuses: true; keep?: string[]; to?: Selector }
  | { swapStatus: [string, string]; to?: Selector }
  | { triggerStatus: string; hook?: HookName; to?: Selector }
  // 威力（只影響這次使用的技能）
  | { power: Expr; kind: PowerKind }
  | { coinPower: Expr }
  | { unbreakable: true }
  /** 追加硬幣：把第 copy 枚（從 1 算）複製 N 枚，插在第 before 枚前面（不填＝緊接在被複製的那枚後面） */
  | { extraCoin: Expr; copy?: number; before?: number }
  /** 這次使用的攻擊容量（攻擊權重）加減 */
  | { attackWeight: Expr }
  // 傷害
  | { fixedDamage: Expr; to?: Selector; canStagger?: boolean }
  | { heal: Expr; to?: Selector }
  | { shield: Expr; to?: Selector }
  | { damageMult: Expr }
  | { shieldDamageMult: Expr }
  // 理智
  | { sp: Expr; to?: Selector }
  // 失衡
  | { raiseThreshold: Expr; to?: Selector }
  /** 移除最前面（最先會觸發）的 N 個失衡閾值 */
  | { removeThreshold: Expr; to?: Selector }
  | { cancelStagger: true }
  | { recoverStagger: true; to?: Selector }
  // 計數器與資源
  | { counter: string; add?: Expr; set?: Expr; scope?: 'turn' | 'battle' }
  | { resource: string; add?: Expr; set?: Expr; max?: Expr; to?: Selector }
  // 回合流程（由回合流程處理，issue #13～#15）
  | { setSpeed: Expr; to?: Selector }
  | { useSkill: string; target?: Selector }
  | { addSlot: { skill?: string; count?: Expr } }
  | { endTurn: true }
  | { enhance: string; replaces?: string; mode?: 'replace' | 'add'; count?: number }
  | { skillSet: string; mode: 'replace' | 'add' }
  | { pattern: string }
  // 其他
  | { note: string };

export interface Block {
  /** 方便在紀錄和編輯器裡辨認 */
  name?: string;
  on: HookName;
  /** on = hpBelow 時：血量跨過幾 % */
  pct?: number;
  if?: Condition;
  do: Effect[];
  limit?: { perTurn?: number; perBattle?: number };
}

/** 回合流程類效果的種類（拿來辨認） */
export const FLOW_EFFECTS = ['setSpeed', 'useSkill', 'addSlot', 'endTurn', 'enhance', 'skillSet', 'pattern'] as const;

export function effectKind(e: Effect): string {
  const keys = Object.keys(e).filter((k) => !['to', 'potency', 'count', 'nextTurn', 'kind', 'keep', 'hook', 'canStagger', 'add', 'set', 'scope', 'max', 'target', 'mode', 'copy', 'before'].includes(k));
  return keys[0] ?? '?';
}

/** 每種效果的名稱（中文，給錯誤訊息與編輯器） */
export const EFFECT_LABELS: Record<string, string> = {
  status: '給狀態',
  setStatus: '設定狀態',
  removeStatus: '移除狀態',
  clearStatuses: '清除狀態',
  swapStatus: '狀態互換',
  triggerStatus: '引爆狀態',
  power: '威力加減',
  coinPower: '這枚硬幣威力加減',
  unbreakable: '硬幣不可碎',
  extraCoin: '追加硬幣',
  attackWeight: '攻擊容量加減',
  fixedDamage: '固定傷害',
  heal: '回血',
  shield: '護盾',
  damageMult: '這一擊傷害倍率',
  shieldDamageMult: '這一擊對護盾倍率',
  sp: '理智加減',
  raiseThreshold: '失衡閾值上移',
  removeThreshold: '移除失衡閾值',
  cancelStagger: '取消失衡',
  recoverStagger: '解除失衡',
  counter: '計數器',
  resource: '資源',
  setSpeed: '設定速度',
  useSkill: '追加使用技能',
  addSlot: '追加行動格',
  endTurn: '結束本回合',
  enhance: '強化技能',
  skillSet: '換技能組',
  pattern: '換出招模式',
  note: '提示文字',
};
