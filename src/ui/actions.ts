// 戰鬥畫面上的「一鍵」按鈕：都是一串普通動作，照順序丟給 Session
import { suggestPlans, type Action } from '../engine';
import { nextAllyPlan } from '../content/autoplay';
import type { Session } from './session';

/** 依序做一串動作；遇到錯誤就停，回傳錯誤訊息 */
export function doAll(ses: Session, list: Action[]): string | null {
  for (const a of list) {
    const e = ses.do(a);
    if (e) return e;
  }
  return null;
}

/** 敵人照輪替宣告（只排還沒排的格） */
export function declareEnemies(ses: Session): string | null {
  const planned = new Set(ses.state.turnState.slots.filter((x) => x.plan).map((x) => x.id));
  return doAll(
    ses,
    suggestPlans(ses.state, 'enemy')
      .filter((p) => !planned.has(p.slot))
      .map((p) => ({ type: 'plan', slot: p.slot, plan: p.plan })),
  );
}

/** PC 自動排（試打用，一次一格） */
export function autoAllies(ses: Session): string | null {
  for (let p = nextAllyPlan(ses.state); p; p = nextAllyPlan(ses.state)) {
    const e = ses.do({ type: 'plan', slot: p.slot, plan: p.plan });
    if (e) return e;
  }
  return null;
}

/** 自動打完一回合（從目前的階段接著做） */
export function autoTurn(ses: Session): string | null {
  const s = ses.state;
  if (s.result !== 'ongoing') return '戰鬥已經結束了';
  if (s.turnState.phase === 'resolved') {
    const e = ses.do({ type: 'turnEnd' });
    if (e) return e;
  }
  if (ses.state.result !== 'ongoing') return null;
  if (ses.state.turn === 0 || ses.state.turnState.phase === 'between') {
    const e = ses.do({ type: 'turnStart' });
    if (e) return e;
  }
  if (ses.state.result !== 'ongoing') return null;
  return declareEnemies(ses) ?? autoAllies(ses) ?? ses.do({ type: 'resolveTurn' });
}
