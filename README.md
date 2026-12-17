# dungeonMake

第一人稱、只能走路的中世紀地下城（隨機拼接的 5 × 5 圖塊）。規格見 [SPEC.md](SPEC.md)。

## 執行

用了 ES modules（three.js 從 CDN 載入），要用本機伺服器開，不能直接雙擊 index.html：

```
npx serve .
```

或 VS Code 的 Live Server，開 `index.html`。網址加 `?seed=123` 指定種子（同一個種子 = 同一個地下城）。

## 操作

| 按鍵 | 動作 |
|---|---|
| 點「進入」 | 鎖定滑鼠 |
| W A S D | 移動 |
| Shift | 跑步（蹲著時按住跑步會站起來） |
| C | 切換蹲著慢走：鏡頭變低、速度 0.65 倍、腳步聲 0.4 倍（設定面板「玩家」可調） |
| 滑鼠 | 看四周 |
| Alt | 切換滑鼠：放開滑鼠操作右側設定面板（遊戲不暫停），再按一次或點畫面回到視角控制 |
| R | 重新生成地下城 |
| Esc | 暫停（解除滑鼠鎖定，這時可以用右側的設定面板調整） |

## 檔案

| 檔案 | 內容 |
|---|---|
| `src/common/js/main.js` | 遊戲主程式：場景、霧、光線、設定（火焰動畫 `torch.flameUrl` 在這裡填） |
| `src/common/js/dungeon/layout.js` | 拼接：哪些邊打開、每塊的種類與轉向 |
| `src/common/js/dungeon/tileBuilder.js` | 一個圖塊：牆、洞口、天花板、擺設、火把位置、碰撞 |
| `src/common/js/dungeon/dungeonBuilder.js` | 把 25 塊放到世界座標，碰撞查詢 |
| `src/common/js/dungeon/geometry.js` | 石塊、石頭、墓碑、雕像、火把支架的幾何 |
| `src/common/js/dungeon/textures.js` | 程式畫的貼圖（砌石牆、地板石板、石頭） |
| `src/common/js/dungeon/torchLights.js` | 火焰與最近幾支火把的燈光（數量、淡入距離可調） |
| `src/common/js/player/firstPersonController.js` | 第一人稱移動與碰撞 |
| `src/common/js/ui/minimap.js` | 左上角小地圖 |
| `src/common/js/dungeon/torchSounds.js` | 火的燃燒聲（離玩家最近的火源才播放） |
| `src/common/js/dungeon/decals.js` | 貼花：裂痕、污漬、碎石、蜘蛛網 |
| `src/common/js/player/footsteps.js` | 腳步聲：預設程式合成；在 `main.js` 的 `stepSoundUrls` 填音檔就改用音檔 |
| `src/sound/campfire.mp3` | 火的聲音（從 fighterMake 複製） |
| `src/common/js/ui/settingsPanel.js` | 右側設定面板（亮度、青苔、霧、火把、玩家、圖塊大小、種子；改過的值存在瀏覽器） |
