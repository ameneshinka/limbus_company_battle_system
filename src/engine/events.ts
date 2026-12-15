// 結算時發生的事，給紀錄、KP 畫面、測試看

export type BattleEvent =
  | { kind: 'coin'; unit: string; label: string; heads: boolean; rollIndex: number }
  | { kind: 'clashStart'; a: string; b: string; aSkill: string; bSkill: string }
  | { kind: 'clashExchange'; n: number; aPower: number; bPower: number; winner: string | null }
  | { kind: 'coinBroken'; unit: string; coinIndex: number; unbreakable: boolean }
  | { kind: 'clashEnd'; winner: string; loser: string; clashCount: number }
  | { kind: 'attackStart'; attacker: string; target: string; skill: string; coins: number }
  | { kind: 'hit'; attacker: string; target: string; coinIndex: number; power: number; damage: number; toShield: number; toHp: number; crit: boolean }
  | { kind: 'evade'; target: string; coinIndex: number; evadePower: number; attackPower: number; success: boolean }
  | { kind: 'shield'; unit: string; amount: number }
  | { kind: 'counter'; unit: string; target: string; skill: string }
  | { kind: 'stagger'; unit: string; level: number; thresholdPct: number }
  | { kind: 'staggerRecover'; unit: string }
  | { kind: 'sanity'; unit: string; delta: number; sp: number; reason: string }
  | { kind: 'panic'; unit: string }
  | { kind: 'lowMorale'; unit: string }
  | { kind: 'death'; unit: string; by: string | null }
  | { kind: 'fixedDamage'; unit: string; amount: number; source: string }
  | { kind: 'turnStart'; turn: number }
  | { kind: 'turnEnd'; turn: number }
  | { kind: 'battleEnd'; result: 'allyWin' | 'enemyWin' }
  | { kind: 'kpEdit'; unit: string; field: string; from: unknown; to: unknown }
  /** 狀態的強度或次數有變（新施加、增減、消失都算）；prev 是變動前，0／0＝原本沒有 */
  | { kind: 'status'; unit: string; status: string; potency: number; count: number; prevPotency: number; prevCount: number }
  /** 計數器的值有變 */
  | { kind: 'counterChange'; unit: string; counter: string; from: number; to: number }
  /** 資源的值有變 */
  | { kind: 'resourceChange'; unit: string; resource: string; from: number; to: number; reason?: string }
  | { kind: 'heal'; unit: string; amount: number }
  | { kind: 'flow'; unit: string; effect: string }
  | { kind: 'speed'; slot: string; unit: string; speed: number }
  | { kind: 'note'; text: string };
