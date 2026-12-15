// 線上房間用的資料庫介面。正式上線用 Firebase（firebase.ts），測試用 MemoryBackend。
// 所有資料都存成字串（JSON），避免 Firebase 對陣列、空值、鍵名的限制。

export interface Backend {
  /** 這個瀏覽器的匿名使用者 id */
  readonly uid: string;
  get(path: string): Promise<unknown>;
  set(path: string, value: unknown): Promise<void>;
  /** 監看一個位置；回傳取消監看的函式。沒有權限時呼叫 onError */
  watch(path: string, cb: (value: unknown) => void, onError?: (e: Error) => void): () => void;
  /** 連線狀態（斷線、重新連上） */
  watchConnected(cb: (connected: boolean) => void): () => void;
}

export class PermissionError extends Error {
  constructor(path: string) {
    super(`沒有權限：${path}`);
  }
}

// ---------- 測試用：存在記憶體裡、照 database.rules.json 同樣的權限規則 ----------

type Tree = Record<string, unknown>;

interface Watcher {
  path: string;
  cb: (v: unknown) => void;
  uid: string;
}

/** 一個假的「雲端」：多個 MemoryBackend 共用，模擬不同瀏覽器 */
export class MemoryCloud {
  data: Tree = {};
  watchers: Watcher[] = [];
  private seq = 0;

  connect(uid = `u${++this.seq}`): MemoryBackend {
    return new MemoryBackend(this, uid);
  }

  read(path: string): unknown {
    let cur: unknown = this.data;
    for (const k of split(path)) {
      if (!cur || typeof cur !== 'object') return null;
      cur = (cur as Tree)[k];
    }
    return cur === undefined ? null : clone(cur);
  }

  write(path: string, value: unknown): void {
    const keys = split(path);
    let cur = this.data;
    for (const k of keys.slice(0, -1)) {
      if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
      cur = cur[k] as Tree;
    }
    const lastKey = keys[keys.length - 1]!;
    if (value === null || value === undefined) delete cur[lastKey];
    else cur[lastKey] = clone(value);
    for (const w of this.watchers) {
      if (related(w.path, path) && canRead(this, w.uid, w.path)) w.cb(this.read(w.path));
    }
  }
}

export class MemoryBackend implements Backend {
  constructor(
    private cloud: MemoryCloud,
    readonly uid: string,
  ) {}

  async get(path: string): Promise<unknown> {
    if (!canRead(this.cloud, this.uid, path)) throw new PermissionError(path);
    return this.cloud.read(path);
  }

  async set(path: string, value: unknown): Promise<void> {
    if (!canWrite(this.cloud, this.uid, path, value)) throw new PermissionError(path);
    this.cloud.write(path, value);
  }

  watch(path: string, cb: (v: unknown) => void, onError?: (e: Error) => void): () => void {
    if (!canRead(this.cloud, this.uid, path)) {
      onError?.(new PermissionError(path));
      return () => {};
    }
    const w: Watcher = { path, cb, uid: this.uid };
    this.cloud.watchers.push(w);
    cb(this.cloud.read(path));
    return () => {
      this.cloud.watchers = this.cloud.watchers.filter((x) => x !== w);
    };
  }

  watchConnected(cb: (connected: boolean) => void): () => void {
    cb(true);
    return () => {};
  }
}

function split(path: string): string[] {
  return path.split('/').filter(Boolean);
}

function related(a: string, b: string): boolean {
  const x = split(a).join('/');
  const y = split(b).join('/');
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

function clone<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

// 下面兩個函式照 database.rules.json 寫：改規則時兩邊要一起改

function isKp(c: MemoryCloud, uid: string, room: string): boolean {
  return c.read(`rooms/${room}/kp/uid`) === uid;
}

function canRead(c: MemoryCloud, uid: string, path: string): boolean {
  const [top, room, part, seat] = split(path);
  if (top !== 'rooms' || !room || !part) return false;
  if (part === 'pub') return true;
  if (part === 'kp') return c.read(`rooms/${room}/kp/uid`) === uid;
  if (part === 'secret') return isKp(c, uid, room);
  if (part === 'claims' || part === 'decls') {
    if (isKp(c, uid, room)) return true;
    return !!seat && c.read(`rooms/${room}/claims/${seat}/uid`) === uid;
  }
  return false;
}

function canWrite(c: MemoryCloud, uid: string, path: string, value: unknown): boolean {
  const [top, room, part, seat, ...rest] = split(path);
  if (top !== 'rooms' || !room) return false;
  const v = value as Tree | null;
  if (!part) {
    // 開房：房間不存在時才能寫整個房間；要把自己寫成 KP，鑰匙要對得上
    if (c.read(`rooms/${room}`) !== null) return false;
    const kp = v?.kp as Tree | undefined;
    const secret = v?.secret as Tree | undefined;
    return kp?.uid === uid && typeof kp.token === 'string' && kp.token === secret?.kpToken;
  }
  if (part === 'kp') return !seat && v?.uid === uid && typeof v.token === 'string' && v.token === c.read(`rooms/${room}/secret/kpToken`);
  if (part === 'secret' || part === 'pub') return isKp(c, uid, room);
  if (part === 'claims') return !!seat && rest.length === 0 && v?.uid === uid && typeof v.token === 'string' && v.token === c.read(`rooms/${room}/secret/seats/${seat}`);
  if (part === 'decls') {
    if (!seat || rest.length) return false;
    if (value !== null && (typeof value !== 'string' || value.length >= 20000)) return false;
    return isKp(c, uid, room) || c.read(`rooms/${room}/claims/${seat}/uid`) === uid;
  }
  return false;
}
