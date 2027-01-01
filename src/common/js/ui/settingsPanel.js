import GUI from 'three/addons/libs/lil-gui.module.min.js'
import { ITEM_TYPES } from '../items/itemTypes.js'
import { SKILLS } from '../skills/skills.js'
import { ENTRY_METHODS } from '../quests/entryMethods.js'
import { PLAYER } from '../player/vitals.js'
import { STATS as SLIME, SPAWN } from '../monsters/slimes.js'
import { SOUND_GROUPS, levelKey } from '../audio/soundLevels.js'

const STORAGE_KEY = 'dungeonMake.settings.2' // 以前的版本（沒有 .2）存了全部的值，會蓋掉新的預設值，所以不用了
const OLD_KEY = 'dungeonMake.settings'
const PRESET_KEY = 'dungeonMake.presets' // 自己存的設定檔：{ 名稱: 跟預設值不同的值 }
const PERSONAL = ['quality', 'mouseSpeed', 'brightness', 'volume'] // 在選單裡調的，「全部重設」、切換設定檔都不動
const REBUILD = ['tileSize', 'loopChance', 'hallStyle'] // 這些變了要重新生成地下城

/**
 * SettingsPanel：右側的設定面板（lil-gui）；給玩家的設定（畫質、滑鼠靈敏度、亮度、音量）在選單（menuSettings.js）
 * - 改了立刻套用（game.applySettings），並存在瀏覽器（localStorage），重新整理後還在
 * - 「複製設定」把目前的值複製成 JSON（可以貼給別人、或寫回 main.js 的預設值）；「全部重設」回到預設值
 * - 設定檔：目前的值取個名字存起來（也存在瀏覽器），之後從下拉選單隨時切換、比較；同名 = 覆蓋
 */
export class SettingsPanel {
  constructor(options) {
    const def = {
      game: null, // DungeonGame：settings（目前的值）、defaults（預設值）、applySettings()、regenerate(seed)
      title: '設定',
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.gui = null
    this.controllers = []

    // 5. init
    this.init()
  }

  init() {
    const { game } = this
    const s = game.settings
    // 兩排，預設都收起來：設定（畫面、聲音、玩家…）、除錯（座標、瞬間移動、測試用的按鈕）
    const container = document.createElement('div')
    container.className = 'index_gui'
    document.body.append(container)
    const gui = (this.gui = new GUI({ title: this.title, container }))
    const debug = (this.debugGui = new GUI({ title: '除錯', container }))
    gui.close()
    debug.close()
    const onChange = () => this._apply()
    const add = (folder, key, ...args) => {
      const c = folder.add(s, key, ...args).onChange(onChange)
      this.controllers.push(c)
      return c
    }
    const color = (folder, key) => {
      const c = folder.addColor(s, key).onChange(onChange)
      this.controllers.push(c)
      return c
    }

    const view = gui.addFolder('畫面')
    add(view, 'exposure', 0.3, 4, 0.05).name('整體亮度（曝光）')
    add(view, 'surfaceBrightness', 0.3, 3, 0.05).name('牆面、地板亮度')
    add(view, 'ambientIntensity', 0, 5, 0.05).name('環境光（沒有火的地方）')
    add(view, 'moonIntensity', 0, 120, 1).name('出口的月光')
    add(view, 'fov', 50, 100, 1).name('視野角度')
    add(view, 'showMinimap').name('顯示小地圖')
    add(view, 'mapSight', 4, 25, 1).name('地圖看得到多遠（公尺）')
    add(view, 'showBody').name('第一人稱看得到身體')

    const torch = gui.addFolder('火把')
    add(torch, 'torchIntensity', 0, 60, 0.5).name('亮度')
    add(torch, 'torchDistance', 2, 40, 0.5).name('照多遠（公尺）')
    add(torch, 'torchDecay', 0.5, 2.5, 0.05).name('衰減（越大越集中）')
    color(torch, 'torchColor').name('燈光顏色')
    add(torch, 'flameScale', 0.3, 3, 0.05).name('火焰大小')

    const moss = gui.addFolder('青苔 / 髒污')
    add(moss, 'mossAmount', 0, 2, 0.05).name('青苔多寡（0 = 沒有）')
    color(moss, 'mossColor').name('青苔顏色')
    add(moss, 'grimeAmount', 0, 2, 0.05).name('髒污、水痕（0 = 沒有）')

    const fog = gui.addFolder('霧')
    add(fog, 'fogDensity', 0, 0.15, 0.001).name('濃度（0 = 沒有霧）')
    color(fog, 'fogColor').name('顏色')

    const sound = gui.addFolder('聲音')
    add(sound, 'soundBoost', 0, 15, 1).name('整體放大（dB）') // 全部的聲音一起，不會破音
    add(sound, 'reverb', 0, 1, 0.05).name('回音強度（0 = 沒有）') // 全部的聲音一起：腳步、物件、火
    add(sound, 'showSoundMeter').name('顯示音量計（右下角）')
    // 每個聲音的音量倍率：放開滑桿、或點名稱（▶）就試聽；環境音一直在播，沒有試聽
    const levels = sound.addFolder('各個聲音的音量（點 ▶ 試聽）')
    Object.entries(SOUND_GROUPS).forEach(([group, sounds]) => {
      const folder = levels.addFolder(group) // 由大聲到小聲
      Object.entries(sounds).forEach(([key, { name, play }]) => {
        const c = add(folder, levelKey(key), 0, 5, 0.01).name(play ? `▶ ${name}` : name)
        if (!play) return
        c.onFinishChange(() => game.previewSound(key))
        c.$name.style.cursor = 'pointer'
        c.$name.addEventListener('click', () => game.previewSound(key))
      })
    })

    const player = gui.addFolder('玩家')
    add(player, 'eyeHeight', 1, 2.2, 0.01).name('眼睛高度（m）')
    add(player, 'stepHeight', 0, 1.6, 0.05).name('可走上的石頭高度（m）')
    add(player, 'jumpHeight', 0, 2, 0.05).name('跳躍高度（m）')
    add(player, 'bobAmount', 0, 0.1, 0.005).name('走路上下晃動')
    add(player, 'swayAmount', 0, 0.12, 0.005).name('走路左右搖晃')
    add(player, 'stepVolume', 0, 3, 0.05).name('腳步聲總音量')
    add(player, 'stepStoneBody', 0, 0.4, 0.01).name('石板腳步：低音「咚」')
    add(player, 'stepStoneThump', 0, 1.5, 0.05).name('石板腳步：悶響')

    // 三種移動狀態各自調整：速度、每秒步數（腳步聲與鏡頭晃動的節奏）、腳步音量（乘上總音量）
    const walk = player.addFolder('走路')
    add(walk, 'walkSpeed', 0.5, 6, 0.1).name('速度（m/s）')
    add(walk, 'walkStepRate', 0.5, 5, 0.05).name('每秒步數')
    add(walk, 'walkStepVolume', 0, 2, 0.05).name('腳步音量')
    const run = player.addFolder('跑步（Shift）')
    add(run, 'runSpeed', 1, 12, 0.1).name('速度（m/s）')
    add(run, 'runStepRate', 0.5, 8, 0.05).name('每秒步數')
    add(run, 'runStepVolume', 0, 4, 0.05).name('腳步音量')
    const crouch = player.addFolder('蹲走（C）')
    add(crouch, 'crouchSpeedScale', 0.2, 1, 0.05).name('速度（走路的倍率）')
    add(crouch, 'crouchStepRate', 0.3, 4, 0.05).name('每秒步數')
    add(crouch, 'crouchStepVolume', 0, 2, 0.05).name('腳步音量')
    add(crouch, 'crouchEyeHeight', 0.6, 1.6, 0.05).name('眼睛高度（m）')

    const dungeon = gui.addFolder('地下城')
    add(dungeon, 'tileSize', [8, 9, 10, 11, 12]).name('圖塊大小（m，改了重新生成）').onFinishChange(() => game.regenerate(game.currentSeed))
    add(dungeon, 'loopChance', 0, 1, 0.05).name('環路機率（改了重新生成）').onFinishChange(() => game.regenerate(game.currentSeed))
    add(dungeon, 'hallStyle', { 大樹: 'tree', 大水池: 'pool' }).name('中央大廳（改了重新生成）').onFinishChange(() => game.regenerate(game.currentSeed))
    add(dungeon, 'weather', { 下雨: 'rain', 晴天: 'clear' }).name('天氣')
    const actions = {
      seed: game.currentSeed,
      regenerate: () => game.regenerate(Math.floor(Math.random() * 1e9) + 1),
      useSeed: () => game.regenerate(Math.max(1, Math.round(Number(actions.seed)) || 1)),
      copy: () => this._copy(),
      reset: () => this._reset(),
      presetName: '設定 1',
      preset: '',
      savePreset: () => this._savePreset(),
      deletePreset: () => this._deletePreset(),
    }
    this.actions = actions
    this.seedController = dungeon.add(actions, 'seed').name('種子')
    dungeon.add(actions, 'useSeed').name('用這個種子生成')
    dungeon.add(actions, 'regenerate').name('隨機生成')

    // 座標（回報問題）：生成現在的種子、位置、面向、視角（複製到剪貼簿），貼上別人給的座標可以直接過去
    const spotFolder = debug.addFolder('座標（回報問題）')
    const spot = {
      text: '',
      make: () => {
        spot.text = JSON.stringify(game.snapshot())
        spotText.updateDisplay()
        navigator.clipboard?.writeText(spot.text).catch(() => {})
        console.log(spot.text)
      },
      go: () => spot.text && game.goto(spot.text).catch(err => console.warn('座標格式不對', err)),
    }
    spotFolder.add(spot, 'make').name('📍 生成現在座標（複製）')
    const spotText = spotFolder.add(spot, 'text').name('座標')
    spotFolder.add(spot, 'go').name('➜ 前往這個座標')

    // 瞬間移動（除錯）：直接到這張地圖的特殊房、固定房（沒有這種房間 = 不動，主控台警告）
    const warpFolder = debug.addFolder('瞬間移動（除錯）')
    const warp = key => () => game.gotoRoom(key) || console.warn('這張地圖沒有', key)
    ;[['library', '圖書館'], ['statues', '雕像房'], ['graveyard', '墓碑房'], ['rubble', '石堆房'], ['wood', '木頭房'], ['treasure', '寶藏房']].forEach(([key, name]) => warpFolder.add({ go: warp(key) }, 'go').name(`➜ 特殊房：${name}`))
    ;[['hall', '中央大廳'], ['start', '起點房'], ['exit', '出口房']].forEach(([key, name]) => warpFolder.add({ go: warp(key) }, 'go').name(`➜ 固定房：${name}`))

    // 戰鬥（測試）：目前血量、攻擊力、防禦力；改了馬上有用，不會存起來（重新整理就變回預設）
    const fightFolder = debug.addFolder('戰鬥（測試）')
    const vitals = {
      get health() {
        return Math.round(game.vitals.health)
      },
      set health(value) {
        if (!game.isTitle && !game.isLoading && !game.isResult && !game.escapeTime) game.vitals.setHealth(value)
      },
    }
    fightFolder.add(vitals, 'health', 0, PLAYER.health, 1).name('目前血量（0 = 倒地）').listen()
    fightFolder.add(PLAYER, 'attack', 0, 1000, 10).name('角色攻擊力')
    fightFolder.add(PLAYER, 'knock', 0, 1, 0.05).name('角色擊退對方（m）')
    fightFolder.add(PLAYER, 'defense', 0, 1000, 10).name('角色防禦力')
    fightFolder.add(ITEM_TYPES.ironSword, 'attack', 0, 1000, 10).name('鐵劍增加的攻擊力')
    fightFolder.add(ITEM_TYPES.ironSword, 'knock', 0, 1, 0.05).name('鐵劍增加的擊退（m）')
    fightFolder.add(SLIME, 'attack', 0, 1000, 10).name('史萊姆攻擊力')
    fightFolder.add(SLIME, 'knock', 0, 1, 0.05).name('史萊姆擊退玩家（m）')
    fightFolder.add(SLIME, 'defense', 0, 1000, 10).name('史萊姆防禦力')
    fightFolder.add(SLIME, 'hops', 1, 6, 1).name('史萊姆幾跳攻擊一次')

    // 史萊姆（測試）：在前方生一隻（不管距離、冷卻），跳到開始生怪的時間，冷卻歸零，拿一瓶聖水
    const slimeFolder = debug.addFolder('史萊姆（測試）')
    slimeFolder.add({ spawn: () => game.slimes.spawnInFront() }, 'spawn').name('▶ 在前方 5 m 生一隻')
    slimeFolder.add({ time: () => (game.timeLeft = Math.min(game.timeLeft, game.settings.timeLimit * 60 - SPAWN.startAt)) }, 'time').name('⏩ 跳到開始後 3 分鐘（開始生怪）')
    slimeFolder.add({ cool: () => (game.slimes.cooldown = 0) }, 'cool').name('冷卻歸零（馬上找下一個位置）')
    slimeFolder.add(game.slimes, 'isShownOnMap').name('小地圖顯示史萊姆（綠點）')

    // 碰撞框（除錯）：玩家（綠）、牆與門口（紅）、擺設（黃，土丘橘）、斜坡與樓梯（青）、史萊姆（紫）；物理世界的物件另外開（藍）
    const debugFolder = debug.addFolder('碰撞框（除錯）')
    debugFolder.add(game.colliderDebug, 'isShown').name('玩家、地下城、史萊姆（I）').listen()
    debugFolder.add(game.colliderDebug, 'isPhysicsShown').name('物理世界（物件、藍）')
    debugFolder.add(game.colliderDebug, 'range', 3, 40, 1).name('畫多遠（m）')

    // 看不見的範圍（除錯）：聲音（火把橘、篝火橘紅、雨水藍、出口外面淺藍、一次的聲音白）、逃生口（亮綠）、陷阱（桃紅）
    const zoneFolder = debug.addFolder('看不見的範圍（除錯）')
    zoneFolder.add(game.colliderDebug, 'isZonesShown').name('聲音、逃生口、陷阱')
    zoneFolder.add(game.colliderDebug, 'zoneRange', 3, 40, 1).name('畫多遠（m）')

    // 下一層入口（測試）：換開啟的方法（柵欄關回去、重新開始）、看見聞、直接開
    const entryFolder = debug.addFolder('下一層入口（測試）')
    entryFolder.add(game, 'entryMethod', Object.fromEntries(Object.entries(ENTRY_METHODS).map(([id, { name }]) => [name, id]))).name('開啟方法').listen()
    entryFolder.add({ goto: () => game.gotoGate() }, 'goto').name('瞬間移動到柵欄前面')
    entryFolder.add({ open: () => game.quests.openGate() }, 'open').name('▶ 直接打開（看打開的鏡頭）')
    entryFolder.add({ entry: () => game.quests.learn('entry') }, 'entry').name('得到「下一層入口」的見聞')
    entryFolder.add({ all: () => game.quests.pageIds.forEach(id => game.quests.learn(id, true)) }, 'all').name('得到全部的見聞')

    // 道具（測試）：每一種都可以直接拿（放進背包；背包滿了就放在面前的地上）
    const itemFolder = debug.addFolder('道具（測試）')
    Object.entries(ITEM_TYPES).forEach(([type, { name }]) => itemFolder.add({ give: () => game.itemManager.giveItem(type) }, 'give').name(`＋ ${name}`))

    // 技能（測試）：不用書與配方，直接學會；重新生成地下城就要重新學
    const skillFolder = debug.addFolder('技能（測試）')
    Object.entries(SKILLS).forEach(([id, { name, key }]) => skillFolder.add({ learn: () => game.testSkill(id) }, 'learn').name(key ? `▶ ${name} ${key}（學會並用一次）` : `＋ ${name}`))
    skillFolder.add(game.player, 'isTireless').name('無限精力（跑步不耗體力）').listen()
    skillFolder.add(game, 'isSensing').name('感知（地圖顯示整間）').listen()

    const tools = gui.addFolder('儲存 / 重設')
    this.tools = tools
    tools.add(actions, 'presetName').name('設定檔名稱')
    tools.add(actions, 'savePreset').name('存成設定檔（同名會覆蓋）')
    this._listPresets()
    tools.add(actions, 'deletePreset').name('刪除目前選的設定檔')
    tools.add(actions, 'copy').name('複製設定（JSON）')
    tools.add(actions, 'reset').name('全部重設')
  }

  // public

  /** 地下城重新生成後：種子欄位換成新的種子 */
  setSeed(seed) {
    if (!this.seedController) return
    this.actions.seed = seed
    this.seedController.updateDisplay()
  }

  /** 讀出存在瀏覽器的設定（沒有 = 空物件）；只留 defaults 有的欄位；舊版存的只沿用畫質與滑鼠靈敏度 */
  static load(defaults) {
    try {
      const text = localStorage.getItem(STORAGE_KEY)
      const { quality, mouseSpeed } = JSON.parse(localStorage.getItem(OLD_KEY) || '{}')
      const saved = text ? JSON.parse(text) : { quality, mouseSpeed }
      return Object.fromEntries(Object.entries(saved).filter(([k, v]) => k in defaults && typeof v === typeof defaults[k]))
    } catch {
      return {}
    }
  }

  /** 存到瀏覽器：只存跟預設值不同的，之後改了預設值，沒調過的項目才會跟著變 */
  static save(settings, defaults) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(Object.entries(settings).filter(([k, v]) => v !== defaults[k]))))
    } catch {
      // 無痕模式等存不了：只是下次不會記得
    }
  }

  // internal

  _apply() {
    this.game.applySettings()
    SettingsPanel.save(this.game.settings, this.game.defaults)
  }

  /** 全部的設定檔（存在瀏覽器） */
  _readPresets() {
    try {
      return JSON.parse(localStorage.getItem(PRESET_KEY) || '{}')
    } catch {
      return {}
    }
  }

  _writePresets(presets) {
    try {
      localStorage.setItem(PRESET_KEY, JSON.stringify(presets))
    } catch {
      // 存不了：這次開著的時候還是可以用
    }
  }

  /** 下拉選單：選了就切換；設定檔增減時重建（放在「存成設定檔」的下面） */
  _listPresets() {
    const names = Object.keys(this._readPresets())
    const before = this.presetController
    if (!names.includes(this.actions.preset)) this.actions.preset = names[0] ?? ''
    this.presetController = this.tools.add(this.actions, 'preset', names.length ? names : ['（還沒有設定檔）']).name('切換設定檔').onChange(name => this._usePreset(name))
    if (before) {
      this.presetController.domElement.parentElement.insertBefore(this.presetController.domElement, before.domElement)
      before.destroy()
    }
  }

  /** 目前的值（跟預設值不同的；選單裡的個人設定不存）存成設定檔 */
  _savePreset() {
    const { game, actions } = this
    const name = String(actions.presetName).trim() || '未命名'
    const presets = this._readPresets()
    presets[name] = Object.fromEntries(Object.entries(game.settings).filter(([k, v]) => !PERSONAL.includes(k) && v !== game.defaults[k]))
    this._writePresets(presets)
    actions.preset = name
    this._listPresets()
  }

  _deletePreset() {
    const presets = this._readPresets()
    if (!(this.actions.preset in presets)) return
    delete presets[this.actions.preset]
    this._writePresets(presets)
    this.actions.preset = ''
    this._listPresets()
  }

  /** 換成設定檔的值：沒存的項目回到預設值；地下城的大小、環路變了就重新生成 */
  _usePreset(name) {
    const preset = this._readPresets()[name]
    if (!preset) return
    const { game } = this
    const before = Object.fromEntries(REBUILD.map(k => [k, game.settings[k]]))
    Object.keys(game.defaults).filter(k => !PERSONAL.includes(k)).forEach(k => (game.settings[k] = k in preset ? preset[k] : game.defaults[k]))
    this.actions.presetName = name
    this.controllers.forEach(c => c.updateDisplay())
    this.tools.controllers.forEach(c => c.updateDisplay())
    this._apply()
    if (REBUILD.some(k => before[k] !== game.settings[k])) game.regenerate(game.currentSeed)
  }

  _copy() {
    const text = JSON.stringify(this.game.settings, null, 2)
    navigator.clipboard?.writeText(text).catch(() => {})
    console.log(text)
  }

  _reset() {
    const { game } = this
    Object.keys(game.defaults).filter(k => !PERSONAL.includes(k)).forEach(k => (game.settings[k] = game.defaults[k]))
    this.controllers.forEach(c => c.updateDisplay())
    SettingsPanel.save(game.settings, game.defaults)
    game.applySettings()
  }
}
