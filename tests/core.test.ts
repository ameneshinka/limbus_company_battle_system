import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  Roller,
  computeDamage,
  convertPc,
  emptyModifiers,
  exportBattle,
  importBattle,
  loadSettings,
  overrideRoll,
  replay,
  suggestedCocHpLoss,
  undo,
  validatePack,
  validateSettings,
  thresholdHp,
  sanLinkStart,
  mergeSettings,
} from '../src/engine';
import { EXAMPLE_PC, arena, dummy, last, pcArena, run, skill } from './helpers';

describe('#2 種子亂數與行動紀錄', () => {
  it('同一顆種子跑兩次結果完全一樣', () => {
    const a = new Roller(42);
    const b = new Roller(42);
    const ra = Array.from({ length: 50 }, (_, i) => a.int(1, 100, `骰${i}`));
    const rb = Array.from({ length: 50 }, (_, i) => b.int(1, 100, `骰${i}`));
    expect(ra).toEqual(rb);
    expect(new Set(ra).size).toBeGreaterThan(20);
  });

  it('KP 覆寫一次擲骰，後面的擲骰不會位移', () => {
    const a = new Roller(7);
    const b = new Roller(7, { 1: 99 });
    const ra = [a.int(1, 100, ''), a.int(1, 100, ''), a.int(1, 100, '')];
    const rb = [b.int(1, 100, ''), b.int(1, 100, ''), b.int(1, 100, '')];
    expect(rb[0]).toBe(ra[0]);
    expect(rb[1]).toBe(99);
    expect(rb[2]).toBe(ra[2]);
    expect(b.records[1]!.overridden).toBe(true);
  });

  it('整場戰鬥可以回放；回上一步後狀態與前一步一致；可以匯出匯入', () => {
    const { battle } = pcArena([dummy('e1')], [skill('e1.hit', 3, [2, 2])]);
    let b = run(battle, { type: 'turnStart' }, { type: 'clash', a: { unit: 'pc1', skill: 'pc1.s2' }, b: { unit: 'e1', skill: 'e1.hit' } });
    const before = replay(b).state;
    const again = replay(b).state;
    expect(again).toEqual(before);

    const b2 = run(b, { type: 'attack', attacker: 'pc1', skill: 'pc1.s1', target: 'e1' });
    expect(replay(b2).state.units.e1!.hp).toBeLessThan(before.units.e1!.hp);
    expect(replay(undo(b2)).state).toEqual(before);

    const back = importBattle(exportBattle(b2));
    expect(replay(back).state).toEqual(replay(b2).state);
  });

  it('KP 改某個動作裡的骰子，重做後結果跟著改', () => {
    const { battle } = pcArena([dummy('e1')], [skill('e1.hit', 3, [2])]);
    const b = run(battle, { type: 'turnStart' }, [{ type: 'attack', attacker: 'pc1', skill: 'pc1.s1', target: 'e1' }, [0, 0]]);
    expect(replay(b).state.units.e1!.hp).toBe(200 - 4 - 4);
    const b2 = overrideRoll(b, 1, 0, 1);
    // 第一枚改成正面：威力 7，第二枚反面仍是 7
    expect(replay(b2).state.units.e1!.hp).toBe(200 - 7 - 7);
  });
});

describe('#3 規則設定檔', () => {
  it('預設值本身沒有錯', () => {
    expect(validateSettings(DEFAULT_SETTINGS)).toEqual([]);
  });

  it('缺值或超出範圍時，錯誤訊息講清楚是哪一欄', () => {
    const broken = structuredClone(DEFAULT_SETTINGS) as unknown as Record<string, Record<string, unknown>>;
    delete broken.damage!.crit;
    broken.sanity!.lowMoraleChance = 150;
    broken.modules!.resist = 'yes';
    const errs = validateSettings(broken);
    expect(errs.map((e) => e.path).sort()).toEqual(['damage.crit', 'modules.resist', 'sanity.lowMoraleChance']);
    expect(errs.find((e) => e.path === 'sanity.lowMoraleChance')!.message).toContain('不能大於 100');
  });

  it('內容包只覆寫想改的值；打錯欄位名稱會被抓到', () => {
    const ok = loadSettings({ defense: { shieldRatio: 1.5 }, modules: { sanLink: true } });
    expect(ok.errors).toEqual([]);
    expect(ok.settings.defense.shieldRatio).toBe(1.5);
    expect(ok.settings.defense.evadeTie).toBe('fail');
    expect(ok.settings.modules.sanLink).toBe(true);
    const typo = loadSettings({ damge: { crit: 0.3 } });
    expect(typo.errors[0]!.message).toContain('damge');
  });

  it('模組預設全關', () => {
    expect(DEFAULT_SETTINGS.modules).toEqual({ levels: false, resist: false, sanLink: false });
  });
});

describe('#4 內容包檢查器', () => {
  it('故意寫錯的內容包，檢查器逐條指出錯誤', () => {
    const errs = validatePack({
      meta: { name: '' },
      skills: [
        { id: 'a', name: '斬', basePower: 3, coins: [{ power: 2 }], weight: 3 },
        { id: 'a', name: '重複', basePower: 1.5, coins: [], weight: -1, damageType: 'fire' },
      ],
      defenses: [{ id: 'd', name: '盾', kind: 'shield', basePower: 2, coins: [{ power: 1 }] }],
      units: [
        {
          id: 'u',
          name: '敵人',
          side: 'boss',
          maxHp: 0,
          speed: [5, 2],
          staggerThresholds: [150],
          sanity: { enabled: true },
          skills: ['a', 'nope'],
          defenses: ['missing'],
        },
      ],
    });
    const paths = errs.map((e) => e.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'meta.name',
        'skills[1].id',
        'skills[1].basePower',
        'skills[1].weight',
        'skills[1].coins',
        'skills[1].damageType',
        'defenses[0].kind',
        'units[0].side',
        'units[0].maxHp',
        'units[0].speed',
        'units[0].staggerThresholds[0]',
        'units[0].skills[1]',
        'units[0].defenses[0]',
      ]),
    );
    expect(errs.find((e) => e.path === 'units[0].skills[1]')!.message).toContain('nope');
  });

  it('正確的內容包沒有錯誤', () => {
    expect(
      validatePack({
        meta: { name: '測試' },
        skills: [{ id: 'a', name: '斬', basePower: 3, coins: [{ power: 2 }], weight: 3 }],
        defenses: [],
        units: [{ id: 'u', name: '敵', side: 'enemy', maxHp: 100, speed: [2, 5], staggerThresholds: [50], sanity: { enabled: false }, skills: ['a'], defenses: [] }],
        pcs: [EXAMPLE_PC],
      }),
    ).toEqual([]);
  });
});

describe('#5 COC 7版換算', () => {
  const c = convertPc(EXAMPLE_PC, DEFAULT_SETTINGS);
  const sk = (i: number) => c.skills[i]!;

  it('範例調查員：血量 120、速度 4～7', () => {
    expect(c.unit.maxHp).toBe(120);
    expect(c.unit.speed).toEqual([4, 7]);
  });

  it('技能1 4／+3×2、技能2 4／+3×3、技能3 4／+3×3', () => {
    expect([sk(0).basePower, sk(0).coins.length, sk(0).coins[0]!.power]).toEqual([4, 2, 3]);
    expect([sk(1).basePower, sk(1).coins.length, sk(1).coins[0]!.power]).toEqual([4, 3, 3]);
    expect([sk(2).basePower, sk(2).coins.length, sk(2).coins[0]!.power]).toEqual([4, 3, 3]);
    expect(c.skills.map((s) => s.weight)).toEqual([3, 2, 1]);
  });

  it('閃避 2／+3×1；失衡閾值 43%、21% → 51、25 血', () => {
    expect([c.defenses[0]!.basePower, c.defenses[0]!.coins[0]!.power]).toEqual([2, 3]);
    expect(c.unit.staggerThresholds).toEqual([43, 21]);
    expect(c.unit.staggerThresholds.map((p) => thresholdHp(120, p))).toEqual([51, 25]);
  });

  it('戰後建議扣 COC 耐久 = ⌊戰鬥損失血量 ÷ 10⌋', () => {
    expect(suggestedCocHpLoss(57, DEFAULT_SETTINGS)).toBe(5);
    expect(suggestedCocHpLoss(9, DEFAULT_SETTINGS)).toBe(0);
  });

  it('SAN 連動模組：起始理智 = clamp(⌊(SAN − 50) ÷ 5⌋, −10, +10)', () => {
    expect(sanLinkStart(65, DEFAULT_SETTINGS)).toBe(3);
    expect(sanLinkStart(10, DEFAULT_SETTINGS)).toBe(-8);
    expect(sanLinkStart(99, DEFAULT_SETTINGS)).toBe(9);
    const on = mergeSettings(DEFAULT_SETTINGS, { modules: { sanLink: true } });
    expect(convertPc({ ...EXAMPLE_PC, coc: { ...EXAMPLE_PC.coc, SAN: 30 } }, on).unit.sanity.start).toBe(-4);
    expect(convertPc({ ...EXAMPLE_PC, coc: { ...EXAMPLE_PC.coc, SAN: 30 } }, DEFAULT_SETTINGS).unit.sanity.start).toBe(0);
  });
});

describe('#6 擲幣與拚點', () => {
  // 敵人技能：基礎 3，兩枚 +2
  const setup = () => pcArena([dummy('e1')], [skill('e1.hit', 3, [2, 2])]);

  it('用固定骰子跑出指定勝負；拚點勝理智 +10', () => {
    const { battle } = setup();
    // 第 1 下：我方 3 枚全正（13）vs 敵 2 枚全反（3）→ 敵碎 1 枚
    // 第 2 下：我方全反（4）vs 敵正（5）→ 我方碎 1 枚
    // 第 3 下：我方 2 枚全正（10）vs 敵反（3）→ 敵全碎，我方贏
    const ov = [1, 1, 1, 0, 0, /**/ 0, 0, 0, 1, /**/ 1, 1, 0];
    const b = run(battle, { type: 'turnStart' }, [{ type: 'clash', a: { unit: 'pc1', skill: 'pc1.s2' }, b: { unit: 'e1', skill: 'e1.hit' } }, ov]);
    const { state, events } = last(b);
    const ex = events.filter((e) => e.kind === 'clashExchange');
    expect(ex.map((e) => (e.kind === 'clashExchange' ? [e.aPower, e.bPower] : null))).toEqual([
      [13, 3],
      [4, 5],
      [10, 3],
    ]);
    const end = events.find((e) => e.kind === 'clashEnd');
    expect(end).toMatchObject({ winner: 'pc1', clashCount: 3 });
    expect(state.units.pc1!.sp).toBe(10);
    // 贏家用剩下的 2 枚攻擊
    expect(events.filter((e) => e.kind === 'hit')).toHaveLength(2);
  });

  it('平手：都不碎，重擲，拚點次數照算', () => {
    const { battle } = setup();
    // 第 1 下：我方 4（全反）vs 敵 3+... 敵只要 1 枚正 = 5？用全反 3 對我方全反 4 不平手；
    // 這裡讓雙方都 7：我方 1 正（7）vs 敵 2 正（7）
    const ov = [1, 0, 0, 1, 1, /**/ 1, 1, 1, 0, 0, /**/ 1, 1, 1, 0];
    const b = run(battle, { type: 'turnStart' }, [{ type: 'clash', a: { unit: 'pc1', skill: 'pc1.s2' }, b: { unit: 'e1', skill: 'e1.hit' } }, ov]);
    const { events } = last(b);
    expect(events.filter((e) => e.kind === 'coinBroken')).toHaveLength(2);
    const first = events.find((e) => e.kind === 'clashExchange');
    expect(first).toMatchObject({ aPower: 7, bPower: 7, winner: null });
    expect(events.find((e) => e.kind === 'clashEnd')).toMatchObject({ winner: 'pc1', clashCount: 3 });
  });

  it('不可碎硬幣拚輸不碎，之後仍會出手，威力固定 1', () => {
    const { battle } = arena(
      [dummy('a', { side: 'ally', skills: ['a.s'] }), dummy('e1')],
      [skill('a.s', 10, [5, 5]), skill('e1.hit', 1, [{ power: 1, unbreakable: true }])],
    );
    // 第 1 下：a 全正 20 vs e1 反 1 → e1 的不可碎硬幣「用掉」但不碎，拚點結束
    // a 攻擊 2 枚（正正）；接著 e1 用不可碎硬幣出手（反面），威力固定 1
    const ov = [1, 1, 0, /**/ 1, 1, /**/ 1];
    const b = run(battle, { type: 'turnStart' }, [{ type: 'clash', a: { unit: 'a', skill: 'a.s' }, b: { unit: 'e1', skill: 'e1.hit' } }, ov]);
    const { events } = last(b);
    expect(events.find((e) => e.kind === 'coinBroken')).toMatchObject({ unit: 'e1', unbreakable: true });
    const hits = events.filter((e) => e.kind === 'hit');
    expect(hits.map((h) => (h.kind === 'hit' ? [h.attacker, h.power] : null))).toEqual([
      ['a', 15],
      ['a', 20],
      ['e1', 1],
    ]);
  });

  it('切除硬幣可以打碎不可碎硬幣', () => {
    const { battle } = arena(
      [dummy('a', { side: 'ally', skills: ['a.s'] }), dummy('e1')],
      [skill('a.s', 10, [{ power: 5, excision: true }]), skill('e1.hit', 1, [{ power: 1, unbreakable: true }])],
    );
    const b = run(battle, { type: 'turnStart' }, [{ type: 'clash', a: { unit: 'a', skill: 'a.s' }, b: { unit: 'e1', skill: 'e1.hit' } }, [1, 0, 1]]);
    const { events } = last(b);
    expect(events.find((e) => e.kind === 'coinBroken')).toMatchObject({ unit: 'e1', unbreakable: false });
    expect(events.filter((e) => e.kind === 'hit')).toHaveLength(1);
  });

  it('正面率 = 50% + 理智%', () => {
    const r = new Roller(1);
    r.coin(0.8, '');
    expect(r.records[0]!.chance).toBe(0.8);
  });
});

describe('#7 單方面攻擊與傷害公式', () => {
  it('範例調查員技能2 拚點 2 次後正反正，三枚傷害 7、7、10，共 24', () => {
    const { battle } = pcArena([dummy('e1')], [skill('e1.hit', 1, [1, 1])]);
    // 第 1 下：我方全正 13 vs 敵全反 1 → 敵碎 1；第 2 下：我方全正 13 vs 敵反 1 → 敵全碎
    // 攻擊：正、反、正
    const ov = [1, 1, 1, 0, 0, /**/ 1, 1, 1, 0, /**/ 1, 0, 1];
    const b = run(battle, { type: 'turnStart' }, [{ type: 'clash', a: { unit: 'pc1', skill: 'pc1.s2' }, b: { unit: 'e1', skill: 'e1.hit' } }, ov]);
    const { state, events } = last(b);
    const hits = events.filter((e) => e.kind === 'hit').map((h) => (h.kind === 'hit' ? h.damage : 0));
    expect(hits).toEqual([7, 7, 10]);
    expect(state.units.e1!.hp).toBe(200 - 24);
  });

  it('靜態、動態修正與上下限', () => {
    const m = emptyModifiers();
    const base = { clashCount: 0, crit: false, attacker: m, target: m, targetStaggerLevel: 0 };
    expect(computeDamage({ ...base, power: 10, crit: true }, DEFAULT_SETTINGS).damage).toBe(12);
    // 傷害增加 15 層 → 上限 +100%
    expect(computeDamage({ ...base, power: 10, attacker: { ...m, damageUp: 15 } }, DEFAULT_SETTINGS).damage).toBe(20);
    // 守護 20 層 → −100%，但下限至少 1、不低於威力 5%
    expect(computeDamage({ ...base, power: 100, target: { ...m, protection: 20 } }, DEFAULT_SETTINGS).damage).toBe(5);
    expect(computeDamage({ ...base, power: 3, target: { ...m, protection: 20 } }, DEFAULT_SETTINGS).damage).toBe(1);
    // 固定傷害最後加，不吃修正
    expect(computeDamage({ ...base, power: 10, crit: true, fixedExtra: 3 }, DEFAULT_SETTINGS).damage).toBe(15);
    // 失衡+：+1.5
    expect(computeDamage({ ...base, power: 10, targetStaggerLevel: 2 }, DEFAULT_SETTINGS).damage).toBe(25);
  });

  it('護盾先扣', () => {
    const { battle } = pcArena([dummy('e1')], [skill('e1.hit', 1, [1])]);
    const b = run(battle, { type: 'turnStart' }, { type: 'kpSet', unit: 'e1', field: 'shield', value: 5 }, [
      { type: 'attack', attacker: 'pc1', skill: 'pc1.s1', target: 'e1' },
      [0, 0],
    ]);
    const { state, events } = last(b);
    const hits = events.filter((e) => e.kind === 'hit');
    expect(hits[0]).toMatchObject({ damage: 4, toShield: 4, toHp: 0 });
    expect(hits[1]).toMatchObject({ damage: 4, toShield: 1, toHp: 3 });
    expect(state.units.e1!.hp).toBe(197);
  });

  it('抗性模組關閉時，抗性不影響傷害；打開才有效', () => {
    const weak = dummy('e1', { resist: { slash: 'weak' } });
    const mk = (on: boolean) =>
      arena(
        [dummy('a', { side: 'ally', skills: ['a.s'] }), weak],
        [skill('a.s', 10, [0], { damageType: 'slash' }), skill('e1.hit', 1, [1])],
        [],
        { modules: { resist: on } },
      );
    const hp = (on: boolean) => last(run(mk(on).battle, { type: 'turnStart' }, [{ type: 'attack', attacker: 'a', skill: 'a.s', target: 'e1' }, [0]])).state.units.e1!.hp;
    expect(hp(false)).toBe(190);
    expect(hp(true)).toBe(185);
  });
});

describe('#8 失衡', () => {
  // 敵人 100 血、閾值 70%、40%
  const target = () => dummy('e1', { maxHp: 100, staggerThresholds: [70, 40] });
  const atk = () => dummy('a', { side: 'ally', skills: ['a.s'] });

  it('一次攻擊跨兩條閾值 → 失衡+，後面的硬幣吃 +1.5（從下一枚開始）', () => {
    const { battle } = arena([atk(), target()], [skill('a.s', 65, [0, 0]), skill('e1.hit', 1, [1])]);
    const b = run(battle, { type: 'turnStart' }, [{ type: 'attack', attacker: 'a', skill: 'a.s', target: 'e1' }, [0, 0]]);
    const { state, events } = last(b);
    const hits = events.filter((e) => e.kind === 'hit').map((h) => (h.kind === 'hit' ? h.damage : 0));
    // 第 1 枚 65（100→35，跨 70、40 兩條），第 2 枚 65 × 2.5 = 162
    expect(hits).toEqual([65, 162]);
    expect(events.find((e) => e.kind === 'stagger')).toMatchObject({ level: 2 });
    expect(state.units.e1!.thresholds).toEqual([]);
  });

  it('失衡後本回合與下一整回合不能行動，之後恢復；用掉的閾值消失', () => {
    const { battle } = arena([atk(), target()], [skill('a.s', 35, [0]), skill('e1.hit', 1, [1])]);
    let b = run(battle, { type: 'turnStart' }, [{ type: 'attack', attacker: 'a', skill: 'a.s', target: 'e1' }, [0]]);
    let st = last(b).state;
    expect(st.units.e1!.staggerLevel).toBe(1);
    expect(st.units.e1!.thresholds).toEqual([40]);
    // 這回合被失衡的單位出手：取消
    b = run(b, { type: 'attack', attacker: 'e1', skill: 'e1.hit', target: 'a' });
    expect(last(b).state.units.a!.hp).toBe(200);
    b = run(b, { type: 'turnEnd' }, { type: 'turnStart' });
    st = last(b).state;
    expect(st.units.e1!.staggerLevel).toBe(1);
    expect(st.units.e1!.actionsCancelled).toBe(true);
    b = run(b, { type: 'turnEnd' }, { type: 'turnStart' });
    st = last(b).state;
    expect(st.units.e1!.staggerLevel).toBe(0);
    expect(st.units.e1!.actionsCancelled).toBe(false);
  });

  it('流血（固定傷害、不觸發失衡）跨過閾值不會失衡', () => {
    const { battle } = arena([atk(), target()], [skill('a.s', 1, [0]), skill('e1.hit', 1, [1])]);
    const b = run(battle, { type: 'turnStart' }, { type: 'fixedDamage', unit: 'e1', amount: 50, source: '流血', canStagger: false });
    const st = last(b).state;
    expect(st.units.e1!.hp).toBe(50);
    expect(st.units.e1!.staggerLevel).toBe(0);
    expect(st.units.e1!.thresholds).toEqual([70, 40]);
  });
});

describe('#9 理智、恐慌、低落', () => {
  it('理智到 −45 時下回合不能行動；PC 恐慌後回到 0', () => {
    const { battle } = pcArena([dummy('e1')], [skill('e1.hit', 1, [1])]);
    let b = run(battle, { type: 'turnStart' }, { type: 'kpSet', unit: 'pc1', field: 'sp', value: -45 });
    let st = last(b).state;
    expect(st.units.pc1!.panicPending).toBe(true);
    expect(st.units.pc1!.actionsCancelled).toBe(false); // 這回合還能動
    b = run(b, { type: 'turnEnd' }, { type: 'turnStart' });
    st = last(b).state;
    expect(st.units.pc1!.panicked).toBe(true);
    expect(st.units.pc1!.actionsCancelled).toBe(true);
    b = run(b, { type: 'turnEnd' });
    st = last(b).state;
    expect(st.units.pc1!.sp).toBe(0);
    expect(st.units.pc1!.panicked).toBe(false);
  });

  it('敵人恐慌後停在 −45（除非內容包設定恢復值）', () => {
    const { battle } = arena([dummy('a', { side: 'ally', skills: ['e1.hit'] }), dummy('e1')], [skill('e1.hit', 1, [1])]);
    const b = run(battle, { type: 'turnStart' }, { type: 'kpSet', unit: 'e1', field: 'sp', value: -45 }, { type: 'turnEnd' }, { type: 'turnStart' }, { type: 'turnEnd' });
    expect(last(b).state.units.e1!.sp).toBe(-45);
  });

  it('擊殺 +10、隊友陣亡 −10；理智不超出 −45～45', () => {
    const { battle } = arena(
      [dummy('a', { side: 'ally', skills: ['a.s'] }), dummy('e1', { maxHp: 5 }), dummy('e2')],
      [skill('a.s', 10, [0]), skill('e1.hit', 1, [1]), skill('e2.hit', 1, [1])],
    );
    const b = run(battle, { type: 'turnStart' }, { type: 'kpSet', unit: 'a', field: 'sp', value: 40 }, [
      { type: 'attack', attacker: 'a', skill: 'a.s', target: 'e1' },
      [0],
    ]);
    const st = last(b).state;
    expect(st.units.e1!.dead).toBe(true);
    expect(st.units.a!.sp).toBe(45);
    expect(st.units.e2!.sp).toBe(-10);
  });

  it('理智 ≤ −30 時回合開始有機率低落；門檻、機率可每個單位設定', () => {
    const { battle } = arena(
      [dummy('a', { side: 'ally', skills: ['e1.hit'], sanity: { enabled: true, start: -30, lowMoraleChance: 100 } }), dummy('e1', { sanity: { enabled: true, start: -30, lowMoraleAt: null } })],
      [skill('e1.hit', 1, [1])],
    );
    const st = last(run(battle, { type: 'turnStart' })).state;
    expect(st.units.a!.lowMorale).toBe(true);
    expect(st.units.e1!.lowMorale).toBe(false);
  });

  it('固定恐慌與無理智的單位，理智不受影響', () => {
    const { battle } = arena(
      [dummy('a', { side: 'ally', skills: ['a.s'] }), dummy('e1', { maxHp: 5 }), dummy('e2', { sanity: { enabled: true, fixed: true } }), dummy('e3', { sanity: { enabled: false } })],
      [skill('a.s', 10, [0]), skill('e1.hit', 1, [1]), skill('e2.hit', 1, [1]), skill('e3.hit', 1, [1])],
    );
    const st = last(run(battle, { type: 'turnStart' }, [{ type: 'attack', attacker: 'a', skill: 'a.s', target: 'e1' }, [0]])).state;
    expect(st.units.e2!.sp).toBe(0);
    expect(st.units.e3!.sp).toBe(0);
  });
});

describe('#10 防禦技能', () => {
  const evade = { id: 'e1.dodge', name: '閃避', kind: 'evade' as const, basePower: 5, coins: [{ power: 0 }] };
  const guard = { id: 'e1.guard', name: '防守', kind: 'guard' as const, basePower: 6, coins: [{ power: 4 }] };
  const counter = { id: 'e1.counter', name: '反擊', kind: 'counter' as const, basePower: 9, coins: [{ power: 0 }] };
  const mk = (defs: (typeof evade | typeof guard | typeof counter)[]) =>
    arena(
      [dummy('a', { side: 'ally', skills: ['a.s'] }), dummy('e1', { defenses: defs.map((d) => d.id) })],
      [skill('a.s', 5, [1, 1, 1]), skill('e1.hit', 1, [1])],
      defs,
    );

  it('閃避平手算失敗；第一枚沒閃掉，後面全部命中', () => {
    const { battle } = mk([evade]);
    // 攻擊第 1 枚反面 → 威力 5；閃避 5（平手）→ 失敗；之後兩枚不再判定閃避
    const ov = [0, 0, /**/ 1, 1];
    const b = run(battle, { type: 'turnStart' }, { type: 'armDefense', unit: 'e1', defense: 'e1.dodge' }, [
      { type: 'attack', attacker: 'a', skill: 'a.s', target: 'e1' },
      ov,
    ]);
    const { events } = last(b);
    const ev = events.filter((e) => e.kind === 'evade');
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ evadePower: 5, attackPower: 5, success: false });
    expect(events.filter((e) => e.kind === 'hit')).toHaveLength(3);
  });

  it('閃避嚴格大於才擋下', () => {
    const { battle } = mk([{ ...evade, basePower: 6 }]);
    // 第 1 枚反面 5 vs 閃避 6 → 擋下；第 2 枚正面 6 vs 6 → 失敗；第 3 枚全中
    const ov = [0, 0, /**/ 1, 0, /**/ 0];
    const b = run(battle, { type: 'turnStart' }, { type: 'armDefense', unit: 'e1', defense: 'e1.dodge' }, [
      { type: 'attack', attacker: 'a', skill: 'a.s', target: 'e1' },
      ov,
    ]);
    const { events } = last(b);
    expect(events.filter((e) => e.kind === 'evade').map((e) => (e.kind === 'evade' ? e.success : null))).toEqual([true, false]);
    expect(events.filter((e) => e.kind === 'hit')).toHaveLength(2);
  });

  it('防守：護盾 = 最終威力 × 倍率，先扣護盾；下回合開始清空', () => {
    const { battle } = mk([guard]);
    const b = run(battle, { type: 'turnStart' }, { type: 'armDefense', unit: 'e1', defense: 'e1.guard' }, [
      { type: 'attack', attacker: 'a', skill: 'a.s', target: 'e1' },
      [1, 0, 0, 0],
    ]);
    let { state, events } = last(b);
    expect(events.find((e) => e.kind === 'shield')).toMatchObject({ amount: 10 });
    // 三枚 5、5、5 = 15，護盾吃 10
    expect(state.units.e1!.hp).toBe(195);
    const b2 = run(b, { type: 'kpSet', unit: 'e1', field: 'shield', value: 7 }, { type: 'turnEnd' }, { type: 'turnStart' });
    state = last(b2).state;
    expect(state.units.e1!.shield).toBe(0);
  });

  it('反擊：被單方面攻擊後打回去', () => {
    const { battle } = mk([counter]);
    const b = run(battle, { type: 'turnStart' }, { type: 'armDefense', unit: 'e1', defense: 'e1.counter' }, [
      { type: 'attack', attacker: 'a', skill: 'a.s', target: 'e1' },
      [0, 0, 0, 0],
    ]);
    const { state, events } = last(b);
    expect(events.find((e) => e.kind === 'counter')).toBeTruthy();
    expect(state.units.a!.hp).toBe(191);
  });

  it('反擊用的是防禦技能，擲硬幣不會觸發流血', () => {
    const { battle } = mk([counter]);
    const b = run(battle, { type: 'turnStart' }, { type: 'addStatus', unit: 'e1', status: 'bleed', potency: 3, count: 5 }, { type: 'armDefense', unit: 'e1', defense: 'e1.counter' }, [
      { type: 'attack', attacker: 'a', skill: 'a.s', target: 'e1' },
      [0, 0, 0, 0],
    ]);
    const { state, events } = last(b);
    expect(events.find((e) => e.kind === 'counter')).toBeTruthy();
    expect(events.filter((e) => e.kind === 'fixedDamage')).toHaveLength(0);
    expect(state.units.e1!.statuses.bleed).toMatchObject({ potency: 3, count: 5 });
  });

  it('無法被防禦的技能不觸發對方的防禦技能', () => {
    const { battle } = arena(
      [dummy('a', { side: 'ally', skills: ['a.s'] }), dummy('e1', { defenses: [evade.id] })],
      [skill('a.s', 5, [1], { traits: { undefendable: true } }), skill('e1.hit', 1, [1])],
      [{ ...evade, basePower: 50 }],
    );
    const b = run(battle, { type: 'turnStart' }, { type: 'armDefense', unit: 'e1', defense: 'e1.dodge' }, [
      { type: 'attack', attacker: 'a', skill: 'a.s', target: 'e1' },
      [0],
    ]);
    expect(last(b).events.filter((e) => e.kind === 'evade')).toHaveLength(0);
    expect(last(b).state.units.e1!.hp).toBe(195);
  });
});
