import * as THREE from 'three'
import { generateLayout, generateTutorialLayout, DIRS, roomName, roomTitle } from './dungeon/layout.js'
import { createDungeonMaterials, setMoss } from './dungeon/textures.js'
import { createWaterMaterials, WATER_UNIFORMS } from './dungeon/water.js'
import { Rain } from './dungeon/rain.js'
import { DungeonBuilder } from './dungeon/dungeonBuilder.js'
import { createNightSky } from './dungeon/nightSky.js'
import { getCaveReverb } from './audio/caveReverb.js'
import { SOUND_LEVELS, levelKey, levelDefaults } from './audio/soundLevels.js'
import { TorchLights } from './dungeon/torchLights.js'
import { lightLevelAt } from './dungeon/torchLighting.js'
import { Slimes } from './monsters/slimes.js'
import { TorchSounds } from './dungeon/torchSounds.js'
import { Footsteps } from './player/footsteps.js'
import { FirstPersonController, onSlope, onRect } from './player/firstPersonController.js'
import { Minimap } from './ui/minimap.js'
import { MapSight } from './ui/mapSight.js'
import { Compass } from './ui/compass.js'
import { MarkPointer } from './ui/markPointer.js'
import { ActionPrompt, mouseIcon } from './ui/actionPrompt.js'
import { SoundMeter } from './ui/soundMeter.js'
import { SettingsPanel } from './ui/settingsPanel.js'
import { MenuSettings } from './ui/menuSettings.js'
import { SaveWindow, formatTime } from './ui/saveWindow.js'
import { RoomWindow } from './ui/roomWindow.js'
import { Multiplayer } from './net/multiplayer.js'
import { EntryStairs } from './dungeon/entryStairs.js'
import { TitleScene } from './ui/titleScene.js'
import { LoadingScreen, nextFrame } from './ui/loadingScreen.js'
import { Tutorial } from './ui/tutorial.js'
import { CastHand } from './skills/castHand.js'
import { Rewind } from './skills/rewind.js'
import { SKILLS } from './skills/skills.js'
import { ColliderDebug } from './debug/colliderDebug.js'
import { Avatar } from './character/avatar.js'
import { explorerReady } from './character/explorer.js'
import { BagWindow } from './ui/bagWindow.js'
import { QuestPanel } from './ui/questPanel.js'
import { ItemManager } from './items/itemManager.js'
import { Inventory, LEFT } from './items/inventory.js'
import { ItemSounds } from './items/itemSounds.js'
import { ITEM_TYPES } from './items/itemTypes.js'
import { createItemIcons } from './items/itemIcons.js'
import { Physics } from './items/physics.js'
import { QuestManager, GATE_RISE } from './quests/questManager.js'
import { COMMON, pagesOf } from './quests/knowledge.js'
import { KnowledgePanel } from './ui/knowledgePanel.js'
import { Marks } from './dungeon/marks.js'
import { Camp } from './dungeon/camp.js'
import { Spikes, SPIKES } from './dungeon/spikes.js'
import { HitSparks } from './items/hitSparks.js'
import { DungeonNavigation, prepareRecast } from './dungeon/navigation.js'
import { QUALITY, QUALITY_NAMES, ADAPT } from './quality.js'
import { findDeviceQuality } from './deviceQuality.js'
import { Saves, isSame } from './saves.js'
import { Vitals, PLAYER, DOWN, BLOCK, damageOf } from './player/vitals.js'

const ESCAPE_TIME = 5
const SPECTATE = 2.8 // 觀戰：鏡頭在那個人後面幾公尺
// 開場：站在起點倒下的鐵柵欄正中間、沿著柵欄往前低頭看（眼睛 eye 公尺高），按下開始就花 rise 秒抬頭站起來；
// 快抬到平視時（turn 之後）轉向房間正中央；拿出 1 號火把花 drawTime 秒，剛好在可以動的那一刻（定點前 early 秒）拿好；開場時快捷列沒有選任何一格
const AIM_RANGE = 60 // 左下角的準心距離最遠量幾公尺
const SURFACE_NAMES = { stone: '石頭', wood: '木頭', metal: '金屬', soil: '泥土' } // 準心對到場景的什麼
const POTION_HEAL = 300 // 紅色藥水回復多少生命
const RISE_TIME = 3 // 倒地：念咒語幾秒爬起來
const MARK_COLOR = '#7fe9ff' // 一個人玩時標記的顏色（多人 = 每個人自己的顏色）
const WORK = { title: 6, props: 6, enter: 8, wait: 32 } // 分好幾個畫面做的工作，每個畫面最多花幾毫秒：看標題時的房間、擺設的樣板、按下開始走到門前時的房間、在門前等的時候
const MOON = { color: 0x9db4ff, distance: 12 } // 出口洞口的月光
// 柵欄打開：鏡頭切到柵欄前面，看到柵欄的聲音播完前 early 秒切回來，前後各黑 fade 秒；safe = 切回來之後幾秒不會受傷（看的時候也不會）；views = 鏡頭放哪裡（柵欄的座標，z = 往房間裡；前面的被擋住就用下一個）、看向多高
const WATCH = { early: 0.25, fade: 0.25, safe: 2, views: [[1.6, 1.9, -7], [-1.6, 1.9, -7], [0, 2, -6], [1, 1.9, -4.6], [0, 1.9, -4]], look: 1.9 }
const TUTORIAL_BACK = 2.8 // 教學的逃生口選「繼續探索」：回到鐵柵欄前面幾公尺
// 第 1 層的開場：先走到標題的門前（walk = 每秒幾公尺）等載入，再跑進門、跑下樓梯（speed），進起點房 stop 公尺後站定；跑過柵欄的那一刻，背後的柵欄就開始關上（起點房的火光多亮：entryStairs.js 的 glowAt）
const WALK = { walk: 3.4, speed: 4.2, stop: 4.3, draw: 1.1 }
const LEAVE = { glow: 700, out: 600 } // 按下開始：標題、其他按鈕飄走，開始按鈕發光 glow 毫秒，再花 out 毫秒退場（index.css 的 is_leaving、is_gone）；同時走到門前，然後才做重的載入
// 重的載入做哪些事（loading 一項一項列出來）：名稱 → [畫面上的字, 佔進度多少]；first = 第一次才有
const TASKS = {
  rooms: ['堆砌房間', 4],
  stone: ['雕刻石材', 6, 'first'],
  props: ['製作家具與雕像', 2, 'first'],
  physics: ['計算碰撞', 1],
  items: ['擺放物品與機關', 1],
  paths: ['規劃怪物的路線', 1],
  fire: ['點燃火把', 1],
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const nextDraw = () => new Promise(resolve => requestAnimationFrame(resolve)) // 等動畫走到某個地方用：分頁在背景時動畫不會動，跟著停
/**
 * 地下城的每一層（有寫的才走得到；最後一層走出去 = 通關）
 *   layout：蓋掉設定面板的地下城選項（layout.js）。entry = 起點房：'gate' = 從樓梯走進來；'rubble' = 門被石頭堵死，從倒下的鐵柵欄上站起來。hallStyle = 中央大廳
 *   look：牆面的樣子，沒寫的照設定面板。mossColor = 青苔顏色；streak = 水痕是平常的幾倍深
 */
const FLOORS = {
  1: { layout: { entry: 'gate' } },
  2: { layout: { entry: 'gate', hallStyle: 'pool' }, look: { mossColor: '#5a9a1c', streak: 2 } }, // 試做：格局跟第 1 層一樣
}
const INTRO = { eye: 1, pitch: -1.35, rise: 3.6, up: 0.7, turn: 0.55, drawTime: 0.5, early: 0.1 }

/**
 * DungeonGame：第一人稱走在隨機拼接的地下城裡（規格見 SPEC.md）
 * - 開啟頁面只載入標題的房間（_prepareTitle），好了才出現標題的選單；看標題的時候偷偷做輕的（_loadLight：物理、聲音、貼圖、擺設的樣板；_preload：起點房），按「開始遊戲」先走到門前，再做重的（_loadGame：shader；整座地下城），全部好了才跑下樓，跑的時候不載入東西
 * - 選單的「回到標題」：丟掉現在的地下城，回到標題畫面（toTitle）
 * - 產生：整座地下城都做好才開始玩（_generate）
 * - 存檔（saves.js）：換層時自動更新「上次進度」（種子碼、第幾層、生命、背包），結算可以另外存進 5 格；重新整理 = 那一層從頭再來；種子碼開始之後就固定到通關
 * - 生命（player/vitals.js）：歸零 = 倒地，每一層可以自己爬起來一次；死亡 = 從上次進度重來
 * - 多人（net/multiplayer.js，試做）：標題的「多人遊戲」開房間，大家用同一個種子碼，連線時按 Esc 不會暫停
 * - 網址加 ?seed=123 指定種子（同一個種子 = 同一個地下城），沒有存檔時才有用，用過就拿掉
 * - Esc 開關選單（遊戲暫停）；遊戲物件（items/）：E 互動（拿取、點火、任務），右鍵使用手上的物件（喝、熄滅、灑），左鍵攻擊（揮擊），Q 左右手交換，中鍵丟出（按住 = 蓄力投擲），Tab 背包，1 ~ 6 快捷鍵；I 切換碰撞線（除錯）
 * - 目標（quests/）：讀華麗書本得到見聞（Tab 看），找出怎麼打開出口的鐵柵欄；走上樓梯 = 逃生成功，看四周 5 秒後換一座新的地下城
 * - 教學（ui/tutorial.js）：選單的「遊戲教學」，開一張小地圖；做完、或走到逃生口：彈窗問要不要離開（showTutorialEnd）
 * - 從 1 號圖塊（西南角）的中央出發
 */
class DungeonGame {
  constructor(options) {
    const def = {
      el: '#stage',
      startEl: '#startScreen',
      startButtonEl: '#startButton',
      tutorialButtonEl: '#tutorialButton',
      askYesEl: '.js-ask-yes', // 「是否教學」的兩個按鈕
      askNoEl: '.js-ask-no',
      minimapEl: '#minimap',
      bigMapEl: '#bigMap', // 大地圖（Tab）
      infoEl: '.js-hud-info',
      promptEl: '.js-prompt',
      ringEl: '.js-ring', // 準心周圍的圓圈讀條
      aimEl: '.js-aim',
      staminaEl: '.js-stamina',
      timerEl: '.js-timer',
      qualityEl: '.js-quality',
      qualityHintEl: '.js-qualityHint',
      seed: null, // null = 網址的 ?seed=，沒有就隨機
      layout: { size: 12 }, // generateLayout 的選項（tileSize、loopChance 在 settings）
      flameUrl: null, // 火焰動畫 GLB（null = 程式畫的火焰）
      fireSoundUrl: './src/sound/ambient/torch.wav', // 點燃的火把的燃燒聲（null = 沒有），要走近才聽得到
      moonElevation: 24, // 月亮多高（度）：從出口快爬出去的地方往上看，剛好在洞口裡
      gateSoundUrl: './src/sound/mechanism/exit_door.mp3', // 出口的鐵柵欄打開的聲音（null = 用合成的）
      trapSoundUrl: './src/sound/mechanism/trap.mp3', // 踩到陷阱石塊的聲音（null = 用合成的）
      unlockSoundUrl: './src/sound/item/chest_unlock.wav', // 正在開寶箱的鎖（讀條）的聲音（null = 沒有）
      chestSoundUrl: './src/sound/item/chest_open.wav', // 寶箱蓋子打開的聲音（null = 用合成的）
      // 瓶子：裝聖水、裝土壤（讀條）、灑聖水、倒出土壤（null = 用合成的）
      bottleSoundUrls: { fillWater: './src/sound/item/water_fill.wav', fillSoil: './src/sound/item/soil_fill.wav', pourWater: './src/sound/item/water_pour.wav', pourSoil: './src/sound/item/soil_pour.wav' },
      torchSoundUrls: { ignite: './src/sound/item/torch_ignite.wav', extinguish: './src/sound/item/torch_extinguish.wav' }, // 點燃、熄滅（火把、篝火；null = 用合成的）
      castSoundUrl: './src/sound/item/spell_cast.wav', // 施法（X 點亮）念咒語的聲音（null = 沒有）
      // 打擊、掉落：每樣東西一個聲音（itemSounds.js 的 hit：打人的 + 被打到的一起播放）；鐵劍多兩個劍刃的：砍到物體 edge、砍到生物 edgeFlesh
      hitSoundUrls: Object.fromEntries(Object.entries({
        stone: 'stone_1', wood: 'wood_1', metal: 'metal_1', soil: 'soil', // 材質
        bottle: 'bottle', bottleFull: 'bottle_full', sword: 'blade_1', slimeCore: 'slime_core', // 物品
        fist: 'fist', edge: 'edge', edgeFlesh: 'edge_flesh', // 只有攻擊時
        person: 'person', slime: 'slime', // 生物
        crawl: 'crawl', // 倒地爬行
      }).map(([name, file]) => [name, `./src/sound/hit/${file}.wav`])),
      hallSoundUrl: './src/sound/ambient/rainfall.mp3', // 中央大廳（大樹）的雨聲，從破洞傳下來（下雨天才有；null = 沒有）
      exitSoundUrl: './src/sound/ambient/exit_outside.mp3', // 出口樓梯頂、洞口外面的聲音（null = 沒有）
      campfireSoundUrl: './src/sound/ambient/campfire.mp3', // 篝火的燃燒聲（null = 沒有；火盆沒有聲音）
      stepSoundUrls: [], // 腳步音檔（例如 ['./src/sound/step_01.mp3', ...]，每步隨機挑一個）；空 = 程式合成的腳步聲
      // 遊戲物件放在哪裡（格式見 items/itemManager.js），例如：
      //   { type: 'redPotion', tile: 13, near: 'table' }、{ type: 'redPotion', tile: 'random', near: 'corner', count: 3 }
      items: [
        { type: 'redPotion', tile: 'isStart', near: { east: 0.7, north: 2.2 } }, // 出發的圖塊
        { type: 'redPotion', tile: 'nearest', near: 'wholeTable' },
        { type: 'redPotion', tile: 'needsBarrel', near: 'brokenBarrel' }, // 標記的圖塊（questPlan.js）各一瓶
        { type: 'redPotion', tile: 'needsSkeleton', near: 'skeleton' },
        { type: 'redPotion', tile: 'nearest', near: 'tomb' },
        { type: 'magicBook', tile: 'isLibrary', near: 'libraryBook', most: 4 }, // 圖書館：書架上或書斜桌上，整間 4 本華麗書本（書台桌上另外各有一本）
        { type: 'redPotion', tile: 'isLibrary', near: 'shelf', count: 2, chance: 0.5 }, // 圖書館：書架上偶爾有紅藥水
        { type: 'magicBook', tile: cell => !cell.isLibrary && !cell.isVoid, near: 'bookPile', chance: 0.5, isSpotOnly: true }, // 其他房間的書堆上：一半有一本華麗書本
      ],
      bag: [{ type: 'torch' }, { type: 'redPotion', count: 2 }], // 一開始背包裡有什麼：1 支火把、2 瓶紅藥水
      // 教學的小地圖：一邊幾塊、物件、背包
      // 教學的固定地圖（layout.js 的 generateTutorialLayout）：起點前面地上 2 瓶藥水；背包：1 號熄滅的火把（一開始拿在手上）、2 號藥水 × 2
      tutorialMap: {
        items: [
          { type: 'redPotion', tile: 1, near: { east: 0.8, north: 3.2 } },
          { type: 'redPotion', tile: 1, near: { east: -0.8, north: 3.4 } },
        ],
        bag: [{ type: 'deadTorch' }, { type: 'redPotion', count: 2 }],
      },
      // 可以在右側設定面板調整的值（預設值；面板改過的值存在瀏覽器，優先使用）
      settings: {
        quality: 'high', // 畫質：low / mid / high（會依裝置調整，見 deviceQuality.js；選單「設定」裡切換，見 quality.js）
        exposure: 1.4, // 整體亮度（tone mapping 曝光）
        surfaceBrightness: 1.5, // 牆、地板、石頭的顏色亮度倍率
        fov: 70, // 視野角度
        mossAmount: 0.9, // 青苔多寡（0 = 沒有）
        mossColor: '#263a16',
        grimeAmount: 0.6, // 髒污、水痕多寡（0 = 沒有）
        showMinimap: true,
        mapSight: 10, // 地圖：人物四周幾公尺的圓形裡看得到（mapSight.js）
        showBody: true, // 第一人稱看得到自己的身體（手、腳）
        ambientIntensity: 1.4, // 環境光：沒有火把的地方也看得到輪廓
        timeLimit: 10, // 倒數計時：每座地下城幾分鐘（正上方；最後 3 分鐘變色、最後 1 分鐘閃爍；設定面板「倒數計時」可以直接跳到某個時間）
        moonIntensity: 30, // 出口洞口照進來的月光（淡藍色；0 = 沒有）
        brightness: 1, // 選單「設定」的亮度（0.5 ~ 2）：環境光、整體亮度、牆面亮度一起調（見 applySettings）
        ambientSky: '#5d606e',
        ambientGround: '#1c1915',
        fogDensity: 0.02, // 指數霧濃度：0.02 約 100 公尺外看不到
        fogColor: '#0a0807',
        torchIntensity: 16,
        torchDistance: 20,
        torchDecay: 1.25,
        torchColor: '#ffa25a',
        flameScale: 1,
        volume: 1, // 總音量（選單「設定」的音量，0 ~ 1），乘在全部聲音上
        soundBoost: 6, // 整體放大（dB）：全部的聲音一起，太大聲的瞬間會自動壓低，不會破音（masterOutput.js）
        ...levelDefaults(), // 每個聲音各自的音量倍率：sound_torch、sound_chest…（預設值在 soundLevels.js）
        showSoundMeter: true, // 右下角的音量計（除錯：調整各個聲音的大小時看）
        reverb: 0.35, // 回音強度（0 = 沒有回音）：洞穴的回音，全部的聲音（腳步、物件、火）一起套用
        // 移動：走路 / 跑步（Shift）/ 蹲走（C）各自的速度、每秒步數、腳步音量
        walkSpeed: 3.5,
        walkStepRate: 2,
        walkStepVolume: 1,
        runSpeed: 7,
        runStepRate: 3.5,
        runStepVolume: 1.45, // 跑步的悶響比較少（stepThumpRun），要調高才會比走路大聲
        crouchSpeedScale: 0.55, // 走路速度的倍率
        crouchStepRate: 1.5,
        crouchStepVolume: 0.6,
        eyeHeight: 1.8,
        crouchEyeHeight: 1.2, // 蹲著慢走（C）時的眼睛高度（公尺）
        stepHeight: 1, // 可以走上去的石頭高度（公尺）；更高的會擋住
        mouseSpeed: 1, // 滑鼠靈敏度倍率（選單「設定」）
        bobAmount: 0.03, // 走路時鏡頭上下晃的幅度（公尺）
        swayAmount: 0.01, // 走路時鏡頭左右擺的幅度（公尺）
        stepVolume: 1.39, // 腳步聲總音量（0 = 靜音）
        gateRiseTime: 3.6, // 出口鐵柵欄：拉上去花幾秒
        gateHeight: 3.6, // 出口鐵柵欄：升多高（m）
        gateDelay: 0, // 出口鐵柵欄：開門聲先響，過幾秒柵欄才開始動（負的 = 柵欄先動，聲音晚響）
        // 腳步聲微調（footsteps.js 的 STEP_TUNE）：石板、土
        stepStoneThump: 0.35,
        stepStoneBody: 0.06, // 低音「咚」：太大會震，咚咚咚的
        stepStonePitch: 70,
        stepStoneTail: 1.5,
        stepSoilThump: 0.5,
        stepSoilTail: 1,
        stepSoilRustle: 0.75,
        stepThumpRun: 0.6, // 悶響：跑步時是走路的幾倍
        stepThumpCrouch: 0.5, // 悶響：蹲走時是走路的幾倍
        stepSoilRustlePitch: 1,
        jumpHeight: 0.9, // 跳多高（公尺，0 = 不能跳）
        hallStyle: 'tree', // 中央大廳：'tree' = 大樹穿過天花板、'pool' = 大水池與斷掉的石柱
        weather: 'rain', // 天氣：'rain' = 下雨（中央大廳的樹縫落下幾滴雨）、'clear' = 晴天
        loopChance: 0.25, // 地下城的環路機率（見 layout.js）
        tileSize: 10, // 每塊圖塊的大小（公尺）：8 ~ 12（房間 = 好幾塊拼起來，1 塊 = 走廊）
      },
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (def[k]?.constructor === Object) {
        Object.assign(def[k], options?.[k])
      } else if (options?.[k] !== undefined) {
        def[k] = options[k]
      }
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.stageEl = document.querySelector(def.el)
    this.startScreenEl = document.querySelector(def.startEl)
    this.startButtonEl = document.querySelector(def.startButtonEl)
    this.newRunEl = document.querySelector('.js-new-run')
    this.newSeedEl = document.querySelector('.js-new-seed')
    this.newWarnEl = document.querySelector('.js-new-warn')
    this.askYesEl = document.querySelector(def.askYesEl)
    this.askNoEl = document.querySelector(def.askNoEl)
    this.aimEl = document.querySelector(def.aimEl)
    this.staminaEl = document.querySelector(def.staminaEl)
    this.healthEl = document.querySelector('.js-health')
    this.hurtEl = document.querySelector('.js-hurt')
    this.risesEl = document.querySelector('.js-rises')
    this.downTimeEl = document.querySelector('.js-down-time')
    this.timerEl = document.querySelector(def.timerEl)
    this.timeLeft = 0
    this.infoEl = document.querySelector(def.infoEl)
    this.prompt = new ActionPrompt({ promptEl: document.querySelector(def.promptEl), ringEl: document.querySelector(def.ringEl), aimEl: this.aimEl })
    this.qualityEl = document.querySelector(def.qualityEl)
    this.qualityHintEl = document.querySelector(def.qualityHintEl)

    // 4. setup runtime state
    const device = findDeviceQuality() // 依顯示卡的速度決定預設的畫質；玩家自己選過的（存在瀏覽器）優先
    this.defaults = { ...this.settings, quality: device.quality ?? this.settings.quality }
    this.loweredQuality = device.isNew && device.quality !== 'high' ? device.quality : null // 這次依裝置調低成什麼畫質；沒有調低、以前就量過 = null，不提示（選單「設定」右邊的提示）
    this.settings = { ...this.defaults, ...SettingsPanel.load(this.defaults) }
    if (!QUALITY[this.settings.quality]) this.settings.quality = this.defaults.quality
    this.isPlaying = false // false = 顯示選單
    this.isPaused = false // 打開選單、詢問是否教學：火焰、物理、動作都停住
    this.isAsking = false // 正在問要不要教學
    this.isTutorialEnd = false // 正在問要不要離開教學
    this.menuTime = 0 // 上次開關選單的時間（毫秒）
    this.isBagOpen = false // 背包視窗打開中（不暫停，可以走動）
    this.watch = null // 正在看柵欄打開：{ time, view }（_watchGate）
    this.isGateWatched = false // 這座地下城看過了
    this.campEl = document.querySelector('.js-camp-text')
    this.fadeEl = document.querySelector('.js-fade')
    this.escapeTime = 0 // 逃生成功：還可以看四周幾秒（0 = 還沒逃出去）
    this.isMouseFree = false // Alt 放開滑鼠（不暫停，可以操作設定面板）
    this.clock = new THREE.Clock()
    this.currentSeed = null
    this.titleSeed = null // 標題畫面上的種子（按「開始遊戲」用這個）
    this.lightLoad = null // _loadLight 的 Promise
    this.gameLoad = null // _loadGame 的 Promise
    this.isMenuAsked = false // 按下開始、還沒換場景就按了 Esc：換好才打開選單
    this.isGameLoaded = false // 重的東西載入了沒（_loadGame；按開始才載入）
    this.isTitle = false // 標題畫面：還沒產生地下城
    this.isEntering = false // 按下開始、還在標題的場景往裡面走
    this.isOpening = true // 剛開啟頁面、還在載入：看得到標題的 3D 場景，選單還沒出現
    this.saves = new Saves({ hasFloor: floor => !!FLOORS[floor] })
    this.newSeed = null // 「從頭開始」要用的種子碼
    this.runBefore = null // 按了一次「從頭開始」、還沒確定：原本選的存檔
    this.isNewAsked = false
    this.isStartAsked = false // 從別的存檔開始會蓋掉上次進度：已經提醒過一次
    this.vitals = new Vitals({ canBeHelped: () => this._hasHelper, canRise: () => !this.multiplayer?.others.length, onHurt: () => this._onHurt(), onDown: () => this._setDown(true), onRise: () => this._setDown(false), onDie: () => this._die() })
    this.run = null // 這一輪的存檔（saves 的一筆）；null = 還沒開始、已經通關
    this.floor = 1 // 地下城第幾層：標題畫面的樣子跟著換（titleThemes.js）
    this.look = {} // 現在這一層牆面的樣子（FLOORS 的 look）
    this.isWaiting = false // 按下開始、走到門前了：停著等重的載入
    this.sent = new WeakSet() // 已經傳到顯示卡的圖塊（group）
    this.propsRatio = 0 // 擺設的樣板做了多少（_buildProps）
    this.currentCell = null
    this.isLoading = true // 載入、重新生成中：不更新畫面
    this.loading = new LoadingScreen()

    // 5. init
    document.addEventListener('contextmenu', e => e.preventDefault()) // 整頁都不要跳出瀏覽器的右鍵選單，載入中也是
    this.init().catch(err => {
      console.error(err)
      this.loading.fail('載入失敗，請重新整理頁面')
    })
  }

  async init() {
    this.renderer = new THREE.WebGLRenderer({ antialias: this.settings.quality !== 'low', stencil: true }) // 反鋸齒只能在建立時決定；stencil = 互動的外框用（targetOutline.js）
    this.renderer.setSize(this.stageEl.clientWidth, this.stageEl.clientHeight) // 最窄 1:1（index.css 的 body）
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.stageEl.appendChild(this.renderer.domElement)

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color()
    this.scene.fog = new THREE.FogExp2(0x000000, 0)
    this.ambientLight = new THREE.HemisphereLight()
    this.scene.add(this.ambientLight)
    const sky = (this.sky = createNightSky())
    this.scene.add(sky) // 外面的夜空（中央大廳的破洞、出口樓梯頂看得到）
    this.moonLight = new THREE.PointLight(MOON.color, 0, MOON.distance, 1.2) // 出口洞口的月光（位置在 _generate 設定；一直都在，才不用重新編譯材質）
    this.scene.add(this.moonLight)

    this.camera = new THREE.PerspectiveCamera(this.settings.fov, this.stageEl.clientWidth / this.stageEl.clientHeight, 0.05, 120)

    await this.loading.show('載入程式')
    const { materials, draw } = createDungeonMaterials(this.renderer) // 貼圖還是空的（draw 才畫）
    this.materials = materials
    this.drawTextures = draw
    this.baseColors = Object.fromEntries(Object.entries(this.materials).map(([k, m]) => [k, m.color.clone()])) // 亮度倍率的基準
    this.dungeon = new DungeonBuilder({ scene: this.scene, materials: this.materials })
    this.stairs = new EntryStairs({ tileBuilder: this.dungeon.tileBuilder }) // 標題與起點房之間的樓梯
    this.torchLights = new TorchLights({ scene: this.scene, flameUrl: this.flameUrl, visibleCells: (x, z, fog) => this.dungeon.visibleCells(x, z, fog) })
    this.torchLights.applyTo(this.materials)
    const water = createWaterMaterials() // 中央大廳的水滴、雨、水花（自己的 shader，不接火把光、亮度倍率）；水窪接火把光（反射火光）
    this.torchLights.applyTo({ puddle: water.puddle })
    Object.assign(this.materials, water)
    this.torchSounds = new TorchSounds({ scene: this.scene, camera: this.camera, url: this.fireSoundUrl })
    this.campfireSounds = new TorchSounds({ scene: this.scene, camera: this.camera, listener: this.torchSounds.listener, url: this.campfireSoundUrl, range: 9, refDistance: 1.5, maxCount: 3, volume: 0.35 }) // 共用聽者：音量設定一起調
    this.marks = new Marks({ scene: this.scene }) // 按 T 在腳下放標記
    // 雨聲：樹根周圍、樹冠周圍好幾個地方一起發聲（不是一個點很大聲）；出口外面的聲音：上半段的樓梯都聽得到，越靠近洞口越大聲
    this.hallSounds = new TorchSounds({ scene: this.scene, camera: this.camera, listener: this.torchSounds.listener, url: this.hallSoundUrl, range: 24, refDistance: 2.5, maxCount: 8, volume: 1 }) // 音檔本身很小聲
    this.exitSounds = new TorchSounds({ scene: this.scene, camera: this.camera, listener: this.torchSounds.listener, url: this.exitSoundUrl, range: 15, refDistance: 2.5, maxCount: 1, volume: 1.8 })
    const paths = (from, to, cell) => this.dungeon.soundPath(from, to, cell) // 牆會擋住聲音：沿著能走的路、從洞口傳過來
    ;[this.torchSounds, this.campfireSounds, this.hallSounds, this.exitSounds].forEach(sounds => (sounds.paths = paths))
    this.rain = new Rain({ scene: this.scene }) // 中央大廳的雨：碰到東西（地面、樹、石頭、玩家）才濺起水花
    this.soundMeter = new SoundMeter(document.querySelector('.js-sound'))
    this.footsteps = new Footsteps({ urls: this.stepSoundUrls })
    this.itemSounds = new ItemSounds({ files: { gate: this.gateSoundUrl, trap: this.trapSoundUrl, unlock: this.unlockSoundUrl, chest: this.chestSoundUrl, cast: this.castSoundUrl, ...this.bottleSoundUrls, ...this.torchSoundUrls, ...this.hitSoundUrls } })
    this.itemSounds.rustle = () => this.footsteps.rustle() // 裝土壤：跟走在土上一樣的沙沙聲
    this.player = new FirstPersonController({
      onStep: step => (step.mode === 'crawl' ? this.itemSounds.crawl() : this.footsteps.step({ ...step, surface: this.dungeon.surfaceAt(this.player.position.x, this.player.position.z) })), // 踩在土上：沙沙聲
      onLand: () => this.player.isCrouch || this.slimes.makeNoise('walk'), // 蹲著跳：很輕，史萊姆聽不到
      camera: this.camera,
      domElement: this.renderer.domElement,
      getColliders: (x, z) => [...this.dungeon.getColliders(x, z), ...this.slimes.stones],
      getBodies: () => [...this.slimes.bodies, ...this.multiplayer.bodies],
      getCeiling: (x, z) => this.dungeon.ceilingAt(x, z), // 頭頂碰到真正的天花板（出口的樓梯上比較高）
      // 解除鎖定：Alt 放開滑鼠時繼續玩（可以調設定），其他情況（按 Esc、切換視窗）打開選單
      onLockChange: isLocked => {
        if (this.isEntering) this.isMenuAsked = !isLocked
        if (isLocked) {
          this.isMouseFree = false
          this.play()
        } else if (!this.isMouseFree && !this.isBagOpen && !this.isLoading && !this.isTitle) this.openMenu()
      },
    })
    this.spikes = new Spikes({ scene: this.scene, dungeon: this.dungeon, materials: this.materials }) // 地刺
    this.sparks = new HitSparks({ scene: this.scene }) // 打擊的火花
    // 安全房：出口的柵欄後面，坐在篝火旁 = 準備出發去下一層
    this.camp = new Camp({
      scene: this.scene,
      dungeon: this.dungeon,
      player: this.player,
      getTaken: () => this.multiplayer.seats,
      onSit: () => this.itemManager.stopHold(),
      onLift: () => this.itemSounds.gate(GATE_RISE.length, { position: this.camp.door.position, cell: this.camp.door.cell }),
      onDepart: () => this._depart(),
    })
    this.inventory = new Inventory({ onChange: () => this.bagWindow?.render() })
    this.itemManager = new ItemManager({
      scene: this.scene,
      camera: this.camera,
      dungeon: this.dungeon,
      player: this.player,
      inventory: this.inventory,
      torchLights: this.torchLights,
      sounds: this.itemSounds,
      onFireLit: fire => {
        this.dungeon.lightFire(fire)
        this.torchLights.lightFire(fire)
        if (fire.name === '篝火' || fire.name === '火盆') this.campfireSounds.sources.push({ position: fire.position, cell: fire.cell })
      },
      onPour: (type, mouth) => {
        this.itemSounds.pour(type === 'holyWater')
        this.slimes.pour(type, mouth) // 聖水、土壤灑出去（聖水噴到史萊姆就有效）
      },
      onFireOut: fire => {
        this.dungeon.putOutFire(fire)
        this.torchLights.putOutFire(fire) // 火焰慢慢縮小、炭變暗
        this.campfireSounds.removeSource(fire.position)
      },
      onTorchTaken: torch => {
        this.torchLights.takeTorch(torch)
        this.torchSounds.removeSource(torch.position)
      },
      onBump: (id, direction) => this.multiplayer.bump(id, direction),
      onSpark: (...spark) => {
        this.sparks.spawn(...spark)
        this.multiplayer.sendSpark(...spark)
      },
      onHit: (at, ...sound) => this.multiplayer.sendHit(at, sound),
      getPeople: () => (this.multiplayer?.isOn ? this.multiplayer.people : []),
      onDrop: (item, sound) => this.multiplayer.sendDrop(item, sound),
      onChange: () => this.bagWindow?.render(),
      onKnock: () => this.slimes.makeNoise('run'), // 敲到東西的聲音：史萊姆會察覺
      onNoise: (item, isLoud) => this.slimes.hear(item, isLoud), // 丟東西的聲音引開史萊姆
      onTarget: (name, actions) => this.prompt.setTarget(name, actions),
      onNear: near => {
        this.aimEl.classList.toggle('is_near', near === 'near')
        this.aimEl.classList.toggle('is_seen', near === 'seen')
      },
      onHold: (ratio, name, key) => this.prompt.setHold(ratio, name, key),
      onAction: name => {
        this.tutorial.complete(name === 'swap' ? 'pick' : name) // 背包滿了、跟手上的交換也算撿起來
        if (name !== 'drink') return
        this.vitals.heal(POTION_HEAL)
        if (this.stats) this.stats.drinks++ // 結算：喝了幾瓶
      },
      onStrike: (origin, forward, reach, { scale, isCombo, isPush }) => {
        const [attack, knock] = this._powerOf(this.itemManager.held?.type, scale)
        const power = [attack, isPush ? knock : 0]
        return this._showBackstab(this.slimes.strike(origin, forward, reach, ...power) ?? this.multiplayer.strike(origin, forward, reach, ...power, isCombo))
      },
      onAim: (...look) => this.slimes.aimAt(...look) ?? this.multiplayer.aimAt(...look),
      onPierce: (from, to, scale, id) => {
        const power = this._powerOf('ironSword', scale)
        return this._showBackstab((id === null ? this.slimes.pierce(from, to, ...power) : null) ?? this.multiplayer.pierce(from, to, ...power, id))
      },
      onBlocked: () => this.showToast('這裡放不下', 1.5),
      onSelfRise: () => this.vitals.rises && this.itemManager.chant('念咒語', RISE_TIME, () => this.vitals.rise(), () => this.itemSounds.cast()),
    })
    this.questPanel = new QuestPanel()
    // 點亮（X）：舉高右手念咒語，1 秒後點亮這一間所有的火把
    this.castHand = new CastHand({
      scene: this.scene,
      camera: this.camera,
      itemManager: this.itemManager,
      onCast: () => {
        const cell = this.dungeon.getCell(this.player.position.x, this.player.position.z)
        if (cell) this.itemManager.igniteCell(cell)
      },
    })
    // 史萊姆（monsters/slimes.js）：一開始就有幾隻，過一陣子在中央大廳潮濕的地方再生；走的路：導航網格（Recast，用地下城的碰撞生成；每座地下城生成一次）
    this.navigation = new DungeonNavigation()
    this.slimes = new Slimes({
      scene: this.scene,
      dungeon: this.dungeon,
      navigation: this.navigation,
      player: this.player,
      camera: this.camera,
      rayDistance: (from, direction, max) => this.itemManager.physics.distance(from, direction, max),
      applyLight: materials => this.torchLights.applyTo(materials),
      sounds: this.itemSounds,
      items: this.itemManager,
      canSee: (from, to) => !this._isWallBetween(from, to),
      isClear: (from, to) => !this._isWallBetween(from, to) && (this.itemManager.physics?.isClear(from, to) ?? true), // 擺設的形狀還沒建好：先只看牆
      getLight: point => this._lightInfo(point).total,
      onCleanse: () => this.tutorial.complete('cleanse'),
      onBite: (hit, id) => (id === null ? this.hurtBySlime(hit) : this.multiplayer.bite(id, hit)),
      getBarrier: () => this.camp.barrier,
      onRepel: () => (this.camp.hit = 1),
      onAsk: message => this.multiplayer.ask(message),
      onLoseCarry: () => this.itemManager.dropCarry(),
    })
    // 第三人稱的人物（V 切換）：程式做的探險修士
    this.avatar = new Avatar({ scene: this.scene, camera: this.camera, player: this.player, itemManager: this.itemManager, castHand: this.castHand, applyLight: materials => this.torchLights.applyTo(materials), rayDistance: (from, direction, max) => this.itemManager.physics.distance(from, direction, max) })
    this.itemManager.avatar = this.avatar
    // 除錯：碰撞框（設定面板「碰撞框（除錯）」開關）
    this.colliderDebug = new ColliderDebug({ scene: this.scene, dungeon: this.dungeon, player: this.player, slimes: this.slimes, quests: () => this.quests, sounds: () => this._soundZones(), physics: () => this.itemManager.physics })
    this.quests = new QuestManager({
      scene: this.scene,
      dungeon: this.dungeon,
      player: this.player,
      itemManager: this.itemManager,
      sounds: this.itemSounds,
      onProgress: goal => {
        this.questPanel.render(goal)
        this.knowledgePanel?.setGoal(goal)
      },
      onKnow: (entry, isQuiet) => this._onKnow(entry, isQuiet),
      onGateOpen: () => this._watchGate(),
      getStones: () => this.slimes.list.filter(slime => slime.state === 'stone'),
      onEscape: () => (this.isTutorialMap ? this.showTutorialEnd(true) : this.escape()),
      onLearn: (id, slot) => {
        this.learn(id)
        this.multiplayer.sendLearn(id, slot)
      },
    })
    // 時間回溯（Z）：沿著走過的路倒退
    this.rewind = new Rewind({ scene: this.scene, camera: this.camera, player: this.player, overlayEl: '.js-rewind', uniforms: this.quests.uniforms, getFov: () => this.settings.fov })
    this.quests.getExtraTargets = held => [...this.slimes.getTargets(held), ...this.multiplayer.getTargets()] // 拿著聖水瓶：對準史萊姆可以灑聖水；倒地的隊友：可以扶起來
    this.quests.isHost = () => !this.multiplayer.isGuest
    this.itemManager.quests = this.quests
    this.knowledgePanel = new KnowledgePanel({ quests: this.quests })
    this.icons = {} // 背包、大地圖的圖示（_loadGame 才做）
    this.iconImages = {}
    this.bagWindow = new BagWindow({ inventory: this.inventory, itemManager: this.itemManager, icons: this.icons, onRead: () => this.toggleBag(false), onAction: name => this.tutorial.complete(name) })
    this.tutorial = new Tutorial({
      player: this.player,
      onComplete: () => this.showTutorialEnd(),
      onPage: title => {
        // 對抗：史萊姆固定出現在出口房、柵欄前面那一塊正中央（柵欄裡面，不是樓梯那邊）
        if (title !== '對抗' || this.slimes.list.length) return
        if (![...this.inventory.slots, this.inventory.left].some(item => item?.type === 'holyWater')) this.itemManager.giveItem('holyWater') // 不用再去裝一次聖水
        this.slimes.spawnAtExit()
      },
    })
    this.multiplayer = new Multiplayer({
      game: this,
      onPlayers: () => this.roomWindow.render(),
      onStart: ({ seed, floor }) => this._startRoom(seed, floor),
      onNote: text => (this.isTitle && !this.isEntering ? this.roomWindow.write(text) : this.showToast(text)),
    })
    this.minimapCanvas = document.querySelector(this.minimapEl)
    this.mapSight = new MapSight()
    this.minimap = new Minimap({ canvas: this.minimapCanvas, sight: this.mapSight })
    this.bigMap = new Minimap({ canvas: document.querySelector(this.bigMapEl), isWhole: true, explored: this.minimap.explored, sight: this.mapSight, images: this.iconImages })
    // 大地圖：滑鼠指著標記時能做的事
    this.mapMouse = null // 滑鼠在大地圖的哪裡（CSS 像素）
    this.mapTipEl = document.querySelector('.js-map-tip')
    this.bigMap.canvas.addEventListener('pointermove', e => (this.mapMouse = { x: e.offsetX, y: e.offsetY }))
    this.bigMap.canvas.addEventListener('pointerleave', () => (this.mapMouse = null))
    this.compass = new Compass()
    this.markPointer = new MarkPointer()

    this.applySettings()
    this._applyQuality()
    this.bindEvents()
    this.run = this.saves.latest
    this.floor = this.run?.floor ?? 1
    const urlSeed = Number(new URLSearchParams(location.search).get('seed'))
    this.menuSettings = new MenuSettings({ game: this })
    this.roomWindow = new RoomWindow({
      multiplayer: this.multiplayer,
      onStart: () => this._askOverwrite(text => this.roomWindow.write(text)) && this.multiplayer.start(this.titleSeed, this.floor),
      getWarning: () => (this.saves.willLose(null, true) ? '開始之後，你的「上次多人進度」會換成這一局' : ''),
      onHost: () => {
        const run = this.saves.latestRoom
        if (run || this.run) this._selectRun(run)
      },
      onLeave: () => this._useSoloRun(),
      onNew: () => this._selectRun(null),
      onSaves: () => this.saveWindow.toggle(true),
      getRun: () => ({ run: this.run, seed: this.titleSeed }),
    })
    this.saveWindow = new SaveWindow({ saves: this.saves, getCurrent: () => (this.isCampSave ? this._nextRun() : this.run), onClose: () => this._closeCampSave(), isRoom: () => this.roomWindow.isOpen, onSelect: save => this._selectRun(save), onStart: (save, button) => this._startSave(save, button) })
    this.renderer.setAnimationLoop(() => this._tick())
    this.showTitle(this.run?.seed ?? this.seed ?? (urlSeed || randomSeed()))
    await this._openTitle()
    // 簡單的材質淡入成完整的，同時「地下城」往上移、按鈕跟著出現（index.css 的 is_rising）；移好了才能按
    if (this.titleScene?.isDraft) this.titleScene.upgrade()
    this.startScreenEl.classList.replace('is_opening', 'is_rising')
    await this.loading.rise(this.startScreenEl.querySelector('.index_start-title'))
    this.isOpening = false
    this.startScreenEl.classList.remove('is_rising')
    this._updateMode()
    this._finishLoading()
    // 看標題的時候，後面偷偷載入輕的
    this._preload()
    this._loadLight().catch(console.warn)
    this.roomWindow.openFromUrl()
  }

  bindEvents() {
    const resize = () => {
      const { clientWidth, clientHeight } = this.stageEl
      this.camera.aspect = clientWidth / clientHeight
      this.camera.updateProjectionMatrix()
      this.renderer.setSize(clientWidth, clientHeight)
    }
    window.addEventListener('resize', resize)
    resize() // 載入途中可能改過視窗大小
    this.startButtonEl.addEventListener('click', () => {
      if (this.isTitle) {
        if (this.isNewAsked) return this._cancelNew() // 換回金色的大按鈕，再按一次才開始
        const isSure = this._askOverwrite(text => {
          this.startButtonEl.textContent = '確定開始'
          this.startScreenEl.classList.add('is_warning')
          document.querySelector('.js-seed').textContent = text
        })
        return isSure && this._enter() // 開始遊戲、繼續遊戲
      }
      this.play()
      this.player.lock()
    })
    document.querySelector('.js-to-title').addEventListener('click', () => this.toTitle())
    document.querySelector('.js-solo').addEventListener('click', () => {
      this._useSoloRun()
      this._showSolo(true)
    })
    document.querySelector('.js-solo-back').addEventListener('click', () => this._showSolo(false))
    this.newRunEl.addEventListener('click', () => this._pressNew())
    // 結算：過關 = 存檔、前往下一層、回到標題；死亡 = 從上次進度重來、回到標題；通關 = 重新再來（同一張地圖）、更換種子碼
    document.querySelector('.js-result-again').addEventListener('click', () => (this.isRoomResult ? this.multiplayer.start(this.currentSeed, this._roomNext.floor) : this.restart(false, this.currentSeed)))
    document.querySelector('.js-result-new').addEventListener('click', () => (this.isRunLeft || this.isRoomResult ? this.toTitle() : this.restart()))
    document.querySelector('.js-result-save').addEventListener('click', () => this.saveWindow.toggle(true, true))
    // 教學做完、走到教學的逃生口：開始遊戲（正式的地下城）、繼續探索（留在教學）
    document.querySelector('.js-finish-start').addEventListener('click', () => this.restart(false, this.run?.seed ?? this.titleSeed))
    document.querySelector('.js-finish-stay').addEventListener('click', () => this._stayInTutorial())
    document.querySelector(this.tutorialButtonEl).addEventListener('click', () => this.ask())
    this.askYesEl.addEventListener('click', () => this.restart(true))
    this.askNoEl.addEventListener('click', () => {
      this._closeAsk()
      if (!this.isFirstAsk) return // 從選單打開的：回到選單
      this.play()
      this.player.lock()
    })
    this.qualityEl.addEventListener('change', e => {
      e.target.blur() // 鍵盤焦點不要留在選項上（方向鍵、Esc 給遊戲用）
      this.setQuality(e.target.value)
    })
    // 遊戲中點畫面：還沒鎖定滑鼠就鎖定；已經鎖定 = 右鍵使用手上的物件；左鍵攻擊（揮擊）；中鍵丟出（按住 = 蓄力投擲）
    this.renderer.domElement.addEventListener('mousedown', e => {
      if (e.button === 1) e.preventDefault() // 中鍵：不要變成瀏覽器的自動捲動
      if (!this.isPlaying) return
      if (!this.player.isLocked) {
        if (e.button === 0) this.player.lock()
      } else if (this.escapeTime || this.intro || this.watch || this.spectate || this.camp.isBusy) return // 逃生後、開場動畫、坐著：不能用手上的東西
      else if (e.button === 0) {
        this._showAim(true)
        this.itemManager.attack()
      } else if (e.button === 1) {
        this._showAim(true)
        this.itemManager.startToss()
      }
      else if (e.button === 2) this.itemManager.press()
    })
    document.addEventListener('mouseup', e => {
      if (e.button === 0 || e.button === 1) this._showAim(false)
      if (e.button === 0) this.itemManager.endAttack()
      if (e.button === 1) this.itemManager.endToss()
      if (e.button === 2) this.itemManager.letGo()
    })
    // 滾輪：切換手上的物件，正在讀書 = 翻頁（觸控板的捲動量很小，累積夠了才算一格）
    let wheel = 0
    const scroll = step => {
      if (!this.itemManager.reading) return this.itemManager.select((this.itemManager.selected + step + this.inventory.size) % this.inventory.size)
      this.itemManager.turnPage(step)
    }
    this.renderer.domElement.addEventListener('wheel', e => {
      if (!this.isPlaying || !this.player.isLocked || this.escapeTime || this.intro || this.watch) return
      if (this.itemManager.isTossing) return (wheel = 0) // 按著滾輪蓄力時，不小心轉到不會換東西
      wheel += e.deltaY
      if (Math.abs(wheel) < 50) return
      scroll(Math.sign(wheel))
      wheel = 0
    }, { passive: true })
    document.addEventListener('keydown', e => {
      if (e.key === 'Alt') {
        e.preventDefault() // 不要讓瀏覽器把焦點移到選單列
        if (!e.repeat) this.toggleMouse()
        return
      }
      if (e.code === 'Tab') e.preventDefault() // Tab = 背包：不要讓瀏覽器把焦點移到下一個欄位
      if (e.code === 'Escape' && !e.repeat && isTyping(e) && this.startScreenEl.contains(e.target)) e.target.blur() // 選單的欄位：Esc 一樣是返回
      else if (isTyping(e) || e.repeat) return
      if (e.code === 'Escape') {
        if (this.isBagOpen) this.toggleBag(false, false) // Esc 當下去鎖定滑鼠會被瀏覽器馬上解除（又跳出選單），等下一個按鍵或點擊
        else this.toggleMenu()
        return
      }
      if (!this.isPlaying || this.escapeTime || this.intro || this.watch) return
      if (this.spectate) {
        // 死亡後看隊友
        this.player.lock()
        if (e.code === 'KeyA') this._switchView(-1)
        if (e.code === 'KeyD') this._switchView(1)
        return
      }
      if (this.itemManager.isHandsFull && e.code === 'Tab') return // 搬東西、倒地：不能開背包
      if (e.code === 'Tab') {
        this.toggleBag(!this.isBagOpen)
        return
      }
      if (e.code === 'KeyI') {
        this.colliderDebug.isShown = !this.colliderDebug.isShown // 除錯：切換碰撞線（設定面板的勾勾跟著變）
        return
      }
      if (e.code === 'KeyU') {
        this.colliderDebug.isPhysicsShown = !this.colliderDebug.isPhysicsShown // 除錯：物理世界（物件）的碰撞框
        return
      }
      if (e.code === 'KeyO') {
        this.minimap.toggle() // 除錯：整張地圖 / 以玩家為中心
        this.currentCell = undefined // 下面的地名重寫
        return
      }
      if (e.code === 'KeyP' && !this.isBagOpen) {
        this.toggleFly()
        return
      }
      const hotkey = /^(?:Digit|Numpad)([1-6])$/.exec(e.code)?.[1] - 1
      if (this.isBagOpen) {
        if (e.code === 'KeyQ') this.bagWindow.switchHover()
        const mark = this._hoverMark
        if (mark && e.code === 'KeyE') this.marks.follow(this.marks.followed === mark ? null : mark)
        if (mark && e.code === 'KeyT') this._removeMark(mark)
        if (hotkey >= 0) this.bagWindow.select(hotkey)
        return
      }
      // 按 Esc 回到遊戲時瀏覽器不准鎖定滑鼠（Esc 不算使用者操作），所以等下一個按鍵（例如 W）再鎖定
      if (this.isMouseFree) return
      this.player.lock()
      if (this.camp.isBusy) {
        // 坐在篝火旁
        if (e.code === 'KeyE') this.camp.stand()
        if (e.code === 'KeyF') this._openCampSave()
        if (e.code === 'KeyV') this.toggleView()
        return
      }
      if (e.code === 'KeyQ') this.itemManager.switchHands()
      if (e.code === 'KeyE') this.itemManager.interact()
      if (e.code === 'KeyT') this._toggleMark()
      const skill = Object.keys(this.skills).find(id => SKILLS[id].key && e.code === `Key${SKILLS[id].key}`)
      if (skill && !e.repeat) this._useSkill(skill)
      if (e.code === 'KeyV' && !e.repeat) this.toggleView()
      if (hotkey >= 0) this.itemManager.select(hotkey)
    })
    document.addEventListener('keyup', e => {
      if (e.key === 'Alt') e.preventDefault()
    })
    // 切換到別的分頁、縮小視窗：打開選單（背包開著、Alt 放開滑鼠時沒有鎖定滑鼠，不會觸發 onLockChange）；載入中不打開，在背景繼續載入
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.isPlaying && !this.isLoading) this.openMenu()
      this._updateSound()
    })
  }

  // public

  /** Alt：滑鼠在「控制視角」與「自由移動（操作設定面板）」之間切換；開始畫面顯示時不理 */
  toggleMouse() {
    if (this.player.isLocked) {
      this.isMouseFree = true
      document.exitPointerLock()
    } else if (this.isMouseFree) {
      this.player.lock()
    }
    this._updateMode()
  }

  /** Tab：開關背包；打開時放開滑鼠（遊戲不暫停，正在讀條、喝藥水的繼續），關掉再鎖定（isLock = false：先不鎖定） */
  toggleBag(isOpen, isLock = true) {
    if (isOpen && !this.isPlaying) return
    this.isBagOpen = isOpen
    this.bagWindow.toggle(isOpen)
    if (isOpen) this.knowledgePanel.render()
    if (isOpen) {
      this.isMouseFree = false
      if (this.player.isLocked) document.exitPointerLock()
    } else if (this.isPlaying && isLock) this.player.lock()
    this._updateMode()
  }

  /** 安全房的倒數完了：一起去下一層（多人 = 由房主通知大家） */
  _depart() {
    if (this.isLoading || this.isTitle) return
    if (this.multiplayer.isOn) return this.multiplayer.start(this.currentSeed, this.floor + 1)
    this._finishFloor()
    this.restart(false, this.currentSeed)
  }

  /** 坐著按 F：存檔（存的是下一層的開頭）；一個人玩時倒數先停住 */
  _openCampSave() {
    this.isCampSave = true
    this.openMenu()
    this.saveWindow.toggle(true, true)
  }

  /** 存檔的視窗關掉：直接回到遊戲 */
  _closeCampSave() {
    if (!this.isCampSave) return
    this.isCampSave = false
    if (this.isLoading || this.isTitle) return
    this.play()
    this.player.lock()
  }

  /** 每個人現在的狀態（camp.js 的 planDeparture），第一個是自己 */
  get _people() {
    return [{ isSeated: this.camp.isSeated, isDown: this.vitals.state !== 'up', isIn: this.camp.has(this.player.position) }, ...(this.multiplayer.isOn ? this.multiplayer.others.map(({ isSeated, isDown, position }) => ({ isSeated, isDown, isIn: !!position && this.camp.has(position) })) : [])]
  }

  /** 安全房：坐下、藍牆、倒數；isVisible(cell) = 圖塊看不看得到 */
  _updateCamp(delta, isVisible) {
    const { camp, multiplayer } = this
    const people = this._people
    camp.update(delta, { people, isLeader: !multiplayer.isGuest, isOpen: !!this.quests.gate?.isOpen, isVisible })
    if (this.isLoading) return // 剛出發
    this.quests.liftCampDoor(THREE.MathUtils.smoothstep(camp.lift, 0, 1))
    if (this.campStairs) this.campStairs.visible = !!camp.door && isVisible(this.dungeon.getCell(camp.door.position.x, camp.door.position.z))
    const isShown = camp.isSeated || camp.left !== null
    const text = !isShown ? '' : camp.left !== null ? `${Math.ceil(camp.left)} 秒後前往第 ${this.floor + 1} 層` : `等隊友坐下（${people.filter(p => p.isSeated).length}／${people.length}）`
    document.body.classList.toggle('is_camp', isShown)
    document.body.classList.toggle('is_seated', camp.isSeated)
    if (text !== this.campText) this.campEl.textContent = this.campText = text
  }

  /** 走上出口的樓梯：人物消失、只能看四周，過一下子換一座新的地下城 */
  escape() {
    if (this.isBagOpen) this.toggleBag(false)
    this.escapeTime = ESCAPE_TIME
    this.player.isFrozen = true
    this.itemManager.vanish()
    this.itemSounds.escape()
    this._finishFloor()
    document.body.classList.add('is_escaped')
  }

  /** 找到方法、鐵柵欄要打開了（每座地下城一次；多人 = 每個人都看到）：鏡頭切到柵欄前面，人不能動、不會受傷；回傳幾秒後柵欄才開始動 */
  _watchGate() {
    if (this.isGateWatched || this.isTitle || this.isLoading || this.escapeTime || this.isResult) return 0
    this.isGateWatched = true
    const { matrix } = this.quests.gate.feature
    const at = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(matrix)
    const { physics } = this.itemManager
    const from = at(0, WATCH.look, -2)
    const isClear = point => {
      const way = point.clone().sub(from)
      const far = way.length()
      return physics.distance(from, way.divideScalar(far), far + 0.3) > far + 0.2
    }
    const points = WATCH.views.map(view => at(...view))
    const position = points.find(isClear) ?? points.at(-1)
    const quaternion = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(position, at(0, WATCH.look, 0), THREE.Object3D.DEFAULT_UP))
    const wait = WATCH.fade * 1.5
    const end = wait + this.itemSounds.gateLength(GATE_RISE.length) - WATCH.early
    this.watch = { time: 0, end, view: { position, quaternion } }
    if (this.isBagOpen) this.toggleBag(false)
    this.itemManager.reading = null
    this.itemManager.stopHold()
    this.player.isFrozen = true
    this.vitals.safeTime = Math.max(this.vitals.safeTime, end + WATCH.fade + WATCH.safe)
    document.body.classList.add('is_watching')
    this.showNotice(this.camp.fire ? '通往安全房' : '通往出口', '鐵柵欄打開了', 4)
    return wait
  }

  /** 看柵欄打開：黑 → 柵欄前面 → 黑 → 回到自己；回傳現在要用的鏡頭（null = 自己的） */
  _updateWatch(delta) {
    const { watch } = this
    if (!watch) return null
    watch.time += delta
    const start = WATCH.fade
    const { end } = watch
    const near = Math.min(Math.abs(watch.time - start), Math.abs(watch.time - end))
    this.fadeEl.style.opacity = Math.max(0, 1 - near / start)
    if (watch.time >= end + start) this._endWatch()
    return watch.time >= start && watch.time < end ? watch.view : null
  }

  _endWatch() {
    if (!this.watch) return
    this.watch = null
    this.fadeEl.style.opacity = 0
    document.body.classList.remove('is_watching')
    this.player.isFrozen = !!this.intro || this.escapeTime > 0 || !!this.spectate
  }

  /** 得到一篇見聞：提示名稱，按 Tab 的「見聞」看內容；剛進來時（多人：別人之前幾層的）不提示 */
  _onKnow(entry, isQuiet) {
    const id = [...this.quests.known].at(-1)
    this.knowledgePanel.add(id)
    if (isQuiet || this.quests.time < 5) return
    this.itemSounds.chime()
    this.showNotice('獲得見聞', entry.title)
  }

  /** 畫面上方的提示：小字 + 名稱（各 10 個字以內） */
  showNotice(label, title, seconds = 3) {
    const el = (this.noticeEl ??= document.querySelector('.js-notice'))
    el.firstElementChild.textContent = label
    el.lastElementChild.textContent = title
    el.classList.add('is_on')
    clearTimeout(this.noticeTimer)
    this.noticeTimer = setTimeout(() => el.classList.remove('is_on'), seconds * 1000)
  }

  /** 測試用（設定面板）：換成哪一種打開柵欄的方法：柵欄關回去，重新開始 */
  get entryMethod() {
    return this.quests?.method ?? null
  }

  set entryMethod(id) {
    if (!this.quests.method) return
    this.quests.closeGate()
    this.quests.setMethod(id)
    this.isGateWatched = false
    this.knowledgePanel.reset()
  }

  /** 測試用（設定面板）：移到鐵柵欄前面，面向柵欄 */
  gotoGate(back = 4) {
    const { gate } = this.quests
    if (!gate) return
    const at = new THREE.Vector3(0, 0, -back).applyMatrix4(gate.feature.matrix)
    const way = gate.feature.position
    this.player.setPose(at.x, at.z, Math.atan2(-(way.x - at.x), -(way.z - at.z)), 0)
  }

  /** 收掉「逃生成功」的字、看柵欄的鏡頭：回標題、換一座地下城 */
  _endEscape() {
    this._endWatch()
    this.escapeTime = 0
    document.body.classList.remove('is_escaped')
  }

  /** 關掉選單、回到遊戲 */
  play() {
    if (this.isLoading || this.isTitle) return
    this.isPlaying = true
    this.isPaused = false
    this.menuTime = performance.now()
    this._updateMode()
    this._updateSound()
  }

  /** 問要不要教學；isFirst = 剛開啟頁面（選「不用」就直接開始玩） */
  ask(isFirst = false) {
    this.isAsking = true
    this.isFirstAsk = isFirst
    this.isPaused = !this.multiplayer.isOn
    this.startScreenEl.classList.add('is_asking')
    this._updateSound()
  }

  /** 標題畫面（剛開啟頁面、回到標題）：還沒產生地下城，按「開始遊戲」才用 seed 產生 */
  showTitle(seed) {
    this.isTitle = true
    this.titleSeed = seed
    this.isStartAsked = false
    this.newSeed = this.run ? this.newSeed ?? randomSeed() : seed
    this.startScreenEl.classList.remove('is_warning')
    document.body.classList.add('is_title')
    const run = this.run ?? this.runBefore
    document.body.classList.toggle('has_run', !!run) // 有存檔：「單人遊戲」多一個「繼續遊戲」
    this.startButtonEl.textContent = '繼續遊戲'
    document.querySelector('.js-seed').textContent = run ? `${formatTime(run.time)}\n第 ${run.floor} 層　種子碼 ${run.seed}` : ''
    this.menuSettings.refresh()
    this.roomWindow.render()
    this._updateMode()
  }

  /** 標題的「單人遊戲」：繼續遊戲、從頭開始、讀取存檔 */
  _showSolo(isOn) {
    this.startScreenEl.classList.toggle('is_solo', isOn)
    this._cancelNew()
  }

  /**
   * 「繼續遊戲」、「從頭開始」：金色的大按鈕按了就開始，按另一顆 = 換它變成金色的大按鈕
   * 換成「從頭開始」：先換成新的種子碼，背景開始做房間；換回去、返回 = 原本的存檔（_cancelNew）
   */
  _pressNew() {
    if (this.isEntering || this.isLoading) return
    if (this.isNewAsked) return this._enter(this.newRunEl)
    if (this.run) this._selectRun(null, this.newSeed, this.run)
    this._setNewAsked(true)
  }

  /** 金色的大按鈕是哪一顆：isOn = 「從頭開始」，右邊出現種子碼，會弄丟上次進度就在左邊提醒 */
  _setNewAsked(isOn) {
    this.isNewAsked = isOn
    const isLost = isOn && this.saves.willLose(null)
    this.newSeedEl.hidden = !isOn
    this.newWarnEl.hidden = !isLost
    this.newWarnEl.textContent = isLost ? '即將覆蓋上次進度' : ''
    this.newRunEl.classList.toggle('is_main', isOn)
    this.startButtonEl.classList.toggle('is_main', !isOn)
  }

  _cancelNew() {
    if (!this.isNewAsked || this.isEntering || !this.isTitle) return
    if (this.runBefore) this._selectRun(this.runBefore)
    else this._setNewAsked(false)
  }

  /** 「讀取存檔」頁直接開始；button = 按下的按鈕（退場動畫跑在它身上） */
  _startSave(save, button) {
    if (!isSame(save, this.run)) this._selectRun(save)
    this._enter(button)
  }

  /** 標題的「單人遊戲」、多人遊戲的房主換種子碼（不給 = 隨機）：只換號碼，背景重新做起點房；已經開始的這一輪不能換 */
  setTitleSeed(seed = randomSeed()) {
    if (!this.isTitle || this.isEntering || this.run) return
    this.showTitle(seed)
    this._preload()
  }

  /** 開始玩：種子碼從這裡固定到通關；選了存檔 = 從那一層開始，沒有 = 第 1 層。「上次進度」換成這一局（多人的另外記） */
  _startRun(seed) {
    const run = this.run?.seed === seed ? this.run : { seed, floor: 1 }
    this.run = this.saves.record({ ...run, isRoom: this.multiplayer.isOn })
    this.runBefore = null
    this.newSeed = null // 下次再從頭開始：換新的
    this._setFloor(this.run.floor)
  }

  /** 從別的存檔開始之前：會弄丟上次進度就先提醒（onWarn 顯示文字）、再按一次才算；從頭開始不問。回傳可不可以開始 */
  _askOverwrite(onWarn) {
    const isRoom = this.roomWindow.isOpen
    if (!this.run || this.isStartAsked || !this.saves.willLose(this.run, isRoom)) return true
    this.isStartAsked = true
    onWarn(`「${isRoom ? '上次多人進度' : '上次進度'}」（第 ${(isRoom ? this.saves.room : this.saves.last).floor} 層）會被蓋掉\n再按一次就開始`)
    return false
  }

  /** 標題：選的存檔換回單人的（從多人遊戲離開） */
  _useSoloRun() {
    const { latest } = this.saves
    if (this.run?.isRoom || (!this.run && latest)) this._selectRun(latest)
  }

  /** 離開房間；多人的進度不能自己接著玩，換回單人的 */
  _leaveRoom() {
    this.multiplayer.leave()
    if (this.run?.isRoom) this.run = this.saves.latest
  }

  /** 多人：房主按了開始，每個人用一樣的種子碼進去；已經在玩 = 一起去下一層（沒走到出口的也帶著身上的東西一起），或一起重來這一層 */
  _startRoom(seed, floor) {
    if (!this.isTitle) {
      if (this.run?.floor < floor) this._finishFloor()
      else this.isLeftBehind = false
      if (this.run?.seed !== seed || this.run.floor !== floor) this.run = this.saves.findRoom(seed, floor) ?? { seed, floor }
      return this.restart(false, seed, true)
    }
    this.roomWindow.hide()
    this._showSolo(true) // 退場的動畫是「繼續遊戲」或「從頭開始」的按鈕
    if (this.multiplayer.isGuest) {
      // 自己也有這一層的進度：用自己的生命、背包
      this.saves.load()
      this.run = this.saves.findRoom(seed, floor) ?? { seed, floor, time: Date.now() }
      this._setFloor(floor)
    }
    if (this.multiplayer.isGuest || seed !== this.titleSeed) this.showTitle(seed)
    this._enter(this.run ? this.startButtonEl : this.newRunEl)
  }

  /** 換到第幾層；標題先做好的起點房是別層的，不能用了 */
  _setFloor(floor) {
    if (floor !== this.floor) this.early = null
    this.floor = floor
  }

  /** 現在出發的話，下一層的開頭（回復過的生命、背包、見聞） */
  _nextRun() {
    const { slots, left } = this.inventory
    return { seed: this.currentSeed, floor: this.floor + 1, time: Date.now(), isRoom: !!this.run?.isRoom, health: this.isInCamp ? this.vitals.nextHealth : this.vitals.leftHealth, bag: { slots: slots.map(item => item?.type ?? null), left: left?.type ?? null }, known: [...this.quests.known].filter(id => COMMON.includes(id)) }
  }

  /** 跟得上去下一層：在安全房裡（最後一層沒有安全房） */
  get isInCamp() {
    return !this.camp.fire || this.camp.has(this.player.position)
  }

  /** 走出這一層：上次進度記到下一層的開頭；沒到安全房的人，下一層一開始就是倒地的（isLeftBehind）；沒有下一層 = 通關（除錯換過種子的地圖不算） */
  _finishFloor() {
    if (!this.run || this.currentSeed !== this.run.seed) return
    this.isLeftBehind = !this.isInCamp
    if (FLOORS[this.floor + 1]) this.run = this.saves.record(this._nextRun())
    else {
      this.saves.record({ ...this.run, isDone: true })
      this.run = null
    }
  }

  /** 進這一層時背包裡有什麼：上一層帶過來的；剛開始玩 = 預設的 */
  _bagOf(run) {
    if (!run?.bag) return this.bag
    const { slots, left } = run.bag
    return [...slots.map((type, slot) => ({ type, slot })), { type: left, slot: LEFT }].filter(({ type, slot }) => ITEM_TYPES[type] && (slot === LEFT || slot < this.inventory.size))
  }

  /** 標題換成某一個存檔；null = 從頭開始（用 seed），開始了才會存；before = 還沒確定、可能要換回去的存檔（_pressNew） */
  _selectRun(save, seed = randomSeed(), before = null) {
    if (!this.isTitle || this.isLoading || this.isEntering) return
    const floor = save?.floor ?? 1
    const isMoved = floor !== this.floor
    this.run = save
    this.runBefore = before
    this._setNewAsked(false)
    this._setFloor(floor)
    if (isMoved) this._showTitleScene() // 每一層的標題長得不一樣
    this.showTitle(save?.seed ?? seed)
    this._preload()
  }

  /** 選單的「回到標題」：丟掉現在的地下城；種子碼留著（按「繼續遊戲」= 這一層從頭再來） */
  async toTitle() {
    if (this.isLoading || this.isTitle) return
    const isRoom = !!this.run?.isRoom
    this._leaveRoom()
    this._closeResult()
    this._endSpectate()
    this.saveWindow.toggle(false)
    this.vitals.reset()
    this._setDown(false)
    this._setFloor(this.run?.floor ?? 1)
    this.toggleFly(false)
    this.isLoading = true
    try {
      // 很快：不顯示載入畫面，選單留到標題的房間做好再直接切換
      this.itemManager.items.forEach(item => {
        if (item.fire) this.torchLights.remove(item.fire) // 手上、地上的火把：標題要借用火光，先拿掉
        item.fire = null
      })
      await this._showTitleScene()
      this.tutorial.stop()
      this._endIntro()
      this.player.isFrozen = false
      this.navigation.clear()
      ;[this.torchSounds, this.campfireSounds, this.hallSounds, this.exitSounds].forEach(sounds => sounds.setSources([]))
      this.rain.setArea([])
      this.slimes.reset()
      this._forgetSkills()
      this.itemManager.spawn([])
      this.marks.clear()
      this.camp.reset()
      this.spikes.clear()
      this.isLeftBehind = false
      this._endEscape() // 還在看四周（逃生成功的字）就回標題
      this._showSolo(false)
      this.showTitle(this.run?.seed ?? (this.isTutorialMap ? this.titleSeed : isRoom ? randomSeed() : this.currentSeed))
      this._finishLoading()
      this._preload()
    } catch (err) {
      console.error(err)
      this.loading.fail('回到標題失敗，請重新整理頁面')
    }
  }

  /** 標題畫面後面的 3D 場景：做好再淡入；遊戲的貼圖、shader 還沒好就先用簡單的材質（草稿）；做不出來也沒關係（只有黑底） */
  async _showTitleScene() {
    this._setLook(FLOORS[this.floor]?.look)
    this.titleScene?.dispose()
    document.body.classList.remove('is_scene')
    const scene = (this.titleScene = new TitleScene({ renderer: this.renderer, from: this.scene, getFog: () => this._fog, ambientLight: this.ambientLight, tileBuilder: this.dungeon.tileBuilder, torchLights: this.torchLights, stairs: this.stairs, slime: this.slimes.createModel(), floor: this.floor }))
    try {
      await Promise.all([scene.build(), this.titleSent])
      if (this.titleScene !== scene) return // 已經按了開始、換了畫質
      if (this.isTitleFull) {
        await this._prepareMaterials(scene.used) // 換了畫質可能用到新的
        if (this.titleScene !== scene) return
        scene.upgrade()
      }
      scene.show()
      document.body.classList.add('is_scene')
    } catch (err) {
      console.error(err)
      if (this.titleScene !== scene) return
      scene.dispose()
      this.titleScene = null
    }
  }

  /** 離開標題：收掉 3D 場景、把火光還給遊戲（要在產生地下城之前）；畫面停在最後一格 */
  _closeTitle() {
    this.titleScene?.dispose()
    this.titleScene = null
    this.isTitle = false
    this._resetFog()
  }

  /** 平常的霧（設定面板） */
  get _fog() {
    return { density: this.settings.fogDensity, color: this.settings.fogColor }
  }

  /** 標題、跑進來時有黑暗的霧（entryStairs.js 的 darken）：換回平常的 */
  _resetFog() {
    const { density, color } = this._fog
    this.scene.fog.density = density
    this.scene.fog.color.set(color)
    this.scene.background.set(color)
  }

  /** 離開標題：介面換成遊戲的 */
  _hideTitle() {
    this.loading.el.classList.remove('is_opening')
    document.body.classList.remove('is_title', 'is_scene')
    this.startButtonEl.textContent = '繼續'
    this._setNewAsked(false)
  }

  /**
   * 標題的「開始遊戲」：選單消失，鏡頭走到門前停下來（titleScene.js 的 enter），載入完再跑進門、跑下樓梯（run）；剛踏上樓梯、全黑了就換成遊戲的場景，從同一個位置接著走（_updateIntro）
   * 按鈕退場、走路的時候只做輕的（房間，每個畫面幾毫秒），停下來才做重的（loading 在正中央）；沒有 3D 場景 = 直接開始
   * button = 按下的按鈕：發光、散開的是它
   */
  async _enter(button = this.startButtonEl) {
    if (this.isLoading || this.isEntering) return
    const { titleScene: scene, titleSeed: seed, player } = this
    if (!scene?.isReady || scene.isDraft || !FLOORS[this.floor]) return this.restart(false, seed, true)
    this._startRun(seed)
    this.isEntering = true
    this.isMenuAsked = false
    const { classList } = this.startScreenEl
    const glow = this._glowButton(button) // 只有按下的發光
    classList.add('is_leaving')
    button.blur()
    player.lock()
    this._updateMode()
    this.torchSounds.resume() // 腳步聲
    // 輕的：按鈕退場、走到門前
    if (this.early?.seed !== seed) this._preload()
    scene.enter({ walk: WALK.walk, speed: WALK.speed, eye: player.eyeHeight, fov: this.settings.fov, bob: player.bob.amount, rate: player.strideRate, onStep: () => this.footsteps.step({ mode: 'walk', surface: 'stone' }) })
    await sleep(LEAVE.glow)
    classList.add('is_gone')
    await sleep(LEAVE.out)
    document.body.classList.add('is_entering')
    while (!scene.isAtDoor) await nextDraw()
    // 重的：停在門前做完，跑的時候就不用再載入
    this.isWaiting = true
    this._showLoading(true)
    try {
      await Promise.all([this._loadGame(), this._waitRooms()])
    } catch (err) {
      console.error(err)
      return this.loading.fail('載入失敗，請重新整理頁面')
    }
    await this.regenerate(seed)
    this.isEntering = false
    this.isWaiting = false
    this.play()
    if (this.isMenuAsked) this.openMenu()
    classList.remove('is_leaving', 'is_gone')
    document.body.classList.remove('is_entering')
    glow.remove()
    button.style.visibility = ''
    this.saveWindow.toggle(false)
  }

  /** 退場動畫用：在 button 的位置疊一個一樣大的金色按鈕（放在外面，才不會跟著視窗淡出、被清單切掉），原本的藏起來 */
  _glowButton(button) {
    const area = this.startScreenEl.getBoundingClientRect()
    const { left, top, width, height } = button.getBoundingClientRect()
    const glow = document.createElement('div')
    glow.className = 'index_start-btn is_main is_pressed index_start-glow'
    glow.textContent = button.textContent
    Object.assign(glow.style, { left: `${left - area.left}px`, top: `${top - area.top}px`, width: `${width}px`, height: `${height}px`, lineHeight: `${height - 2}px`, textAlign: 'center' })
    const { fontSize, letterSpacing, textIndent } = getComputedStyle(button)
    Object.assign(glow.style, { fontSize, letterSpacing, textIndent })
    button.style.visibility = 'hidden'
    this.startScreenEl.append(glow)
    return glow
  }

  /** 都準備好了：起跑；跑進門、踏上樓梯，全黑了才回來 */
  async _runIn(title) {
    this.loading.hide()
    title.run()
    while (!title.isInside) await nextDraw()
  }

  /** 顯示 loading 與要做的事（TASKS）；isOver = 後面看得到標題的門 */
  _showLoading(isOver = false) {
    const shown = this.loading.show('準備地下城', isOver, Object.entries(TASKS).filter(([, task]) => !task[2] || !this.isGameLoaded))
    this.loading.step('props', this.propsRatio)
    return shown
  }

  /** loading：房間做了幾間 */
  _reportRooms() {
    const { total, waiting } = this.dungeon
    this.loading.step('rooms', total ? 1 - waiting.size / total : 0, `${total - waiting.size} / ${total}`)
  }

  /** 等這個種子的整座地下城都做好（_preload 在做） */
  async _waitRooms() {
    while (!this.early?.layout || !this.dungeon.isComplete) {
      if (this.early?.layout) this._reportRooms()
      await nextFrame()
    }
    this._reportRooms()
  }

  /** 標題的「開始遊戲」、教學、結算的按鈕（seed = 同一張地圖）：生成地下城，直接進入遊戲（滑鼠要在點按鈕的當下鎖定，等生成完就來不及了） */
  async restart(isTutorial = false, seed = randomSeed(), isRoom = false) {
    if (this.isLoading || this.isEntering) return
    if (!isRoom) this._leaveRoom() // 自己重來、去教學：離開房間
    this._closeResult()
    this._closeTutorialEnd()
    this.saveWindow.toggle(false)
    if (!isTutorial) this._startRun(seed)
    this.player.lock()
    this.startScreenEl.classList.add('is_cut')
    await this.regenerate(seed, isTutorial)
    this.play()
    this.startScreenEl.getBoundingClientRect() // 先套用再拿掉，之後按 Esc 照常淡入淡出
    this.startScreenEl.classList.remove('is_cut')
  }

  /** 除錯的線（colliderDebug.js）：每一種聲音的火源與顏色、正在播的一次性聲音、耳朵的位置 */
  _soundZones() {
    const { torch, campfire, rain, outside } = ColliderDebug.COLORS
    return {
      groups: [
        { sounds: this.torchSounds, color: torch },
        { sounds: this.campfireSounds, color: campfire },
        { sounds: this.hallSounds, color: rain },
        { sounds: this.exitSounds, color: outside },
      ],
      once: this.itemSounds.placed,
      ear: this.camera.position,
    }
  }

  /**
   * 除錯（左下角）：玩家所在位置的亮度（胸口高度），每 0.2 秒算一次；之後的生怪系統用（太暗會生怪，開始 7 分鐘後才會生）
   * 跟 shader 一樣的算法：所在圖塊與相通鄰居的火 × 距離衰減，被牆、石頭擋住的不算（物理射線）；環境光另外列
   */
  _updateLightDebug(delta, isFlying) {
    this.lightTimer = (this.lightTimer ?? 0) - delta
    if (this.lightTimer > 0) return
    this.lightTimer = 0.2
    const el = (this.lightEl ??= document.querySelector('.js-light'))
    const point = this.player.position.clone().setY(this.player.position.y + 1.2)
    const { total, count, nearest } = this._lightInfo(point)
    this.lightLevel = total
    const live = this.slimes.list.filter(s => s.state === 'live').length
    el.textContent = `${this._aimText()}\n` + (isFlying ? '' : `亮度 ${total.toFixed(2)}（火 ${count} 支${count ? `，最近 ${nearest.toFixed(1)} m` : ''}）　環境光 ${this.ambientLight.intensity.toFixed(2)}\n史萊姆 ${live} 隻：${this.slimes.status}`)
  }

  /** 除錯：從眼睛沿著準心直直打出去（像雷射測距），碰到的第一個東西有多遠、是什麼（場景的 = 材質） */
  _aimText() {
    const { camera, itemManager } = this
    const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion)
    let distance = AIM_RANGE
    let name = ''
    const scene = itemManager.physics.probe(camera.position, direction, distance)
    if (scene === undefined) return this._aimLast ?? '準心距離 …' // 遠處的形狀還沒建好：先留著上次的
    if (scene) {
      const item = scene.body && itemManager.items.find(item => item.body === scene.body)
      distance = scene.distance
      name = item ? ITEM_TYPES[item.type].name : SURFACE_NAMES[scene.surface] ?? '石頭'
    }
    const moving = this.quests.hitMoving(camera.position, direction, distance) // 鐵柵欄、寶箱蓋子
    if (moving) {
      distance = moving.distance
      name = SURFACE_NAMES[moving.surface] ?? '石頭'
    }
    const ray = new THREE.Raycaster(camera.position, direction, 0, distance)
    this.slimes.list.forEach(({ body }) => {
      const hit = ray.intersectObject(body, false)[0]
      if (!hit || hit.distance >= distance) return
      distance = hit.distance
      name = '史萊姆'
    })
    // 沒有物理形狀的：牆上的火把、插著 / 放在雕像手上 / 史萊姆肚子裡的物件：直接對模型量
    const isAimed = position => ray.ray.distanceSqToPoint(position) < 0.7 ** 2 && position.distanceTo(camera.position) < distance + 0.7
    const aimMesh = (mesh, label) => {
      const hit = ray.intersectObject(mesh, true).find(hit => hit.object.name !== 'outline' && hit.object.visible)
      if (!hit || hit.distance >= distance) return
      distance = hit.distance
      name = label
    }
    itemManager.items.filter(item => !item.body && item.object.parent && !itemManager.isInHand(item) && isAimed(item.object.position)).forEach(item => aimMesh(item.object, ITEM_TYPES[item.type].name))
    this.dungeon.torches.filter(torch => torch.prop && !torch.isTaken && isAimed(torch.position)).forEach(torch => {
      torch.prop.geometries.forEach(([, geometry]) => {
        this._aimMesh ??= new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
        this._aimMesh.geometry = geometry
        this._aimMesh.matrixWorld.copy(torch.matrix)
        aimMesh(this._aimMesh, torch.isLit ? '火把' : '火把（熄滅）')
      })
    })
    // 火焰沒有實體，但對著火看也算對到它（當成一根直立的柱子）
    this.dungeon.torches.filter(torch => torch.isLit && !torch.isTaken).forEach(torch => {
      const size = torch.size ?? 1
      const near = new THREE.Vector3()
      if (ray.ray.distanceSqToSegment(torch.position, torch.position.clone().setY(torch.position.y + 0.4 * size), near) > (0.08 * size) ** 2) return
      const away = near.distanceTo(camera.position)
      if (away >= distance) return
      distance = away
      name = torch.name ?? '火把'
    })
    // 場景裡可以互動的（篝火、火盆、寶箱、柵欄、水池…）：打到的點在它附近，就寫它的名字
    if (Object.values(SURFACE_NAMES).includes(name)) {
      const at = ray.ray.at(distance, new THREE.Vector3())
      const { gate } = this.quests
      const places = [...this.dungeon.torches.filter(torch => !torch.prop), ...this.quests.getTargets(itemManager.held?.type).filter(target => !target.ghost && !target.isCreature)]
      name = places.find(({ position, name }) => name && Math.hypot(position.x - at.x, position.z - at.z) < (position === gate?.target.position ? 1.6 : 0.7) && Math.abs(position.y - at.y) < 1.2 && at.y > 0.04)?.name ?? name
    }
    return (this._aimLast = name ? `準心距離 ${distance.toFixed(2)} m（${name}）` : `準心距離 超過 ${AIM_RANGE} m`)
  }

  /** 在書台桌學會技能（id = SKILLS 的編號） */
  learn(id) {
    const { key, name, cooldown = 0 } = SKILLS[id]
    this.skills[id] = { key, name, cooldown, time: 0 }
    if (id === 'tireless') this.player.isTireless = true
    if (id === 'sense') this.isSensing = true
    if (id === 'swordsman') this.itemManager.isSwordsman = true
    this._renderSkills()
    this.itemSounds.chime()
    this.showNotice('學會技能', key ? `${name}（${key}）` : name)
  }

  /** 測試用（設定面板）：直接學會全部的技能；重新生成地下城就要重新學 */
  learnAll() {
    Object.keys(SKILLS).forEach(id => this.quests.learnSkill(id))
    this.showNotice('學會技能', '全部')
  }

  /** 每座新的地下城重新學 */
  _forgetSkills() {
    this.castHand.stop()
    this.rewind.stop()
    this.skills = {} // 學會的技能：編號 → { key, name, cooldown, time = 剩下的冷卻秒數 }
    this.player.isTireless = false
    this.itemManager.isSwordsman = false
    this.isSensing = false
    this._renderSkills()
  }

  /** 感知：走進房間，地圖就顯示整間與裡面的東西、相通的地方 */
  get isSensing() {
    return this.minimap.isSensing
  }

  set isSensing(isOn) {
    this.minimap.isSensing = this.bigMap.isSensing = isOn
  }

  /**
   * 回報問題用：現在的種子、位置、面向、視角（設定面板「座標（回報問題）」）
   * yaw / pitch = 度（yaw 0 = 面向 -z（南）、90 = 面向 -x）；camera = 畫面實際的鏡頭位置（第三人稱 = 背後的鏡頭）
   */
  snapshot() {
    const { player, camera } = this
    const round = (v, n = 2) => +v.toFixed(n)
    const vec = v => ({ x: round(v.x), y: round(v.y), z: round(v.z) })
    const deg = r => round(THREE.MathUtils.radToDeg(r), 1)
    const cell = this.dungeon.getCell(player.position.x, player.position.z)
    const mode = player.isNoclip ? 'fly' : this.avatar?.isOn ? 'third' : 'first'
    camera.updateMatrixWorld()
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion)
    const held = this.itemManager.held
    const light = this._lightInfo(player.position.clone().setY(player.position.y + 1.3))
    return {
      seed: this.currentSeed,
      isTutorial: !!this.isTutorialMap,
      mode,
      at: vec(player.position),
      yaw: deg(player.yaw),
      pitch: deg(player.pitch),
      camera: vec(camera.position),
      look: vec(forward),
      tile: cell?.n ?? null,
      room: cell ? roomName(cell) : null,
      held: held ? { type: held.type, isLit: !!held.fire } : null,
      light: round(light.total),
    }
  }

  /** 回到 snapshot() 的位置與面向（同一個種子才準；種子不同就先用那個種子重新生成） */
  async goto(snapshot) {
    const s = typeof snapshot === 'string' ? JSON.parse(snapshot) : snapshot
    if (s.seed && s.seed !== this.currentSeed) await this.regenerate(s.seed, !!s.isTutorial)
    this._endIntro()
    const yaw = THREE.MathUtils.degToRad(s.yaw ?? 0)
    const pitch = THREE.MathUtils.degToRad(s.pitch ?? 0)
    const isFly = s.mode === 'fly'
    this.toggleFly(false)
    this.player.setPose(s.at.x, s.at.z, yaw, pitch)
    if (isFly) {
      this.toggleFly(true)
      this.player.position.set(s.at.x, s.at.y, s.at.z)
    }
    if (this.avatar) this.avatar.isOn = s.mode === 'third'
  }

  /**
   * 除錯：瞬間移動到某一種房間（特殊房：theme = THEMES 的名字；固定房：kind = 'hall'、'start'、'exit'）
   * 站在房間裡離中心最近、四周 0.6 m 沒有碰撞的地方，面向房間中心；找不到這種房間 = false
   */
  gotoRoom(key) {
    const rooms = this.dungeon.layout?.rooms ?? []
    const room = rooms.find(r => (r.kind === 'room' && r.theme === key) || r.kind === key)
    if (!room) return false
    const cells = room.cells
    const center = cells.reduce((sum, c) => sum.add(new THREE.Vector3(c.x, 0, c.z)), new THREE.Vector3()).divideScalar(cells.length)
    const isFree = (x, z) => {
      const cell = this.dungeon.getCell(x, z)
      if (!cell || !cells.includes(cell)) return false
      const r = 0.6
      return this.dungeon.getColliders(x, z).every(c => {
        if (c.type === 'box') return Math.hypot(x - THREE.MathUtils.clamp(x, c.minX, c.maxX), z - THREE.MathUtils.clamp(z, c.minZ, c.maxZ)) > r
        if (c.type === 'rect') return onRect(c, x, z).distance > r
        if (c.type === 'slope') return onSlope(c, x, z).distance > r
        return Math.hypot(x - c.x, z - c.z) > Math.max(c.r, c.dome?.r ?? 0) + r
      })
    }
    // 從中心往外一圈一圈找
    for (let d = 0; d < 20; d += 0.5) {
      const steps = Math.max(1, Math.round(d * 4))
      for (let k = 0; k < steps; k++) {
        const a = (k / steps) * Math.PI * 2
        const [x, z] = [center.x + Math.sin(a) * d, center.z + Math.cos(a) * d]
        if (!isFree(x, z)) continue
        this._endIntro()
        this.toggleFly(false)
        const yaw = d ? Math.atan2(x - center.x, z - center.z) : this.player.yaw // 背對中心的反方向 = 面向中心
        this.player.setPose(x, z, yaw, 0)
        return true
      }
    }
    return false
  }

  /** V：第一人稱 ↔ 第三人稱（看得到主角：character/explorer.js） */
  toggleView() {
    this.avatar.isOn = !this.avatar.isOn
  }

  /** 用技能（學會了、沒在冷卻、手上沒在做別的事）：點亮 = 舉高右手念咒語，1 秒後點亮這一間所有的火把；時間回溯 = 沿著走過的路倒退 */
  _useSkill(id) {
    const skill = this.skills[id]
    if (!skill?.key || skill.time > 0 || this.itemManager.isBusy || this.rewind.isPlaying) return
    if (id === 'light') {
      if (!this.castHand.play()) return
      this.itemSounds.cast()
    } else {
      if (!this.rewind.play()) return this.showToast('沒有走過的路', 1.5)
      this.itemSounds.rewind()
    }
    skill.time = skill.cooldown
  }

  /** 快捷列左邊的技能欄：[按鍵 名稱]；冷卻中變暗、倒數秒數 */
  _renderSkills() {
    const el = (this.skillsEl ??= document.querySelector('.js-skills'))
    const list = Object.keys(SKILLS).map(id => this.skills?.[id]).filter(Boolean)
    if (el.children.length !== list.length) el.innerHTML = list.map(s => `<div class="index_skill${s.key ? '' : ' is_passive'}">${s.key ? `<kbd>${s.key}</kbd>` : ''}<span>${s.name}</span><i></i><b></b></div>`).join('')
    list.forEach((skill, k) => {
      const row = el.children[k]
      row.classList.toggle('is_cooling', skill.time > 0)
      row.style.setProperty('--cool', skill.time && skill.time / skill.cooldown)
      row.lastElementChild.textContent = skill.time > 0 ? Math.ceil(skill.time) : ''
    })
  }

  /** 技能冷卻倒數（遊戲暫停時不倒數） */
  _updateSkills(delta) {
    const list = Object.values(this.skills ?? {}).filter(s => s.time > 0)
    if (!list.length) return
    list.forEach(s => (s.time = Math.max(0, s.time - delta)))
    this._renderSkills()
  }

  /** 畫面中間偏上的提示，seconds 秒後淡出 */
  showToast(text, seconds = 4) {
    const el = (this.toastEl ??= document.querySelector('.js-toast'))
    el.textContent = text
    el.classList.add('is_on')
    clearTimeout(this.toastTimer)
    this.toastTimer = setTimeout(() => el.classList.remove('is_on'), seconds * 1000)
  }

  /**
   * 某一點的火光亮度（左下角除錯、生怪都用這個）
   * 跟 shader 同一套算法（torchLighting.js 的 lightLevelAt）：別的房間的火要從洞口照進來，洞口邊緣柔和地過渡（不會走一步就整支火忽然算進來）
   */
  _lightInfo(point) {
    return lightLevelAt(this.torchLights.lighting, point) // 跟 shader 同一套算法（畫面上看到的亮度）
  }

  /** from 到 to 的直線有沒有被牆擋住（只看圖塊之間的牆與洞口，不用物理；隔幾塊都可以，每個交界都要從洞口穿過去）：亮度、史萊姆的視線都用這個 */
  _isWallBetween(from, to) {
    return !this.dungeon.isLineOpen(from, to)
  }

  /** 開場動畫：遊戲開始（按下開始）才往下走；鏡頭由這裡決定（滑鼠、鍵盤都不能動） */
  _updateIntro(delta) {
    const { intro, player, camera } = this
    if (intro.isWalk) return this._walkIn(this.isPlaying ? delta : 0)
    if (this.isPlaying) intro.time += delta
    const p = Math.min(1, intro.time / INTRO.rise)
    const ease = x => THREE.MathUtils.smoothstep(THREE.MathUtils.clamp(x, 0, 1), 0, 1)
    const up = ease(p / INTRO.up) // 沿著柵欄慢慢抬頭、站起來
    const turn = ease((p - INTRO.turn) / (1 - INTRO.turn)) // 快平視時轉向房間正中央
    player.yaw = THREE.MathUtils.lerp(intro.from, intro.to, turn)
    player.pitch = THREE.MathUtils.lerp(INTRO.pitch, 0, up)
    player.eye = THREE.MathUtils.lerp(INTRO.eye, player.eyeHeight, up)
    camera.position.set(player.position.x, player.position.y + player.eye, player.position.z)
    camera.rotation.set(player.pitch, player.yaw, 0)
    if (intro.time >= INTRO.rise - INTRO.early - INTRO.drawTime && !intro.isDrawn) {
      this._drawTorch() // 剛好在可以動的那一刻拿好
    }
    if (intro.time >= INTRO.rise - INTRO.early) player.isFrozen = false // 到定點前 0.1 秒就可以走
    if (intro.time < INTRO.rise) return
    this.intro = null
    this.footsteps.step({ mode: 'walk', surface: this.dungeon.surfaceAt(player.position.x, player.position.z) }) // 站定：踩一下腳步
  }

  /** 進到這一層之後自己走動過了：在那之前不會受傷，跟別的玩家也不會互相碰撞（大家都站在同一個出發點） */
  get hasMoved() {
    return this.isMoved
  }

  /** 還在跑下樓梯，沒到平地：別的玩家那邊先不顯示 */
  get isArriving() {
    return !!this.intro?.isWalk && this.stairs.heightAt(this.intro.d) > 0.02
  }

  /** 拿著 type 攻擊的 [攻擊力, 擊退]：武器會加；scale = 傷害幾倍（劍聖的下劈、投擲） */
  _powerOf(type, scale = 1) {
    const weapon = ITEM_TYPES[type]
    return [(PLAYER.attack + (weapon?.attack ?? 0)) * scale, PLAYER.knock + (weapon?.knock ?? 0)]
  }

  _showBackstab(hit) {
    if (hit?.isBack) {
      this.itemSounds.backstab()
      this.showToast('背刺！', 0.8)
    }
    return hit
  }

  /** 被其他玩家打到（scale = 傷害剩幾成）；進場動畫、過關、結算中不算 */
  hurtByPlayer(hit, scale) {
    if (this._isHittable) this._takeHit(hit, scale)
  }

  /** 別人打出來的火花 */
  showSpark({ at, back, rest }) {
    this.sparks.spawn(new THREE.Vector3().fromArray(at), new THREE.Vector3().fromArray(back), ...rest)
  }

  /** 別人打到東西的聲音：從打到的地方發出來 */
  playHit({ at, sound }) {
    const position = new THREE.Vector3().fromArray(at)
    this.itemSounds.hit(...sound, { position, cell: this.dungeon.getCell(position.x, position.z) })
  }

  /** 被史萊姆咬到；怪物不攻擊倒地的人 */
  hurtBySlime(hit) {
    if (this._isHittable && this.vitals.state === 'up' && this._takeHit(hit)) this._playHurt('slime')
  }

  /** 多人：房主送來的倒數（這一層的、安全房的） */
  setClock({ left, total, isOn, camp }) {
    this.timeLeft = left
    this.timeTotal = total
    this.isTimerStarted ||= isOn
    this.camp.left = camp
  }

  /** 死亡：還有隊友活著 = 看他們的視角，沒有 = 結算 */
  _die() {
    if (!this.multiplayer.living.length) return this.showResult(true)
    this._setDown(true)
    document.body.classList.remove('is_down')
    const { yaw, pitch } = this.player
    this.spectate = { index: null, pose: { yaw, pitch: Math.max(-0.2, pitch) }, view: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }, boom: null }
    this.player.isFrozen = true
    this._switchView(0)
    document.body.classList.add('is_spectating')
  }

  /** 觀戰：換看下一個（1）、上一個（-1）還活著的人 */
  _switchView(step) {
    const { living } = this.multiplayer
    if (!living.length) return
    const k = living.findIndex(([index]) => index === this.spectate.index)
    const [index, other] = living[k < 0 ? 0 : (k + step + living.length) % living.length]
    if (index === this.spectate.index) return
    Object.assign(this.spectate, { index, boom: null })
    Object.assign(this.player, { yaw: other.body.yaw, pitch: -0.15 })
    document.querySelector('.js-watch-name').textContent = other.name
  }

  _endSpectate() {
    if (!this.spectate) return
    this.spectate = null
    document.body.classList.remove('is_spectating')
  }

  /** 觀戰的鏡頭：在那個人後面，滑鼠轉動鏡頭；大家都倒下了 = 結算。回傳鏡頭（null = 沒有在觀戰） */
  _updateSpectate(delta) {
    const { spectate, multiplayer, player } = this
    if (!spectate) return null
    const { living } = multiplayer
    if (!living.length) {
      this.showResult(true)
      return null
    }
    if (!living.some(([index]) => index === spectate.index)) this._switchView(0)
    const [, other] = living.find(([index]) => index === spectate.index)
    const { view } = spectate
    const eye = other.body.position.clone()
    eye.y += other.eye + 0.15
    view.quaternion.setFromEuler(new THREE.Euler(player.pitch, player.yaw, 0, 'YXZ'))
    const back = new THREE.Vector3(0, 0.08, 1).normalize().applyQuaternion(view.quaternion)
    const far = Math.max(0.3, this.itemManager.physics.distance(eye, back, SPECTATE + 0.3) - 0.3)
    spectate.boom = spectate.boom === null || far < spectate.boom ? far : THREE.MathUtils.damp(spectate.boom, far, 6, delta)
    view.position.copy(eye).addScaledVector(back, spectate.boom)
    return view
  }

  /** 聽聲音的地方：看柵欄打開、觀戰時 = 那個鏡頭 */
  get ear() {
    return this._earAt ?? this.camera
  }

  /** 被其他玩家丟的東西打到：只有受擊的反應（人物的動作、鏡頭搖一下），不扣生命、沒有紅色、不擊退 */
  bumpByItem({ x, z }) {
    if (this.itemManager.block({ x, z })) return
    if (this._isHittable && this.hasMoved && this.vitals.state === 'up') this.player.hit(0, x, z)
  }

  get _isHittable() {
    return !(this.isLoading || this.isTitle || this.intro || this.escapeTime || this.isResult)
  }

  /** T：在腳下放一個標記；對著標記（或站在上面）= 拿掉。多人時大家都看得到、都能拿掉 */
  _toggleMark() {
    const { player, multiplayer, marks } = this
    if (player.isNoclip) return
    const aimed = this._aimedMark()
    if (aimed) return this._removeMark(aimed)
    const { x, y, z } = player.position
    const drop = player.isAirborne ? this.itemManager.physics.distance(new THREE.Vector3(x, y + 0.1, z), new THREE.Vector3(0, -1, 0), 8) - 0.1 : 0 // 跳起來的時候放：放到下面的地上
    const id = `${multiplayer.isOn ? multiplayer.room.index : 0}-${(this.markCount = (this.markCount ?? 0) + 1)}`
    const oldest = marks.add({ id, x, y: y - Math.max(0, drop), z, color: multiplayer.color ?? MARK_COLOR })
    multiplayer.sendMark(marks.find(id))
    if (oldest) this._removeMark(oldest, true)
    this.itemSounds.mark()
  }

  _removeMark(mark, isQuiet = false) {
    this.marks.remove(mark)
    this.multiplayer.sendUnmark(mark)
    if (!isQuiet) this.itemSounds.mark(true)
  }

  /** 別人放的標記 */
  addMark({ id, x, y, z, color }) {
    this.marks.add({ id, x, y, z, color })
  }

  _aimedMark() {
    return this.marks.aimed(this.camera, this.player.position, (from, to) => !this._isWallBetween(from, to))
  }

  /** 對著標記（沒有對準別的東西）：提示按 T 拿掉 */
  _updateMarkHint(canAct) {
    const isFree = canAct && !this.isBagOpen && !this.itemManager.targetState && !this.itemManager.reading
    const mark = isFree ? this._aimedMark() : null
    if (!mark === !this.isMarkHint) return
    this.isMarkHint = !!mark
    if (mark) this.prompt.setTarget('標記', [{ key: 'T', name: '刪除標記' }])
    else if (!this.itemManager.targetState) this.prompt.setTarget('', [])
  }

  /** 大地圖：滑鼠指著標記時，旁邊寫能做的事（跟隨、刪除） */
  _updateMapTip() {
    const { mapMouse, mapTipEl: el } = this
    const mark = this.isBagOpen && mapMouse ? this.bigMap.markAt(mapMouse.x, mapMouse.y) : null
    this._hoverMark = mark
    el.hidden = !mark
    if (!mark) return
    const text = this.marks.followed === mark ? '取消跟隨' : '跟隨標記'
    if (el.dataset.text !== text) el.innerHTML = `<span><kbd>E</kbd>${text}</span><span><kbd>T</kbd>刪除標記</span>`
    el.dataset.text = text
    // 靠右、靠下就換到另一邊，不會超出地圖
    const { clientWidth, clientHeight } = this.bigMap.canvas
    const isRight = mapMouse.x + 18 + el.offsetWidth > clientWidth - 8
    const isLow = mapMouse.y + 12 + el.offsetHeight > clientHeight - 8
    el.style.left = `${isRight ? mapMouse.x - 18 - el.offsetWidth : mapMouse.x + 18}px`
    el.style.top = `${isLow ? mapMouse.y - 12 - el.offsetHeight : mapMouse.y + 12}px`
  }

  /** 多人：地圖共用，別人看到的、走進去的也算（大家的位置本來就知道，自己算，不用傳） */
  _shareMap(dots, things) {
    dots.forEach(({ id, x, z, yaw }) => {
      const cell = this.dungeon.getCell(x, z)
      if (!cell) return
      this.mapSight.update({ x, z, yaw }, things, id)
      this.minimap.explore(cell)
    })
  }

  /** 給晚一點載入好的人：已經看過的地圖 */
  packMap() {
    return { ...this.mapSight.pack(), explored: [...this.minimap.explored].map(cell => cell.n) }
  }

  unpackMap({ explored, ...sight }) {
    this.mapSight.unpack(sight, id => this.itemManager.items.find(item => item.id === id))
    explored.forEach(n => this.dungeon.tiles[n - 1] && this.minimap.explored.add(this.dungeon.tiles[n - 1].cell))
  }

  /** 自己被 from（slime、metal = 地刺）弄傷的聲音；別人也聽得到 */
  _playHurt(from) {
    const sound = [from, 'person', 0.5]
    this.itemSounds.hit(...sound)
    this.multiplayer.sendHit(this.player.position.clone().setY(this.player.position.y + 0.8), sound)
  }

  /** 被打到，回傳有沒有受傷：劍聖格擋住就沒事（很重的攻擊還是會扣一部分：BLOCK）；扣生命（倒地時 = 一格虛血），真的受傷（不在無敵時間、已經走動過）才會往後退、搖一下；knock = 攻擊的人給的擊退（公尺），(x, z) = 往哪個方向 */
  _takeHit({ attack, knock, x, z, isCombo }, scale = 1) {
    if (!this.hasMoved) return false
    const isBlocked = this.itemManager.block({ x, z })
    if (isBlocked && damageOf(attack, PLAYER.defense) * scale < BLOCK.big) return false
    const { isDown } = this.vitals
    if (!this.vitals.hurt(attack, scale * (isBlocked ? BLOCK.rest : 1), isCombo)) return false
    this.player.hit(isDown ? 0 : knock, x, z)
    return true
  }

  /** 踩到地刺：扣生命（倒地時爬過去 = 一格虛血）；站著不動不會一直受傷，在上面移動才會再受傷（spikes.js） */
  _touchSpikes() {
    if (!this.hasMoved || !this._isHittable || this.player.isNoclip) return
    const { position, velocity, radius } = this.player
    if (!this.spikes.isHurting(position, radius) || !this.vitals.hurt(SPIKES.attack)) return
    this.spikes.hurt(position)
    this.player.hit(0, -velocity.x, -velocity.z) // 只有受傷的反應，不會被彈開
    this._playHurt('metal')
  }

  /** 受傷：四周閃一下紅色（聲音見 _playHurt、itemManager.js 的 _strike） */
  _onHurt() {
    this.hurtEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 450, easing: 'ease-out' })
  }

  /** 有沒有站著的隊友可以來扶 */
  get _hasHelper() {
    return this.multiplayer.isOn && this.multiplayer.others.some(({ isOut, isDown }) => !isOut && !isDown)
  }

  /** 隊友把自己扶起來 */
  helpUp(name) {
    if (!this.vitals.isDown) return
    this.vitals.rise(true)
    this.showToast(`${name} 把你扶起來了`)
  }

  /** 倒地（只能爬行，手上的東西收起來）/ 爬起來 */
  _setDown(isDown) {
    if (isDown && this.isBagOpen) this.toggleBag(false)
    this.player.setDown(isDown)
    this.itemManager.setDown(isDown)
    if (isDown) this.camp.stand(true)
    document.body.classList.toggle('is_down', isDown)
  }

  /** 開場動畫：拿出火把（背包裡第一支燒著的；沒有 = 第 1 格） */
  _drawTorch() {
    this.intro.isDrawn = true
    this.itemManager.select(Math.max(0, this.inventory.slots.findIndex(item => item?.type === 'torch')))
    const { held } = this.itemManager
    if (held) held.pickTime = INTRO.drawTime
  }

  /** 第 1 層的開場：走下樓梯（起點房的光很快亮起來，一路都看得到）→ 進起點房，背後的柵欄關上 → 站定、拿出火把；d = 離門（圖塊的邊）多遠，負的 = 已經進來了 */
  _walkIn(delta) {
    const { intro, player, stairs } = this
    const left = intro.d + WALK.stop
    const speed = Math.min(WALK.speed, Math.sqrt(5 * Math.max(0, left)) + 0.12) // 快到了就慢下來
    const moved = Math.min(left, speed * delta)
    intro.d -= moved
    const { d } = intro
    player.yaw = Math.PI // 往北
    player.pitch = stairs.pitchAt(d)
    player.glide(intro.x, stairs.heightAt(d), intro.edge - d, moved, speed / WALK.speed)
    this.torchLights.setDim(stairs.glowAt(d))
    stairs.darken(this.scene, this._fog, d)
    stairs.shine(this.moonLight, this.torchLights.color, d) // 跑進來時看不到出口：借用月光那一盞，站定還回去（_endIntro）
    if (intro.edge - d > intro.gate) this.quests.closeEntry()
    if (left < WALK.draw && !intro.isDrawn) this._drawTorch()
    if (intro.isDrawn) intro.drawnTime = (intro.drawnTime ?? 0) + delta
    if (left - moved > 0.01 || !intro.isDrawn || intro.drawnTime < INTRO.drawTime) return
    this._endIntro()
    player.isFrozen = false
  }

  /** 開場動畫結束（也用在除錯的瞬間移動：直接跳過） */
  _endIntro() {
    if (this.intro?.isWalk) {
      this.torchLights.setDim(1)
      this._resetFog()
      this._placeMoon()
      this.quests.closeEntry(true)
      this.player.keys.clear()
      document.body.classList.remove('is_walking')
    }
    this.intro = null
  }

  /** 樓梯在遊戲裡的位置：起點房背後那道門（圖塊的邊），往外面上去 */
  _stairsMatrix() {
    const { layout, features } = this.dungeon
    const gate = features.find(f => f.kind === 'entryGate')
    return new THREE.Matrix4().makeRotationY(Math.PI).setPosition(gate.position.x, 0, layout.start.z - layout.tileSize / 2)
  }

  /** 安全房北牆的門後面：往下一層的樓梯（佈景，跟起點房背後的是同一種）；沒有安全房 = 不放 */
  async _placeCampStairs() {
    this.campStairs?.removeFromParent()
    this.campStairs = null
    const door = this.dungeon.features.find(f => f.kind === 'campDoor')
    if (!door) return
    const { stairs } = this
    await stairs.build()
    const { tileSize } = this.dungeon.layout
    const cell = this.dungeon.getCell(door.position.x, door.position.z)
    this.campStairs = stairs.copyDown()
    this.campStairs.rotation.y = Math.PI
    this.campStairs.position.set(door.position.x, -stairs.heightAt(stairs.length), cell.z + tileSize / 2 + stairs.length)
    this.scene.add(this.campStairs)
  }

  /** 樓梯搬到起點房背後那道門的外面；這張地圖不是從樓梯進來的 = 拿掉 */
  async _placeStairs() {
    const gate = this.dungeon.features.find(f => f.kind === 'entryGate')
    const { stairs } = this
    await this._placeCampStairs()
    if (!gate) return stairs.group.removeFromParent()
    await stairs.build()
    this._stairsMatrix().decompose(stairs.group.position, stairs.group.quaternion, stairs.group.scale)
    stairs.close(true)
    this.scene.add(stairs.group)
  }

  /** 逃生成功、看完四周之後（isDead = 死亡）：結算視窗（花了多久、剩多少時間、喝了幾瓶藥水、種子…），下面選接下來做什麼 */
  showResult(isDead = false) {
    if (this.isBagOpen) this.toggleBag(false, false)
    if (isDead) this._setDown(true) // 倒在地上，直到換地圖
    this._endSpectate()
    document.body.classList.remove('is_down')
    this.isResult = true
    this.isPlaying = false
    if (this.player.isLocked) document.exitPointerLock()
    const time = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`
    const { cells } = this.dungeon.layout
    const rooms = cells.filter(c => !c.isVoid).length
    const chests = this.quests.chests
    const rows = [
      ['種子', this.currentSeed],
      ['花費時間', time(Math.max(0, this.timeTotal - this.timeLeft))],
      ['剩餘時間', time(this.timeLeft)],
      ['得到的見聞', `${this.quests.known.size} 則`],
      ['喝掉的藥水', `${this.stats.drinks} 瓶`],
      ['打開的寶箱', `${chests.filter(c => c.isOpen).length} / ${chests.length}`],
      ['探索的地塊', `${this.minimap.explored.size} / ${rooms}`],
      ['走過的距離', `${Math.round(this.stats.distance)} m`],
    ]
    document.querySelector('.js-result-list').innerHTML = rows.map(([name, value]) => `<dt>${name}</dt><dd>${value}</dd>`).join('')
    this.isRunLeft = isDead || this.run?.seed === this.currentSeed // 這一局還沒結束（過關的 _finishFloor 已經記到下一層）
    const isNext = this.isRunLeft && !isDead
    document.querySelector('#resultTitle').textContent = isDead ? '你死了' : isNext ? `通過第 ${this.floor} 層！` : '逃出地下城！'
    document.querySelector('.js-result-again').textContent = isDead ? '從上次進度重來' : isNext ? `前往第 ${this.run.floor} 層` : '重新再來'
    this.isRoomResult = this.multiplayer.isOn || !!this.run?.isRoom
    document.querySelector('.js-result-new').textContent = this.isRunLeft || this.isRoomResult ? '回到標題' : '更換種子碼'
    this._updateRoomResult()
    document.querySelector('.js-result-save').hidden = !isNext
    this.startScreenEl.classList.add('is_result')
    document.body.classList.remove('is_escaped') // 「逃生成功」的字不要疊在結算視窗後面
    this._updateMode()
  }

  /** 多人：接下來去第幾層：有人走出去 = 下一層（倒下的也跟著）、全部倒下 = 重來這一層；isReady = 每個人都走出去或倒下了 */
  get _roomNext() {
    const { others } = this.multiplayer
    const done = others.filter(({ isOut, isDown }) => isOut || isDown)
    const isOut = this.vitals.state !== 'dead' || done.some(other => other.isOut)
    return { isReady: done.length === others.length, done: done.length + 1, total: others.length + 1, floor: this.floor + (isOut ? 1 : 0) }
  }

  /** 多人的結算：等大家都好了，房主按了一起出發；只剩自己、沒有下一層 = 只能回標題 */
  _updateRoomResult() {
    const el = document.querySelector('.js-result-again')
    const { isReady, done, total, floor } = this._roomNext
    el.hidden = this.isRoomResult && (!this.multiplayer.isOn || total < 2 || !FLOORS[floor])
    el.disabled = this.isRoomResult && (!isReady || this.multiplayer.isGuest)
    if (!this.isRoomResult) return
    const text = !isReady ? `等隊友（${done}／${total}）` : this.multiplayer.isGuest ? '等房主出發…' : `一起${floor > this.floor ? '前往' : '重來'}第 ${floor} 層`
    if (el.textContent !== text) el.textContent = text
  }

  _closeResult() {
    this.isResult = false
    this.startScreenEl.classList.remove('is_result')
  }

  /** 問要不要離開教學：教學全部做完（isAtExit = false）、走到教學的逃生口（true：標題依有沒有做完而定） */
  showTutorialEnd(isAtExit = false) {
    this.isTutorialEnd = true
    this.isAtTutorialExit = isAtExit
    document.querySelector('.js-finish-title').textContent = this.tutorial.isDone ? '完成教學！' : '找到逃生口！'
    this.startScreenEl.classList.add('is_finish')
    this.openMenu()
  }

  _closeTutorialEnd() {
    this.isTutorialEnd = false
    this.startScreenEl.classList.remove('is_finish')
  }

  /** 繼續探索教學的地圖；從逃生口來的：回到鐵柵欄前面（房間裡、面向房間），下次走上去再問 */
  _stayInTutorial() {
    if (this.isAtTutorialExit) {
      const { matrix } = this.quests.gate.feature
      const at = new THREE.Vector3(0, 0, -TUTORIAL_BACK).applyMatrix4(matrix)
      const way = new THREE.Vector3(0, 0, -1).transformDirection(matrix)
      this.player.setPose(at.x, at.z, Math.atan2(-way.x, -way.z), 0)
      this.quests.isEscaped = false
    }
    this._closeTutorialEnd()
    this.play()
    this.player.lock()
  }

  openMenu() {
    this.isPaused = !this.multiplayer.isOn && (this.isPlaying || this.isPaused) // 多人：別人還在玩，不能暫停
    this.isPlaying = false
    this.isMouseFree = false
    if (this.isBagOpen) this.toggleBag(false)
    this.menuTime = performance.now()
    if (this.player.isLocked) document.exitPointerLock()
    this._updateMode()
    this._updateSound()
  }

  /** 設定頁放開音量滑桿：踩一步試聽大小聲；選單裡聲音是停住的，先播一下再停 */
  previewVolume() {
    return this._preview(() => this.footsteps.step({ mode: 'walk' }), 0.8)
  }

  /** 設定面板：試聽一個聲音（name = SOUND_LEVELS 的名字）；環境音沒有試聽 */
  previewSound(name) {
    const { play } = SOUND_LEVELS[name]
    return play && this._preview(() => play(this.itemSounds), 4)
  }

  async _preview(play, seconds) {
    await this.torchSounds.resume()
    play()
    clearTimeout(this.previewTimer)
    this.previewTimer = setTimeout(() => this._updateSound(), seconds * 1000)
  }

  /** Esc：開關選單（滑鼠鎖定時按 Esc 由瀏覽器解除鎖定 → onLockChange 打開選單，同一次按鍵不要又關掉） */
  toggleMenu() {
    if (this.isResult && this.saveWindow.isOpen) return this.saveWindow.toggle(false)
    if (this.isLoading || this.isResult || this.isTutorialEnd || performance.now() - this.menuTime < 150) return // 結算、離開教學的視窗：要選一個按鈕
    if (this.isPlaying) this.openMenu()
    else if (this.isAsking) this._closeAsk()
    else if (this.saveWindow.isOpen) this.saveWindow.toggle(false)
    else if (this.roomWindow.isOpen) this.roomWindow.back()
    else if (this.menuSettings.isOpen) this.menuSettings.toggle(false) // 設定頁 → 回到選單
    else if (this.isTitle) this._showSolo(false)
    else this.play()
  }

  /** 畫質（quality.js）：石塊、藤蔓的細緻程度要重建地下城，但位置都一樣，玩家與物件留在原地 */
  async setQuality(quality) {
    if (this.isLoading || !QUALITY[quality] || quality === this.settings.quality) return
    this.settings.quality = quality
    SettingsPanel.save(this.settings, this.defaults)
    this._applyQuality()
    this.applySettings() // 低畫質沒有影子、環境遮蔽
    if (this.isTitle) {
      // 還沒有地下城：標題的房間、先做好的起點房換成新的畫質
      this._showTitleScene()
      this._preload()
      return
    }
    this.isLoading = true
    try {
      await this.loading.show('調整畫質')
      await this.dungeon.build(this.dungeon.layout, ratio => this.loading.set(ratio * 0.8))
      this.torchLights.setTorches(this.dungeon.torches, this.dungeon.layout)
      this.itemManager.refreshStatics()
      this.quests.refresh()
      this.camp.setup()
      await this._placeStairs()
      await this._warmUp()
      this.loading.set(1)
      this._finishLoading()
    } catch (err) {
      console.error(err)
      this.loading.fail('調整畫質失敗，請重新整理頁面')
    }
  }

  /** 套用 settings（設定面板改了值就呼叫） */
  applySettings() {
    const s = this.settings
    // 選單的亮度：三個一起乘，但分配不同（全部都直接乘 2 倍會變成 8 倍亮）：
    // 整體亮度、牆面一起調（各乘開根號，兩個加起來 = 亮度），環境光只乘四次方根 → 暗的地方還是要靠火把照亮，不會被環境光補亮
    const b = s.brightness
    const surface = this._surfaceBrightness
    this.renderer.toneMappingExposure = s.exposure * b ** 0.5
    Object.entries(this.materials).forEach(([k, m]) => this.baseColors[k] && m.color.copy(this.baseColors[k]).multiplyScalar(surface))
    this._applyMoss()
    this.camera.fov = s.fov
    this.camera.updateProjectionMatrix()
    this.minimapCanvas.parentElement.classList.toggle('is_hide', !s.showMinimap)
    this.mapSight.radius = s.mapSight
    this.mapSight.at.clear() // 重新看一次
    if (this.avatar) this.avatar.isFirstBody = s.showBody
    this.ambientLight.intensity = s.ambientIntensity * b ** 0.25
    this._placeMoon()
    this.ambientLight.color.set(s.ambientSky)
    this.ambientLight.groundColor.set(s.ambientGround)
    this._resetFog()
    this.torchLights.configure({ intensity: s.torchIntensity, distance: s.torchDistance, decay: s.torchDecay, color: s.torchColor, flameScale: s.flameScale })
    this.torchSounds.setMaster(s.volume)
    const loops = { torch: this.torchSounds, campfire: this.campfireSounds, rain: this.hallSounds, outside: this.exitSounds, torchHeld: { setLevel: level => (this.heldTorchLevel = level) } }
    Object.keys(SOUND_LEVELS).forEach(name => (loops[name] ?? this.itemSounds).setLevel(s[levelKey(name)], name))
    getCaveReverb().setAmount(s.reverb)
    getCaveReverb().master.setBoost(s.soundBoost)
    this.soundMeter.el.hidden = !s.showSoundMeter
    Object.assign(this.player, { walkSpeed: s.walkSpeed, runSpeed: s.runSpeed, eyeHeight: s.eyeHeight, stepHeight: s.stepHeight, crouchEyeHeight: s.crouchEyeHeight, jumpHeight: s.jumpHeight, crouchSpeedScale: s.crouchSpeedScale, walkStepRate: s.walkStepRate, runStepRate: s.runStepRate, crouchStepRate: s.crouchStepRate, sensitivity: 0.0022 * s.mouseSpeed })
    this.player.bob.amount = s.bobAmount
    this.player.bob.sway = s.swayAmount
    Object.assign(GATE_RISE, { length: s.gateRiseTime, height: s.gateHeight, delay: s.gateDelay })
    this.footsteps.setVolume(s.stepVolume * s.volume)
    Object.assign(this.footsteps.tune.thump, { run: s.stepThumpRun, crouch: s.stepThumpCrouch })
    Object.assign(this.footsteps.tune.stone, { thump: s.stepStoneThump, body: s.stepStoneBody, pitch: s.stepStonePitch, tail: s.stepStoneTail })
    Object.assign(this.footsteps.tune.soil, { thump: s.stepSoilThump, tail: s.stepSoilTail, rustle: s.stepSoilRustle, rustlePitch: s.stepSoilRustlePitch })
    this.itemSounds.setVolume(s.volume)
    Object.assign(this.footsteps.levels, { walk: s.walkStepVolume, run: s.runStepVolume, crouch: s.crouchStepVolume })
    this.layout.loopChance = s.loopChance
    this.layout.hallStyle = s.hallStyle === 'pool' ? 'pool' : 'tree' // 以前存過的 'waterfall'（瀑布）已經拿掉
    WATER_UNIFORMS.rain.value = s.weather === 'rain' ? 1 : 0
    this.rain.isRaining = s.weather === 'rain'
    if (this.dungeon?.features) this._setWeatherSounds()
    s.tileSize = [8, 9, 10, 11, 12].includes(s.tileSize) ? s.tileSize : 10 // 以前存過的 16 ~ 32 m 換成 10 m
    this.layout.tileSize = s.tileSize
  }

  /** 牆面多亮：設定面板 × 選單的亮度 */
  get _surfaceBrightness() {
    return this.settings.surfaceBrightness * this.settings.brightness ** 0.5
  }

  /** 換成某一層牆面的樣子（FLOORS 的 look） */
  _setLook(look = {}) {
    this.look = look
    this._applyMoss()
  }

  _applyMoss() {
    const { mossAmount, mossColor, grimeAmount } = this.settings
    const { look } = this
    setMoss(this.materials, { amount: mossAmount, color: look.mossColor ?? mossColor, brightness: this._surfaceBrightness, grime: grimeAmount, streak: look.streak })
  }

  /** 雨聲：下雨天才從中央大廳傳出來 */
  _setWeatherSounds() {
    const isRain = this.settings.weather === 'rain'
    this.hallSounds.setSources(isRain ? this.dungeon.features.filter(f => f.kind === 'hallSound').map(f => ({ position: f.position, cell: f.cell })) : [])
  }

  /** 用 seed 重新產生地下城（顯示進度條），玩家回到 1 號圖塊中央、面向一個開口；生成途中再呼叫不理；isTutorial = 教學用的小地圖 */
  /** 除錯用的自由視角（P）：飛來飛去、穿過任何東西，全部圖塊都畫、沒有霧；再按一次回到原本站的地方 */
  toggleFly(isOn = !this.player.isNoclip) {
    if (isOn === this.player.isNoclip) return
    if (isOn) this.itemManager.stopHold()
    if (isOn) this.avatar.freeze({ position: this.player.position, yaw: this.player.yaw, pitch: 0 }) // 人物留在原地：飛出去就看得到自己
    else this.avatar.freeze(null)
    this.player.setNoclip(isOn)
    this.scene.fog.density = isOn ? 0 : this.settings.fogDensity
    document.body.classList.toggle('is_flying', isOn)
    this.currentCell = undefined // 小地圖下面的文字重寫
  }

  async regenerate(seed, isTutorial = false) {
    this.toggleFly(false)
    if (this.isLoading) return
    this.isLoading = true
    if (!this.isEntering) {
      // 走進來的：換場景時才收掉標題（_generate）
      this._closeTitle()
      this._hideTitle()
    }
    try {
      if (!this.isEntering) {
        await this._showLoading()
        await this._loadGame()
      }
      await this._generate(seed, isTutorial)
      if (this.isEntering) this._hideTitle()
      if (isTutorial) this.tutorial.start()
      else this.tutorial.stop()
      this._finishLoading()
    } catch (err) {
      console.error(err)
      this.loading.fail('生成失敗，請重新整理頁面')
    }
  }

  // internal

  /** 選單打開（暫停）、頁面看不到時，所有聲音停在原地；回到遊戲從停住的地方繼續 */
  _updateSound() {
    if (this.isPaused || document.hidden) this.torchSounds.suspend()
    else this.torchSounds.resume()
  }

  _closeAsk() {
    this.isAsking = false
    this.startScreenEl.classList.remove('is_asking')
  }

  /** 準心：按著左鍵（攻擊）、中鍵（丟出、投擲）時變白色，放開後再留 0.4 秒 */
  _showAim(isOn) {
    clearTimeout(this.aimTimer)
    if (isOn) this.aimEl.classList.add('is_aiming')
    else this.aimTimer = setTimeout(() => this.aimEl.classList.remove('is_aiming'), 400)
  }

  /** 依目前狀態（選單、遊戲中、Alt 放開滑鼠）更新畫面與玩家控制 */
  _updateMode() {
    this.startScreenEl.classList.toggle('is_hide', this.isPlaying)
    this.startScreenEl.inert = this.isPlaying || this.isOpening || this.isEntering // 看不到的按鈕、滑桿不要留住鍵盤焦點
    if (this.isPlaying) {
      this.menuSettings.toggle(false)
      this._closeAsk()
    }
    const isFree = this.isMouseFree || this.isBagOpen
    document.body.classList.toggle('is_bag', this.isPlaying && this.isBagOpen) // 大地圖與背包：其他介面讓開
    document.body.classList.toggle('is_playing', this.isPlaying && !isFree) // 右側的設定面板這時收起來（右上角是小地圖），按 Alt、Esc 才出現
    document.body.classList.toggle('is_menu', !this.isPlaying && !this.isAsking && !this.isResult && !this.isTutorialEnd) // 左下角的操作說明只在選單顯示
    this.player.setEnabled(this.isPlaying, !isFree)
  }

  /** 套用畫質：解析度立刻生效，細緻程度在下次 dungeon.build 生效 */
  _applyQuality() {
    const { scale, lightStep, tile } = QUALITY[this.settings.quality]
    this._setScale(scale)
    this.torchLights.setVolume(lightStep)
    Object.assign(this.dungeon.tileBuilder, tile)
    this.stairs.dispose() // 跟著新的畫質重做
    this.stairs = new EntryStairs({ tileBuilder: this.dungeon.tileBuilder })
    this.dungeon.tileBuilder.props.isSimple = tile.isSimple
    this.qualityHintEl.hidden = this.settings.quality !== this.loweredQuality // 玩家換成別的畫質就不提示
    if (this.loweredQuality) this.qualityHintEl.textContent = `已依照你的裝置，將畫質調整為「${QUALITY_NAMES[this.loweredQuality]}」`
    this.qualityEl.querySelectorAll('input').forEach(input => (input.checked = input.value === this.settings.quality))
  }

  /** 解析度的倍率 */
  _setScale(scale) {
    this.scale = scale
    this.pace = { time: 0, frames: 0 }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, QUALITY[this.settings.quality].pixelRatio) * scale)
  }

  /** 低、中畫質：跑不到 25 fps 就把解析度調低一點，跑得動再慢慢調回來（quality.js 的 ADAPT）；elapsed = 上一個畫面花了幾秒 */
  _adaptScale(elapsed) {
    const { minScale, scale } = QUALITY[this.settings.quality]
    if (minScale === scale || !this.isPlaying || elapsed > 0.25) return // 切換分頁、卡一下的不算
    const { pace } = this
    pace.time += elapsed
    pace.frames++
    if (pace.time < ADAPT.wait) return
    const mean = pace.time / pace.frames
    if (mean > ADAPT.slow) {
      if (this.scale > minScale) this._setScale(Math.max(minScale, this.scale - ADAPT.step))
      else this.pace = { time: 0, frames: 0 }
    } else if (pace.time >= ADAPT.waitUp) {
      if (mean < ADAPT.fast && this.scale < scale) this._setScale(Math.min(scale, this.scale + ADAPT.step))
      else this.pace = { time: 0, frames: 0 }
    }
  }

  /** 剛開啟頁面：只準備標題的房間（貼圖、shader、擺設都只做用到的）；先用簡單的材質顯示，都好了才換成遊戲的 */
  async _openTitle() {
    let setSent
    this.titleSent = new Promise(resolve => (setSent = resolve))
    const shown = this._showTitleScene()
    const { titleScene: scene } = this
    await scene.compileDraft().catch(console.error) // 先編譯簡單的材質（很快），再送出遊戲的
    setSent()
    await shown
    if (this.titleScene === scene) await this._prepareMaterials(scene.used, ratio => this.loading.set(ratio, '雕刻石材'))
    this.isTitleFull = true // 標題的房間可以用遊戲的材質了（貼圖還是空的就拿去畫，之後會填不進去：要等畫好）
  }

  /** 這些材質（材質 → 用它的一個物件）的貼圖、shader：做過的很快；一次送一個給顯示卡編譯，畫面才不會停住 */
  async _prepareMaterials(used, onProgress = () => {}) {
    const part = { draw: 0, shader: 0 }
    const report = () => onProgress(part.draw * 0.3 + part.shader * 0.7)
    const compile = async () => {
      let last = performance.now()
      for (const [material, mesh] of used) {
        // 只看這個物件（不管裡面的），材質也可能正在用草稿
        const sample = Object.assign(Object.create(mesh), { material })
        const only = { traverse: run => run(sample), traverseVisible: () => {} }
        this.renderer.compile(only, this.camera, this.scene)
        if (performance.now() - last < 6) continue
        await nextFrame()
        last = performance.now()
      }
      // 顯示卡編譯到哪裡問不到，而且常常最後才一起好（第一次約 5 ~ 10 秒，之後瀏覽器有快取）：進度照時間慢慢往前，不要停著不動
      const { programs } = this.renderer.info
      const start = performance.now()
      for (let k = 1; k % 5 || programs.some(program => !program.isReady()); k++) {
        // 每 0.5 秒才問一次：顯示卡忙的時候，問一次畫面就停一下
        part.shader = 1 - Math.exp((start - performance.now()) / 5000)
        report()
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      part.shader = 1
      report()
    }
    const draw = this.drawTextures(ratio => {
      part.draw = ratio
      report()
    }, [...used.keys()])
    await Promise.all([compile(), draw])
  }

  /**
   * 輕的載入：標題出現之後就在後面偷偷做（標題的動畫照常）：物理、導航、聲音、貼圖、擺設的樣板；起點房由 _preload 做
   */
  _loadLight() {
    return (this.lightLoad ??= this._startLight().catch(err => {
      this.lightLoad = null // 按開始時再試一次
      throw err
    }))
  }

  async _startLight() {
    // 聲音：不用等，下載好了就能用
    ;[this.itemSounds, this.torchSounds, this.campfireSounds, this.hallSounds, this.exitSounds].forEach(sounds => sounds.load())
    this.recast = prepareRecast()
    const physics = this.itemManager.physics ? null : Physics.load().then(() => this.itemManager.startPhysics())
    this.propsLoad = this._buildProps().catch(console.error)
    await Promise.all([physics, this.drawTextures()])
  }

  /** 每種擺設的樣板：先讓起點房做好，再一點一點做；走到新的房間才不會頓一下 */
  async _buildProps() {
    while (this.isTitle && !this.isEntering && !this.early?.isDone) await nextFrame()
    let last = performance.now()
    for (const ratio of this.dungeon.tileBuilder.props.steps()) {
      this.propsRatio = ratio
      if (performance.now() - last < (this.isTitle && !this.isWaiting ? WORK.props : WORK.wait)) continue
      this.loading.step('props', ratio)
      await nextFrame()
      last = performance.now()
    }
    this.loading.step('props', 1)
  }

  /** 重的載入：第一次按「開始遊戲」、「教學」才做，只做一次；全部的 shader（顯示卡編譯時畫面會一頓一頓的）、圖示，加上還沒做完的輕的。全部好了才起跑 */
  _loadGame() {
    return (this.gameLoad ??= this._startGame())
  }

  async _startGame() {
    const samples = new THREE.Group()
    samples.add(...this.dungeon.tileBuilder.createSamples(), ...this.itemManager.createSamples(), ...this.slimes.createSamples(), ...this.quests.createSamples(), ...this.marks.createSamples(), new THREE.Sprite(this.castHand.glow.material), ...this.torchLights.createSamples())
    const used = new Map()
    ;[this.scene, samples].forEach(root => root.traverse(obj => obj.material && !used.has(obj.material) && used.set(obj.material, obj)))
    await Promise.all([this._prepareMaterials(used, ratio => this.loading.step('stone', ratio * 0.95)), this._loadLight().then(() => this.propsLoad)])
    // 下面會讓畫面停一下（圖示、第一次畫）
    Object.assign(this.icons, createItemIcons())
    Object.entries(this.icons).forEach(([type, src]) => (this.iconImages[type] = Object.assign(new Image(), { src })))
    this.bagWindow.render()
    // 畫一次（馬上畫回原本的，看不到）：shader 第一次真的用到還要再花一點時間
    const hidden = []
    this.scene.add(samples)
    this.scene.traverse(obj => {
      if (!obj.visible) hidden.push(obj)
      obj.visible = true
    })
    this._renderAll()
    this.dungeon.tiles.forEach(({ group }) => this.sent.add(group))
    hidden.forEach(obj => (obj.visible = false))
    this.scene.remove(samples)
    if (this.isEntering) this.titleScene.render(0)
    else this.renderer.render(this.scene, this.camera)
    this.isGameLoaded = true
    this.loading.step('stone', 1)
  }

  /** 正在從標題走進來，還沒站定 */
  get _isWalkingIn() {
    return this.isEntering || !!this.intro?.isWalk
  }

  /**
   * 看標題畫面的時候：先做這個種子的房間（起點房、從起點看得到的，再由近到遠做其他的），傳到顯示卡（每個畫面做幾毫秒），按開始就不用等那麼久
   * 換了種子碼、畫質、回到標題就重來；按下開始之後繼續做到全部做完（_waitRooms）
   */
  async _preload() {
    if (!this.isTitle || this.isLoading) return
    const { dungeon } = this
    const early = (this.early = { seed: this.titleSeed, layout: null })
    const isOn = () => this.early === early && !this.isLoading
    await nextFrame()
    if (!isOn()) return
    early.layout = this._layoutOf(early.seed)
    dungeon.begin(early.layout)
    const build = async rooms => {
      for (const room of rooms) {
        while (isOn() && dungeon.waiting.has(room)) {
          dungeon.work(!this.isEntering ? WORK.title : this.isWaiting ? WORK.wait : WORK.enter, () => room)
          await nextFrame()
        }
        if (isOn() && this.isGameLoaded) this._sendTiles()
      }
    }
    const { start } = early.layout
    await build([start.room])
    if (!isOn()) return
    await build(this._seenRooms(this._entrySpot() ?? start))
    if (!isOn()) return
    early.isDone = true
    // 還有時間（停在標題）：遠處的房間也先做，近的優先
    const { x, z } = this._entrySpot() ?? start
    const far = room => Math.min(...room.cells.map(cell => Math.hypot(cell.x - x, cell.z - z)))
    await build([...dungeon.waiting.keys()].sort((a, b) => far(a) - far(b)))
  }

  /** 還沒傳到顯示卡的圖塊：排隊，標題每個畫面傳一點（titleScene.js） */
  _sendTiles() {
    const groups = this.dungeon.tiles.map(tile => tile.group).filter(group => group.children.length && !this.sent.has(group))
    groups.forEach(group => this.sent.add(group))
    this.titleScene?.uploads.push(...groups)
  }

  /** 這一層的地圖 */
  _layoutOf(seed) {
    return generateLayout({ ...this.layout, ...FLOORS[this.floor]?.layout, hasCamp: !!FLOORS[this.floor + 1], seed })
  }

  /** 開場動畫結束時站的地方（起點房產生好了才知道；教學 = 沒有） */
  _entrySpot() {
    const { features, layout } = this.dungeon
    const gate = features.find(f => f.kind === 'entryGate')
    if (gate) return { x: gate.position.x, z: layout.start.z - layout.tileSize / 2 + WALK.stop }
    return features.find(f => f.kind === 'fallenGate')?.position
  }

  /** 沒跟到的人：放到離起點最近的火堆（篝火、火盆）旁邊，面向火；找不到 = 起點 */
  _lieByFire({ x, z }) {
    const { player } = this
    const far = ({ position: p }) => Math.hypot(p.x - x, p.z - z)
    const fires = this.dungeon.torches.filter(t => (t.name === '篝火' || t.name === '火盆') && t.isLit !== false && !t.isCamp).sort((a, b) => far(a) - far(b))
    for (const { position: p } of fires) {
      for (let k = 0; k < 24; k++) {
        const a = (k * Math.PI) / 4
        const d = 1.5 + Math.floor(k / 8) * 0.3
        const at = { x: p.x + Math.sin(a) * d, y: 0, z: p.z + Math.cos(a) * d }
        if (!player.isBlockedAt(at)) return player.setPose(at.x, at.z, a)
      }
    }
  }

  /** 站在 (x, z) 看得到的房間（看得到夜空的話，遠處也不用霧剔除：跟 _tick 一樣） */
  _seenRooms({ x, z }) {
    let seen = [...this.dungeon.visibleCells(x, z, this.settings.fogDensity)]
    if (seen.some(cell => cell.isCenter || cell.isExit)) seen = [...this.dungeon.visibleCells(x, z, 0)]
    return [...new Set(seen.map(cell => cell.room))]
  }

  /** 設定面板：第一次產生地下城時才做 */
  _openPanel() {
    if (this.settingsPanel) return
    this.settingsPanel = new SettingsPanel({ game: this })
    this.settingsPanel.setSeed(this.currentSeed)
  }

  /** 產生整座地下城；seed 跟先做好的（_preload）一樣就接著做。全部做好、從標題進來的跑到樓梯上了才回來 */
  async _generate(seed, isTutorial = false) {
    const { loading } = this
    this.currentSeed = seed
    this._setLook(isTutorial ? {} : FLOORS[this.floor]?.look)
    const run = !isTutorial && this.run?.seed === seed ? this.run : null
    const { items, bag } = isTutorial ? this.tutorialMap : { items: this.items, bag: this._bagOf(run) }
    const early = !isTutorial && this.early?.seed === seed && this.early.layout && this.dungeon.layout === this.early.layout ? this.early : null // 看標題的時候已經做了一些（_preload）
    this.early = null
    const layout = early?.layout ?? (isTutorial ? generateTutorialLayout({ ...this.layout, seed }) : this._layoutOf(seed))
    const { start } = layout
    this.navigation.clear()
    if (!early) this.dungeon.begin(layout)
    await this.dungeon.buildRooms(layout.rooms, () => this._reportRooms())
    this._reportRooms()
    const dir = DIRS.find(d => start.mask & d.bit)
    const { door } = start.openings[dir.key]
    const half = layout.tileSize / 2
    this.player.setPose(start.x, start.z, Math.atan2(-dir.x * half - dir.z * door, dir.x * door - dir.z * half))
    // 開場：站在倒下的鐵柵欄上，面向門口（教學的地圖沒有）；柵欄附近不放物件
    const grate = isTutorial ? null : this.dungeon.features.find(f => f.kind === 'fallenGate')
    const entry = this.dungeon.features.find(f => f.kind === 'entryGate')
    // 上一層沒到安全房：直接倒在離起點最近的火堆旁邊
    const isLeft = this.isLeftBehind && !!run
    this.isLeftBehind = false
    this.itemManager.keepOut = entry ? [{ ...this._entrySpot(), r: 2 }] : grate ? [{ x: grate.position.x, z: grate.position.z, r: 4 }] : []
    if (isTutorial) this.spikes.clear()
    else this.spikes.setup(seed)
    this.itemManager.keepOut.push(...this.spikes.list.map(({ x, z }) => ({ x, z, r: SPIKES.size * 0.85 })))
    this.intro = null
    if (isLeft) this._lieByFire(start)
    else if (grate) {
      const [gx, gz] = [grate.position.x, grate.position.z]
      const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))
      // 一開始：沿著柵欄看向尖刺那一頭（柵欄倒下時尖刺朝房間中央、斜向外側；tileBuilder.js 的 _buildStartRubble）
      const along = grate.yaw + Math.PI
      // 最後：看向房間正中央（柵欄在石堆左邊或右邊，轉的方向自然左右相反）
      const room = start.room?.cells ?? [start] // 出發的房間（好幾塊）：看向整間的中央
      const [cx, cz] = [room.reduce((a, c) => a + c.x, 0) / room.length, room.reduce((a, c) => a + c.z, 0) / room.length]
      const toCenter = along + wrap(Math.atan2(-(cx - gx), -(cz - gz)) - along)
      this.player.setPose(gx, gz, along, INTRO.pitch)
      this.player.isFrozen = true
      this.intro = { time: 0, from: along, to: toCenter, isDrawn: false }
    }
    if (entry && !isLeft) {
      // 從樓梯上面開始往下走
      this.intro = { isWalk: true, d: this.stairs.cut, x: entry.position.x, gate: entry.position.z, edge: start.z - half, isDrawn: false }
    }
    // 每一步之間讓畫面更新一次
    const title = this.isEntering ? this.titleScene : null
    const { cells } = layout
    const { physics } = this.itemManager
    physics.clearStatics()
    const seen = this._seenRooms((!isLeft && this._entrySpot()) || this.player.position)
    const near = cells.filter(cell => seen.includes(cell.room)) // 遠處的走近了才建
    while (physics.prebuild(near, WORK.wait)) {
      loading.step('physics', 1 - physics.wanted.size / near.length)
      await nextFrame()
    }
    loading.step('physics', 1)
    ;[this.torchSounds, this.campfireSounds, this.hallSounds, this.exitSounds].forEach(sounds => sounds.setSources([]))
    this.rain.setArea([])
    this.mapSight.reset(this.dungeon)
    this.minimap.setLayout(layout, this.dungeon.tiles)
    this.bigMap.setLayout(layout, this.dungeon.tiles)
    if (this.isBagOpen) this.toggleBag(false)
    await nextFrame()
    this._endEscape()
    this.stats = { drinks: 0, distance: 0 } // 結算用：喝了幾瓶藥水、走了多遠
    this.lastFeet = null
    this.timeLeft = this.settings.timeLimit * 60 // 每座新的地下城重新倒數（教學的地圖不計時）
    this.timeTotal = this.timeLeft
    this.isMoved = false // 自己走動過了
    this.isTimerStarted = false // 開始走路才開始倒數（多人 = 有一個人走動）
    this._endSpectate()
    this.timerEl.classList.toggle('is_hide', isTutorial)
    this.isTutorialMap = isTutorial
    this.slimes?.reset()
    this._forgetSkills()
    this._updateTimer(0)
    this.vitals.reset(run?.health, isTutorial)
    this.camp.reset()
    this._setDown(false)
    this.itemManager.spawn(items, bag, true)
    loading.step('items', 0.4)
    await nextFrame()
    if (isTutorial) {
      // 教學：一開始拿著 1 號的火把（熄滅的）
      this.itemManager.selected = 0
      this.itemManager.syncHand()
      this.bagWindow?.render()
    }
    if (this.intro) {
      // 開場：快捷列一格都不選（空手），拿出火把時才選 1 號
      this.itemManager.selected = -1
      this.itemManager.syncHand()
      this.bagWindow?.render()
    }
    await nextFrame()
    this._placeMoon()
    this.quests.setup()
    this._addFeatures()
    this.camp.setup()
    this.isGateWatched = false
    this.quests.begin({ floor: this.floor, isMultiplayer: this.multiplayer.isOn, isTutorial, known: run?.known })
    this.knowledgePanel.reset()
    this.marks.clear()
    loading.step('items', 0.6)
    await nextFrame()
    if (!isTutorial) {
      // 網址指定的種子只用一次，之後看存檔
      const url = new URL(location.href)
      if (url.searchParams.has('seed')) {
        url.searchParams.delete('seed')
        history.replaceState(null, '', url)
      }
      this.settingsPanel?.setSeed(seed)
    }
    this.currentCell = null // 小地圖下面的地名要重寫
    this._openPanel()
    await nextFrame()
    for (let k = 1; k <= 20; k++) {
      this.itemManager.update(1 / 60, false) // 物件先落到地上：物理第一次算比較久
      loading.step('items', 0.6 + k / 50)
      await nextFrame()
    }
    await this._buildPaths()
    if (title) {
      this._sendTiles()
      const count = title.uploads.length
      while (title.uploads.length && !document.hidden) {
        loading.step('fire', (1 - title.uploads.length / count) * 0.8)
        await nextFrame()
      }
      // 遊戲的場景先畫一次（馬上畫回標題，看不到）：第一次畫比較久，不要留到換場景的時候
      this.dungeon.tiles.forEach(({ group }) => (group.visible = true))
      this._renderAll()
      title.openDoor([...start.room.cells.map(cell => this.dungeon.tiles[cell.n - 1].group), this.quests.group], this._stairsMatrix())
      title.render(0)
      loading.step('fire', 1)
      await nextFrame()
      await this._runIn(title)
      // 換場景：從同一個位置接著走
      this.player.bobPhase = title.walk.phase * Math.PI * 2
      if (this.intro) this.intro.d = title.depth
      this._closeTitle()
    }
    this.torchLights.setTorches(this.dungeon.torches, layout)
    this.torchLights.setDim(1)
    await this._placeStairs()
    if (this.intro?.isWalk) this._walkIn(0)
    else if (entry) this.quests.closeEntry(true)
    if (isLeft) {
      this.vitals.arriveDown()
      this._setDown(true)
    }
    this.player.isFrozen = !!this.intro
    document.body.classList.toggle('is_walking', !!this.intro?.isWalk) // 走進來的時候不顯示介面，站定才出現
    if (title) {
      // 起跑前都準備好了，只差火光：一次算完，不然會看到火光一塊一塊補上（低、中畫質）
      this.torchLights.update(0)
      this.torchLights.bake(this.renderer, true)
    } else {
      loading.step('fire', 0.3)
      await nextFrame()
      await this._warmUp()
      loading.step('fire', 1)
    }
  }

  /** 房間都產生好了：火的聲音、雨、月光、任務 */
  _addFeatures() {
    const { torches, features } = this.dungeon
    const source = ({ position, cell }) => ({ position, cell })
    const lit = torches.filter(t => t.isLit !== false && !t.isTaken)
    this.torchSounds.sources.push(...lit.filter(t => !t.name).map(source)) // 牆上點著的火把（有 name 的是篝火、火盆）
    this.campfireSounds.sources.push(...lit.filter(t => t.name === '篝火' || t.name === '火盆').map(source))
    if (features.some(f => f.kind === 'hallSound')) this._setWeatherSounds()
    this.exitSounds.sources.push(...features.filter(f => f.kind === 'moonlight').map(source))
    const rain = features.find(f => f.kind === 'rain')
    if (rain) this.rain.setArea(this.dungeon.tiles.filter(t => t.cell.isCenter), rain)
    this.quests.addFeatures(features)
  }

  /** 史萊姆的導航網格：一格一格做；下載不到也沒關係（史萊姆改用 dungeon.soundPath 沿著洞口走） */
  async _buildPaths() {
    const recast = await this.recast
    let last = performance.now()
    for (const ratio of recast ? this.navigation.steps(this.dungeon, recast) : []) {
      if (performance.now() - last < WORK.wait) continue
      this.loading.step('paths', ratio)
      await nextFrame()
      last = performance.now()
    }
    this.loading.step('paths', 1)
  }

  /** 全部的幾何傳到顯示卡：開始玩、轉頭時不會頓一下 */
  async _warmUp() {
    this.dungeon.tiles.forEach(({ group }) => (group.visible = true)) // 看不到的圖塊也要傳
    await explorerReady // 人物的模型
    await this.renderer.compileAsync(this.scene, this.camera)
    this._renderAll()
    this.itemManager.physics.ensure(this.player.position.x, this.player.position.z, this.itemManager.physics.ahead) // 出發點附近的物理形狀
  }

  /** 畫一次，不管在不在鏡頭裡 */
  _renderAll() {
    const culled = []
    this.scene.traverse(obj => {
      if (!obj.frustumCulled) return
      obj.frustumCulled = false
      culled.push(obj)
    })
    this.torchLights.update(0)
    this.torchLights.bake(this.renderer, true)
    this.renderer.render(this.scene, this.camera)
    culled.forEach(obj => (obj.frustumCulled = true))
  }

  /** 月光放到出口的洞口（沒有出口 = 關掉）；夜空的小月亮（Sky 的太陽）移到出口那一側，爬到快出去時剛好在洞口裡 */
  _placeMoon() {
    const moon = this.dungeon?.features.find(f => f.kind === 'moonlight')
    this.moonLight.intensity = moon ? this.settings.moonIntensity * this.settings.brightness ** 0.5 : 0
    if (!moon) return
    this.moonLight.color.set(MOON.color)
    this.moonLight.distance = MOON.distance
    this.moonLight.position.copy(moon.position)
    const gate = this.dungeon.features.find(f => f.kind === 'gate')
    const e = gate.matrix.elements // 第 3 欄 = 從門口往洞口的方向
    const elevation = THREE.MathUtils.degToRad(this.moonElevation)
    const dir = new THREE.Vector3(e[8] * Math.cos(elevation), Math.sin(elevation), e[10] * Math.cos(elevation))
    this.sky.material.uniforms.sunPosition.value.copy(dir)
  }

  /** 直接設定倒數還剩幾秒（設定面板測試用） */
  setTimeLeft(seconds) {
    this.timeLeft = Math.max(0, seconds)
    this._updateTimer(0)
  }

  /** 小地圖上的點（世界座標）：紅藥水（地上的）、任務的地點、任務的道具、標記 */
  _mapDots() {
    const QUEST_ITEMS = ['ironSword', 'emptyBottle', 'holyWater', 'lifeSoil']
    const spot = ({ x, z }, icon, label) => ({ x, z, icon, label }) // icon、label：大地圖的圖示、要寫名稱的才有名稱
    const onGround = this.itemManager.items.filter(item => item.body || item.isLoose || item.slot) // 人物拿在手上、背包裡的不畫
    const at = item => ({ ...item.object.getWorldPosition(new THREE.Vector3()), ref: item }) // ref：地圖記得看過哪一個（mapSight.js）
    const { slots, sources, gate, libraryHint } = this.quests
    return {
      potions: onGround.filter(item => item.type === 'redPotion').map(at),
      items: onGround.filter(item => QUEST_ITEMS.includes(item.type)).map(item => ({ ...at(item), type: item.type })),
      quests: [
        ...slots.filter(s => !s.item && !['scholarBook', 'pad'].includes(s.kind)).map(s => spot(s.position, s.kind === 'scholar' ? 'book' : 'statue')),
        ...sources.filter(s => !s.isUsed).map(s => spot(s.position, s.type)),
        ...(gate && !gate.isOpen ? [spot(gate.feature.position, 'gate')] : []),
        ...(libraryHint ? [{ ...spot(libraryHint, 'book', '圖書館'), isAlways: true }] : []),
      ],
      marks: this.marks.list.map(mark => ({ x: mark.position.x, z: mark.position.z, color: mark.color, isFollowed: mark === this.marks.followed, ref: mark })),
      fires: this.dungeon.torches.filter(t => ['篝火', '火盆', '燈座'].includes(t.name) && !t.isTaken).map(t => ({ x: t.position.x, z: t.position.z, isLit: t.isLit !== false })),
      slimes: this.slimes.isShownOnMap ? this.slimes.list.filter(s => s.state !== 'melt').map(s => ({ x: s.x, z: s.z, yaw: s.yaw + Math.PI })) : [], // 史萊姆的面向跟玩家差半圈
      players: this.multiplayer.dots,
    }
  }

  /** 地圖上不會動的東西（雕像、寶箱、大樹），要看到過才畫：[{ x, z }] */
  _mapThings() {
    const { tiles } = this.dungeon
    if (this._thingsOf !== tiles) Object.assign(this, { _thingsOf: tiles, _things: tiles.flatMap(({ cell, map = [] }) => map.map(m => ({ x: cell.x + m.x, z: cell.z + m.z }))) })
    return this._things
  }

  /** 倒數計時：只在遊戲進行中（不是選單、暫停、逃生後）往下數，到 0 就停在 00:00 */
  _updateTimer(delta) {
    this.timeLeft = Math.max(0, this.timeLeft - delta)
    const left = Math.ceil(this.timeLeft)
    if (left === this.timerShown) return
    this.timerShown = left
    this.timerEl.textContent = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`
    this.timerEl.classList.toggle('is_warn', left <= 180 && left > 60)
    this.timerEl.classList.toggle('is_alarm', left <= 60)
  }

  _finishLoading() {
    if (!this.isEntering) this.clock.getDelta() // 載入花的時間不要算進下一個畫面（走進來的沒有停下來，照算）
    this.isLoading = false
    this.loading.hide()
  }

  _tick() {
    if (this.isTitle && (this.isOpening || this.isEntering || !this.isLoading)) this.titleScene?.render(Math.min(this.clock.getDelta(), 0.05))
    if (this.isLoading || this.isTitle) return
    const elapsed = this.clock.getDelta() // 暫停時也要讀，回來才不會跳一大段
    const delta = this.isPaused ? 0 : Math.min(elapsed, 0.05)
    this._adaptScale(elapsed)
    const isRewinding = this.rewind.isPlaying
    if (!this.intro?.isWalk && !isRewinding && !this.camp.isBusy) this.player.update(delta) // 走樓梯進來：由 _walkIn 帶著走；時間回溯：由 rewind 帶著走；坐著：由 camp 帶著走
    if (this.isPlaying && !this.intro && !this.watch && !isRewinding && !this.player.isNoclip && !this.camp.isBusy) this.rewind.record()
    this.rewind.update(delta)
    if (this.intro) this._updateIntro(delta)
    const shot = this._updateWatch(delta) ?? this._updateSpectate(delta) // 看柵欄打開：從柵欄前面看；死亡後看隊友
    this._earAt = shot
    this.avatar.isWatched = !!shot
    this.itemManager.physics.isKeeping = this._isWalkingIn
    const isFlying = this.player.isNoclip
    const canAct = this.isPlaying && !this.isMouseFree && !this.escapeTime && !isFlying && !this.intro && !this.watch && !this.spectate && !isRewinding && !this.camp.isBusy
    this.avatar.isFistUp = !this.isTitle && !this.intro && !this.escapeTime && !this.camp.isBusy
    this.itemManager.update(delta, canAct && !this.isBagOpen, canAct && this.isBagOpen)
    // 夜空只在看得到外面的地方畫（中央大廳、出口、自由視角）：其他地方遠處被霧遮住的圖塊不畫，後面要是霧的顏色，不能露出夜空
    // 看得到夜空的地方，遠處的圖塊也要畫（不然會從那裡露出夜空）
    // 不管在哪裡，只要看得到中央大廳、出口（不算霧）就畫夜空，遠處也不用霧剔除（不然會從沒畫的圖塊露出夜空）
    // 剔除要從真正畫的位置算：第三人稱的鏡頭在肩膀後面，從眼睛看不到、從鏡頭看得到的圖塊會整塊沒畫（一片黑，轉個角度又突然出現）
    const isThird = this.avatar?.isOn && !isFlying
    if (isThird) this.avatar.updateView(this.isPaused ? 0 : delta)
    const view = shot ?? this.itemManager.deskView(isThird ? this.avatar.view : null) // 讀書台桌上的書：鏡頭靠過去
    const { x: cx, z: cz } = this.intro?.isWalk ? this._entrySpot() : (view ?? this.camera).position // 樓梯在地圖外面：用站定的地方算
    const isOutside = isFlying || [...this.dungeon.visibleCells(cx, cz, 0)].some(cell => (cell.isCenter || cell.isExit) && this.dungeon.isBuilt(cell))
    this.sky.visible = isOutside
    const isVisible = isFlying ? this.dungeon.updateVisibility(Infinity, Infinity) : this.dungeon.updateVisibility(cx, cz, isOutside ? 0 : this.settings.fogDensity) // 自由視角：全部都畫
    this.stairs.group.visible = isVisible(this.dungeon.layout.start)
    this.torchLights.update(delta, isVisible)
    this.torchLights.bake(this.renderer)
    WATER_UNIFORMS.time.value += delta // 水滴、雨
    this.quests.uniforms.scale.value = this.renderer.domElement.height / 2
    this.quests.update(delta, isVisible)
    this._updateCamp(delta, isVisible)
    if (this.isLoading) return // 出發了
    this.castHand.update(this.isPlaying ? delta : 0)
    this.itemManager.castLift = this.castHand.lift
    this.colliderDebug?.update(delta)
    this.avatar?.update(this.isPaused ? 0 : delta)
    this.multiplayer.update(delta, isVisible)
    if (this.isResult) this._updateRoomResult()
    if (this.isPlaying) this._updateSkills(delta)
    if (this.isPlaying && !this.escapeTime && !isFlying) this._updateVitals(delta)
    const { isOn: isRoom, isGuest } = this.multiplayer
    const self = { id: null, body: this.player, isIgnored: this.vitals.state !== 'up' || this.escapeTime > 0 || this.camp.has(this.player.position), noise: this.slimes.noise }
    this.slimes.update(delta, { isActive: isRoom || (this.isPlaying && !this.escapeTime && !isFlying), people: [self, ...this.multiplayer.prey], isPuppet: isRoom && isGuest, now: this.multiplayer.hostTime(), elapsed: this.timeTotal - this.timeLeft, canSpawn: !this.isTutorialMap, isVisible })
    this._updateStamina()
    this._updateReadHint()
    if (!this.isMoved && this.isPlaying && !this.intro && Math.hypot(this.player.velocity.x, this.player.velocity.z) > 0.2) this.isMoved = true
    if (this.isMoved || this.multiplayer.others.some(other => other.hasMoved)) this.isTimerStarted = true
    this._updateTimer(this.isTimerStarted && (isRoom || (this.isPlaying && !this.escapeTime)) ? delta : 0)
    const burning = this.itemManager.items.filter(item => item.fire)
    burning.forEach(item => (item.fire.soundScale = this.itemManager.isInHand(item) ? this.heldTorchLevel : 1)) // 拿在手上的小聲一點；丟出去、插回牆上就恢復
    const others = this.multiplayer.fires
    others.forEach(fire => (fire.soundScale = this.heldTorchLevel))
    this.torchSounds.hearFrom(shot ?? this.camera)
    const { position: ear } = this.spectate ? shot ?? this.camera : this.camera
    this.torchSounds.update(ear, [...burning.map(item => item.fire), ...others])
    this.itemSounds.update((shot ?? this.camera).position, (from, to, cell) => this.dungeon.soundPath(from, to, cell)) // 柵欄的聲音：牆會擋住
    this.campfireSounds.update(ear)
    this.hallSounds.update(ear)
    this.exitSounds.update(ear)
    this.soundMeter.update()
    const feet = this.player.position
    this.rain.update(delta, isFlying ? null : { x: feet.x, z: feet.z, bottom: feet.y, top: this.camera.position.y + 0.15, radius: this.player.radius })
    this.tutorial.update(delta)
    const seen = this.spectate ? this.multiplayer.players.get(this.spectate.index)?.body ?? this.player : this.player // 觀戰：地圖跟著那個人
    const cell = isFlying ? null : this.dungeon.getCell(seen.position.x, seen.position.z)
    const map = this.isBagOpen ? this.bigMap : this.minimap // 開著大地圖時小地圖藏起來
    const eye = { x: seen.position.x, z: seen.position.z, yaw: seen.yaw }
    const dots = this._mapDots()
    const things = [...dots.potions, ...dots.items, ...dots.quests, ...dots.fires, ...this._mapThings()]
    if (cell && !this.intro) this.mapSight.update(eye, things)
    this._shareMap(dots.players, things)
    map.draw(eye, cell, dots)
    this._updateMapTip()
    this.compass.update(this.player.yaw)
    this._updateMarkHint(canAct)
    this.marks.update(delta, this.camera.position)
    this.sparks.update(delta)
    this.spikes.update(isVisible)
    if (cell !== this.currentCell) {
      this.currentCell = cell
      this.infoEl.textContent = isFlying ? '自由視角：WASD 飛、空白鍵上、C 下\nShift 加速、P 結束' : !cell?.room ? '' : this.minimap.isFull ? `${roomName(cell)}（C${cell.n}）` : roomTitle(cell)
    }
    // 第三人稱、看柵欄打開：只有算圖時換鏡頭，畫完放回眼睛（遊戲邏輯都用眼睛的位置）
    if (view) {
      this._eye ??= { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }
      this._eye.position.copy(this.camera.position)
      this._eye.quaternion.copy(this.camera.quaternion)
      this.camera.position.copy(view.position)
      this.camera.quaternion.copy(view.quaternion)
      this.camera.updateMatrixWorld()
    }
    this.renderer.render(this.scene, this.camera)
    this.markPointer.update(this.marks.followed, this.camera, this.player.position)
    if (view) {
      this.camera.position.copy(this._eye.position)
      this.camera.quaternion.copy(this._eye.quaternion)
      this.camera.updateMatrixWorld()
    }
    if (!this.intro?.isWalk) this._updateLightDebug(delta, isFlying) // 走進來時介面看不到
    // 結算：走過的距離（遊戲進行中、不是自由視角）
    const at = this.player.position
    if (this.isPlaying && !this.escapeTime && !isFlying && !this.intro && !isRewinding && this.lastFeet && this.stats) this.stats.distance += Math.hypot(at.x - this.lastFeet.x, at.z - this.lastFeet.z)
    this.lastFeet = { x: at.x, z: at.z }
    if (!this.escapeTime) return
    this.escapeTime = Math.max(0, this.escapeTime - delta)
    if (!this.escapeTime) this.showResult() // 看完四周：結算視窗（不馬上換地圖）
  }

  /** 正在讀書：書的下方一直寫著怎麼翻頁（第幾頁）、怎麼闔上；只有一頁的書只寫闔上 */
  _updateReadHint() {
    const { reading } = this.itemManager
    document.body.classList.toggle('is_reading', !!reading)
    if (!reading) return
    const el = (this.readHintEl ??= document.querySelector('.js-read-hint'))
    const pages = pagesOf(this.quests.contentOf(reading))
    const text = pages.length > 1 ? `上下頁　${(reading.readPage ?? 0) + 1}／${pages.length}` : ''
    const name = this.itemManager.isDeskReading ? '離開' : '闔上'
    if (this.readHint === text + name) return
    this.readHint = text + name
    const row = (side, label, name) => `<span><kbd aria-label="${label}">${mouseIcon(side)}</kbd>${name}</span>`
    el.innerHTML = (text && row('middle', '滾輪', text)) + row('right', '右鍵', name)
  }

  /** 生命值、體力值：長條與右邊的數字 */
  _updateStamina() {
    const { energy, isExhausted } = this.player
    this.staminaEl.classList.toggle('is_empty', isExhausted)
    const show = (el, value, max) => {
      const text = `${Math.round(value)} / ${max}`
      el.style.setProperty('--ratio', (value / max).toFixed(3))
      if (el.firstElementChild.textContent !== text) el.firstElementChild.textContent = text
    }
    const { isDown, lives } = this.vitals
    this.healthEl.classList.toggle('is_ghost', isDown) // 倒地：換成 3 格虛血
    if (isDown) show(this.healthEl, lives, DOWN.lives)
    else show(this.healthEl, this.vitals.health, PLAYER.health)
    show(this.staminaEl, energy * PLAYER.stamina, PLAYER.stamina)
    // 盾牌：倒地後還能爬起來幾次；教學不會倒地，不顯示
    const { rises, isUndying } = this.vitals
    this.risesEl.hidden = isUndying || this.multiplayer.others.length > 0 // 多人沒有自己爬起來
    if (this.risesEl.lastElementChild.textContent !== String(rises)) this.risesEl.lastElementChild.textContent = rises
    this.risesEl.classList.toggle('is_empty', !rises)
  }

  /** 受傷後的無敵、不動時回血、倒地的倒數 */
  _updateVitals(delta) {
    const { vitals } = this
    const { velocity, isAirborne, isCrouch } = this.player
    vitals.update(delta, { isStill: !isAirborne && Math.hypot(velocity.x, velocity.z) < 0.05, isCrouch })
    this._touchSpikes()
    if (!vitals.isDown || this.spectate) return
    const livesEl = (this.downLivesEl ??= document.querySelector('.js-down-lives'))
    if (livesEl.children.length !== DOWN.lives) livesEl.innerHTML = '<i></i>'.repeat(DOWN.lives)
    ;[...livesEl.children].forEach((el, k) => el.classList.toggle('is_lost', k >= vitals.lives))
    this.downTimeEl.textContent = `還有 ${Math.ceil(vitals.downTime)} 秒`
    document.querySelector('.js-down-rise').hidden = !vitals.rises
    document.querySelector('.js-down-help').hidden = !this._hasHelper
  }
}

/** 正在設定面板的輸入框打字（選單的單選、滑桿不算；按鍵不要拿去移動、開背包） */
function isTyping(e) {
  const tag = e.target?.tagName
  return (tag === 'INPUT' && !['radio', 'range'].includes(e.target.type)) || tag === 'TEXTAREA' || tag === 'SELECT'
}

function randomSeed() {
  return Math.floor(Math.random() * 1e9) + 1
}

window.game = new DungeonGame()
