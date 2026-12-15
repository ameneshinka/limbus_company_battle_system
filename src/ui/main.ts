// 暫時的首頁：顯示範例調查員的換算結果，並用固定種子跑一場拚點，確認引擎在瀏覽器裡能動。
// KP 戰鬥畫面在 issue #17 才做。
import './style.css';
import {
  DEFAULT_SETTINGS,
  convertPc,
  createBattleState,
  newBattle,
  push,
  replay,
  type BattleEvent,
  type PcEntry,
} from '../engine';

const pc: PcEntry = {
  id: 'pc1',
  name: '範例調查員',
  coc: { STR: 60, CON: 55, SIZ: 65, DEX: 70, POW: 60, dodge: 35, fighting: 60 },
  attacks: [
    { tier: 1, skillName: '格鬥', skillValue: 60, weapon: { name: '小刀', damage: '1D4', melee: true } },
    { tier: 2, skillName: '格鬥', skillValue: 60, weapon: { name: '小刀', damage: '1D4', melee: true } },
    { tier: 3, skillName: '射擊', skillValue: 45, weapon: { name: '.38 手槍', damage: '1D10', melee: false } },
  ],
  defense: 'evade',
};

const conv = convertPc(pc, DEFAULT_SETTINGS);
const seed = Number(new URLSearchParams(location.search).get('seed') ?? 2026);
const state = createBattleState({
  settings: DEFAULT_SETTINGS,
  seed,
  units: [
    conv.unit,
    { id: 'e1', name: '木樁', side: 'enemy', maxHp: 150, speed: [3, 5], staggerThresholds: [50], sanity: { enabled: true }, skills: ['e1.s'], defenses: [] },
  ],
  skills: [...conv.skills, { id: 'e1.s', name: '揮擊', basePower: 4, coins: [{ power: 3 }, { power: 3 }], weight: 1 }],
  defenses: conv.defenses,
});
let b = newBattle(state);
b = push(b, { action: { type: 'turnStart' } });
b = push(b, { action: { type: 'clash', a: { unit: 'pc1', skill: 'pc1.s2' }, b: { unit: 'e1', skill: 'e1.s' } } });
const r = replay(b);

const nm = (id: string) => r.state.defs[id]?.name ?? id;
function describe(e: BattleEvent): string | null {
  switch (e.kind) {
    case 'coin': return `　${e.label}：${e.heads ? '正面' : '反面'}`;
    case 'clashStart': return `${nm(e.a)}「${e.aSkill}」對 ${nm(e.b)}「${e.bSkill}」拚點`;
    case 'clashExchange': return `第 ${e.n} 下：${e.aPower} 對 ${e.bPower}，${e.winner ? nm(e.winner) + ' 贏' : '平手重擲'}`;
    case 'coinBroken': return `　${nm(e.unit)} 第 ${e.coinIndex + 1} 枚硬幣${e.unbreakable ? '用掉（不可碎）' : '碎了'}`;
    case 'clashEnd': return `${nm(e.winner)} 拚點勝（拚了 ${e.clashCount} 次）`;
    case 'hit': return `　命中：威力 ${e.power} → ${e.damage} 傷害${e.toShield ? `（護盾吸收 ${e.toShield}）` : ''}`;
    case 'stagger': return `${nm(e.unit)} 失衡${'+'.repeat(e.level - 1)}`;
    case 'sanity': return `${nm(e.unit)} 理智 ${e.delta > 0 ? '+' : ''}${e.delta}（${e.reason}），現在 ${e.sp}`;
    case 'death': return `${nm(e.unit)} 倒下`;
    default: return null;
  }
}

const app = document.querySelector<HTMLDivElement>('#app')!;
const rows = Object.entries(conv.breakdown).map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('');
const log = r.steps.flatMap((s) => s.events).map(describe).filter(Boolean).map((t) => `<li>${t}</li>`).join('');
const u = r.state.units;
app.innerHTML = `
  <h1>拚點戰鬥引擎</h1>
  <p class="sub">建置中。目前完成規則核心，KP 戰鬥畫面在之後的版本。</p>
  <h2>範例調查員換算</h2>
  <table>${rows}</table>
  <h2>試打一場拚點（種子 ${seed}）</h2>
  <p>範例調查員 ${u.pc1!.hp} 血／理智 ${u.pc1!.sp}　木樁 ${u.e1!.hp} 血／理智 ${u.e1!.sp}</p>
  <ol>${log}</ol>
  <p class="sub">網址後面加上 ?seed=任意數字 可以換一場。</p>
`;
