// 理智、恐慌、低落（issue #9）

import type { Ctx } from './state';
import { def, unit } from './state';
import { fire } from './passives';

/** 正面率 = 50% + 理智%（夾在 0～100%） */
export function headsChance(sp: number): number {
  return Math.min(1, Math.max(0, (50 + sp) / 100));
}

function panicAt(ctx: Ctx, id: string): number {
  return def(ctx.s, id).sanity.panicAt ?? ctx.s.settings.sanity.panicAt;
}

/** 加減理智；固定恐慌或沒有理智的單位不變。到恐慌門檻就預約恐慌（下回合生效） */
export function addSp(ctx: Ctx, id: string, delta: number, reason: string): void {
  const u = unit(ctx.s, id);
  const d = def(ctx.s, id);
  if (!d.sanity.enabled || d.sanity.fixed || u.dead || delta === 0) return;
  const { min, max } = ctx.s.settings.sanity;
  const before = u.sp;
  u.sp = Math.min(max, Math.max(min, u.sp + delta));
  if (u.sp === before) return;
  ctx.events.push({ kind: 'sanity', unit: id, delta: u.sp - before, sp: u.sp, reason });
  if (u.sp <= panicAt(ctx, id) && !u.panicked && !u.panicPending) {
    u.panicPending = true;
  }
}

/** 單位陣亡時：擊殺者 +10、同陣營其他人 −10 */
export function onDeath(ctx: Ctx, deadId: string, killerId: string | null): void {
  const s = ctx.s;
  const deadSide = def(s, deadId).side;
  if (killerId && def(s, killerId).side !== deadSide) addSp(ctx, killerId, s.settings.sanity.kill, '擊殺');
  for (const id of s.order) {
    if (id === deadId) continue;
    const u = unit(s, id);
    if (!u.dead && def(s, id).side === deadSide) addSp(ctx, id, s.settings.sanity.allyDeath, '隊友陣亡');
  }
}

/** 回合開始：預約的恐慌生效；檢查低落 */
export function sanityTurnStart(ctx: Ctx): void {
  const s = ctx.s;
  for (const id of s.order) {
    const u = unit(s, id);
    const d = def(s, id);
    u.lowMorale = false;
    if (u.dead || !d.sanity.enabled) continue;
    if (u.panicPending) {
      u.panicPending = false;
      u.panicked = true;
      ctx.events.push({ kind: 'panic', unit: id });
      fire(ctx, 'panic', { self: id });
      continue;
    }
    const lowAt = d.sanity.lowMoraleAt === undefined ? s.settings.sanity.lowMoraleAt : d.sanity.lowMoraleAt;
    if (lowAt !== null && u.sp <= lowAt) {
      const chance = (d.sanity.lowMoraleChance ?? s.settings.sanity.lowMoraleChance) / 100;
      if (ctx.roller.chance(chance, `${d.name} 低落判定`)) {
        u.lowMorale = true;
        ctx.events.push({ kind: 'lowMorale', unit: id });
      }
    }
  }
}

/** 回合結束：恐慌的單位恢復（PC 回到 0；敵人預設停在原處） */
export function sanityTurnEnd(ctx: Ctx): void {
  const s = ctx.s;
  for (const id of s.order) {
    const u = unit(s, id);
    if (!u.panicked) continue;
    const d = def(s, id);
    u.panicked = false;
    const fallback = d.side === 'ally' ? s.settings.sanity.panicRecoverTo : null;
    const to = d.sanity.recoverTo === undefined ? fallback : d.sanity.recoverTo;
    if (to !== null && !d.sanity.fixed) {
      const before = u.sp;
      u.sp = to;
      if (before !== to) ctx.events.push({ kind: 'sanity', unit: id, delta: to - before, sp: to, reason: '恐慌恢復' });
    }
    // 沒有恢復值的單位停在原處；恐慌只持續一回合，內容包可用被動延長
  }
}
