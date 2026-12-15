// 線上房間（issue #18、#19）
// KP 端是唯一能改戰鬥的人：PL 只送「宣告」（想用哪個技能打誰），KP 端檢查後套用。
//
// 資料庫裡的樣子（全部在 rooms/<房號>/ 底下）：
//   kp            { uid, token }          誰是 KP（拿 KP 連結的鑰匙才能改）
//   secret        { kpToken, seats, battle }  只有 KP 讀得到：鑰匙與完整戰鬥紀錄（斷線重開用）
//   pub           { view }                大家都讀得到：公開畫面（JSON 字串），只有 KP 能寫
//   claims/<單位> { uid, token }          PL 用連結裡的鑰匙認領自己的角色
//   decls/<單位>  JSON 字串                PL 的宣告，只有認領的 PL（和 KP）能寫
import type { Plan } from '../engine';
import { parseBattle, Session } from '../ui/session';
import type { Backend } from './backend';
import { buildView, type DeclStatus, type PublicView } from './view';

export interface Decl {
  /** 宣告時看到的回合 */
  turn: number;
  /** 送出時間，KP 端用來分辨是不是新的一次送出 */
  at: number;
  /** 行動格 id → 計畫 */
  plans: Record<string, Plan>;
}

export function newToken(len = 20): string {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => abc[b % abc.length]).join('');
}

// ---------- 連結 ----------

export type RoomLink = { room: string; kp: string } | { room: string; seat: string; key: string };

export function kpLink(base: string, room: string, token: string): string {
  return `${base}#room=${room}&kp=${token}`;
}

export function seatLink(base: string, room: string, seat: string, token: string): string {
  return `${base}#room=${room}&seat=${encodeURIComponent(seat)}&key=${token}`;
}

/** 從網址的 #… 讀出房間連結；不是房間連結就回傳 null */
export function parseRoomLink(hash: string): RoomLink | null {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const room = p.get('room');
  if (!room || !/^[a-z0-9]+$/.test(room)) return null;
  const kp = p.get('kp');
  if (kp) return { room, kp };
  const seat = p.get('seat');
  const key = p.get('key');
  if (seat && key) return { room, seat, key };
  return null;
}

function parseJson<T>(v: unknown): T | null {
  if (typeof v !== 'string') return null;
  try {
    return JSON.parse(v) as T;
  } catch {
    return null;
  }
}

function samePlan(a: Plan | null, b: Plan): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ---------- KP 端 ----------

export interface SeatInfo {
  unit: string;
  name: string;
  token: string;
  /** 有沒有人用這個連結進來過 */
  claimed: boolean;
  /** 最近一次宣告的處理結果 */
  status: DeclStatus | null;
}

export class KpRoom {
  private stops: (() => void)[] = [];
  private publishQueued = false;
  private claims: Record<string, unknown> = {};
  declStatus: Record<string, DeclStatus> = {};
  private seen: Record<string, number> = {};
  /** 畫面要重畫時呼叫 */
  onUpdate: () => void = () => {};
  /** 寫入失敗（斷線、沒權限）時的訊息 */
  lastError = '';
  connected = true;

  private constructor(
    readonly be: Backend,
    readonly room: string,
    readonly ses: Session,
    readonly kpToken: string,
    readonly seatTokens: Record<string, string>,
  ) {}

  /** 開新房間：目前這場戰鬥的每個我方單位各一個 PL 連結 */
  static async create(be: Backend, ses: Session): Promise<KpRoom> {
    const room = newToken(12);
    const kpToken = newToken();
    const s = ses.state;
    const seats = Object.fromEntries(s.order.filter((id) => s.defs[id]!.side === 'ally').map((id) => [id, newToken()]));
    await be.set(`rooms/${room}`, {
      kp: { uid: be.uid, token: kpToken },
      secret: { kpToken, seats, battle: JSON.stringify(ses.battle) },
      pub: { view: JSON.stringify(buildView(ses)), created: Date.now() },
    });
    return new KpRoom(be, room, ses, kpToken, seats);
  }

  /** 用 KP 連結回到房間（換電腦、重開瀏覽器）：從雲端拿回完整戰鬥 */
  static async join(be: Backend, room: string, kpToken: string): Promise<KpRoom> {
    await be.set(`rooms/${room}/kp`, { uid: be.uid, token: kpToken });
    const secret = (await be.get(`rooms/${room}/secret`)) as { seats?: Record<string, string>; battle?: string } | null;
    if (!secret?.battle) throw new Error('找不到這個房間的戰鬥紀錄');
    const kr = new KpRoom(be, room, new Session(parseBattle(secret.battle)), kpToken, secret.seats ?? {});
    return kr;
  }

  start(): void {
    const changed = () => this.queuePublish();
    this.ses.listeners.add(changed);
    this.stops.push(() => this.ses.listeners.delete(changed));
    this.stops.push(
      this.be.watch(
        `rooms/${this.room}/claims`,
        (v) => {
          this.claims = (v as Record<string, unknown>) ?? {};
          this.onUpdate();
        },
        (e) => this.fail(e),
      ),
      this.be.watch(`rooms/${this.room}/decls`, (v) => this.onDecls((v as Record<string, unknown>) ?? {}), (e) => this.fail(e)),
      this.be.watchConnected((c) => {
        this.connected = c;
        if (c) this.queuePublish();
        this.onUpdate();
      }),
    );
  }

  stop(): void {
    for (const f of this.stops.splice(0)) f();
  }

  seats(): SeatInfo[] {
    const s = this.ses.state;
    return Object.entries(this.seatTokens).map(([unit, token]) => ({
      unit,
      name: s.defs[unit]?.name ?? unit,
      token,
      claimed: !!this.claims[unit],
      status: this.declStatus[unit] ?? null,
    }));
  }

  private fail(e: unknown): void {
    this.lastError = (e as Error).message;
    this.onUpdate();
  }

  private queuePublish(): void {
    if (this.publishQueued) return;
    this.publishQueued = true;
    queueMicrotask(() => {
      this.publishQueued = false;
      void this.publish();
    });
  }

  /** 把目前的戰鬥寫回雲端：公開畫面給 PL，完整紀錄給 KP 自己備份 */
  async publish(): Promise<void> {
    try {
      await Promise.all([
        this.be.set(`rooms/${this.room}/pub/view`, JSON.stringify(buildView(this.ses, this.declStatus))),
        this.be.set(`rooms/${this.room}/secret/battle`, JSON.stringify(this.ses.battle)),
      ]);
      this.lastError = '';
    } catch (e) {
      this.lastError = `同步失敗：${(e as Error).message}`;
    }
    this.onUpdate();
  }

  /** PL 的宣告到了：檢查後套用（KP 之後按結算） */
  private onDecls(all: Record<string, unknown>): void {
    let touched = false;
    for (const [seat, raw] of Object.entries(all)) {
      const d = parseJson<Decl>(raw);
      if (!d || typeof d.at !== 'number' || this.seen[seat] === d.at) continue;
      this.seen[seat] = d.at;
      this.declStatus[seat] = { turn: d.turn, at: d.at, ...this.apply(seat, d) };
      touched = true;
    }
    if (touched) {
      this.queuePublish();
      this.onUpdate();
    }
  }

  /** 把一位 PL 的宣告變成「排技能」動作；只能排自己角色的格子 */
  apply(seat: string, d: Decl): { ok: boolean; message: string } {
    const s = this.ses.state;
    if (s.result !== 'ongoing') return { ok: false, message: '戰鬥已經結束了' };
    if (s.turnState.phase !== 'planning') return { ok: false, message: '現在不是排技能的時候，等 KP 開始下一回合' };
    if (d.turn !== s.turn) return { ok: false, message: `這是第 ${d.turn} 回合的宣告，現在是第 ${s.turn} 回合，請重新送出` };
    const errors: string[] = [];
    let n = 0;
    for (const [slotId, plan] of Object.entries(d.plans ?? {})) {
      const sl = this.ses.state.turnState.slots.find((x) => x.id === slotId);
      if (!sl || sl.unit !== seat) {
        errors.push(`${slotId} 不是你的行動格`);
        continue;
      }
      if (samePlan(sl.plan, plan)) {
        n++;
        continue;
      }
      const err = this.ses.do({ type: 'plan', slot: slotId, plan });
      if (err) errors.push(err);
      else n++;
    }
    if (errors.length) return { ok: false, message: errors.join('；') };
    return { ok: true, message: `KP 端已收到（${n} 格）` };
  }
}

// ---------- PL 端 ----------

export class PlRoom {
  view: PublicView | null = null;
  myDecl: Decl | null = null;
  connected = true;
  lastError = '';
  onUpdate: () => void = () => {};
  private stops: (() => void)[] = [];

  private constructor(
    readonly be: Backend,
    readonly room: string,
    readonly seat: string,
  ) {}

  static async join(be: Backend, room: string, seat: string, key: string): Promise<PlRoom> {
    try {
      await be.set(`rooms/${room}/claims/${seat}`, { uid: be.uid, token: key });
    } catch {
      throw new Error('這個連結進不去：可能房間已經關了，或連結不完整。請跟 KP 要一次新的連結。');
    }
    return new PlRoom(be, room, seat);
  }

  start(): void {
    this.stops.push(
      this.be.watch(
        `rooms/${this.room}/pub/view`,
        (v) => {
          this.view = parseJson<PublicView>(v);
          this.onUpdate();
        },
        (e) => this.fail(e),
      ),
      this.be.watch(
        `rooms/${this.room}/decls/${this.seat}`,
        (v) => {
          this.myDecl = parseJson<Decl>(v);
          this.onUpdate();
        },
        (e) => this.fail(e),
      ),
      this.be.watchConnected((c) => {
        this.connected = c;
        this.onUpdate();
      }),
    );
  }

  stop(): void {
    for (const f of this.stops.splice(0)) f();
  }

  private fail(e: unknown): void {
    this.lastError = (e as Error).message;
    this.onUpdate();
  }

  /** 送出宣告（可以重送，KP 端以最後一次為準） */
  async submit(plans: Record<string, Plan>): Promise<string | null> {
    if (!this.view) return '還沒收到戰鬥畫面';
    const d: Decl = { turn: this.view.turn, at: Date.now(), plans };
    try {
      await this.be.set(`rooms/${this.room}/decls/${this.seat}`, JSON.stringify(d));
      return null;
    } catch (e) {
      return `送不出去：${(e as Error).message}`;
    }
  }

  /** 我這次送出的宣告，KP 端處理了沒 */
  myStatus(): DeclStatus | null {
    const st = this.view?.decls[this.seat];
    if (!st || !this.myDecl || st.at !== this.myDecl.at) return null;
    return st;
  }
}
