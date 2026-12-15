// issue #16 驗收用內容包與黃金回放測試
//
// 三場固定種子的完整戰鬥。摘要存成快照（tests/__snapshots__），之後改程式要重跑；
// 結果變了代表規則行為變了，要確認是刻意的才更新快照（npx vitest run -u）。
import { describe, expect, it } from 'vitest';
import { BUILTIN_STATUSES, replay, validatePack, type BattleEvent } from '../src/engine';
import { autoplay, setupBattle } from '../src/content/autoplay';
import { SAMPLE_ENCOUNTERS, SAMPLE_PACK, SAMPLE_PCS } from '../src/content/samples';

const SEEDS: Record<string, number> = { watcher: 11, herald: 6, dancer: 3 };

function play(key: string) {
  const enc = SAMPLE_ENCOUNTERS[key]!;
  return autoplay(setupBattle(SAMPLE_PACK, [...SAMPLE_PCS, ...enc.enemies], SEEDS[key]!));
}

/** 簡單雜湊：整串事件紀錄的指紋 */
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

const noted = (ev: BattleEvent[], text: string) => ev.some((e) => e.kind === 'note' && e.text.includes(text));

describe('#16 範例內容包', () => {
  it('內容包檢查沒有錯誤', () => {
    expect(validatePack(SAMPLE_PACK)).toEqual([]);
  });

  it('不含原作角色名稱', () => {
    const text = JSON.stringify(SAMPLE_PACK);
    for (const w of ['Limbus', '邊獄', '育父', '拇指', '食指', '小指', '中指', '無名指']) expect(text).not.toContain(w);
  });
});

describe('#16 黃金回放', () => {
  for (const key of Object.keys(SAMPLE_ENCOUNTERS)) {
    it(`${SAMPLE_ENCOUNTERS[key]!.name}：固定種子打完一整場，回放結果一致`, () => {
      const r = play(key);
      expect(r.state.result).not.toBe('ongoing');
      // 回放：只用初始狀態＋動作紀錄重算，要跟一路打下來的結果完全一樣
      expect(replay(r.battle).state).toEqual(r.state);
      const kinds: Record<string, number> = {};
      for (const e of r.events) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
      const digest = fnv(JSON.stringify(r.events));
      expect({
        result: r.state.result,
        turns: r.turns,
        hp: Object.fromEntries(Object.entries(r.state.units).map(([id, u]) => [id, u.hp])),
        kinds,
        digest,
      }).toMatchSnapshot();
    });
  }

  it('紀錄完整：只看紀錄裡的增減事件，就能把每個人最後的狀態、計數器、資源算回來', () => {
    for (const key of Object.keys(SAMPLE_ENCOUNTERS)) {
      const r = play(key);
      type Book = { st: Record<string, string>; ct: Record<string, number>; rs: Record<string, number> };
      const book: Record<string, Book> = {};
      for (const [id, u] of Object.entries(r.battle.initial.units)) {
        book[id] = {
          st: Object.fromEntries(Object.entries(u.statuses).map(([k, v]) => [k, `${v.potency}/${v.count}`])),
          ct: { ...u.counters },
          rs: { ...u.resources },
        };
      }
      let changes = 0;
      for (const e of r.events) {
        if (e.kind === 'status') {
          const b = book[e.unit]!;
          expect(b.st[e.status] ?? '0/0', `${key}：${e.unit} 的 ${e.status} 變動前的數字對不上`).toBe(`${e.prevPotency}/${e.prevCount}`);
          if (e.potency === 0 && e.count === 0) delete b.st[e.status];
          else b.st[e.status] = `${e.potency}/${e.count}`;
          changes++;
        } else if (e.kind === 'counterChange') {
          expect(book[e.unit]!.ct[e.counter] ?? 0).toBe(e.from);
          book[e.unit]!.ct[e.counter] = e.to;
          changes++;
        } else if (e.kind === 'resourceChange') {
          expect(book[e.unit]!.rs[e.resource] ?? 0).toBe(e.from);
          book[e.unit]!.rs[e.resource] = e.to;
          changes++;
        }
      }
      expect(changes).toBeGreaterThan(0);
      for (const [id, u] of Object.entries(r.state.units)) {
        const zeroless = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== 0));
        expect(book[id]!.st, `${key}：${id} 的狀態`).toEqual(Object.fromEntries(Object.entries(u.statuses).map(([k, v]) => [k, `${v.potency}/${v.count}`])));
        expect(zeroless(book[id]!.ct), `${key}：${id} 的計數器`).toEqual(zeroless(u.counters));
        expect(zeroless(book[id]!.rs), `${key}：${id} 的資源`).toEqual(zeroless(u.resources));
      }
    }
  });

  it('千眼觀測者：預知用完變過熱、轉階段、星落固定速度並結束回合', () => {
    const ev = play('watcher').events;
    expect(noted(ev, '眼睛過熱了')).toBe(true);
    expect(noted(ev, '睜開了所有眼睛')).toBe(true);
    expect(noted(ev, '速度設為 20')).toBe(true);
    expect(noted(ev, '本回合被效果結束')).toBe(true);
  });

  it('發令官：標記獵物、強制目標、手下裝填、手下全滅後換輪替', () => {
    const ev = play('herald').events;
    expect(ev.some((e) => e.kind === 'status' && e.status === 'prey')).toBe(true);
    expect(noted(ev, '強制目標')).toBe(true);
    expect(noted(ev, '裝填')).toBe(true);
    expect(noted(ev, '親自上陣')).toBe(true);
  });

  it('殘像舞者：閃避後反擊、硬幣抽舞具、取消失衡、追加行動格、轉階段', () => {
    const ev = play('dancer').events;
    expect(noted(ev, '回身刺')).toBe(true);
    expect(noted(ev, '抽到')).toBe(true);
    expect(noted(ev, '失衡被效果取消')).toBe(true);
    expect(ev.some((e) => e.kind === 'speed' && e.slot === 'dancer#3')).toBe(true);
    expect(noted(ev, '第二套舞步')).toBe(true);
    expect(ev.some((e) => e.kind === 'status' && e.unit === 'dancer' && e.status === 'afterimage')).toBe(true);
  });
});

// ---------- 規格書第 18 節：22 項能力每項至少用到一次 ----------

function walk(x: unknown, f: (o: Record<string, unknown>) => void): void {
  if (Array.isArray(x)) x.forEach((y) => walk(y, f));
  else if (x && typeof x === 'object') {
    f(x as Record<string, unknown>);
    Object.values(x).forEach((y) => walk(y, f));
  }
}
const any = (pred: (o: Record<string, unknown>) => boolean) => {
  let hit = false;
  walk(SAMPLE_PACK, (o) => (hit ||= pred(o)));
  return hit;
};
const key = (k: string) => any((o) => k in o);
const hook = (h: string) => any((o) => o.on === h);
const text = JSON.stringify(SAMPLE_PACK);
const statusIdsUsed = new Set<string>();
walk(SAMPLE_PACK, (o) => typeof o.status === 'string' && statusIdsUsed.add(o.status));

const ABILITIES: [number, string, () => boolean][] = [
  [1, '固定輪替清單，可依事件切換', () => key('patterns') && key('pattern') && any((o) => typeof o.pattern === 'string' && !('patterns' in o))],
  [2, '攻擊權重、每枚硬幣隨機目標', () => any((o) => typeof o.attackWeight === 'number' && o.attackWeight > 1) && key('randomTargetPerCoin')],
  [3, '強制目標、只能被某人打', () => key('forceTarget') && key('onlyBySource')],
  [4, '效果數值用算式', () => text.includes('floor(') && text.includes('missingHpPct')],
  [5, '計數器', () => key('counter') && text.includes('counter.')],
  [6, '狀態歸零時觸發、狀態互換', () => hook('statusZero') && key('swapStatus')],
  [7, '狀態傷害修正', () => hook('beforeStatusDamage')],
  [8, '取消失衡、從失衡恢復', () => key('cancelStagger') && key('recoverStagger')],
  [9, '速度直接設定', () => key('setSpeed')],
  [10, '立刻使用技能、追加行動格', () => key('useSkill') && key('addSlot')],
  [11, '結束本回合', () => key('endTurn')],
  [12, '起始理智、恐慌恢復、固定恐慌、低落', () => any((o) => 'start' in o && 'enabled' in o) && key('recoverTo') && key('fixed') && key('lowMoraleAt') && hook('panic')],
  [13, '技能消耗資源、裝填', () => key('cost') && key('resource')],
  [14, '對護盾傷害修正', () => key('shieldDamageMult')],
  [15, '傷害類型條件', () => any((o) => 'damageType' in o && 'who' in o)],
  [16, '硬幣隨機效果表', () => key('table')],
  [17, '觸發次數上限', () => any((o) => !!o.limit && typeof o.limit === 'object' && 'perTurn' in o.limit) && any((o) => !!o.limit && typeof o.limit === 'object' && 'perBattle' in o.limit)],
  [18, '技能標籤條件', () => key('tags') && key('skillTag')],
  [19, '對象排除條件與後備規則', () => key('where') && key('fallback')],
  [20, '無視速度拚點、無法防禦', () => key('ignoreSpeedForClash') && key('undefendable')],
  [21, '清除狀態', () => key('clearStatuses')],
  [22, '限定傷害類型的狀態', () => [...statusIdsUsed].some((id) => !!BUILTIN_STATUSES.find((d) => d.id === id)?.damageTypes)],
];

describe('#16 規格書第 18 節 22 項能力都有用到', () => {
  for (const [n, label, check] of ABILITIES) it(`${n}. ${label}`, () => expect(check()).toBe(true));
});
