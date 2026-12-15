// 內容包檢查器（issue #4）
//
// 存檔或開戰前跑一次，逐條列出錯誤，每條都說清楚是哪個東西、哪一欄。

import type { ContentPack } from './model';
import { loadSettings } from './settings';
import { BUILTIN_STATUSES } from './statuses';
import { checkBlocks } from './blockcheck';
import { checkExpr } from './expr';

export interface PackError {
  /** 出錯的位置，例如 units[2].skills[0] */
  path: string;
  message: string;
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isInt = (v: unknown): v is number => isNum(v) && Number.isInteger(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

const DAMAGE_TYPES = ['slash', 'pierce', 'blunt'];
const DEFENSE_KINDS = ['guard', 'evade', 'counter'];
const RESIST_TIERS = ['fatal', 'weak', 'normal', 'endure', 'ineffective', 'immune'];

export function validatePack(input: unknown): PackError[] {
  const errors: PackError[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });

  if (!isObj(input)) {
    err('', '內容包要是一個物件（{ ... }）');
    return errors;
  }
  const pack = input as Partial<ContentPack> & Obj;

  // meta
  if (!isObj(pack.meta)) err('meta', '缺少劇本資訊 meta');
  else {
    if (!isStr(pack.meta.name)) err('meta.name', '劇本資訊缺少名稱');
    if (pack.meta.settings !== undefined) {
      for (const e of loadSettings(pack.meta.settings).errors) err(`meta.settings.${e.path}`, e.message);
    }
  }

  const skillIds = new Set<string>();
  const defenseIds = new Set<string>();
  const allIds = new Map<string, string>();
  const claimId = (id: unknown, path: string, what: string) => {
    if (!isStr(id)) {
      err(`${path}.id`, `${what}缺少 id`);
      return;
    }
    const prev = allIds.get(id);
    if (prev) err(`${path}.id`, `id「${id}」重複了，${prev} 也用了這個 id`);
    else allIds.set(id, path);
  };

  // 攻擊技能
  if (!Array.isArray(pack.skills)) err('skills', '缺少技能庫 skills（沒有技能也要寫空清單 []）');
  else
    pack.skills.forEach((s: unknown, i) => {
      const p = `skills[${i}]`;
      if (!isObj(s)) return err(p, '技能要是一個物件');
      claimId(s.id, p, '技能');
      if (isStr(s.id)) skillIds.add(s.id);
      const label = `技能「${isStr(s.name) ? s.name : s.id ?? i}」`;
      if (!isStr(s.name)) err(`${p}.name`, `${label}缺少名稱`);
      if (!isInt(s.basePower)) err(`${p}.basePower`, `${label}的基礎威力要填整數`);
      if (!isNum(s.weight) || s.weight < 0) err(`${p}.weight`, `${label}的牌堆權重要填 0 以上的數字`);
      checkCoins(s.coins, p, label, err);
      checkDamageType(s.damageType, p, label, err);
      if (s.attackWeight !== undefined && (!isInt(s.attackWeight) || s.attackWeight < 1))
        err(`${p}.attackWeight`, `${label}的攻擊權重要填 1 以上的整數`);
      checkTags(s.tags, p, label, err);
    });

  // 防禦技能
  if (!Array.isArray(pack.defenses)) err('defenses', '缺少防禦技能庫 defenses（沒有也要寫空清單 []）');
  else
    pack.defenses.forEach((s: unknown, i) => {
      const p = `defenses[${i}]`;
      if (!isObj(s)) return err(p, '防禦技能要是一個物件');
      claimId(s.id, p, '防禦技能');
      if (isStr(s.id)) defenseIds.add(s.id);
      const label = `防禦技能「${isStr(s.name) ? s.name : s.id ?? i}」`;
      if (!isStr(s.name)) err(`${p}.name`, `${label}缺少名稱`);
      if (!DEFENSE_KINDS.includes(s.kind as string)) err(`${p}.kind`, `${label}的種類只能是 guard（防守）、evade（閃避）、counter（反擊）`);
      if (!isInt(s.basePower)) err(`${p}.basePower`, `${label}的基礎威力要填整數`);
      checkCoins(s.coins, p, label, err);
      checkDamageType(s.damageType, p, label, err);
      checkTags(s.tags, p, label, err);
    });

  // 單位
  if (!Array.isArray(pack.units)) err('units', '缺少單位清單 units（沒有也要寫空清單 []）');
  else
    pack.units.forEach((u: unknown, i) => {
      const p = `units[${i}]`;
      if (!isObj(u)) return err(p, '單位要是一個物件');
      claimId(u.id, p, '單位');
      const label = `單位「${isStr(u.name) ? u.name : u.id ?? i}」`;
      if (!isStr(u.name)) err(`${p}.name`, `${label}缺少名稱`);
      if (u.side !== 'ally' && u.side !== 'enemy') err(`${p}.side`, `${label}的陣營只能是 ally（我方）或 enemy（敵方）`);
      if (!isInt(u.maxHp) || u.maxHp < 1) err(`${p}.maxHp`, `${label}的最大血量要填 1 以上的整數`);
      if (!Array.isArray(u.speed) || u.speed.length !== 2 || !isInt(u.speed[0]) || !isInt(u.speed[1]))
        err(`${p}.speed`, `${label}的速度要寫成 [下限, 上限]，例如 [4, 7]`);
      else if (u.speed[0] > u.speed[1]) err(`${p}.speed`, `${label}的速度下限 ${u.speed[0]} 比上限 ${u.speed[1]} 大`);
      else if (u.speed[0] < 0) err(`${p}.speed`, `${label}的速度不能是負數`);
      if (!Array.isArray(u.staggerThresholds)) err(`${p}.staggerThresholds`, `${label}缺少失衡閾值（沒有就寫 []）`);
      else
        u.staggerThresholds.forEach((t: unknown, j) => {
          if (!isNum(t) || t <= 0 || t >= 100) err(`${p}.staggerThresholds[${j}]`, `${label}的第 ${j + 1} 條失衡閾值要在 0～100（%）之間`);
        });
      if (!isObj(u.sanity)) err(`${p}.sanity`, `${label}缺少理智設定 sanity（沒有理智就寫 { "enabled": false }）`);
      else if (typeof u.sanity.enabled !== 'boolean') err(`${p}.sanity.enabled`, `${label}的 sanity.enabled 要填 true 或 false`);
      if (!Array.isArray(u.skills)) err(`${p}.skills`, `${label}缺少技能清單`);
      else {
        if (u.skills.length === 0) err(`${p}.skills`, `${label}至少要有一個攻擊技能`);
        u.skills.forEach((id: unknown, j) => {
          if (!isStr(id) || !skillIds.has(id))
            err(`${p}.skills[${j}]`, `${label}引用了不存在的技能「${String(id)}」`);
        });
      }
      if (!Array.isArray(u.defenses)) err(`${p}.defenses`, `${label}缺少防禦技能清單（沒有就寫 []）`);
      else
        u.defenses.forEach((id: unknown, j) => {
          if (!isStr(id) || !defenseIds.has(id))
            err(`${p}.defenses[${j}]`, `${label}引用了不存在的防禦技能「${String(id)}」`);
        });
      if (u.resist !== undefined) {
        if (!isObj(u.resist)) err(`${p}.resist`, `${label}的抗性要寫成 { "slash": "weak", ... }`);
        else
          for (const [k, v] of Object.entries(u.resist)) {
            if (!DAMAGE_TYPES.includes(k)) err(`${p}.resist.${k}`, `${label}的抗性只能設 slash、pierce、blunt`);
            if (!RESIST_TIERS.includes(v as string)) err(`${p}.resist.${k}`, `${label}的抗性等級只能是 ${RESIST_TIERS.join('、')}`);
          }
      }
    });

  // PC
  if (pack.pcs !== undefined) {
    if (!Array.isArray(pack.pcs)) err('pcs', 'pcs 要是清單');
    else
      pack.pcs.forEach((pc: unknown, i) => {
        const p = `pcs[${i}]`;
        if (!isObj(pc)) return err(p, 'PC 要是一個物件');
        claimId(pc.id, p, 'PC');
        const label = `PC「${isStr(pc.name) ? pc.name : pc.id ?? i}」`;
        if (!isStr(pc.name)) err(`${p}.name`, `${label}缺少名稱`);
        if (!isObj(pc.coc)) err(`${p}.coc`, `${label}缺少 COC 角卡數值`);
        else
          for (const k of ['STR', 'CON', 'SIZ', 'DEX']) {
            if (!isInt(pc.coc[k]) || (pc.coc[k] as number) < 0) err(`${p}.coc.${k}`, `${label}的 ${k} 要填 0 以上的整數`);
          }
        if (!Array.isArray(pc.attacks) || pc.attacks.length === 0) err(`${p}.attacks`, `${label}至少要綁一個攻擊技能`);
        else
          pc.attacks.forEach((a: unknown, j) => {
            const ap = `${p}.attacks[${j}]`;
            if (!isObj(a)) return err(ap, '攻擊綁定要是一個物件');
            if (a.tier !== 1 && a.tier !== 2 && a.tier !== 3) err(`${ap}.tier`, `${label}第 ${j + 1} 個攻擊的階級只能是 1、2、3`);
            if (!isInt(a.skillValue) || a.skillValue < 0) err(`${ap}.skillValue`, `${label}第 ${j + 1} 個攻擊的技能值要填 0 以上的整數`);
            if (!isObj(a.weapon) || !isStr(a.weapon.damage)) err(`${ap}.weapon`, `${label}第 ${j + 1} 個攻擊缺少武器傷害骰`);
            else if (parseDiceAverage(a.weapon.damage) === null)
              err(`${ap}.weapon.damage`, `${label}第 ${j + 1} 個攻擊的傷害骰「${a.weapon.damage}」看不懂，要寫成 1D4、2D6+4 這種格式`);
          });
        if (!DEFENSE_KINDS.includes(pc.defense as string)) err(`${p}.defense`, `${label}的防禦技能只能是 guard、evade、counter`);
      });
  }

  // 積木（被動、技能效果、狀態、技能組）
  const statusIds = new Set(BUILTIN_STATUSES.map((s) => s.id));
  if (pack.statuses !== undefined) {
    if (!Array.isArray(pack.statuses)) err('statuses', 'statuses 要是清單');
    else
      pack.statuses.forEach((s: unknown) => {
        if (isObj(s) && isStr(s.id)) statusIds.add(s.id);
      });
  }
  const env = { statusIds };
  const MOD_KEYS = ['damageUp', 'damageDown', 'fragile', 'protection', 'critChance', 'critBonus', 'basePower', 'coinPower', 'clashPower', 'finalPower', 'speed'];
  if (Array.isArray(pack.statuses))
    pack.statuses.forEach((s: unknown, i) => {
      const p = `statuses[${i}]`;
      if (!isObj(s)) return err(p, '狀態要是一個物件');
      const label = `狀態「${isStr(s.name) ? s.name : s.id ?? i}」`;
      if (!isStr(s.id)) err(`${p}.id`, `${label}缺少 id`);
      if (!isStr(s.name)) err(`${p}.name`, `${label}缺少名稱`);
      if (s.duration !== undefined && s.duration !== 'turn') err(`${p}.duration`, `${label}的 duration 只能是 "turn"（回合結束移除）或不寫`);
      if (s.mods !== undefined) {
        if (!isObj(s.mods)) err(`${p}.mods`, `${label}的數值修正要寫成 { "fragile": "potency" }`);
        else
          for (const [k, v] of Object.entries(s.mods)) {
            if (!MOD_KEYS.includes(k)) err(`${p}.mods.${k}`, `${label}沒有「${k}」這種數值修正，可用：${MOD_KEYS.join('、')}`);
            const m = typeof v === 'number' || typeof v === 'string' ? checkExpr(v) : '要填數字或算式';
            if (m) err(`${p}.mods.${k}`, `${label}的修正算式有問題：${m}`);
          }
      }
      if (s.damageTypes !== undefined && (!Array.isArray(s.damageTypes) || s.damageTypes.some((d) => !DAMAGE_TYPES.includes(d as string))))
        err(`${p}.damageTypes`, `${label}的傷害類型只能是 slash、pierce、blunt`);
      checkBlocks(s.blocks, `${p}.blocks`, err, env);
    });
  for (const [key, list] of [['skills', pack.skills], ['defenses', pack.defenses]] as const) {
    if (!Array.isArray(list)) continue;
    list.forEach((s: unknown, i) => {
      if (!isObj(s)) return;
      checkBlocks(s.effects, `${key}[${i}].effects`, err, env);
      if (Array.isArray(s.coins)) s.coins.forEach((c: unknown, j) => isObj(c) && checkBlocks(c.effects, `${key}[${i}].coins[${j}].effects`, err, env));
    });
  }
  if (Array.isArray(pack.units))
    pack.units.forEach((u: unknown, i) => {
      if (!isObj(u)) return;
      checkBlocks(u.passives, `units[${i}].passives`, err, env);
      if (u.patterns !== undefined) {
        if (!isObj(u.patterns)) return err(`units[${i}].patterns`, '輪替清單要寫成 { "清單名": [["技能1", "技能2"], ["技能3"]] }');
        for (const [pn, rows] of Object.entries(u.patterns)) {
          if (!Array.isArray(rows) || rows.length === 0) err(`units[${i}].patterns.${pn}`, `輪替清單「${pn}」至少要有一回合`);
          else
            rows.forEach((row: unknown, r) => {
              if (!Array.isArray(row)) return err(`units[${i}].patterns.${pn}[${r}]`, '每一回合要是技能清單');
              row.forEach((id: unknown, c) => (!isStr(id) || !(skillIds.has(id) || defenseIds.has(id))) && err(`units[${i}].patterns.${pn}[${r}][${c}]`, `輪替清單「${pn}」引用了不存在的技能「${String(id)}」`));
            });
        }
      }
      if (u.pattern !== undefined && (!isObj(u.patterns) || !(String(u.pattern) in u.patterns)))
        err(`units[${i}].pattern`, `起始輪替清單「${String(u.pattern)}」不存在`);
    });
  if (Array.isArray(pack.skills))
    pack.skills.forEach((s: unknown, i) => {
      if (isObj(s) && s.enhances !== undefined && (!isStr(s.enhances) || !skillIds.has(s.enhances)))
        err(`skills[${i}].enhances`, `強化版指向不存在的技能「${String(s.enhances)}」`);
    });
  if (pack.skillSets !== undefined) {
    if (!Array.isArray(pack.skillSets)) err('skillSets', 'skillSets 要是清單');
    else
      pack.skillSets.forEach((k: unknown, i) => {
        const p = `skillSets[${i}]`;
        if (!isObj(k)) return err(p, '技能組要是一個物件');
        claimId(k.id, p, '技能組');
        if (!Array.isArray(k.skills)) err(`${p}.skills`, '技能組缺少技能清單');
        else k.skills.forEach((id: unknown, j) => (!isStr(id) || !skillIds.has(id)) && err(`${p}.skills[${j}]`, `技能組引用了不存在的技能「${String(id)}」`));
        checkBlocks(k.passives, `${p}.passives`, err, env);
      });
  }
  if (pack.encounters !== undefined) {
    const unitIds = new Set(Array.isArray(pack.units) ? pack.units.filter(isObj).map((u) => u.id).filter(isStr) : []);
    const encIds = new Set<string>();
    if (!Array.isArray(pack.encounters)) err('encounters', 'encounters（關卡）要是清單');
    else
      pack.encounters.forEach((e: unknown, i) => {
        const p = `encounters[${i}]`;
        if (!isObj(e)) return err(p, '關卡要是一個物件');
        if (!isStr(e.id) || e.id === '') err(`${p}.id`, '關卡缺少 id');
        else if (encIds.has(e.id)) err(`${p}.id`, `關卡 id「${e.id}」重複了`);
        else encIds.add(e.id);
        if (!isStr(e.name)) err(`${p}.name`, '關卡缺少名稱');
        if (!Array.isArray(e.enemies) || e.enemies.length === 0) err(`${p}.enemies`, '關卡至少要有一個敵人');
        else e.enemies.forEach((id: unknown, j) => (!isStr(id) || !unitIds.has(id)) && err(`${p}.enemies[${j}]`, `關卡引用了不存在的單位「${String(id)}」`));
        if (e.allies !== undefined && Array.isArray(e.allies)) e.allies.forEach((id: unknown, j) => (!isStr(id) || !unitIds.has(id)) && err(`${p}.allies[${j}]`, `關卡引用了不存在的單位「${String(id)}」`));
      });
  }

  return errors;
}

function checkCoins(coins: unknown, p: string, label: string, err: (path: string, m: string) => void) {
  if (!Array.isArray(coins) || coins.length === 0) {
    err(`${p}.coins`, `${label}至少要有一枚硬幣`);
    return;
  }
  coins.forEach((c: unknown, j) => {
    if (!isObj(c) || !isInt(c.power)) err(`${p}.coins[${j}]`, `${label}第 ${j + 1} 枚硬幣的威力要填整數`);
  });
}

function checkDamageType(t: unknown, p: string, label: string, err: (path: string, m: string) => void) {
  if (t !== undefined && !DAMAGE_TYPES.includes(t as string))
    err(`${p}.damageType`, `${label}的傷害類型只能是 slash（斬）、pierce（突）、blunt（打）`);
}

function checkTags(t: unknown, p: string, label: string, err: (path: string, m: string) => void) {
  if (t !== undefined && (!Array.isArray(t) || t.some((x) => !isStr(x)))) err(`${p}.tags`, `${label}的標籤要是文字清單`);
}

/** 解析 "1D4"、"2D6+4"、"1D3-1"、"4" 這類傷害骰，回傳平均值；看不懂回傳 null */
export function parseDiceAverage(expr: string): number | null {
  const s = expr.replace(/\s+/g, '').toUpperCase();
  if (!/^[0-9D+\-]+$/.test(s) || s.length === 0) return null;
  const terms = s.match(/[+-]?[^+-]+/g);
  if (!terms) return null;
  let total = 0;
  for (const term of terms) {
    const sign = term.startsWith('-') ? -1 : 1;
    const body = term.replace(/^[+-]/, '');
    const m = /^(\d*)D(\d+)$/.exec(body);
    if (m) {
      const n = m[1] === '' ? 1 : Number(m[1]);
      const sides = Number(m[2]);
      if (sides < 1 || n < 1) return null;
      total += sign * n * ((sides + 1) / 2);
    } else if (/^\d+$/.test(body)) {
      total += sign * Number(body);
    } else return null;
  }
  return total;
}
