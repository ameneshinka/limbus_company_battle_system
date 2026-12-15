// 資料模型（issue #4）
//
import type { Block } from './blocks';
import type { Expr } from './expr';

// 「定義」＝內容包裡寫好的東西（不會在戰鬥中改變）。
// 「狀態」＝戰鬥中會變的數字（血量、理智、護盾……），放在 BattleState。

export type Side = 'ally' | 'enemy';
export type DamageType = 'slash' | 'pierce' | 'blunt';

export interface Coin {
  /** 正面時加的威力，可以是負數 */
  power: number;
  /** 不可碎硬幣：拚點輸了不會碎，之後仍會出手，威力固定 1 */
  unbreakable?: boolean;
  /** 切除硬幣：拚點時可以打碎對方的不可碎硬幣 */
  excision?: boolean;
  /** 這枚硬幣專屬的效果（積木，通常用 coinHeads、hit 等觸發） */
  effects?: Block[];
  /** 硬幣隨機效果表：攻擊時每擲這枚，依權重抽一種 */
  table?: CoinTableEntry[];
}

export interface CoinTableEntry {
  name?: string;
  /** 權重，可用算式（例如受狀態影響） */
  weight: Expr;
  /** 這一擊改用的傷害類型 */
  damageType?: DamageType;
  /** 這枚硬幣威力加減 */
  power?: number;
  /** 抽到時額外的命中效果 */
  effects?: Block[];
}

export interface SkillTraits {
  /** 無視速度也能攔截拚點 */
  ignoreSpeedForClash?: boolean;
  /** 無法被防禦（不觸發對方的防禦技能） */
  undefendable?: boolean;
  /** 每枚硬幣隨機換一個敵對目標 */
  randomTargetPerCoin?: boolean;
  /** 無法拚點：被配對到時雙方都改成單方面攻擊 */
  unclashable?: boolean;
}

export interface AttackSkill {
  id: string;
  name: string;
  description?: string;
  basePower: number;
  coins: Coin[];
  /** 牌堆權重：放幾張進牌堆 */
  weight: number;
  damageType?: DamageType;
  tags?: string[];
  traits?: SkillTraits;
  /** 攻擊權重：一次打幾個目標（預設 1） */
  attackWeight?: number;
  /** 技能效果（積木，只在使用這個技能時有效） */
  effects?: Block[];
  /** 使用時要消耗的資源，例如 { "ammo": 1 } */
  cost?: Record<string, number>;
  /** 強化版：這個技能是哪個技能的強化（強化效果沒寫 replaces 時用） */
  enhances?: string;
  /** 強制目標：宣告時目標一律改成這個對象（例如血量最低者、有某狀態者） */
  forceTarget?: import('./blocks').Selector;
}

export type DefenseKind = 'guard' | 'evade' | 'counter';

export interface DefenseSkill {
  id: string;
  name: string;
  description?: string;
  kind: DefenseKind;
  basePower: number;
  coins: Coin[];
  damageType?: DamageType;
  tags?: string[];
  effects?: Block[];
}

export interface PanicConfig {
  /** 這個單位有沒有理智（沒有＝理智永遠 0、不會恐慌） */
  enabled: boolean;
  /** 起始理智；不填就用設定檔 */
  start?: number;
  /** 恐慌門檻；不填就用設定檔 */
  panicAt?: number;
  /** 低落門檻；null＝不會低落 */
  lowMoraleAt?: number | null;
  /** 低落機率（%）；不填就用設定檔 */
  lowMoraleChance?: number;
  /** 恐慌後理智回到多少；null＝停在原處（敵人預設） */
  recoverTo?: number | null;
  /** 固定恐慌：理智不受任何效果改變 */
  fixed?: boolean;
}

export interface UnitDef {
  id: string;
  name: string;
  side: Side;
  maxHp: number;
  /** 速度範圍 [下限, 上限] */
  speed: [number, number];
  /** 失衡閾值，以最大血量 % 儲存，例如 [43, 21] */
  staggerThresholds: number[];
  sanity: PanicConfig;
  /** 攻擊技能 id，引用內容包的技能庫 */
  skills: string[];
  /** 防禦技能 id */
  defenses: string[];
  /** 同速時比較用（PC 的 COC DEX） */
  dex?: number;
  /** 被動（積木） */
  passives?: Block[];
  /** 固定輪替出招：清單名稱 → 每回合要用的技能（一回合一列，依序輪替；也可以放防禦技能） */
  patterns?: Record<string, string[][]>;
  /** 一開始用哪個輪替清單；不填＝用牌堆隨機抽牌 */
  pattern?: string;
  /** 敵人每回合的行動格數（我方依成長制，不用填） */
  slots?: number;
  /** 模組欄位：攻防等級（模組關閉時不用） */
  offenseLevel?: number;
  defenseLevel?: number;
  /** 模組欄位：斬突打抗性等級 */
  resist?: Partial<Record<DamageType, keyof ResistTiers>>;
}

export interface ResistTiers {
  fatal: number;
  weak: number;
  normal: number;
  endure: number;
  ineffective: number;
  immune: number;
}

/** 戰鬥中會變的單位數值 */
export interface UnitState {
  id: string;
  hp: number;
  sp: number;
  shield: number;
  /** 剩下還沒用掉的失衡閾值（%） */
  thresholds: number[];
  /** 0＝沒失衡；1、2、3＝失衡、失衡+、失衡++ */
  staggerLevel: number;
  /** 失衡到哪一回合結束才恢復 */
  staggerUntilTurn: number | null;
  /** 恐慌預約：下回合開始生效 */
  panicPending: boolean;
  /** 這回合恐慌中 */
  panicked: boolean;
  /** 這回合低落中 */
  lowMorale: boolean;
  dead: boolean;
  /** 本回合不能再行動（失衡、恐慌、效果） */
  actionsCancelled: boolean;
  /** 基本數值修正（KP 或效果直接改的）；狀態詞條的修正另外即時算 */
  mods: Modifiers;
  /** 身上的狀態：狀態 id → 強度、層數 */
  statuses: Record<string, StatusStack>;
  /** 下回合開始才發放的狀態 */
  pending: { status: string; potency: number; count: number; source?: string }[];
  /** 計數器（本回合／整場） */
  counters: Record<string, number>;
  /** 每回合開始清零的計數器名稱 */
  turnCounters: string[];
  /** 自訂資源，例如彈藥 */
  resources: Record<string, number>;
  /** 被動觸發次數：積木 key → 本回合、整場次數 */
  triggers: Record<string, { turn: number; n: number; total: number }>;
}

export interface StatusStack {
  potency: number;
  count: number;
  /** 最後施加的人 */
  source?: string;
}

export interface Modifiers {
  /** 傷害增加層數 */
  damageUp: number;
  /** 傷害減少層數 */
  damageDown: number;
  /** 易損層數 */
  fragile: number;
  /** 守護層數 */
  protection: number;
  /** 暴擊率（0～1），呼吸＝強度 × 5% */
  critChance: number;
  /** 暴擊額外加成（加在 0.2 上） */
  critBonus: number;
  /** 威力修正 */
  basePower: number;
  coinPower: number;
  clashPower: number;
  finalPower: number;
  /** 速度加減（加速、束縛） */
  speed: number;
}

export function emptyModifiers(): Modifiers {
  return {
    damageUp: 0,
    damageDown: 0,
    fragile: 0,
    protection: 0,
    critChance: 0,
    critBonus: 0,
    basePower: 0,
    coinPower: 0,
    clashPower: 0,
    finalPower: 0,
    speed: 0,
  };
}

// ---------- 狀態詞條 ----------

export type ModKey = keyof Modifiers;

export interface StatusDef {
  id: string;
  name: string;
  /** 強度與層數上限（不填用設定檔） */
  cap?: number;
  /** turn＝回合結束時移除（例如易損、加速） */
  duration?: 'turn';
  /** 只看強度、不看層數（層數永遠當 1） */
  potencyOnly?: boolean;
  /** 這個狀態造成的固定傷害算「狀態傷害」（可被狀態傷害修正影響） */
  damaging?: boolean;
  /** 狀態傷害不會觸發失衡（例如流血） */
  noStagger?: boolean;
  /** 給數值修正；算式裡可用 potency、count */
  mods?: Partial<Record<ModKey, Expr>>;
  /** 只對某些傷害類型生效（例如斬擊易損） */
  damageTypes?: DamageType[];
  /** 擁有者只能被施加這個狀態的人打（例如獵物標記）；施加者倒下後失效 */
  onlyBySource?: boolean;
  /** 觸發規則 */
  blocks?: Block[];
  description?: string;
}

// ---------- COC 角卡 ----------

export interface CocWeapon {
  name: string;
  /** 傷害骰，例如 "1D4"、"2D6+4" */
  damage: string;
  /** 近戰武器才加體格 */
  melee: boolean;
}

export interface CocAttackBinding {
  /** 1、2、3 */
  tier: 1 | 2 | 3;
  name?: string;
  /** 綁定的技能名稱，例如「格鬥（鬥毆）」 */
  skillName: string;
  /** 技能值 P */
  skillValue: number;
  weapon: CocWeapon;
  damageType?: DamageType;
}

export interface CocSheet {
  STR: number;
  CON: number;
  SIZ: number;
  DEX: number;
  POW?: number;
  SAN?: number;
  /** 閃避技能值 */
  dodge?: number;
  /** 格鬥技能值（反擊用） */
  fighting?: number;
  /** 反擊用的武器，不填就用拳頭 1D3 */
  fightingWeapon?: CocWeapon;
}

export interface PcEntry {
  id: string;
  name: string;
  coc: CocSheet;
  attacks: CocAttackBinding[];
  defense: DefenseKind;
}

// ---------- 技能組（轉階段、換技能組用，issue #15） ----------

export interface SkillSet {
  id: string;
  name?: string;
  /** 這組的攻擊技能 id */
  skills: string[];
  /** 這組啟用時才有效的被動 */
  passives?: Block[];
}

// ---------- 內容包 ----------

export interface ContentPack {
  meta: {
    name: string;
    version?: string;
    /** 覆寫設定檔的值，只寫想改的 */
    settings?: unknown;
  };
  skills: AttackSkill[];
  defenses: DefenseSkill[];
  units: UnitDef[];
  pcs?: PcEntry[];
  /** 自訂狀態或內建狀態的變體（同 id 會蓋過內建） */
  statuses?: StatusDef[];
  /** 技能組（轉階段用） */
  skillSets?: SkillSet[];
  /** 關卡：每場要出場的敵人 */
  encounters?: Encounter[];
}

export interface Encounter {
  id: string;
  name: string;
  description?: string;
  /** 出場敵人的單位 id（依順序） */
  enemies: string[];
  /** 建議的 PL 單位 id（KP 開戰時可以改） */
  allies?: string[];
}
