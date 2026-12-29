import * as THREE from 'three'
import { generateLayout, generateTutorialLayout, DIRS, roomName } from './dungeon/layout.js'
import { createDungeonMaterials, setMoss } from './dungeon/textures.js'
import { createWaterMaterials, WATER_UNIFORMS } from './dungeon/water.js'
import { Rain } from './dungeon/rain.js'
import { DungeonBuilder } from './dungeon/dungeonBuilder.js'
import { createNightSky } from './dungeon/nightSky.js'
import { getCaveReverb } from './audio/caveReverb.js'
import { SOUND_LEVELS, levelKey, levelDefaults } from './audio/soundLevels.js'
import { TorchLights } from './dungeon/torchLights.js'
import { lightLevelAt } from './dungeon/torchLighting.js'
import { Slimes, SPAWN } from './monsters/slimes.js'
import { TorchSounds } from './dungeon/torchSounds.js'
import { Footsteps } from './player/footsteps.js'
import { FirstPersonController, onSlope, onRect } from './player/firstPersonController.js'
import { Minimap } from './ui/minimap.js'
import { ActionPrompt } from './ui/actionPrompt.js'
import { SoundMeter } from './ui/soundMeter.js'
import { SettingsPanel } from './ui/settingsPanel.js'
import { MenuSettings } from './ui/menuSettings.js'
import { LoadingScreen, nextFrame } from './ui/loadingScreen.js'
import { Tutorial } from './ui/tutorial.js'
import { CastHand } from './skills/castHand.js'
import { ColliderDebug } from './debug/colliderDebug.js'
import { Avatar } from './character/avatar.js'
import { BagWindow } from './ui/bagWindow.js'
import { QuestPanel } from './ui/questPanel.js'
import { ItemManager } from './items/itemManager.js'
import { Inventory } from './items/inventory.js'
import { ItemSounds } from './items/itemSounds.js'
import { ITEM_TYPES } from './items/itemTypes.js'
import { createItemIcons } from './items/itemIcons.js'
import { Physics } from './items/physics.js'
import { QuestManager, GATE_RISE, QUESTS } from './quests/questManager.js'
import { WallMarks } from './dungeon/wallMarks.js'
import { DungeonNavigation, prepareRecast } from './dungeon/navigation.js'
import { QUALITY, QUALITY_NAMES, ADAPT } from './quality.js'
import { findDeviceQuality } from './deviceQuality.js'

const ESCAPE_TIME = 5
// 開場：站在起點倒下的鐵柵欄正中間、沿著柵欄往前低頭看（眼睛 eye 公尺高），按下開始就花 rise 秒抬頭站起來；
// 快抬到平視時（turn 之後）轉向房間正中央；拿出 1 號火把花 drawTime 秒，剛好在可以動的那一刻（定點前 early 秒）拿好；開場時快捷列沒有選任何一格
const AIM_RANGE = 60 // 左下角的準心距離最遠量幾公尺
const SURFACE_NAMES = { stone: '石頭', wood: '木頭', metal: '金屬', soft: '泥土' } // 準心對到場景的什麼
const SKILL_COOLDOWN = 10 // 技能用過之後幾秒才能再用
const STREAM = { intro: 9, play: 6, seen: 12, menu: 14 } // 邊玩邊產生遠處的房間：每個畫面最多花幾毫秒（開場動畫、遊戲中、看得到還沒產生的房間、選單打開時）
const TUTORIAL_BACK = 2.8 // 教學的逃生口選「繼續探索」：回到鐵柵欄前面幾公尺
const INTRO = { eye: 1, pitch: -1.35, rise: 3.6, up: 0.7, turn: 0.55, drawTime: 0.5, early: 0.1 }

/**
 * DungeonGame：第一人稱走在隨機拼接的地下城裡（規格見 SPEC.md）
 * - 開啟頁面先到標題畫面，按「開始遊戲」才產生地下城；等的時候在背景先準備（_prepare：貼圖、shader、擺設的樣板）
 * - 產生：先做起點房與看得到的房間就開始玩（開場動畫），其他的由近到遠邊玩邊做（_stream）
 * - 網址加 ?seed=123 指定種子（同一個種子 = 同一個地下城）；選單的「更換種子碼」換一個新的
 * - Esc 開關選單（遊戲暫停）；遊戲物件（items/）：E 互動（拿取、點火、任務），右鍵使用手上的物件（喝、熄滅、灑），左鍵攻擊（點一下揮擊、按住蓄力丟出），Q 丟出，Tab 背包，1 ~ 6 快捷鍵；I 切換碰撞線（除錯）
 * - 任務（quests/）：左邊的清單；打開出口的鐵柵欄、走上樓梯 = 逃生成功，看四周 5 秒後換一座新的地下城
 * - 教學（ui/tutorial.js）：選單的「遊戲教學」，開一張小地圖；做完、或走到逃生口：彈窗問要不要離開（showTutorialEnd）
 * - 從 1 號圖塊（西南角）的中央出發
 */
class DungeonGame {
  constructor(options) {
    const def = {
      el: '#stage',
      startEl: '#startScreen',
      startButtonEl: '#startButton',
      restartButtonEl: '#restartButton',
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
      dropSoundUrls: { bottle: './src/sound/hit/bottle.wav', bottleFull: './src/sound/hit/bottle_full.wav' }, // 空瓶、裝了東西的瓶子掉到地上（劍、火把、書用 hitSoundUrls 的）
      torchSoundUrls: { ignite: './src/sound/item/torch_ignite.wav', extinguish: './src/sound/item/torch_extinguish.wav' }, // 點燃、熄滅（火把、篝火；null = 用合成的）
      castSoundUrl: './src/sound/item/spell_cast.wav', // 施法（X 點亮）念咒語的聲音（null = 沒有）
      // 揮擊打到石頭、木頭、金屬（每次音高微微不同）；blade = 劍打到東西時再加上的鐵器聲
      hitSoundUrls: Object.fromEntries(['stone', 'wood', 'metal', 'blade'].map(name => [name, `./src/sound/hit/${name}_1.wav`])),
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
        { type: 'magicBook', tile: 'isLibrary', near: 'libraryBook' }, // 圖書館：書架上或書斜桌上一本華麗書本
        { type: 'redPotion', tile: 'isLibrary', near: 'shelf', count: 2, chance: 0.5 }, // 圖書館：書架上偶爾有紅藥水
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
        crouchEyeHeight: 1.4, // 蹲著慢走（C）時的眼睛高度（公尺）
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
    this.restartButtonEl = document.querySelector(def.restartButtonEl)
    this.askYesEl = document.querySelector(def.askYesEl)
    this.askNoEl = document.querySelector(def.askNoEl)
    this.aimEl = document.querySelector(def.aimEl)
    this.staminaEl = document.querySelector(def.staminaEl)
    this.healthEl = document.querySelector('.js-health')
    this.health = 1 // 生命值 0 ~ 1（還沒有作用：之後受傷會扣）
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
    this.escapeTime = 0 // 逃生成功：還可以看四周幾秒（0 = 還沒逃出去）
    this.isMouseFree = false // Alt 放開滑鼠（不暫停，可以操作設定面板）
    this.clock = new THREE.Clock()
    this.currentSeed = null
    this.titleSeed = null // 標題畫面上的種子（按「開始遊戲」用這個）
    this.isTitle = false // 標題畫面：還沒產生地下城
    this.stream = null // 邊玩邊產生：{ nav: 導航網格做到哪裡 }；null = 全部做完了
    this.uploads = [] // 剛產生好、還沒傳到顯示卡的圖塊（一個畫面傳一塊）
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
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.stageEl.appendChild(this.renderer.domElement)

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color()
    this.scene.fog = new THREE.FogExp2(0x000000, 0)
    this.ambientLight = new THREE.HemisphereLight()
    this.scene.add(this.ambientLight)
    const sky = (this.sky = createNightSky())
    this.scene.add(sky) // 外面的夜空（中央大廳的破洞、出口樓梯頂看得到）
    this.moonLight = new THREE.PointLight(0x9db4ff, 0, 12, 1.2) // 出口洞口的月光（位置在 _generate 設定；一直都在，才不用重新編譯材質）
    this.scene.add(this.moonLight)

    this.camera = new THREE.PerspectiveCamera(this.settings.fov, window.innerWidth / window.innerHeight, 0.05, 120)

    await this.loading.show('載入程式')
    const physics = Physics.load()
    const { materials, draw } = createDungeonMaterials(this.renderer) // 貼圖還是空的（_prepare 才畫）
    this.materials = materials
    this.baseColors = Object.fromEntries(Object.entries(this.materials).map(([k, m]) => [k, m.color.clone()])) // 亮度倍率的基準
    this.dungeon = new DungeonBuilder({ scene: this.scene, materials: this.materials })
    this.torchLights = new TorchLights({ scene: this.scene, flameUrl: this.flameUrl, visibleCells: (x, z, fog) => this.dungeon.visibleCells(x, z, fog) })
    this.torchLights.applyTo(this.materials)
    const water = createWaterMaterials() // 中央大廳的水滴、雨、水花（自己的 shader，不接火把光、亮度倍率）；水窪接火把光（反射火光）
    this.torchLights.applyTo({ puddle: water.puddle })
    Object.assign(this.materials, water)
    this.torchSounds = new TorchSounds({ scene: this.scene, camera: this.camera, url: this.fireSoundUrl })
    this.campfireSounds = new TorchSounds({ scene: this.scene, camera: this.camera, listener: this.torchSounds.listener, url: this.campfireSoundUrl, range: 9, refDistance: 1.5, maxCount: 3, volume: 0.35 }) // 共用聽者：音量設定一起調
    this.wallMarks = new WallMarks({ scene: this.scene, dungeon: this.dungeon }) // 按 F 在牆上、地上刻記號
    this.torchLights.applyTo({ mark: this.wallMarks.material })
    // 雨聲：樹根周圍、樹冠周圍好幾個地方一起發聲（不是一個點很大聲）；出口外面的聲音：上半段的樓梯都聽得到，越靠近洞口越大聲
    this.hallSounds = new TorchSounds({ scene: this.scene, camera: this.camera, listener: this.torchSounds.listener, url: this.hallSoundUrl, range: 24, refDistance: 2.5, maxCount: 8, volume: 1 }) // 音檔本身很小聲
    this.exitSounds = new TorchSounds({ scene: this.scene, camera: this.camera, listener: this.torchSounds.listener, url: this.exitSoundUrl, range: 15, refDistance: 2.5, maxCount: 1, volume: 1.8 })
    const paths = (from, to, cell) => this.dungeon.soundPath(from, to, cell) // 牆會擋住聲音：沿著能走的路、從洞口傳過來
    ;[this.torchSounds, this.campfireSounds, this.hallSounds, this.exitSounds].forEach(sounds => (sounds.paths = paths))
    this.rain = new Rain({ scene: this.scene }) // 中央大廳的雨：碰到東西（地面、樹、石頭、玩家）才濺起水花
    this.soundMeter = new SoundMeter(document.querySelector('.js-sound'))
    this.footsteps = new Footsteps({ urls: this.stepSoundUrls })
    this.itemSounds = new ItemSounds({ files: { gate: this.gateSoundUrl, trap: this.trapSoundUrl, unlock: this.unlockSoundUrl, chest: this.chestSoundUrl, cast: this.castSoundUrl, ...this.bottleSoundUrls, ...this.torchSoundUrls, ...this.hitSoundUrls, ...this.dropSoundUrls } })
    this.itemSounds.rustle = () => this.footsteps.rustle() // 裝土壤：跟走在土上一樣的沙沙聲
    this.player = new FirstPersonController({
      onStep: step => this.footsteps.step({ ...step, surface: this.dungeon.surfaceAt(this.player.position.x, this.player.position.z) }), // 踩在土上：沙沙聲
      camera: this.camera,
      domElement: this.renderer.domElement,
      getColliders: (x, z) => this.dungeon.getColliders(x, z),
      getCeiling: (x, z) => this.dungeon.ceilingAt(x, z), // 頭頂碰到真正的天花板（出口的樓梯上比較高）
      // 解除鎖定：Alt 放開滑鼠時繼續玩（可以調設定），其他情況（按 Esc、切換視窗）打開選單
      onLockChange: isLocked => {
        if (isLocked) {
          this.isMouseFree = false
          this.play()
        } else if (!this.isMouseFree && !this.isBagOpen && !this.isLoading) this.openMenu()
      },
    })
    await physics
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
      onChange: () => this.bagWindow?.render(),
      onNoise: (item, isLoud) => this.slimes.hear(item, isLoud), // 丟東西的聲音引開史萊姆
      onTarget: (name, actions) => this.prompt.setTarget(name, actions),
      onNear: near => {
        this.aimEl.classList.toggle('is_near', near === 'near')
        this.aimEl.classList.toggle('is_seen', near === 'seen')
      },
      onHold: (ratio, name, key) => this.prompt.setHold(ratio, name, key),
      onAction: name => {
        this.tutorial.complete(name === 'swap' ? 'pick' : name) // 背包滿了、跟手上的交換也算撿起來
        if (name === 'drink' && this.stats) this.stats.drinks++ // 結算：喝了幾瓶
      },
    })
    this.questPanel = new QuestPanel()
    // 史萊姆（monsters/slimes.js）：倒數剩 7:00 以下，在夠暗、離玩家 20 m 以外的地方從地板竄出來
    // 點亮（X；讀過書台桌上的書才會）：舉高右手念咒語，1 秒後點亮這一間所有的火把
    this.castHand = new CastHand({
      scene: this.scene,
      camera: this.camera,
      itemManager: this.itemManager,
      onCast: () => {
        const cell = this.dungeon.getCell(this.player.position.x, this.player.position.z)
        if (cell) this.itemManager.igniteCell(cell)
      },
    })
    // 史萊姆走的路：導航網格（Recast，用地下城的碰撞生成；每座地下城生成一次）
    this.navigation = new DungeonNavigation()
    this.slimes = new Slimes({
      scene: this.scene,
      dungeon: this.dungeon,
      navigation: this.navigation,
      player: this.player,
      lightAt: point => this._lightInfo(point).total,
      camera: this.camera,
      rayDistance: (from, direction, max) => this.itemManager.physics.distance(from, direction, max),
      applyLight: materials => this.torchLights.applyTo(materials),
      sounds: this.itemSounds,
      items: this.itemManager,
      canSee: (from, to) => !this._isWallBetween(from, to),
      onCleanse: () => this.tutorial.complete('cleanse'),
    })
    // 第三人稱的人物（V 切換）：程式做的探險修士
    this.avatar = new Avatar({ scene: this.scene, camera: this.camera, player: this.player, itemManager: this.itemManager, castHand: this.castHand, applyLight: materials => this.torchLights.applyTo(materials), rayDistance: (from, direction, max) => this.itemManager.physics.distance(from, direction, max) })
    this.itemManager.avatar = this.avatar
    // 除錯：碰撞框（設定面板「碰撞框（除錯）」開關）
    this.colliderDebug = new ColliderDebug({ scene: this.scene, dungeon: this.dungeon, player: this.player, slimes: this.slimes, physics: () => this.itemManager.physics })
    this.quests = new QuestManager({
      scene: this.scene,
      dungeon: this.dungeon,
      player: this.player,
      itemManager: this.itemManager,
      sounds: this.itemSounds,
      onProgress: list => this.questPanel.render(list),
      onEscape: () => (this.isTutorialMap ? this.showTutorialEnd(true) : this.escape()),
      onLearn: () => this.learn(),
    })
    this.quests.getExtraTargets = held => this.slimes.getTargets(held) // 拿著聖水瓶：對準史萊姆可以灑聖水
    this.itemManager.quests = this.quests
    const icons = createItemIcons()
    this.bagWindow = new BagWindow({ inventory: this.inventory, itemManager: this.itemManager, icons, onAction: name => this.tutorial.complete(name) })
    this.tutorial = new Tutorial({
      player: this.player,
      onComplete: () => this.showTutorialEnd(),
      onPage: title => {
        // 對抗：史萊姆固定出現在出口房、柵欄前面那一塊正中央（柵欄裡面，不是樓梯那邊）
        if (title !== '對抗' || this.slimes.list.length) return
        if (![...this.inventory.slots, this.inventory.left].some(item => item?.type === 'holyWater')) this.itemManager.giveItem('holyWater') // 不用再去裝一次聖水
        const { exit, cells } = this.dungeon.layout
        const next = d => cells.find(c => c.i === exit.i + d.di && c.j === exit.j + d.dj)
        const room = DIRS.filter(d => exit.mask & d.bit).map(next).find(c => c?.room?.kind === 'exit')
        this.slimes.spawnAt(room.x, room.z)
      },
    })
    this.minimapCanvas = document.querySelector(this.minimapEl)
    this.minimap = new Minimap({ canvas: this.minimapCanvas })
    const images = Object.fromEntries(Object.entries(icons).map(([type, src]) => [type, Object.assign(new Image(), { src })]))
    this.bigMap = new Minimap({ canvas: document.querySelector(this.bigMapEl), isWhole: true, explored: this.minimap.explored, images })

    this.applySettings()
    this._applyQuality()
    this.bindEvents()
    const urlSeed = Number(new URLSearchParams(location.search).get('seed'))
    this.menuSettings = new MenuSettings({ game: this })
    this.renderer.setAnimationLoop(() => this._tick())
    this.ready = this._prepare(draw) // 不用等：玩家看標題畫面的時候在背景做
    this.ready.catch(() => {}) // 失敗的話，按開始時再顯示
    this.showTitle(this.seed ?? (urlSeed || randomSeed()))
    this._finishLoading()
  }

  bindEvents() {
    const resize = () => {
      this.camera.aspect = window.innerWidth / window.innerHeight
      this.camera.updateProjectionMatrix()
      this.renderer.setSize(window.innerWidth, window.innerHeight)
    }
    window.addEventListener('resize', resize)
    resize() // 載入途中可能改過視窗大小
    this.startButtonEl.addEventListener('click', () => {
      if (this.isTitle) return this.restart(false, this.titleSeed) // 開始遊戲
      this.play()
      this.player.lock()
    })
    this.restartButtonEl.addEventListener('click', () => this.restart(false, this.currentSeed)) // 重新開始 = 同一張地圖
    document.querySelector('.js-new-map').addEventListener('click', () => {
      if (this.isTitle) this.showTitle(randomSeed()) // 標題畫面：只換號碼，按「開始遊戲」才產生
      else this.restart()
    })
    // 逃生成功的結算：重新再來（同一張地圖）、更換種子碼
    document.querySelector('.js-result-again').addEventListener('click', () => this.restart(false, this.currentSeed))
    document.querySelector('.js-result-new').addEventListener('click', () => this.restart())
    // 教學做完、走到教學的逃生口：開始遊戲（正式的地下城）、繼續探索（留在教學）
    document.querySelector('.js-finish-start').addEventListener('click', () => this.restart())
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
    // 遊戲中點畫面：還沒鎖定滑鼠就鎖定；已經鎖定 = 右鍵使用手上的物件；左鍵攻擊（點一下揮擊、按住蓄力丟出）
    this.renderer.domElement.addEventListener('mousedown', e => {
      if (e.button === 1) e.preventDefault() // 中鍵：不要變成瀏覽器的自動捲動
      if (!this.isPlaying) return
      if (!this.player.isLocked) {
        if (e.button === 0) this.player.lock()
      } else if (this.escapeTime || this.intro) return // 逃生後、開場動畫：不能用手上的東西
      else if (e.button === 0) {
        this._showAim(true)
        this.itemManager.startThrow()
      } else if (e.button === 1) this.itemManager.switchHands()
      else if (e.button === 2) this.itemManager.press()
    })
    document.addEventListener('mouseup', e => {
      if (e.button === 0) this._showAim(false)
      if (e.button === 0 || e.button === 2) this.itemManager.letGo(e.button === 0)
    })
    // 滾輪：切換手上的物件（觸控板的捲動量很小，累積夠了才算一格）
    let wheel = 0
    this.renderer.domElement.addEventListener('wheel', e => {
      if (!this.isPlaying || !this.player.isLocked || this.escapeTime || this.intro) return
      wheel += e.deltaY
      if (Math.abs(wheel) < 50) return
      const { size } = this.inventory
      this.itemManager.select((this.itemManager.selected + Math.sign(wheel) + size) % size)
      wheel = 0
    }, { passive: true })
    document.addEventListener('keydown', e => {
      if (e.key === 'Alt') {
        e.preventDefault() // 不要讓瀏覽器把焦點移到選單列
        if (!e.repeat) this.toggleMouse()
        return
      }
      if (e.code === 'Tab') e.preventDefault() // Tab = 背包：不要讓瀏覽器把焦點移到下一個欄位
      if (isTyping(e) || e.repeat) return
      if (e.code === 'Escape') {
        if (this.isBagOpen) this.toggleBag(false, false) // Esc 當下去鎖定滑鼠會被瀏覽器馬上解除（又跳出選單），等下一個按鍵或點擊
        else this.toggleMenu()
        return
      }
      if (!this.isPlaying || this.escapeTime || this.intro) return
      if (e.code === 'Tab') {
        this.toggleBag(!this.isBagOpen)
        return
      }
      if (e.code === 'KeyI') {
        this.colliderDebug.isShown = !this.colliderDebug.isShown // 除錯：切換碰撞線（設定面板的勾勾跟著變）
        return
      }
      if (e.code === 'KeyO') {
        this.minimap.toggle() // 除錯：整張地圖 / 以玩家為中心
        return
      }
      if (e.code === 'KeyP' && !this.isBagOpen) {
        this.toggleFly()
        return
      }
      const hotkey = /^(?:Digit|Numpad)([1-6])$/.exec(e.code)?.[1] - 1
      if (this.isBagOpen) {
        if (e.code === 'KeyQ') this.bagWindow.discardHover()
        if (hotkey >= 0) this.bagWindow.select(hotkey)
        return
      }
      // 按 Esc 回到遊戲時瀏覽器不准鎖定滑鼠（Esc 不算使用者操作），所以等下一個按鍵（例如 W）再鎖定
      if (this.isMouseFree) return
      this.player.lock()
      if (e.code === 'KeyQ') this.itemManager.release(true)
      if (e.code === 'KeyE') this.itemManager.interact()
      if (e.code === 'KeyF' && this.wallMarks.carve(this.camera)) this.itemSounds.scratch()
      if (e.code === 'KeyX') this._useSkill('light')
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

  /** E：開關背包；打開時放開滑鼠（遊戲不暫停），關掉再鎖定（isLock = false：先不鎖定）。喝藥水的途中不能開 */
  toggleBag(isOpen, isLock = true) {
    if (isOpen && (!this.isPlaying || this.itemManager.drinking)) return
    this.isBagOpen = isOpen
    this.bagWindow.toggle(isOpen)
    if (isOpen) {
      this.isMouseFree = false
      if (this.player.isLocked) document.exitPointerLock()
    } else if (this.isPlaying && isLock) this.player.lock()
    this._updateMode()
  }

  /** 走上出口的樓梯：人物消失、只能看四周，過一下子換一座新的地下城 */
  escape() {
    if (this.isBagOpen) this.toggleBag(false)
    this.escapeTime = ESCAPE_TIME
    this.player.isFrozen = true
    this.itemManager.vanish()
    this.itemSounds.escape()
    document.body.classList.add('is_escaped')
  }

  /** 關掉選單、回到遊戲 */
  play() {
    if (this.isLoading) return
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
    this.isPaused = true
    this.startScreenEl.classList.add('is_asking')
    this._updateSound()
  }

  /** 標題畫面（剛開啟頁面）：還沒產生地下城，按「開始遊戲」才用 seed 產生 */
  showTitle(seed) {
    this.isTitle = true
    this.titleSeed = seed
    document.body.classList.add('is_title')
    this.startButtonEl.textContent = '開始遊戲'
    document.querySelector('.js-seed').textContent = `種子碼 ${seed}`
    this._updateMode()
  }

  _closeTitle() {
    this.isTitle = false
    document.body.classList.remove('is_title')
    this.startButtonEl.textContent = '繼續'
  }

  /** 選單的「重新開始」（seed = 同一張）、「更換種子碼」、教學、結算的按鈕：生成地下城，直接進入遊戲（滑鼠要在點按鈕的當下鎖定，等生成完就來不及了） */
  async restart(isTutorial = false, seed = randomSeed()) {
    if (this.isLoading) return
    this._closeResult()
    this._closeTutorialEnd()
    this.player.lock()
    await this.regenerate(seed, isTutorial)
    this.play()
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

  /** 讀了書台桌上的書：學會技能（暫時的內容）：體力無限、X 點亮這一間所有的火把 */
  learn() {
    this.learnLight()
    this.player.isTireless = true
    this.itemSounds.chime()
    this.showToast('學會了新的技能！\n體力無限：可以一直跑步\nX：念咒語，點亮這一區所有的火把')
  }

  /** 學會點亮（X）；isCast = 馬上用一次，不管冷卻（設定面板測試用） */
  learnLight(isCast = false) {
    this.skills.light = { key: 'X', name: '點亮', cooldown: SKILL_COOLDOWN, time: 0 }
    this._renderSkills()
    if (isCast) this._useSkill('light')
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
    this.intro = null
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
        this.intro = null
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

  /** 用技能（學會了、沒在冷卻、手上沒在做別的事）：點亮 = 舉高右手念咒語，1 秒後點亮這一間所有的火把 */
  _useSkill(id) {
    const skill = this.skills[id]
    if (!skill || skill.time > 0 || this.itemManager.isBusy || !this.castHand.play()) return
    skill.time = skill.cooldown
    this.itemSounds.cast()
  }

  /** 快捷列左邊的技能欄：[按鍵 名稱]；冷卻中變暗、倒數秒數 */
  _renderSkills() {
    const el = (this.skillsEl ??= document.querySelector('.js-skills'))
    const list = Object.values(this.skills ?? {})
    if (el.children.length !== list.length) el.innerHTML = list.map(s => `<div class="index_skill"><kbd>${s.key}</kbd><span>${s.name}</span><i></i><b></b></div>`).join('')
    list.forEach((skill, k) => {
      const row = el.children[k]
      row.classList.toggle('is_cooling', skill.time > 0)
      row.style.setProperty('--cool', skill.time / skill.cooldown)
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
      // 拿出 1 號火把：剛好在可以動的那一刻拿好
      intro.isDrawn = true
      this.itemManager.select(0)
      const { held } = this.itemManager
      if (held) held.pickTime = INTRO.drawTime
    }
    if (intro.time >= INTRO.rise - INTRO.early) player.isFrozen = false // 到定點前 0.1 秒就可以走
    if (intro.time < INTRO.rise) return
    this.intro = null
    this.footsteps.step({ mode: 'walk', surface: this.dungeon.surfaceAt(player.position.x, player.position.z) }) // 站定：踩一下腳步
  }

  /** 逃生成功、看完四周之後：結算視窗（花了多久、剩多少時間、喝了幾瓶藥水、種子…），下面選重新再來或更換種子碼 */
  showResult() {
    this.isResult = true
    this.isPlaying = false
    if (this.player.isLocked) document.exitPointerLock()
    const time = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`
    const { cells } = this.dungeon.layout
    const rooms = cells.filter(c => !c.isVoid).length
    const quests = QUESTS.filter(q => q.count(this.quests) >= q.total).length
    const chests = this.quests.chests
    const rows = [
      ['種子', this.currentSeed],
      ['花費時間', time(this.settings.timeLimit * 60 - this.timeLeft)],
      ['剩餘時間', time(this.timeLeft)],
      ['完成的任務', `${quests} / ${QUESTS.length}`],
      ['喝掉的藥水', `${this.stats.drinks} 瓶`],
      ['打開的寶箱', `${chests.filter(c => c.isOpen).length} / ${chests.length}`],
      ['探索的地塊', `${this.minimap.explored.size} / ${rooms}`],
      ['走過的距離', `${Math.round(this.stats.distance)} m`],
    ]
    document.querySelector('.js-result-list').innerHTML = rows.map(([name, value]) => `<dt>${name}</dt><dd>${value}</dd>`).join('')
    this.startScreenEl.classList.add('is_result')
    document.body.classList.remove('is_escaped') // 「逃生成功」的字不要疊在結算視窗後面
    this._updateMode()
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
    this.isPaused = this.isPlaying || this.isPaused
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
    if (this.isLoading || this.isResult || this.isTutorialEnd || performance.now() - this.menuTime < 150) return // 結算、離開教學的視窗：要選一個按鈕
    if (this.isPlaying) this.openMenu()
    else if (this.isAsking) this._closeAsk()
    else if (this.menuSettings.isOpen) this.menuSettings.toggle(false) // 設定頁 → 回到選單
    else if (!this.isTitle) this.play()
  }

  /** 畫質（quality.js）：石塊、藤蔓的細緻程度要重建地下城，但位置都一樣，玩家與物件留在原地 */
  async setQuality(quality) {
    if (this.isLoading || !QUALITY[quality] || quality === this.settings.quality) return
    this.settings.quality = quality
    SettingsPanel.save(this.settings, this.defaults)
    this._applyQuality()
    this.applySettings() // 低畫質沒有影子、環境遮蔽
    if (this.isTitle) return // 還沒有地下城
    this.isLoading = true
    try {
      await this.loading.show('調整畫質')
      // 還沒產生完的房間先做完（任務、物件都放好），再整座重做
      await this.dungeon.buildRooms([...this.dungeon.waiting.keys()], ratio => this.loading.set(ratio * 0.3), cells => this._addRoom(cells, true))
      this.uploads = []
      await this.dungeon.build(this.dungeon.layout, ratio => this.loading.set(0.3 + ratio * 0.5))
      this.torchLights.setTorches(this.dungeon.torches, this.dungeon.layout)
      this.itemManager.refreshStatics()
      this.quests.refresh()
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
    const surface = s.surfaceBrightness * b ** 0.5
    this.renderer.toneMappingExposure = s.exposure * b ** 0.5
    Object.entries(this.materials).forEach(([k, m]) => this.baseColors[k] && m.color.copy(this.baseColors[k]).multiplyScalar(surface))
    setMoss(this.materials, { amount: s.mossAmount, color: s.mossColor, brightness: surface, grime: s.grimeAmount })
    this.camera.fov = s.fov
    this.camera.updateProjectionMatrix()
    this.minimapCanvas.parentElement.classList.toggle('is_hide', !s.showMinimap)
    if (this.avatar) this.avatar.isFirstBody = s.showBody
    this.ambientLight.intensity = s.ambientIntensity * b ** 0.25
    this._placeMoon()
    this.ambientLight.color.set(s.ambientSky)
    this.ambientLight.groundColor.set(s.ambientGround)
    this.scene.fog.color.set(s.fogColor)
    this.scene.fog.density = s.fogDensity
    this.scene.background.set(s.fogColor)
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
    if (isOn) {
      this._fogDensity = this.scene.fog.density
      this.scene.fog.density = 0
    } else this.scene.fog.density = this._fogDensity
    document.body.classList.toggle('is_flying', isOn)
    this.currentCell = undefined // 左上角的文字重寫
  }

  async regenerate(seed, isTutorial = false) {
    this.toggleFly(false)
    if (this.isLoading) return
    this.isLoading = true
    this._closeTitle()
    try {
      // 剛開啟頁面就按開始：背景的準備還沒做完，先等它
      const wait = this.prepared < 1 ? 0.7 : 0
      await this.loading.show(wait ? '雕刻石材' : '堆砌石牆')
      this.onPrepare = ratio => this.loading.set(ratio * wait)
      if (wait) this.onPrepare(this.prepared)
      await this.ready
      this.onPrepare = null
      await this._generate(seed, wait, isTutorial)
      if (!this.settingsPanel) {
        this.settingsPanel = new SettingsPanel({ game: this })
        this.settingsPanel.setSeed(this.currentSeed)
      }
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

  /** 準心：按著左鍵（攻擊、蓄力投擲）時變白色，放開後再留 0.4 秒 */
  _showAim(isOn) {
    clearTimeout(this.aimTimer)
    if (isOn) this.aimEl.classList.add('is_aiming')
    else this.aimTimer = setTimeout(() => this.aimEl.classList.remove('is_aiming'), 400)
  }

  /** 依目前狀態（選單、遊戲中、Alt 放開滑鼠）更新畫面與玩家控制 */
  _updateMode() {
    this.startScreenEl.classList.toggle('is_hide', this.isPlaying)
    this.startScreenEl.inert = this.isPlaying // 看不到的按鈕、滑桿不要留住鍵盤焦點
    if (this.isPlaying) {
      this.menuSettings.toggle(false)
      this._closeAsk()
    }
    const isFree = this.isMouseFree || this.isBagOpen
    document.body.classList.toggle('is_bag', this.isPlaying && this.isBagOpen) // 大地圖與背包：其他介面讓開
    document.body.classList.toggle('is_playing', this.isPlaying && !isFree)
    document.body.classList.toggle('is_menu', !this.isPlaying && !this.isAsking && !this.isResult && !this.isTutorialEnd) // 左下角的操作說明只在選單顯示
    this.player.setEnabled(this.isPlaying, !isFree)
  }

  /** 套用畫質：解析度立刻生效，細緻程度在下次 dungeon.build 生效 */
  _applyQuality() {
    const { scale, isBakedLight, tile } = QUALITY[this.settings.quality]
    this._setScale(scale)
    this.torchLights.setVolume(isBakedLight)
    Object.assign(this.dungeon.tileBuilder, tile)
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

  /**
   * 背景準備（看標題畫面的時候做，跟哪一張地圖無關）：編譯 shader、畫貼圖、做好每一種擺設的樣板、下載導航用的程式
   * shader 最久（約 10 秒），由瀏覽器在別的執行緒編譯，所以先送出去，同時畫貼圖、做樣板
   * 還沒出現的東西（裝了土的瓶子、灑出去的水與土、史萊姆、外框、牆上的記號…）也各放一個樣本：第一次出現才編譯會卡 2 秒
   * 新增會動態出現的東西（新的材質）時，記得加進 createSamples；樣本的材質不要 dispose（shader 會跟著丟掉）
   */
  async _prepare(draw) {
    const part = { shader: 0, draw: 0, props: 0 }
    const report = () => {
      this.prepared = Math.min(0.99, part.shader * 0.6 + part.draw * 0.25 + part.props * 0.15)
      this.onPrepare?.(this.prepared)
    }
    report()
    this.recast = prepareRecast()
    const samples = new THREE.Group()
    samples.add(...this.dungeon.tileBuilder.createSamples(), ...this.itemManager.createSamples(), ...this.slimes.createSamples(), ...this.quests.createSamples(), new THREE.Mesh(this.wallMarks.geometry, this.wallMarks.material), new THREE.Sprite(this.castHand.glow.material), ...this.torchLights.createSamples())
    this.scene.add(samples)
    const compiled = this.renderer.compileAsync(this.scene, this.camera)
    const timer = setInterval(() => {
      const { programs } = this.renderer.info
      part.shader = programs.filter(p => p.isReady()).length / programs.length
      report()
    }, 200)
    await draw(ratio => {
      part.draw = ratio
      report()
    })
    let last = performance.now()
    for (const ratio of this.dungeon.tileBuilder.props.steps()) {
      part.props = ratio
      if (performance.now() - last < 12) continue
      report()
      await nextFrame()
      last = performance.now()
    }
    await compiled
    clearInterval(timer)
    // 畫一次（馬上清掉，看不到）：shader 第一次真的用到還要再花一點時間
    const hidden = []
    this.scene.traverse(obj => {
      if (!obj.visible) hidden.push(obj)
      obj.visible = true
    })
    this._renderAll()
    this.renderer.clear()
    hidden.forEach(obj => (obj.visible = false))
    this.scene.remove(samples)
    this.prepared = 1
    this.onPrepare?.(1)
  }

  /** 產生地下城：起點房、從起點看得到的房間（教學 = 全部）；其他的開始玩之後才做（_stream）。進度條從 from（0 ~ 1）走到 1 */
  async _generate(seed, from = 0, isTutorial = false) {
    const progress = (ratio, text = '堆砌石牆') => this.loading.set(from + (1 - from) * ratio, text)
    this.stream?.nav?.return()
    this.stream = null
    this.uploads = []
    this.currentSeed = seed
    const { items, bag } = isTutorial ? this.tutorialMap : { items: this.items, bag: this.bag }
    const layout = isTutorial ? generateTutorialLayout({ ...this.layout, seed }) : generateLayout({ ...this.layout, seed })
    const { start } = layout
    this.navigation.clear()
    this.dungeon.begin(layout)
    await this.dungeon.buildRooms(isTutorial ? layout.rooms : [start.room], ratio => progress(ratio * (isTutorial ? 0.8 : 0.2)))
    const dir = DIRS.find(d => start.mask & d.bit)
    const { door } = start.openings[dir.key]
    const half = layout.tileSize / 2
    this.player.setPose(start.x, start.z, Math.atan2(-dir.x * half - dir.z * door, dir.x * door - dir.z * half))
    // 開場：站在倒下的鐵柵欄上，面向門口（教學的地圖沒有）；柵欄附近不放物件
    const grate = isTutorial ? null : this.dungeon.features.find(f => f.kind === 'fallenGate')
    this.itemManager.keepOut = grate ? [{ x: grate.position.x, z: grate.position.z, r: 4 }] : []
    this.intro = null
    if (grate) {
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
    // 站在起點看得到的房間（看得到夜空的話，遠處也不用霧剔除：跟 _tick 一樣）
    const { x, z } = this.player.position
    let seen = [...this.dungeon.visibleCells(x, z, this.settings.fogDensity)]
    if (seen.some(cell => cell.isCenter || cell.isExit)) seen = [...this.dungeon.visibleCells(x, z, 0)]
    await this.dungeon.buildRooms([...new Set(seen.map(cell => cell.room))], ratio => progress(0.2 + ratio * 0.6))
    this.torchLights.setTorches(this.dungeon.torches, layout)
    ;[this.torchSounds, this.campfireSounds, this.hallSounds, this.exitSounds].forEach(sounds => sounds.setSources([]))
    this.rain.setArea([])
    this.minimap.setLayout(layout, this.dungeon.tiles)
    this.bigMap.setLayout(layout, this.dungeon.tiles)
    if (this.isBagOpen) this.toggleBag(false)
    this.escapeTime = 0
    document.body.classList.remove('is_escaped')
    this.stats = { drinks: 0, distance: 0 } // 結算用：喝了幾瓶藥水、走了多遠
    this.lastFeet = null
    this.timeLeft = this.settings.timeLimit * 60 // 每座新的地下城重新倒數（教學的地圖不計時）
    this.isTimerStarted = false // 開始走路才開始倒數
    this.timerEl.classList.toggle('is_hide', isTutorial)
    this.isTutorialMap = isTutorial
    this.slimes?.reset()
    this.castHand.stop()
    this.skills = {} // 學會的技能（讀書台桌上的書）：名稱 → { key, name, cooldown, time = 剩下的冷卻秒數 }；每座新的地下城重新學
    this.player.isTireless = false
    this._renderSkills()
    this._updateTimer(0)
    this.itemManager.spawn(items, bag)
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
    this._placeMoon()
    this.quests.setup()
    this._addRoom(layout.cells.filter(cell => this.dungeon.isBuilt(cell)))
    this.wallMarks.clear()
    if (!isTutorial) {
      // 教學的地圖不留在網址上
      const url = new URL(location.href)
      url.searchParams.set('seed', seed)
      history.replaceState(null, '', url)
      this.settingsPanel?.setSeed(seed)
    }
    this.currentCell = null // 左上角的種子、圖塊要重寫
    progress(0.85, '點燃火把')
    await nextFrame()
    await this._warmUp()
    this.stream = { nav: null }
    if (this.dungeon.isComplete) await this.navigation.build(this.dungeon) // 教學的小地圖：全部做好了
    this.loading.set(1)
  }

  /** 一間房間產生好了：那裡的火、聲音、任務、物件；isLate = 遊戲中才產生的（火慢慢亮起來，幾何排隊傳到顯示卡） */
  _addRoom(cells, isLate = false) {
    const own = new Set(cells)
    const torches = this.dungeon.torches.filter(t => own.has(t.cell))
    const features = this.dungeon.features.filter(f => own.has(f.cell))
    const source = ({ position, cell }) => ({ position, cell })
    if (isLate) {
      this.torchLights.addTorches(torches)
      this.uploads.push(...cells.map(cell => this.dungeon.tiles[cell.n - 1]))
      cells.forEach(cell => this.itemManager.physics.dropTile(cell.n))
    }
    const lit = torches.filter(t => t.isLit !== false && !t.isTaken)
    this.torchSounds.sources.push(...lit.filter(t => !t.name).map(source)) // 牆上點著的火把（有 name 的是篝火、火盆）
    this.campfireSounds.sources.push(...lit.filter(t => t.name === '篝火' || t.name === '火盆').map(source))
    if (features.some(f => f.kind === 'hallSound')) this._setWeatherSounds()
    this.exitSounds.sources.push(...features.filter(f => f.kind === 'moonlight').map(source))
    if (features.some(f => f.kind === 'moonlight')) this._placeMoon()
    const rain = features.find(f => f.kind === 'rain')
    if (rain) this.rain.setArea(this.dungeon.tiles.filter(t => t.cell.isCenter), rain)
    this.itemManager.placeWaiting()
    this.quests.addFeatures(features)
  }

  /**
   * 邊玩邊產生：每個畫面花幾毫秒，先做看得到的，再沿著洞口由近到遠；全部做好之後做史萊姆的導航網格
   * 玩家走得比產生還快（快走進還沒好的房間）：那一間馬上做完，寧可頓一下也不要走進空的地方
   */
  _stream() {
    if (!this.stream) return
    const { dungeon, player } = this
    const onRoom = cells => this._addRoom(cells, true)
    if (!dungeon.isComplete) {
      const near = this.itemManager.physics.ahead
      ;[[0, 0], [near, 0], [-near, 0], [0, near], [0, -near]].forEach(([dx, dz]) => {
        const cell = dungeon.getCell(player.position.x + dx, player.position.z + dz)
        if (cell && !dungeon.isBuilt(cell)) dungeon.finishRoom(cell.room, onRoom)
      })
      const budget = !this.isPlaying ? STREAM.menu : this.stream.isSeen ? STREAM.seen : this.intro ? STREAM.intro : STREAM.play
      dungeon.work(budget, waiting => this._nextRoom(waiting), onRoom)
      return
    }
    // 導航網格：下載好了才做；沒有也沒關係（史萊姆改用 dungeon.soundPath 沿著洞口走）
    if (!this.stream.nav) {
      const { stream } = this
      stream.nav = [][Symbol.iterator]()
      this.recast.then(recast => {
        if (recast && this.stream === stream) stream.nav = this.navigation.steps(dungeon, recast)
        else if (this.stream === stream) this.stream = null
      })
      return
    }
    const end = performance.now() + 4
    while (performance.now() < end) {
      if (!this.stream.nav.next().done) continue
      if (this.navigation.isReady) this.stream = null
      return
    }
  }

  /** 下一間要產生哪一間：看得到的先（近的優先），再從玩家站的地方沿著洞口一塊一塊往外找 */
  _nextRoom(waiting) {
    const { dungeon } = this
    const { x, z } = this.player.position
    const far = cell => Math.hypot(cell.x - x, cell.z - z)
    const [seen] = [...dungeon.visibleCells(x, z, this.settings.fogDensity)].filter(cell => waiting.has(cell.room)).sort((a, b) => far(a) - far(b))
    this.stream.isSeen = !!seen
    if (seen) return seen.room
    const { cells, size, start } = dungeon.layout
    const queue = [dungeon.getCell(x, z) ?? start]
    const done = new Set(queue)
    for (const cell of queue) {
      if (waiting.has(cell.room)) return cell.room
      DIRS.filter(d => cell.mask & d.bit).forEach(d => {
        const next = cells[(cell.j + d.dj) * size + cell.i + d.di]
        if (!next || done.has(next)) return
        done.add(next)
        queue.push(next)
      })
    }
    return waiting.keys().next().value
  }

  /** 把目前產生好的幾何傳到顯示卡：開始玩、轉頭時不會頓一下（之後產生的由 _tick 一個畫面傳一塊） */
  async _warmUp() {
    this.dungeon.tiles.forEach(({ group }) => (group.visible = true)) // 看不到的圖塊也要傳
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

  /** 小地圖上的點（世界座標）：紅藥水（地上的）、任務的地點、任務的道具、自己刻的記號 */
  _mapDots() {
    const QUEST_ITEMS = ['ironSword', 'emptyBottle', 'holyWater', 'lifeSoil']
    const ITEM_NAMES = { holyWater: '聖水', lifeSoil: '生命土壤' }
    const spot = ({ x, z }, icon, label) => ({ x, z, icon, label }) // icon、label：大地圖的圖示與名稱
    const onGround = this.itemManager.items.filter(item => item.object?.parent === this.scene || item.slot)
    const at = item => item.object.getWorldPosition(new THREE.Vector3())
    const { slots, sources, gate } = this.quests
    return {
      potions: onGround.filter(item => item.type === 'redPotion').map(at),
      items: onGround.filter(item => QUEST_ITEMS.includes(item.type)).map(item => ({ ...at(item), type: item.type })),
      quests: [
        ...slots.filter(s => !s.item).map(s => spot(s.position, ...(s.kind === 'scholar' ? ['book', '書台桌'] : ['statue', '騎士雕像']))),
        ...sources.filter(s => !s.isUsed).map(s => spot(s.position, s.type, ITEM_NAMES[s.type])),
        ...(gate && !gate.isOpen ? [spot(gate.feature.position, 'gate', '鐵柵欄')] : []),
      ],
      marks: this.wallMarks.marks.map(m => m.position),
      fires: this.dungeon.torches.filter(t => ['篝火', '火盆', '燈座'].includes(t.name) && !t.isTaken).map(t => ({ x: t.position.x, z: t.position.z, isLit: t.isLit !== false })),
      slimes: this.slimes.isShownOnMap ? this.slimes.list.filter(s => s.state !== 'melt').map(s => ({ x: s.x, z: s.z })) : [],
    }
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
    this.clock.getDelta() // 載入花的時間不要算進下一個畫面
    this.isLoading = false
    this.loading.hide()
  }

  _tick() {
    if (this.isLoading || this.isTitle) return
    const elapsed = this.clock.getDelta() // 暫停時也要讀，回來才不會跳一大段
    const delta = this.isPaused ? 0 : Math.min(elapsed, 0.05)
    this._adaptScale(elapsed)
    this.player.update(delta)
    if (this.intro) this._updateIntro(delta)
    this._stream()
    const isFlying = this.player.isNoclip
    this.itemManager.update(delta, this.isPlaying && !this.isMouseFree && !this.isBagOpen && !this.escapeTime && !isFlying && !this.intro)
    // 夜空只在看得到外面的地方畫（中央大廳、出口、自由視角）：其他地方遠處被霧遮住的圖塊不畫，後面要是霧的顏色，不能露出夜空
    // 看得到夜空的地方，遠處的圖塊也要畫（不然會從那裡露出夜空）
    // 不管在哪裡，只要看得到中央大廳、出口（不算霧）就畫夜空，遠處也不用霧剔除（不然會從沒畫的圖塊露出夜空）
    // 剔除要從真正畫的位置算：第三人稱的鏡頭在肩膀後面，從眼睛看不到、從鏡頭看得到的圖塊會整塊沒畫（一片黑，轉個角度又突然出現）
    const isThird = this.avatar?.isOn && !isFlying
    if (isThird) this.avatar.updateView(this.isPaused ? 0 : delta)
    const { x: cx, z: cz } = isThird ? this.avatar.view.position : this.camera.position
    const isOutside = isFlying || [...this.dungeon.visibleCells(cx, cz, 0)].some(cell => (cell.isCenter || cell.isExit) && this.dungeon.isBuilt(cell))
    this.sky.visible = isOutside
    const isVisible = isFlying ? this.dungeon.updateVisibility(Infinity, Infinity) : this.dungeon.updateVisibility(cx, cz, isOutside ? 0 : this.scene.fog.density) // 自由視角：全部都畫
    this.torchLights.update(delta, isVisible)
    this.torchLights.bake(this.renderer)
    WATER_UNIFORMS.time.value += delta // 水滴、雨
    this.quests.uniforms.scale.value = this.renderer.domElement.height / 2
    this.quests.update(delta, isVisible)
    this.castHand.update(this.isPlaying ? delta : 0)
    this.itemManager.castLift = this.castHand.lift
    this.colliderDebug?.update(delta)
    this.avatar?.update(this.isPaused ? 0 : delta)
    if (this.isPlaying) this._updateSkills(delta)
    this.slimes.update(delta, { isActive: this.isPlaying && !this.escapeTime && !isFlying, timeLeft: this.timeLeft, canSpawn: !this.isTutorialMap, isVisible })
    this._updateStamina()
    if (!this.isTimerStarted && this.isPlaying && Math.hypot(this.player.velocity.x, this.player.velocity.z) > 0.2) this.isTimerStarted = true
    this._updateTimer(this.isPlaying && this.isTimerStarted && !this.escapeTime ? delta : 0)
    const burning = this.itemManager.items.filter(item => item.fire)
    burning.forEach(item => (item.fire.soundScale = this.itemManager.isInHand(item) ? this.heldTorchLevel : 1)) // 拿在手上的小聲一點；丟出去、插回牆上就恢復
    this.torchSounds.update(this.camera.position, burning.map(item => item.fire))
    this.itemSounds.update(this.camera.position, (from, to, cell) => this.dungeon.soundPath(from, to, cell)) // 柵欄的聲音：牆會擋住
    this.campfireSounds.update(this.camera.position)
    this.hallSounds.update(this.camera.position)
    this.exitSounds.update(this.camera.position)
    this.soundMeter.update()
    const feet = this.player.position
    this.rain.update(delta, isFlying ? null : { x: feet.x, z: feet.z, bottom: feet.y, top: this.camera.position.y + 0.15, radius: this.player.radius })
    this.tutorial.update(delta)
    const cell = isFlying ? null : this.dungeon.getCell(this.player.position.x, this.player.position.z)
    const map = this.isBagOpen ? this.bigMap : this.minimap // 開著大地圖時小地圖藏起來
    map.draw({ x: this.player.position.x, z: this.player.position.z, yaw: this.player.yaw }, cell, this._mapDots())
    if (cell !== this.currentCell) {
      this.currentCell = cell
      this.infoEl.textContent = isFlying ? `種子 ${this.currentSeed}\n自由視角（除錯）：WASD 飛、空白鍵上、C 下、Shift 加速，P 結束` : `種子 ${this.currentSeed}\n${cell ? `${roomName(cell)}（圖塊 ${cell.n}）` : '—'}`
    }
    // 第三人稱：只有算圖時把鏡頭拉到肩膀後面，畫完放回眼睛（遊戲邏輯都用眼睛的位置）
    if (isThird) {
      this._eye ??= { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }
      this._eye.position.copy(this.camera.position)
      this._eye.quaternion.copy(this.camera.quaternion)
      this.camera.position.copy(this.avatar.view.position)
      this.camera.quaternion.copy(this.avatar.view.quaternion)
      this.camera.updateMatrixWorld()
    }
    // 剛產生好的圖塊：一個畫面傳一塊到顯示卡（畫一次就傳了；在牆後面，看不到）
    const upload = this.uploads.shift()?.group
    if (upload) {
      upload.visible = true
      upload.children.forEach(mesh => (mesh.frustumCulled = false))
    }
    this.renderer.render(this.scene, this.camera)
    upload?.children.forEach(mesh => (mesh.frustumCulled = mesh.name !== 'drops'))
    if (isThird) {
      this.camera.position.copy(this._eye.position)
      this.camera.quaternion.copy(this._eye.quaternion)
      this.camera.updateMatrixWorld()
    }
    this._updateLightDebug(delta, isFlying)
    // 結算：走過的距離（遊戲進行中、不是自由視角）
    const at = this.player.position
    if (this.isPlaying && !this.escapeTime && !isFlying && this.lastFeet && this.stats) this.stats.distance += Math.hypot(at.x - this.lastFeet.x, at.z - this.lastFeet.z)
    this.lastFeet = { x: at.x, z: at.z }
    if (!this.escapeTime) return
    this.escapeTime = Math.max(0, this.escapeTime - delta)
    if (!this.escapeTime) this.showResult() // 看完四周：結算視窗（不馬上換地圖）
  }

  /** 體力條：滿的時候不顯示 */
  _updateStamina() {
    const { energy, isExhausted } = this.player
    this.staminaEl.classList.toggle('is_empty', isExhausted)
    this.healthEl.style.setProperty('--ratio', this.health.toFixed(3))
    this.staminaEl.style.setProperty('--ratio', energy.toFixed(3))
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
