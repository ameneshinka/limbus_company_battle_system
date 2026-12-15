// 網站入口：開戰設定 ⇄ 戰鬥畫面；#editor 是內容包編輯器；#room=… 是線上房間的連結
import './style.css';
import type { ContentPack } from '../engine';
import { KpRoom, PlRoom, parseRoomLink, type RoomLink } from '../net/room';
import { renderBattle } from './battleview';
import { h } from './dom';
import { renderEditor } from './editor/editor';
import { adoptRoom, connect } from './online';
import { renderPl } from './plview';
import { renderSetup, useSetupPack } from './setup';
import type { Session } from './session';

const app = document.querySelector<HTMLDivElement>('#app')!;

function showSetup(): void {
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  renderSetup(app, showBattle, showEditor);
  window.scrollTo(0, 0);
}

function showBattle(ses: Session): void {
  ses.save();
  renderBattle(app, ses, showSetup);
  window.scrollTo(0, 0);
}

function showEditor(): void {
  if (location.hash !== '#editor') history.replaceState(null, '', '#editor');
  renderEditor(app, {
    toSetup: (pack?: ContentPack) => {
      if (pack) useSetupPack(pack);
      showSetup();
    },
  });
  window.scrollTo(0, 0);
}

async function openRoom(link: RoomLink): Promise<void> {
  app.replaceChildren(h('p', {}, '連線中…'));
  try {
    const be = await connect('kp' in link ? 'kp' : 'pl');
    if ('kp' in link) {
      const r = await KpRoom.join(be, link.room, link.kp);
      adoptRoom(r);
      showBattle(r.ses);
    } else {
      const pr = await PlRoom.join(be, link.room, link.seat, link.key);
      pr.start();
      renderPl(app, pr);
    }
  } catch (e) {
    app.replaceChildren(
      h('h1', {}, '進不了房間'),
      h('div', { class: 'error' }, (e as Error).message),
      h('button', { onclick: () => void openRoom(link) }, '再試一次'),
      h('button', { onclick: showSetup }, '回開戰設定'),
    );
  }
}

const link = parseRoomLink(location.hash);
if (link) void openRoom(link);
else if (location.hash === '#editor') showEditor();
else showSetup();
