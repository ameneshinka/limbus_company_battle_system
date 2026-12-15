// 網站入口：開戰設定 ⇄ 戰鬥畫面；#editor 是內容包編輯器
import './style.css';
import type { ContentPack } from '../engine';
import { renderBattle } from './battleview';
import { renderEditor } from './editor/editor';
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

if (location.hash === '#editor') showEditor();
else showSetup();
