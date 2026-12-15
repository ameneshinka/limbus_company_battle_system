// KP 單機戰鬥畫面（issue #17）：開戰設定 → 戰鬥畫面
import './style.css';
import { renderBattle } from './battleview';
import { renderSetup } from './setup';
import type { Session } from './session';

const app = document.querySelector<HTMLDivElement>('#app')!;

function showSetup(): void {
  renderSetup(app, showBattle);
  window.scrollTo(0, 0);
}

function showBattle(ses: Session): void {
  ses.save();
  renderBattle(app, ses, showSetup);
  window.scrollTo(0, 0);
}

showSetup();
