// 資料模型（issue #4）
//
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
  /** 這枚硬幣專屬的效果（被動積木，issue #11 才會用到） */
  effects?: unknown[];
}

export interface SkillTraits {
  /** 無視速度也能攔截拚點 */
  ignoreSpeedForClash?: boolean;
  /** 無法被防禦（不觸發對方的防禦技能） */
  undefendable?: boolean;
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
  /** 技能效果（被動積木，issue #11） */
  effects?: unknown[];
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
  effects?: unknown[];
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
  /** 被動（積木，issue #11） */
  passives?: unknown[];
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
  /** 數值修正；之後由狀態詞條（issue #12）每回合算好填進來 */
  mods: Modifiers;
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
  };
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
}
