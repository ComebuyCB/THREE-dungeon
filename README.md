# dungeonMake

第一人稱的中世紀地下城（12 × 12 的 10 m 圖塊拼成房間與走廊）：讀華麗書本得到見聞，找出通往下一層的方法。規格見 [SPEC.md](SPEC.md)，之後要做的見 [TODO.md](TODO.md)。

## 執行

用了 ES modules（three.js、物理引擎 Rapier 從 CDN 載入），要用本機伺服器開，不能直接雙擊 index.html：

```
npx serve .
```

或 VS Code 的 Live Server，開 `index.html`。網址加 `?seed=123` 指定種子（同一個種子 = 同一個地下城；有存檔時不理，用過就從網址拿掉）。

## 操作

開啟頁面先載入標題畫面，看標題的時候在後面載入比較輕的東西；第一次按「開始遊戲」會先走到標題的門前停下來，把整座地下城載入完（約 15 ~ 25 秒，看電腦），再跑下樓梯、進到起點房，開始玩之後不再載入；標題畫面的「遊戲教學」可以玩教學：開一張 2 × 2 的小地圖，照左邊的清單做，做完的打勾變綠色，全部完成、或走到逃生口會問要開始遊戲還是繼續探索。

| 按鍵 | 動作 |
|---|---|
| 點「開始遊戲」、「繼續」 | 鎖定滑鼠 |
| W A S D | 移動 |
| Shift | 跑步（蹲著時按住跑步會站起來）；消耗體力，約 10 秒見底，停下 0.5 秒後開始回復 |
| 空白鍵 | 跳躍（按住會連續跳），跳得上石頭、桌子、木桶、墓碑、篝火等擺設；高度在設定面板「玩家」可調 |
| C | 切換蹲著慢走：鏡頭變低、速度 0.6 倍、腳步聲 0.4 倍（設定面板「玩家」可調） |
| 滑鼠 | 看四周 |
| Alt | 切換滑鼠：放開滑鼠操作右側設定面板（遊戲不暫停），再按一次或點畫面回到視角控制 |
| 滑鼠右鍵 | 互動、放置：拿起對準的物件、牆上的火把（手上有東西就放進背包的空格，背包滿了才交換），拿著火把對準空的火把台 = 放上去；在背包裡 = 喝掉指著的藥水（按一下就好，再按一次取消；其他東西沒有作用） |
| 右鍵讀條 | 點一下開始讀條，再點一下停止；移開準心、走遠也會停止。讀條滿了才生效：喝藥水 0.5 秒（喝完變空瓶）；沒有對準火時，按住右鍵 1 秒熄滅手上燒著的火把（放開就取消）；對準燒著的火按一下右鍵 1 秒熄滅它；點火：手上與對準的火把一個燒著、一個熄滅，熄滅的會被點燃（3 秒）；拿熄滅的火把對準篝火、火盆 1.5 秒點燃；拿燒著的火把對準沒有火的篝火 3 秒點燃；拿空瓶裝聖水、發光的土 5 秒；打開出口的鐵柵欄 1 秒 |
| 左鍵 | 用手上的物件揮擊（鐵劍揮得比較大），空手 = 右手出拳，打得到史萊姆 |
| 學會「劍聖」、拿著劍 | 點左鍵 = 連砍兩下；按住左鍵 = 蓄力，放開往下重劈（2 倍 ~ 5 倍傷害）；按住右鍵 = 格擋前方 180 度；按住中鍵投擲時劍尖朝前，刺到會受傷（傷害同下劈） |
| E（石頭史萊姆、倒地） | 土壤撒到史萊姆會變成石頭：按 E 搬起來，再按 E 放下，搬著時不能做別的事；倒地時按 E 念咒語爬起來（每層一次，只有單人） |
| E、F（安全房） | 打開的鐵柵欄後面：對著原木按 E 坐下 = 準備前往下一層，再按 E 或走動 = 取消；坐著時按 F 存檔 |
| A / D（多人、死亡後） | 換下一個隊友的視角；活著的人對死亡的隊友按 E = 拿走他身上的東西 |
| 滑鼠左鍵 | 在背包裡：點一下 = 右手換成那個物件；拖曳 = 移到別格（有東西就互換），拖到視窗外就丟掉 |
| Q | 左右手交換（右手空的 = 把左手的拿回來）；在背包裡 = 指著的物件跟左手的交換 |
| 滑鼠中鍵 | 點一下 = 輕輕丟出手上的物件；按住 = 蓄力投擲（放開丟出去，越久越遠，2 秒最遠，按右鍵取消）；在背包裡 = 丟掉指著的物件 |
| Tab | 開關大地圖（左邊 2/3）與背包（右邊 1/3）；遊戲不暫停，可以邊走邊開 |
| T | 在腳下放一個標記（閃爍的叉叉，往上一道光）；對著標記（或站在上面）再按一次 = 拿掉。在大地圖上用滑鼠指著標記：E 跟隨（畫面上有箭頭指著它、隔著牆也看得到）、T 刪除 |
| O | 除錯用：小地圖切換成整張地圖 |
| P | 除錯用的自由視角：WASD 往看的方向飛、空白鍵上、C 下、Shift 加速，穿過任何東西、全部圖塊都畫、沒有霧；主角（探險修士）留在原地，飛出去就看得到自己的樣子；再按一次回到原本站的地方 |
| 1 ~ 6 | 選背包的一格，拿著那格的物件（空的就是空手）；滾輪也可以切換 |
| Esc | 背包開著 = 關背包；否則開選單（遊戲暫停）、再按一次回到遊戲；「回到標題」丟掉現在的地下城，「設定」可以調畫質（低 / 中 / 高）、滑鼠靈敏度、亮度、音量；標題的「單人遊戲」→「從頭開始」按兩次開始，按一次後右邊可以換種子碼（開始玩之後就固定）；「讀取存檔」可以從「上次進度」或 5 格存檔開始、刪除、下載成檔案、在別的裝置匯入；「設定」最下面可以刪除本機所有儲存資料 |

## 物件檢視

開 `viewer.html`（一樣要用本機伺服器）：一次看一種物件（← → 換；大小跟遊戲裡一樣，旁邊站著主角比大小），切換低 / 中 / 高畫質、看面數，試調減面的設定，算整張地圖用了幾面。調好按「複製」，再寫回 `propKinds.js`（每種擺設的 `simple`）或 `quality.js`。

## 檔案

| 檔案 | 內容 |
|---|---|
| `src/common/js/main.js` | 遊戲主程式：場景、霧、光線、設定（火焰動畫 `torch.flameUrl` 在這裡填） |
| `src/common/js/dungeon/layout.js` | 拼接：哪些邊打開、每塊的種類與轉向 |
| `src/common/js/dungeon/tileBuilder.js` | 一個圖塊：牆、洞口、天花板、擺設、火把位置、碰撞 |
| `src/common/js/dungeon/dungeonBuilder.js` | 把每一塊放到世界座標，碰撞查詢 |
| `src/common/js/quality.js` | 畫質（低 / 中 / 高）各自的解析度與細緻程度 |
| `src/common/js/viewer/` | 物件檢視（`viewer.html`）：`modelViewer.js` = 畫面與面板、`modelList.js` = 有哪些物件、`mapUsage.js` = 算整張地圖的用量 |
| `src/common/js/deviceQuality.js` | 第一次開啟時量顯示卡的速度，挑跑得動的畫質當預設 |
| `src/common/js/saves.js` | 存檔（localStorage）：上次進度（單人、多人各一個）+ 5 格手動存檔（種子碼、第幾層、生命、背包）；匯入、清除全部資料 |
| `src/common/js/net/multiplayer.js` | 多人連線（試做）：玩家、物品、機關、史萊姆、倒數的同步，扶隊友、斷線掉東西、一起換層 |
| `src/common/js/net/room.js` | 開房間、加入（PeerJS）；`track.js` = 播放別人傳來的位置、`remotePlayer.js` = 別的玩家的人物 |
| `src/common/js/ui/roomWindow.js` | 標題的「多人遊戲」頁：房號、名單、開始 |
| `src/common/js/ui/saveWindow.js` | 存檔視窗：標題的「讀取存檔」（開始、刪除、下載、匯入）、安全房的「存檔」 |
| `src/common/js/dungeon/openings.js` | 洞口的輪廓、牆上看得到隔壁的破洞（相鄰兩塊共用） |
| `src/common/js/dungeon/rocks.js` | 地上的石頭：大石頭、碎石、掉下來的方石塊、碎屑 |
| `src/common/js/dungeon/geometry.js` | 幾何工具：擺放、貼圖座標、石塊、石頭 |
| `src/common/js/dungeon/parts.js` | 擺設的零件：木板、原木、骨頭、管子、曲面 |
| `src/common/js/dungeon/monuments.js` | 雕像（騎士、鐵甲騎士、祈禱的修士、拿書的修士）、墓碑、鏟子 |
| `src/common/js/dungeon/shrines.js` | 雕像前面的水池、書台桌（書是物件，見 `items/magicBook.js`）；出口的樓梯、鐵柵欄 |
| `src/common/js/dungeon/hall.js` | 中央大廳：大水池（池底發光）、斷掉的石柱、掉下來的天花板石塊 |
| `src/common/js/dungeon/tree.js` | 中央大廳的大樹：樹幹、樹根、天花板上面的樹枝與樹冠 |
| `src/common/js/dungeon/water.js` | 中央大廳的水：滴水的水窪、天花板的水滴與水花（shader 算落下與濺起） |
| `src/common/js/dungeon/rain.js` | 中央大廳的雨：碰到東西（地面、樹、石頭、玩家）才濺起水花（高度圖 + 每個畫面在 JS 裡算） |
| `src/common/js/dungeon/chest.js` | 寶箱的模型（鐵寶箱、華麗的寶箱、大寶箱；箱身、可以打開的蓋子） |
| `src/common/js/dungeon/camp.js` | 安全房：坐下、出發的倒數規則、擋史萊姆的藍色薄牆 |
| `src/common/js/dungeon/spikes.js` | 地刺：放在哪裡、多痛 |
| `src/common/js/character/explorer.js`、`avatar.js` | 主角：骨架、材質、載入模型；動作（走、跑、蹲、坐、爬、握東西、出拳）全部用程式算 |
| `src/models/explorer.glb` | 主角的模型（Blender 產生，見「人物模型」） |
| `tools/blender/explorer.py` | 產生主角模型的 Blender 腳本 |
| `src/common/js/items/hitSparks.js` | 打擊的火花：大小、每種材質的倍率（`SPARKS`） |
| `src/common/js/dungeon/marks.js` | 玩家按 T 放在地上的標記 |
| `src/common/js/audio/caveReverb.js` | 洞穴的回音：全部的聲音都經過這裡（設定面板「聲音 → 回音強度」） |
| `src/common/js/audio/masterOutput.js` | 聲音的最後一站：整體放大、限制器（不會破音） |
| `src/common/js/audio/soundLevels.js` | 每個聲音各自的音量倍率（設定面板「聲音 → 各個聲音的音量」） |
| `src/common/js/ui/actionPrompt.js` | 準心周圍的提示：圓圈讀條、能做的事（按鍵 + 行為）、名稱 |
| `src/common/js/ui/soundMeter.js` | 右下角的音量計（除錯）：目前的音量、最近 3 秒最大的音量（設定面板「聲音 → 顯示音量計」） |
| `src/common/js/dungeon/nightSky.js` | 外面的夜空（three.js 的 Sky，壓暗成夜晚）：中央大廳的破洞、出口樓梯頂看得到 |
| `src/common/js/dungeon/questPlan.js` | 特殊雕像、墓地、陷阱等放在哪些圖塊（整張地圖各幾處） |
| `src/common/js/quests/questManager.js`、`motes.js` | 目標與提示、每本書寫什麼、放東西的位置、裝聖水與土、鐵柵欄、逃生；往上飄的光點 |
| `src/common/js/quests/entryMethods.js` | 打開下一層入口的方法（要加新的方法在這裡加一筆） |
| `src/common/js/quests/knowledge.js`、`knowledgeDrawings.js` | 見聞的內容（書裡的字、說明）；插圖 |
| `src/common/js/ui/knowledgePanel.js` | Tab 的分頁「地圖」「見聞」、見聞頁 |
| `src/common/js/ui/questPanel.js` | 右邊的目標與提示 |
| `src/common/js/dungeon/soil.js` | 墓地的土：取代石板的整片泥土 |
| `src/common/js/dungeon/fires.js`、`flames.js` | 火把、火盆、營火的模型；火焰與火星（shader） |
| `src/common/js/dungeon/furniture.js` | 破木桌、木板堆、靠牆木板、木桶、木箱 |
| `src/common/js/dungeon/entryStairs.js` | 標題與起點房之間的樓梯：過場動畫的佈景，不在地圖裡 |
| `src/common/js/dungeon/skeleton.js` | 人形骷髏 |
| `src/common/js/dungeon/propPool.js` | 擺設樣板：每種做好幾款再複製，生成才快 |
| `src/common/js/dungeon/propKinds.js` | 每種擺設有幾款、怎麼做（第一次按開始時先全部做好） |
| `src/common/js/items/itemManager.js` | 遊戲物件：放置、拿起、丟出、拿在手上、喝藥水、點火、揮砍 |
| `src/common/js/items/targetOutline.js` | 對準、可以互動時的外框（篝火、寶箱、柵欄、水池、墓土、書、史萊姆） |
| `src/common/js/items/magicBook.js` | 華麗書本的模型：闔上、打開（書台桌上、發光、閱讀）、書頁上的字與法陣 |
| `src/common/js/items/itemTypes.js` | 遊戲物件的種類（紅色藥水、空瓶、聖水瓶、有生命氣息的土壤、鐵劍、火把、火把（熄滅）、史萊姆核心…） |
| `src/common/js/items/inventory.js`、`ui/bagWindow.js` | 背包的資料；背包視窗與畫面下方的快捷列 |
| `src/common/js/items/itemIcons.js`、`itemSounds.js` | 背包圖示（拍 3D 模型）；喝藥水、點火、揮劍、鐵柵欄等聲音（即時合成） |
| `src/common/js/items/physics.js` | 遊戲物件的物理（重力、滾動、碰撞） |
| `src/common/js/dungeon/textures.js` | 地下城的材質 |
| `src/common/js/dungeon/surfaces.js`、`surfaceWorker.js` | 程式畫的貼圖（石塊表面、石頭），包含岩石裂痕；在別的執行緒畫 |
| `src/common/js/dungeon/stoneBlocks.js` | 牆、地板、天花板的立體大石塊（大小、凸出、歪斜、缺角都不同） |
| `src/common/js/dungeon/torchLights.js` | 火把的閃動、光暈、火焰動畫（GLB） |
| `src/common/js/dungeon/torchLighting.js` | 火把的燈光：全部同時亮，依圖塊分組計算、只從洞口透光；`lightLevelAt` 算某一點有多亮（生怪、左下角除錯用） |
| `src/common/js/skills/skills.js` | 技能清單：名稱、按鍵、冷卻、書台桌的配方 |
| `src/common/js/skills/rewind.js`、`bookBurn.js` | 時間回溯（Z）；學會技能後書燒掉的特效 |
| `src/common/js/skills/castHand.js` | 施法（X 點亮）：舉高右手的時間軸、手上的光 |
| `src/common/js/monsters/slimes.js` | 史萊姆：一開始大廳四角、出口各一隻，之後定時從大廳潮濕的地方竄出來；跳向玩家、碰到就攻擊；打得死、推得動；聖水灑到會融化，土壤撒到變成可以搬的石頭 |
| `src/common/js/ui/loadingScreen.js` | 載入進度條 |
| `src/common/js/player/firstPersonController.js` | 第一人稱移動與碰撞 |
| `src/common/js/player/vitals.js` | 玩家的數值、傷害公式、受傷、倒地、爬起來、死亡 |
| `src/common/js/ui/mapIcons.js` | 大地圖（Tab）的圖示：雕像、寶箱、火堆、柵欄、書台桌、物件… |
| `src/common/js/ui/titleScene.js` | 標題畫面後面的房間：用遊戲的 TileBuilder 蓋 |
| `src/common/js/ui/titleThemes.js` | 標題畫面的樣子，地下城每一層一組：火把、左右兩邊的擺設、藤蔓、史萊姆的位置 |
| `src/common/js/ui/compass.js`、`markPointer.js` | 正上方的羅盤（紅色指針指著北邊）；指著正在跟隨的標記的箭頭 |
| `src/common/js/ui/mapSight.js` | 地圖記得哪些地方、物品看過了（圓形視野、面向的 180 度） |
| `src/common/js/ui/minimap.js` | 右上角小地圖：以玩家為中心、只畫走過的地方、紅藥水 / 重要的地方 / 道具 / 標記；O 切換整張地圖；大地圖（Tab）也是它畫的 |
| `src/common/js/dungeon/torchSounds.js` | 火的燃燒聲（離玩家最近的火源才播放） |
| `src/common/js/dungeon/vines.js` | 藤蔓（常春藤） |
| `src/common/js/player/footsteps.js` | 腳步聲：預設程式合成；在 `main.js` 的 `stepSoundUrls` 填音檔就改用音檔 |
| `src/sound/ambient/torch.wav` | 點燃的火把的燃燒聲（`main.js` 的 `fireSoundUrl`） |
| `src/sound/ambient/campfire.mp3` | 篝火的燃燒聲（`campfireSoundUrl`） |
| `src/sound/ambient/rainfall.mp3` | 中央大廳的雨聲（`hallSoundUrl`） |
| `src/sound/ambient/exit_outside.mp3` | 出口外面的聲音（`exitSoundUrl`） |
| `src/sound/mechanism/exit_door.mp3` | 出口的鐵柵欄打開（`gateSoundUrl`） |
| `src/sound/mechanism/trap.mp3` | 踩到陷阱石塊（`trapSoundUrl`） |
| `src/sound/item/chest_unlock.wav` | 正在開寶箱的鎖（`unlockSoundUrl`）；CC0，剪自 Freesound [#271378](https://freesound.org/s/271378/) |
| `src/sound/item/chest_open.wav` | 寶箱蓋子打開（`chestSoundUrl`）；CC0，剪自 Freesound [#573654](https://freesound.org/s/573654/) |
| `src/sound/item/water_fill.wav` | 瓶子裝聖水（`bottleSoundUrls`）；CC0，剪自 Freesound [#335755](https://freesound.org/s/335755/) |
| `src/sound/item/water_pour.wav` | 灑聖水（`bottleSoundUrls`）；CC0，由 Freesound [#451150](https://freesound.org/s/451150/)、[#503280](https://freesound.org/s/503280/) 的雨聲疊成一陣 |
| `src/sound/item/soil_fill.wav` | 瓶子裝土壤（`bottleSoundUrls`）；CC0，剪自 Freesound [#651294](https://freesound.org/s/651294/) |
| `src/sound/item/soil_pour.wav` | 倒出土壤（`bottleSoundUrls`）；CC0，剪自 Freesound [#787857](https://freesound.org/s/787857/) |
| `src/sound/item/torch_ignite.wav` | 點燃火把、篝火（`torchSoundUrls`）；CC0，剪自 Freesound [#479338](https://freesound.org/s/479338/) |
| `src/sound/item/torch_extinguish.wav` | 火熄滅（`torchSoundUrls`）；CC0，剪自 Freesound [#831929](https://freesound.org/s/831929/) |
| `src/sound/item/spell_cast.wav` | X 點亮時低聲念咒語（`castSoundUrl`）；CC0，剪自 Freesound [#851761](https://freesound.org/s/851761/)，降噪、放大 |
| `src/sound/hit/stone_1.wav` | 石頭（`hitSoundUrls`）；CC0，剪自 Freesound [#431019](https://freesound.org/s/431019/) |
| `src/sound/hit/wood_1.wav` | 木頭：火把、書也是（`hitSoundUrls`）；CC0，剪自 Freesound [#386228](https://freesound.org/s/386228/) |
| `src/sound/hit/metal_1.wav` | 鐵（`hitSoundUrls`）；CC0，剪自 Freesound [#410364](https://freesound.org/s/410364/) |
| `src/sound/hit/blade_1.wav` | 鐵劍的劍身：被打到、掉到地上、格擋（`hitSoundUrls`）；CC0，剪自 Freesound [#442769](https://freesound.org/s/442769/) |
| `src/sound/hit/bottle.wav` | 空瓶（`hitSoundUrls`）；CC0，剪自 Freesound [#594443](https://freesound.org/s/594443/) |
| `src/sound/hit/bottle_full.wav` | 裝了東西的瓶子（`hitSoundUrls`）；CC0，剪自 Freesound [#450781](https://freesound.org/s/450781/) |
| `src/sound/hit/soil.wav` | 泥土（`hitSoundUrls`）；CC0，剪自 Freesound [#536766](https://freesound.org/s/536766/) |
| `src/sound/hit/fist.wav` | 拳頭（`hitSoundUrls`）；CC0，剪自 Freesound [#517744](https://freesound.org/s/517744/) |
| `src/sound/hit/edge.wav` | 鐵劍的劍刃砍到物體（`hitSoundUrls`）；CC0，剪自 Freesound [#175949](https://freesound.org/s/175949/) |
| `src/sound/hit/edge_flesh.wav` | 鐵劍的劍刃砍到人、史萊姆（`hitSoundUrls`）；CC0，剪自 Freesound [#504615](https://freesound.org/s/504615/) |
| `src/sound/hit/person.wav` | 人被打到（`hitSoundUrls`）；CC0，剪自 Freesound [#685204](https://freesound.org/s/685204/) |
| `src/sound/hit/slime.wav` | 史萊姆被打到（`hitSoundUrls`）；CC0，剪自 Freesound [#495118](https://freesound.org/s/495118/) |
| `src/sound/hit/slime_core.wav` | 史萊姆核心（`hitSoundUrls`）；CC0，剪自 Freesound [#590032](https://freesound.org/s/590032/)，疊上史萊姆跳的「啵」（`squish`） |
| `src/sound/hit/crawl.wav` | 倒地爬行，布料在地上拖過去（`hitSoundUrls`）；CC0，由 Freesound [#864644](https://freesound.org/s/864644/)（布料）、[#481863](https://freesound.org/s/481863/)（拖著身體）疊成 |
| `src/common/js/ui/menuSettings.js` | 選單的「設定」頁：畫質、滑鼠靈敏度、亮度、音量 |
| `src/common/js/ui/tutorial.js` | 教學的指引清單（要加步驟就改 `STEPS`；教學地圖的物件在 `main.js` 的 `tutorialMap`） |
| `src/common/js/ui/settingsPanel.js` | 右側設定面板（曝光、青苔、霧、火把、玩家、圖塊大小、種子；跟預設值不同的才存在瀏覽器） |

## 人物模型

主角由 `tools/blender/explorer.py` 產生（Blender 5.3，約 45 秒）。只改顏色、材質不用重做，在 `explorer.js` 的 `COLORS` 改。

1. 下載 Blender 官方的 [Human Base Meshes](https://www.blender.org/download/demo-files/#assets)（1.4.1，CC0），解壓縮
2. 在專案根目錄執行（最後的資料夾是預覽圖，可以不寫）：

   ```
   blender --background --disable-autoexec human_base_meshes_bundle.blend --python tools/blender/explorer.py -- src/models/explorer.glb 預覽圖資料夾
   ```

關節的位置寫在腳本的 `JOINTS`，跟 `explorer.js` 的要一樣；改了一邊，另一邊也要改。

## 加遊戲物件

在 `main.js` 的 `items` 加一筆，會自動找最近的空位，不會跟擺設、牆、其他物件重疊：

```js
items: [
  { type: 'redPotion', tile: 'isStart', near: { east: 0.7, north: 2.2 } }, // 出發的圖塊，中央往東 0.7 m、往北 2.2 m 附近
  { type: 'redPotion', tile: 13, near: 'table' }, // 桌面、木桶或木箱上（那塊沒有就放地上）
  { type: 'redPotion', tile: 'random', near: 'corner', count: 3 }, // 隨機圖塊的角落，3 個
  { type: 'redPotion', tile: 'nearest', near: 'wholeTable' }, // 離出發點最近的完整桌子上
]
```

`near` 可以是 `'center'`、`'wall'`、`'corner'`、`'table'`、`'wholeTable'`（完整的桌子上）、`'brokenBarrel'`（破木桶裡）、`'tomb'`（墓碑前面）、`'skeleton'`（骷髏旁邊）、`'bookPile'`（書堆上）或 `{ east, north }`。一開始背包裡的東西在 `bag`；`tile` 也可以寫 `questPlan.js` 的標記（`'needsBarrel'`、`'needsSkeleton'`）= 有標記的圖塊都放（`most` = 最多挑幾塊），或 `cell => …` 自己挑；`chance` = 出現的機率；`isSpotOnly` = 那塊沒有 `near` 那種地方就不放。新的種類加在 `items/itemTypes.js`。
