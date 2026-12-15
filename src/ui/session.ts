// 一場戰鬥的工作階段：紀錄＋每一步之後的狀態（快取，避免每次重算整場）
import { overrideRoll, push, step, undo, type Action, type Battle, type BattleEvent, type BattleState, type RollRecord } from '../engine';

const SAVE_KEY = 'lcbs.battle';

export interface StepView {
  events: BattleEvent[];
  rolls: RollRecord[];
}

export class Session {
  battle: Battle;
  /** states[i]＝做完前 i 個動作後的狀態；states[0]＝初始 */
  states: BattleState[] = [];
  steps: StepView[] = [];
  /** 每次戰鬥有變化（做動作、回上一步、改骰子）就通知，線上房間用來同步 */
  listeners = new Set<() => void>();

  constructor(battle: Battle) {
    this.battle = battle;
    this.recompute(0);
  }

  get state(): BattleState {
    return this.states[this.states.length - 1]!;
  }

  /** 從第 from 個動作開始重算（覆寫骰子後用）；失敗會丟錯誤 */
  private recompute(from: number): void {
    const states = this.states.slice(0, from + 1);
    const steps = this.steps.slice(0, from);
    if (states.length === 0) states.push(this.battle.initial);
    for (let i = from; i < this.battle.log.length; i++) {
      const r = step(states[i]!, this.battle.log[i]!);
      states.push(r.state);
      steps.push({ events: r.events, rolls: r.rolls });
    }
    this.states = states;
    this.steps = steps;
  }

  /** 做一個動作。成功回傳 null，失敗回傳錯誤訊息（不會留下紀錄） */
  do(action: Action): string | null {
    try {
      const r = step(this.state, { action });
      this.battle = push(this.battle, { action });
      this.states.push(r.state);
      this.steps.push({ events: r.events, rolls: r.rolls });
      this.save();
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }

  canUndo(): boolean {
    return this.battle.log.length > 0;
  }

  undo(): void {
    if (!this.canUndo()) return;
    this.battle = undo(this.battle);
    this.states.pop();
    this.steps.pop();
    this.save();
  }

  /** KP 改第 entry 個動作裡第 roll 次擲骰的結果，之後的動作全部重算 */
  override(entry: number, roll: number, value: number): string | null {
    const before = { battle: this.battle, states: this.states, steps: this.steps };
    try {
      this.battle = overrideRoll(this.battle, entry, roll, value);
      this.recompute(entry);
      this.save();
      return null;
    } catch (e) {
      Object.assign(this, before);
      return `改了這顆骰子之後，後面的動作接不上：${(e as Error).message}。可以先回上一步到那一步，再改骰子。`;
    }
  }

  save(): void {
    for (const f of this.listeners) f();
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.battle));
    } catch {
      // 存不下就算了（例如無痕模式）
    }
  }

  static loadSaved(): Battle | null {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      return raw ? parseBattle(raw) : null;
    } catch {
      return null;
    }
  }

  static clearSaved(): void {
    localStorage.removeItem(SAVE_KEY);
  }
}

export function parseBattle(text: string): Battle {
  const b = JSON.parse(text) as Battle;
  if (!b || b.format !== 'clash-battle@1' || !b.initial || !Array.isArray(b.log)) throw new Error('這不是戰鬥紀錄檔（格式要是 clash-battle@1）');
  return b;
}
