// 把引擎的事件和動作翻成給 KP 看的中文
import type { Action, BattleEvent, BattleState } from '../engine';

export function unitName(s: BattleState, id: string | null | undefined): string {
  if (!id) return '（無）';
  return s.defs[id]?.name ?? id;
}

/** 行動格 id（例如 watcher#2）→「千眼觀測者 第 2 格」 */
export function slotName(s: BattleState, slotId: string): string {
  const [u, n] = slotId.split('#');
  return `${unitName(s, u)} 第 ${n} 格`;
}

export function skillName(s: BattleState, id: string): string {
  return s.skills[id]?.name ?? s.defenses[id]?.name ?? id;
}

export function statusName(s: BattleState, id: string): string {
  return s.statusDefs[id]?.name ?? id;
}

const FIELD: Record<string, string> = { hp: '血量', sp: '理智', shield: '護盾', staggerLevel: '失衡等級', dead: '陣亡' };

export function describeAction(s: BattleState, a: Action): string {
  switch (a.type) {
    case 'turnStart':
      return `開始第 ${s.turn + 1} 回合`;
    case 'turnEnd':
      return '結束回合';
    case 'resolveTurn':
      return '結算';
    case 'plan':
      if (a.plan.kind === 'skill') return `${slotName(s, a.slot)}：${skillName(s, a.plan.skill)} → ${slotName(s, a.plan.target)}`;
      if (a.plan.kind === 'defense') return `${slotName(s, a.slot)}：防禦「${skillName(s, a.plan.defense)}」`;
      return `${slotName(s, a.slot)}：不行動`;
    case 'setSpeed':
      return `KP 把 ${slotName(s, a.slot)} 的速度改成 ${a.speed}`;
    case 'kpSet':
      return `KP 把 ${unitName(s, a.unit)} 的${FIELD[a.field] ?? a.field}改成 ${String(a.value)}`;
    case 'addStatus':
      return `KP 給 ${unitName(s, a.unit)} ${statusName(s, a.status)} ${a.potency}／${a.count}`;
    case 'fixedDamage':
      return `KP 對 ${unitName(s, a.unit)} 造成 ${a.amount} 點傷害（${a.source}）`;
    case 'clash':
      return `手動拚點：${unitName(s, a.a.unit)} 對 ${unitName(s, a.b.unit)}`;
    case 'attack':
      return `手動攻擊：${unitName(s, a.attacker)} → ${unitName(s, a.target)}`;
    case 'armDefense':
      return `${unitName(s, a.unit)} 準備防禦「${skillName(s, a.defense)}」`;
    case 'pickCard':
      return `${unitName(s, a.unit)} 拿牌「${skillName(s, a.skill)}」`;
    case 'enhance':
      return `${unitName(s, a.unit)} 強化成「${skillName(s, a.skill)}」`;
    case 'note':
      return `備註：${a.text}`;
  }
}

/** 一個事件 → 一行文字；不值得顯示的回傳 null */
export function describeEvent(s: BattleState, e: BattleEvent): string | null {
  const n = (id: string | null | undefined) => unitName(s, id);
  switch (e.kind) {
    case 'coin':
      return null; // 擲骰另外列在「擲骰」裡
    case 'clashStart':
      return `⚔ 拚點：${n(e.a)}「${e.aSkill}」 對 ${n(e.b)}「${e.bSkill}」`;
    case 'clashExchange':
      return `　第 ${e.n} 次比威力 ${e.aPower} 對 ${e.bPower}${e.winner ? `，${n(e.winner)} 勝` : '，平手重擲'}`;
    case 'coinBroken':
      return `　${n(e.unit)} 的第 ${e.coinIndex + 1} 枚硬幣${e.unbreakable ? '（不可碎）用掉了' : '碎了'}`;
    case 'clashEnd':
      return `　拚點結束：${n(e.winner)} 勝（拚了 ${e.clashCount} 次）`;
    case 'attackStart':
      return `🗡 ${n(e.attacker)} 用「${e.skill}」攻擊 ${n(e.target)}（${e.coins} 枚硬幣）`;
    case 'hit':
      return `　命中 ${n(e.target)}：威力 ${e.power}，傷害 ${e.damage}${e.toShield ? `（護盾吸收 ${e.toShield}）` : ''}${e.crit ? '，暴擊' : ''}`;
    case 'evade':
      return `　${n(e.target)} 閃避 ${e.evadePower} 對 ${e.attackPower}：${e.success ? '成功' : '失敗'}`;
    case 'shield':
      return `　${n(e.unit)} 得到 ${e.amount} 護盾`;
    case 'counter':
      return `　${n(e.unit)} 反擊 ${n(e.target)}「${e.skill}」`;
    case 'stagger':
      return `💫 ${n(e.unit)} 失衡${e.level > 1 ? '+'.repeat(e.level - 1) : ''}（跨過 ${e.thresholdPct}%）`;
    case 'staggerRecover':
      return `${n(e.unit)} 從失衡恢復`;
    case 'sanity':
      return `　${n(e.unit)} 理智 ${e.delta >= 0 ? '+' : ''}${e.delta} → ${e.sp}（${e.reason}）`;
    case 'panic':
      return `😱 ${n(e.unit)} 恐慌`;
    case 'lowMorale':
      return `${n(e.unit)} 低落`;
    case 'death':
      return `☠ ${n(e.unit)} 倒下${e.by ? `（${n(e.by)} 擊倒）` : ''}`;
    case 'fixedDamage':
      return `　${n(e.unit)} 受到 ${e.amount} 點${e.source}傷害`;
    case 'turnStart':
      return `── 第 ${e.turn} 回合開始 ──`;
    case 'turnEnd':
      return `── 第 ${e.turn} 回合結束 ──`;
    case 'battleEnd':
      return e.result === 'allyWin' ? '🏁 戰鬥結束：調查員勝利' : '🏁 戰鬥結束：敵方勝利';
    case 'kpEdit':
      return null;
    case 'status':
      return describeStatusChange(s, e);
    case 'counterChange':
      return `　${n(e.unit)} 的計數器「${e.counter}」${e.from} → ${e.to}`;
    case 'resourceChange':
      return `　${n(e.unit)} 的「${e.resource}」${e.from} → ${e.to}${e.reason ? `（${e.reason}）` : ''}`;
    case 'heal':
      return `　${n(e.unit)} 回復 ${e.amount} 血量`;
    case 'flow':
      return `　${n(e.unit)}：${e.effect}`;
    case 'speed':
      return null;
    case 'note':
      return `　${e.text}`;
  }
}

/** 狀態增減 → 一行字：只寫有變的那一項，沒變的放括號裡參考 */
export function describeStatusChange(s: BattleState, e: Extract<BattleEvent, { kind: 'status' }>): string {
  const who = unitName(s, e.unit);
  const name = statusName(s, e.status);
  const onlyPotency = !!s.statusDefs[e.status]?.potencyOnly;
  const amount = (p: number, c: number) => (onlyPotency ? `強度 ${p}` : `強度 ${p}、次數 ${c}`);
  if (e.prevPotency === 0 && e.prevCount === 0) return `　${who} 獲得${name}（${amount(e.potency, e.count)}）`;
  if (e.potency === 0 && e.count === 0) return `　${who} 的${name}消失（原本${amount(e.prevPotency, e.prevCount)}）`;
  const arrow = (a: number, b: number) => `${a} → ${b}（${b >= a ? '+' : ''}${b - a}）`;
  const changed: string[] = [];
  const same: string[] = [];
  (e.potency !== e.prevPotency ? changed : same).push(e.potency !== e.prevPotency ? `強度 ${arrow(e.prevPotency, e.potency)}` : `強度 ${e.potency}`);
  if (!onlyPotency) (e.count !== e.prevCount ? changed : same).push(e.count !== e.prevCount ? `次數 ${arrow(e.prevCount, e.count)}` : `次數 ${e.count}`);
  return `　${who} ${name} ${changed.join('、')}${same.length ? `（${same.join('、')}）` : ''}`;
}
