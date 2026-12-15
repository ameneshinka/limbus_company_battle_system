// #20 編輯器的資料操作：從零做一個能開戰的 NPC、改 id 會帶著引用一起改、刪除會清掉引用
import { describe, expect, it } from 'vitest';
import { validatePack } from '../src/engine';
import { SAMPLE_PACK } from '../src/content/samples';
import { setupBattle } from '../src/content/autoplay';
import { Session } from '../src/ui/session';
import { autoTurn } from '../src/ui/actions';
import { addItem, clonePack, duplicateItem, emptyPack, freshId, locate, removeItem, renameId, usages } from '../src/ui/editor/packops';
import { withSamplePcs } from '../src/ui/editor/editor';

describe('內容包編輯器（#20）', () => {
  it('從空白開始：只用編輯器的新增，做出能開戰的 NPC', () => {
    const p = emptyPack('我的劇本');
    withSamplePcs(p);
    expect(validatePack(p)).toEqual([]);
    expect(p.units.filter((u) => u.side === 'ally')).toHaveLength(4);

    const si = addItem(p, 'skills');
    const sk = p.skills[si]!;
    sk.name = '利爪';
    const ui = addItem(p, 'units');
    const u = p.units[ui]!;
    u.name = '巷口的怪物';
    expect(u.skills).toEqual([p.skills[0]!.id]); // 預設先放第一個技能
    u.skills = [sk.id];
    const ei = addItem(p, 'encounters');
    p.encounters![ei]!.enemies = [u.id];
    expect(validatePack(p)).toEqual([]);

    const ids = [...p.units.filter((x) => x.side === 'ally').map((x) => x.id), u.id];
    const ses = new Session(setupBattle(p, ids, 5));
    let n = 0;
    while (ses.state.result === 'ongoing' && n++ < 40) expect(autoTurn(ses)).toBeNull();
    expect(ses.state.result).not.toBe('ongoing');
  });

  it('新 id 不會撞到現有的', () => {
    const p = clonePack(SAMPLE_PACK);
    const id = freshId(p, 'skills');
    expect(p.skills.some((s) => s.id === id)).toBe(false);
    const i = duplicateItem(p, 'units', 0);
    expect(p.units[i]!.id).not.toBe(p.units[0]!.id);
    expect(validatePack(p)).toEqual([]);
  });

  it('改技能 id：單位、輪替清單、技能組、被動裡的引用一起改', () => {
    const p = clonePack(SAMPLE_PACK);
    const i = p.skills.findIndex((s) => s.id === 'w.gaze');
    expect(renameId(p, 'skills', i, 'gaze2')).toBeNull();
    const text = JSON.stringify(p);
    expect(text).not.toContain('"w.gaze"');
    expect(p.units.find((u) => u.id === 'watcher')!.skills).toContain('gaze2');
    expect(validatePack(p)).toEqual([]);
  });

  it('改狀態 id 也會改被動裡的引用；不合法或重複的 id 會被擋下', () => {
    const p = clonePack(SAMPLE_PACK);
    const i = p.statuses!.findIndex((s) => s.id === 'foresight');
    expect(renameId(p, 'statuses', i, 'eyes')).toBeNull();
    expect(JSON.stringify(p)).not.toContain('"foresight"');
    expect(validatePack(p)).toEqual([]);
    expect(renameId(p, 'skills', 0, p.skills[1]!.id)).toContain('已經有人用了');
    expect(renameId(p, 'skills', 0, '中文')).toContain('只能用');
  });

  it('改單位 id：關卡裡的出場名單跟著改', () => {
    const p = clonePack(SAMPLE_PACK);
    const i = p.units.findIndex((u) => u.id === 'dancer');
    expect(renameId(p, 'units', i, 'dancer2')).toBeNull();
    expect(p.encounters!.find((e) => e.id === 'dancer')!.enemies).toContain('dancer2');
    expect(validatePack(p)).toEqual([]);
  });

  it('刪掉技能：清單裡的引用一起拿掉，被動裡的引用交給檢查器提醒', () => {
    const p = clonePack(SAMPLE_PACK);
    const i = p.skills.findIndex((s) => s.id === 's.volley');
    expect(usages(p, 'skills', 's.volley').length).toBeGreaterThan(0);
    removeItem(p, 'skills', i);
    expect(JSON.stringify(p.units.map((u) => [u.skills, u.patterns]))).not.toContain('s.volley');
    const errs = validatePack(p);
    for (const e of errs) expect(locate(e.path) ?? { kind: 'meta' }).toBeTruthy();
  });

  it('刪掉單位：關卡名單一起拿掉', () => {
    const p = clonePack(SAMPLE_PACK);
    removeItem(p, 'units', p.units.findIndex((u) => u.id === 'soldier1'));
    expect(p.encounters!.find((e) => e.id === 'herald')!.enemies).not.toContain('soldier1');
  });

  it('檢查器的錯誤能對到是哪一項', () => {
    const p = clonePack(SAMPLE_PACK);
    p.units[2]!.maxHp = 0;
    const errs = validatePack(p);
    expect(errs.length).toBeGreaterThan(0);
    expect(locate(errs[0]!.path)).toEqual({ kind: 'units', index: 2 });
  });
});
