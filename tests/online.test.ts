// #18 開房與同步、#19 PL 畫面：用記憶體裡的假雲端（權限規則照 database.rules.json）
import { describe, expect, it } from 'vitest';
import { def, revealed, suggestPlans } from '../src/engine';
import { setupBattle } from '../src/content/autoplay';
import { SAMPLE_ENCOUNTERS, SAMPLE_PACK, SAMPLE_PCS } from '../src/content/samples';
import { MemoryCloud, PermissionError } from '../src/net/backend';
import { KpRoom, PlRoom, kpLink, parseRoomLink, seatLink, type Decl } from '../src/net/room';
import { Session } from '../src/ui/session';
import rulesFile from '../database.rules.json';

const flush = () => new Promise((r) => setTimeout(r, 0));

async function setup() {
  const cloud = new MemoryCloud();
  const enc = Object.values(SAMPLE_ENCOUNTERS)[0]!;
  const ses = new Session(setupBattle(SAMPLE_PACK, [...SAMPLE_PCS, ...enc.enemies], 7));
  const kpBe = cloud.connect('kp');
  const kp = await KpRoom.create(kpBe, ses);
  kp.start();
  const pls: Record<string, PlRoom> = {};
  for (const seat of kp.seats()) {
    const pr = await PlRoom.join(cloud.connect(`pl-${seat.unit}`), kp.room, seat.unit, seat.token);
    pr.start();
    pls[seat.unit] = pr;
  }
  return { cloud, ses, kp, pls };
}

/** 開始回合並讓敵人宣告 */
async function startTurn(ses: Session) {
  ses.do({ type: 'turnStart' });
  for (const p of suggestPlans(ses.state, 'enemy')) ses.do({ type: 'plan', slot: p.slot, plan: p.plan });
  await flush();
}

/** PL 依自己畫面上的選項排：亮出的第一張牌，打第一個目標 */
function choose(pr: PlRoom): Decl['plans'] {
  const v = pr.view!;
  const plans: Decl['plans'] = {};
  for (const sl of v.slots.filter((x) => x.unit === pr.seat)) {
    const o = v.options[sl.id]!;
    if (o.off) continue;
    plans[sl.id] = { kind: 'skill', skill: o.skills[0]!.id, target: o.targets[0]!.id };
  }
  return plans;
}

describe('#18 開房與同步', () => {
  it('連結：KP 連結和 PL 連結都讀得回來', () => {
    expect(parseRoomLink(new URL(kpLink('https://x.io/a/', 'abc123', 'tok')).hash)).toEqual({ room: 'abc123', kp: 'tok' });
    expect(parseRoomLink(new URL(seatLink('https://x.io/a/', 'abc123', 'pc_1', 'k9')).hash)).toEqual({ room: 'abc123', seat: 'pc_1', key: 'k9' });
    expect(parseRoomLink('#editor')).toBeNull();
  });

  it('開房：每個調查員一個連結；PL 打開就看到戰鬥畫面', async () => {
    const { kp, pls } = await setup();
    expect(kp.seats().map((x) => x.unit)).toEqual(SAMPLE_PCS);
    expect(kp.seats().every((x) => x.claimed)).toBe(true);
    const v = Object.values(pls)[0]!.view!;
    expect(v.format).toBe('clash-view@1');
    expect(v.units.length).toBeGreaterThan(SAMPLE_PCS.length);
  });

  it('公開畫面不含亂數種子、鑰匙、敵人還沒亮的牌', async () => {
    const { ses, cloud, kp } = await setup();
    await startTurn(ses);
    const raw = cloud.read(`rooms/${kp.room}/pub/view`) as string;
    expect(raw).not.toContain('"rng"');
    expect(raw).not.toContain(kp.kpToken);
    for (const t of Object.values(kp.seatTokens)) expect(raw).not.toContain(t);
    const pile = Object.entries(ses.state.decks).flatMap(([u, d]) => (def(ses.state, u).side === 'enemy' ? d.pile.slice(ses.state.settings.deck.reveal) : []));
    const view = JSON.parse(raw);
    expect(JSON.stringify(view.options)).not.toMatch(new RegExp(pile.map((x) => `"${x}"`).join('|') || '^$'));
    // 選項只給我方的格子
    for (const id of Object.keys(view.options)) expect(def(ses.state, id.split('#')[0]!).side).toBe('ally');
  });

  it('PL 端改不了血量、官方狀態、別人的宣告，也當不了 KP', async () => {
    const { cloud, kp, pls } = await setup();
    const [a, b] = Object.values(pls);
    const be = a!.be;
    await expect(be.set(`rooms/${kp.room}/pub/view`, '{"hp":1}')).rejects.toBeInstanceOf(PermissionError);
    await expect(be.set(`rooms/${kp.room}/secret/battle`, '{}')).rejects.toBeInstanceOf(PermissionError);
    await expect(be.get(`rooms/${kp.room}/secret`)).rejects.toBeInstanceOf(PermissionError);
    await expect(be.set(`rooms/${kp.room}/decls/${b!.seat}`, '{}')).rejects.toBeInstanceOf(PermissionError);
    await expect(be.set(`rooms/${kp.room}/kp`, { uid: be.uid, token: 'guess' })).rejects.toBeInstanceOf(PermissionError);
    await expect(be.set(`rooms/${kp.room}`, { kp: { uid: be.uid, token: 'x' }, secret: { kpToken: 'x' } })).rejects.toBeInstanceOf(PermissionError);
    // 連結鑰匙錯了就進不來
    await expect(PlRoom.join(cloud.connect('stranger'), kp.room, a!.seat, 'wrong')).rejects.toThrow('進不去');
  });

  it('KP 換電腦：用 KP 連結拿回整場戰鬥；鑰匙錯就不行', async () => {
    const { cloud, ses, kp } = await setup();
    await startTurn(ses);
    await flush();
    const again = await KpRoom.join(cloud.connect('kp-laptop'), kp.room, kp.kpToken);
    expect(again.ses.battle.log.length).toBe(ses.battle.log.length);
    expect(again.ses.state.turn).toBe(1);
    expect(Object.keys(again.seatTokens)).toEqual(SAMPLE_PCS);
    await expect(KpRoom.join(cloud.connect('thief'), kp.room, 'nope')).rejects.toBeInstanceOf(PermissionError);
  });
});

describe('#19 PL 畫面', () => {
  it('4 個 PL 各自排技能送出，KP 端全部排好，按結算後大家看到結果', async () => {
    const { ses, pls } = await setup();
    await startTurn(ses);
    for (const pr of Object.values(pls)) {
      expect(pr.view!.phase).toBe('planning');
      // 亮 2 挑 1：選項是亮出來的牌
      const mySlot = pr.view!.slots.find((x) => x.unit === pr.seat)!;
      expect(pr.view!.options[mySlot.id]!.skills.map((x) => x.id)).toEqual([...new Set(revealed(ses.state, pr.seat))]);
      expect(await pr.submit(choose(pr))).toBeNull();
      await flush();
      await flush();
    }
    // KP 端：所有我方格子都排好了
    const allySlots = ses.state.turnState.slots.filter((x) => def(ses.state, x.unit).side === 'ally' && !ses.state.units[x.unit]!.dead);
    expect(allySlots.every((x) => x.plan)).toBe(true);
    for (const pr of Object.values(pls)) expect(pr.myStatus()).toMatchObject({ ok: true });
    // KP 結算
    expect(ses.do({ type: 'resolveTurn' })).toBeNull();
    await flush();
    for (const pr of Object.values(pls)) {
      expect(pr.view!.phase).toBe('resolved');
      expect(pr.view!.log[0]!.title).toContain('結算');
      expect(pr.view!.log[0]!.lines.length).toBeGreaterThan(0);
    }
  });

  it('宣告不能排別人的格子；過期的宣告會退回並說明', async () => {
    const { ses, kp, pls } = await setup();
    await startTurn(ses);
    const [a, b] = Object.values(pls);
    const other = a!.view!.slots.find((x) => x.unit === b!.seat)!;
    const o = a!.view!.options[other.id]!;
    await a!.submit({ [other.id]: { kind: 'skill', skill: o.skills[0]!.id, target: o.targets[0]!.id } });
    await flush();
    await flush();
    expect(a!.myStatus()).toMatchObject({ ok: false });
    expect(a!.myStatus()!.message).toContain('不是你的行動格');
    expect(ses.state.turnState.slots.find((x) => x.id === other.id)!.plan).toBeNull();
    // 上一回合的宣告
    expect(kp.apply(a!.seat, { turn: 0, at: 1, plans: {} })).toMatchObject({ ok: false });
  });

  it('PL 改主意重送，以最後一次為準', async () => {
    const { ses, pls } = await setup();
    await startTurn(ses);
    const pr = Object.values(pls)[0]!;
    const sl = pr.view!.slots.find((x) => x.unit === pr.seat)!;
    await pr.submit({ [sl.id]: { kind: 'pass' } });
    await flush();
    await flush();
    expect(ses.state.turnState.slots.find((x) => x.id === sl.id)!.plan).toEqual({ kind: 'pass' });
    await new Promise((r) => setTimeout(r, 2));
    await pr.submit(choose(pr));
    await flush();
    await flush();
    expect(ses.state.turnState.slots.find((x) => x.id === sl.id)!.plan?.kind).toBe('skill');
  });
});

describe('權限規則檔', () => {
  it('database.rules.json 是合法 JSON，正式狀態只有 KP 能寫', () => {
    const room = rulesFile.rules.rooms.$room;
    expect(room.pub['.write']).toContain("/kp/uid').val() === auth.uid");
    expect(room.secret['.write']).toContain("/kp/uid').val() === auth.uid");
    expect(room.decls.$seat['.write']).toContain('/claims/');
    expect(room.$other['.validate']).toBe(false);
  });
});
