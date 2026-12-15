// #17 KP 戰鬥畫面背後的邏輯（不測 DOM）：一鍵按鈕、回上一步、改骰子、紀錄格式、戰後建議
import { describe, expect, it } from 'vitest';
import { replay, suggestedCocHpLoss, def } from '../src/engine';
import { SAMPLE_PACK, SAMPLE_ENCOUNTERS } from '../src/content/samples';
import { EXAMPLE_PC } from '../src/ui/setup';
import { setupBattle, withCocPcs } from '../src/content/autoplay';
import { Session, parseBattle } from '../src/ui/session';
import { autoTurn, declareEnemies, autoAllies } from '../src/ui/actions';
import { describeAction, describeEvent } from '../src/ui/format';

const PCS = ['lin', 'su', 'chen', 'wang'];
function start(enc: string, seed: number) {
  const ids = [...PCS, ...SAMPLE_ENCOUNTERS[enc]!.enemies];
  return new Session(setupBattle(SAMPLE_PACK, ids, seed));
}

describe('KP 單機戰鬥（#17）', () => {
  for (const enc of Object.keys(SAMPLE_ENCOUNTERS)) {
    it(`用「自動打一回合」能把 ${enc} 打完，紀錄可重播`, () => {
      const ses = start(enc, 7);
      let n = 0;
      while (ses.state.result === 'ongoing' && n < 40) {
        expect(autoTurn(ses)).toBeNull();
        n++;
      }
      expect(ses.state.result).not.toBe('ongoing');
      expect(replay(ses.battle).state).toEqual(ses.state);
      // 每一步都能寫成中文
      ses.battle.log.forEach((e, i) => expect(describeAction(ses.states[i]!, e.action)).toBeTruthy());
      for (let i = 0; i < ses.steps.length; i++) for (const ev of ses.steps[i]!.events) describeEvent(ses.states[i + 1]!, ev);
    });
  }

  it('手動按鈕的順序：開始 → 敵人宣告 → PC 排 → 結算 → 結束回合', () => {
    const ses = start('watcher', 11);
    expect(ses.do({ type: 'turnStart' })).toBeNull();
    expect(ses.state.turnState.phase).toBe('planning');
    expect(declareEnemies(ses)).toBeNull();
    expect(declareEnemies(ses)).toBeNull(); // 按兩次不會出錯
    expect(autoAllies(ses)).toBeNull();
    expect(ses.state.turnState.slots.every((x) => x.plan || ses.state.units[x.unit]!.dead)).toBe(true);
    expect(ses.do({ type: 'resolveTurn' })).toBeNull();
    expect(ses.state.turnState.phase).toBe('resolved');
    expect(ses.do({ type: 'turnEnd' })).toBeNull();
  });

  it('錯誤的動作不會留下紀錄，回上一步會回到前一個狀態', () => {
    const ses = start('herald', 6);
    expect(ses.do({ type: 'resolveTurn' })).toBeTruthy();
    expect(ses.battle.log).toHaveLength(0);
    ses.do({ type: 'turnStart' });
    const before = ses.state;
    declareEnemies(ses);
    const n = ses.battle.log.length;
    ses.undo();
    expect(ses.battle.log).toHaveLength(n - 1);
    while (ses.battle.log.length > 1) ses.undo();
    expect(ses.state).toEqual(before);
  });

  it('KP 改骰子：之後全部重算，跟從頭重播一致', () => {
    const ses = start('dancer', 3);
    for (let i = 0; i < 2; i++) autoTurn(ses);
    const i = ses.steps.findIndex((st) => st.rolls.some((r) => r.kind === 'coin'));
    const r = ses.steps[i]!.rolls.find((x) => x.kind === 'coin')!;
    const err = ses.override(i, r.index, r.value ? 0 : 1);
    if (err) {
      expect(err).toContain('接不上');
    } else {
      expect(ses.steps[i]!.rolls.find((x) => x.index === r.index)!.value).toBe(r.value ? 0 : 1);
      expect(replay(ses.battle).state).toEqual(ses.state);
    }
  });

  it('KP 修改數值與加狀態', () => {
    const ses = start('watcher', 11);
    ses.do({ type: 'turnStart' });
    expect(ses.do({ type: 'kpSet', unit: 'watcher', field: 'hp', value: 100 })).toBeNull();
    expect(ses.state.units.watcher!.hp).toBe(100);
    expect(ses.do({ type: 'addStatus', unit: 'lin', status: 'overheat', potency: 2, count: 1 })).toBeNull();
    expect(ses.state.units.lin!.statuses.overheat).toBeTruthy();
  });

  it('匯出的紀錄檔能讀回來', () => {
    const ses = start('herald', 6);
    autoTurn(ses);
    const back = new Session(parseBattle(JSON.stringify(ses.battle)));
    expect(back.state).toEqual(ses.state);
    expect(() => parseBattle('{"format":"x"}')).toThrow('戰鬥紀錄檔');
  });

  it('匯入 COC 角卡也能開戰', () => {
    const pack = withCocPcs(SAMPLE_PACK, [EXAMPLE_PC]);
    const id = EXAMPLE_PC.id;
    const ses = new Session(setupBattle(pack, [id, 'watcher'], 1));
    expect(def(ses.state, id).side).toBe('ally');
    expect(autoTurn(ses)).toBeNull();
  });

  it('戰後建議扣耐久', () => {
    const ses = start('watcher', 11);
    while (ses.state.result === 'ongoing') autoTurn(ses);
    const lost = ses.battle.initial.units.lin!.hp - ses.state.units.lin!.hp;
    expect(suggestedCocHpLoss(Math.max(0, lost), ses.state.settings)).toBeGreaterThanOrEqual(0);
  });
});
