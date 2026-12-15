# 拚點戰鬥引擎

COC 跑團用的拚點戰鬥規則引擎。引擎只做**機制**；角色、技能、被動、關卡都放在劇本內容包，換劇本不用改程式。

比喻：引擎是遊戲機，規則設定檔是遊戲機的系統設定，內容包是卡帶。

> 本專案只參考公開的遊戲機制，不收錄任何原作角色、人格、技能文字、美術或劇情。

## 目前進度

| 里程碑 | 狀態 |
|---|---|
| M0 準備（#1） | 專案骨架、測試、自動部署設定完成 |
| M1 規則核心（#2～#10） | 完成：種子亂數與紀錄、設定檔、資料模型與檢查器、COC 換算、拚點、傷害、失衡、理智、防禦技能 |
| M2 完整戰鬥規則（#11～#16） | 完成：被動積木、內建狀態、牌堆與輪替出招、回合流程與拚點配對、boss 轉階段、三個原創範例首領與黃金回放測試 |
| M3～M6 | 還沒開始 |

## 資料夾

| 位置 | 內容 |
|---|---|
| `src/engine/` | 規則引擎，純計算，不碰畫面 |
| `src/engine/settings.ts` | 規則設定檔：所有數字的預設值與檢查 |
| `src/engine/coc.ts` | COC 7版換算公式 |
| `src/engine/combat.ts` | 拚點、單方面攻擊、防禦技能 |
| `src/engine/damage.ts` | 傷害公式、失衡 |
| `src/engine/sanity.ts` | 理智、恐慌、低落 |
| `src/engine/battle.ts` | 行動紀錄、回放、回上一步、匯出 |
| `src/engine/blocks.ts`、`passives.ts` | 被動積木的格式與執行 |
| `src/engine/statuses.ts` | 內建狀態（燒傷、流血、破裂、沉淪、呼吸、充能、震顫……） |
| `src/engine/deck.ts` | 牌堆、強化、輪替出招 |
| `src/engine/turn.ts` | 回合流程、拚點配對、轉階段 |
| `src/content/samples.ts` | 範例內容包：三個原創首領＋四位調查員 |
| `src/content/autoplay.ts` | 自動打完一場（回放測試、快速試打用） |
| `src/ui/` | 網頁畫面（目前只有試算頁） |
| `tests/` | 自動測試 |

## 常用指令

```
npm install      # 第一次先裝套件
npm test         # 跑全部測試
npm run dev      # 在自己電腦上開網頁
npm run build    # 打包成可以放上網的檔案
```

推到 `main` 之後，GitHub Actions 會先跑測試，通過才部署到 GitHub Pages。
