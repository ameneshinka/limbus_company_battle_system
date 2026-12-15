// KP 戰鬥畫面上的「線上房間」區塊（issue #18）：開房、PL 連結、誰進來了、誰送出宣告
import type { Backend } from '../net/backend';
import { KpRoom, kpLink, seatLink } from '../net/room';
import { h } from './dom';
import type { Session } from './session';

let room: KpRoom | null = null;
let busy = false;
let error = '';
let redraw: () => void = () => {};

/** 測試可以換掉；正式上線時第一次用到才載入 Firebase */
export let connect: (role?: 'kp' | 'pl') => Promise<Backend> = async (role = 'kp') => (await import('../net/firebase')).connectFirebase(role);
export function setConnect(f: (role?: 'kp' | 'pl') => Promise<Backend>): void {
  connect = f;
}

export function currentRoom(): KpRoom | null {
  return room;
}

/** 用 KP 連結回到房間時呼叫 */
export function adoptRoom(r: KpRoom): void {
  room?.stop();
  room = r;
  r.onUpdate = () => safeRedraw();
  r.start();
}

/** 離開戰鬥畫面（回開戰設定）時呼叫：停止同步，房間資料留在雲端 */
export function leaveRoom(): void {
  room?.stop();
  room = null;
  error = '';
}

/** 雲端有更新就重畫；但使用者正打開下拉選單時，等選完再重畫，免得選單被關掉 */
export function safeRedraw(f: () => void = redraw): void {
  const a = typeof document !== 'undefined' ? document.activeElement : null;
  if (a instanceof HTMLSelectElement && a.isConnected) {
    a.addEventListener('blur', () => f(), { once: true });
    return;
  }
  f();
}

export function siteBase(): string {
  return location.origin + location.pathname;
}

function copyBox(url: string) {
  const input = h('input', { class: 'link', readOnly: true, value: url, onfocus: (e: Event) => (e.target as HTMLInputElement).select() });
  return h(
    'span',
    { class: 'copy' },
    input,
    h(
      'button',
      {
        class: 'small',
        onclick: async (e: Event) => {
          const b = e.target as HTMLButtonElement;
          try {
            await navigator.clipboard.writeText(url);
            b.textContent = '已複製';
          } catch {
            input.select();
            b.textContent = '請按 Ctrl+C';
          }
        },
      },
      '複製',
    ),
  );
}

export function onlinePanel(ses: Session, rerender: () => void): HTMLElement {
  redraw = rerender;
  if (room && room.ses !== ses) leaveRoom();
  if (!room) {
    return h(
      'section',
      { class: 'card online' },
      h('h2', {}, '線上房間'),
      h('p', { class: 'sub small-text' }, '開房後每位 PL 會拿到自己的連結，用手機或電腦打開就能看戰況、排自己的技能。只有你這邊能改血量和結算。'),
      h(
        'button',
        {
          disabled: busy,
          onclick: async () => {
            busy = true;
            error = '';
            rerender();
            try {
              const be = await connect();
              const r = await KpRoom.create(be, ses);
              adoptRoom(r);
              // 網址換成 KP 連結：重新整理也會回到這個房間
              history.replaceState(null, '', kpLink(siteBase(), r.room, r.kpToken));
            } catch (e) {
              const msg = (e as Error).message;
              error = /PERMISSION_DENIED/i.test(msg) ? '開房失敗：Firebase 資料庫還沒貼上這個網站的權限規則（Realtime Database → 規則）。' : `開房失敗：${msg}`;
            }
            busy = false;
            rerender();
          },
        },
        busy ? '連線中…' : '開線上房間（給 PL 連結）',
      ),
      error ? h('div', { class: 'error' }, error) : null,
    );
  }
  const r = room;
  const base = siteBase();
  return h(
    'section',
    { class: 'card online' },
    h('div', { class: 'row' }, h('h2', {}, '線上房間'), h('span', { class: `badge ${r.connected ? 'ok' : 'warn'}` }, r.connected ? '已連線' : '斷線中，重新連上後會自動同步')),
    r.lastError ? h('div', { class: 'error' }, r.lastError) : null,
    h(
      'table',
      { class: 'seats' },
      h('tr', {}, h('th', {}, '調查員'), h('th', {}, 'PL 連結'), h('th', {}, '狀態')),
      r.seats().map((st) =>
        h(
          'tr',
          {},
          h('td', {}, st.name),
          h('td', {}, copyBox(seatLink(base, r.room, st.unit, st.token))),
          h(
            'td',
            { class: st.status && !st.status.ok ? 'bad' : '' },
            !st.claimed ? '還沒進來' : !st.status ? '已進來' : st.status.ok ? (st.status.turn === ses.state.turn ? '已送出宣告' : '已進來') : `宣告沒套用：${st.status.message}`,
          ),
        ),
      ),
    ),
    h('p', { class: 'sub small-text' }, 'PL 送出的宣告會直接排進行動格，你看過後按「結算」。'),
    h('details', {}, h('summary', {}, 'KP 連結（換電腦或重開瀏覽器時用，不要給 PL）'), copyBox(kpLink(base, r.room, r.kpToken))),
  );
}
