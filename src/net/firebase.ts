// 正式上線用的資料庫：Firebase 即時資料庫＋匿名登入。
// 只有開線上房間或打開 PL 連結時才會載入（單機用不到就不下載）。
import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInAnonymously, type User } from 'firebase/auth';
import { get, getDatabase, onValue, ref, set, type Database } from 'firebase/database';
import type { Backend } from './backend';
import { FIREBASE_CONFIG } from './config';

const apps: Partial<Record<Role, FirebaseApp>> = {};

/** KP 和 PL 用不同的登入身分：同一台電腦開 PL 連結測試時，也會被當成另一個人（權限才分得開） */
export type Role = 'kp' | 'pl';

class FirebaseBackend implements Backend {
  constructor(
    private db: Database,
    readonly uid: string,
  ) {}

  async get(path: string): Promise<unknown> {
    return (await get(ref(this.db, path))).val();
  }

  async set(path: string, value: unknown): Promise<void> {
    await set(ref(this.db, path), value);
  }

  watch(path: string, cb: (v: unknown) => void, onError?: (e: Error) => void): () => void {
    return onValue(ref(this.db, path), (snap) => cb(snap.val()), (e) => onError?.(e));
  }

  watchConnected(cb: (connected: boolean) => void): () => void {
    return onValue(ref(this.db, '.info/connected'), (snap) => cb(snap.val() === true));
  }
}

function explain(e: unknown): Error {
  const code = (e as { code?: string }).code ?? '';
  if (code.includes('operation-not-allowed') || code.includes('admin-restricted')) return new Error('Firebase 還沒開「匿名」登入（Authentication → 登入方式 → 匿名）。');
  if (code.includes('unauthorized-domain')) return new Error('Firebase 還沒把這個網站加進「授權網域」（Authentication → 設定 → 授權網域）。');
  if (code.includes('network')) return new Error('連不上 Firebase，請檢查網路。');
  return new Error(`連不上 Firebase：${(e as Error).message}`);
}

export async function connectFirebase(role: Role = 'kp'): Promise<Backend> {
  const app = (apps[role] ??= role === 'kp' ? initializeApp(FIREBASE_CONFIG) : initializeApp(FIREBASE_CONFIG, 'pl'));
  const auth = getAuth(app);
  const user = await new Promise<User | null>((resolve) => {
    const off = onAuthStateChanged(auth, (u) => {
      off();
      resolve(u);
    });
  });
  let uid = user?.uid;
  if (!uid) {
    try {
      uid = (await signInAnonymously(auth)).user.uid;
    } catch (e) {
      throw explain(e);
    }
  }
  return new FirebaseBackend(getDatabase(app), uid);
}
