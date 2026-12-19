import GUI from 'three/addons/libs/lil-gui.module.min.js'
import { ITEM_TYPES } from '../items/itemTypes.js'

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
    const gui = (this.gui = new GUI({ title: this.title }))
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

    const torch = gui.addFolder('火把')
    add(torch, 'torchIntensity', 0, 60, 0.5).name('亮度')
    add(torch, 'torchDistance', 2, 40, 0.5).name('照多遠（公尺）')
    add(torch, 'torchDecay', 0.5, 2.5, 0.05).name('衰減（越大越集中）')
    color(torch, 'torchColor').name('燈光顏色')
    add(torch, 'flameScale', 0.3, 3, 0.05).name('火焰大小')
    if (game.fireSoundUrl || game.campfireSoundUrl) add(torch, 'fireVolume', 0, 3, 0.05).name('火聲音量（倍率）')

    const moss = gui.addFolder('青苔 / 髒污')
    add(moss, 'mossAmount', 0, 2, 0.05).name('青苔多寡（0 = 沒有）')
    color(moss, 'mossColor').name('青苔顏色')
    add(moss, 'grimeAmount', 0, 2, 0.05).name('髒污、水痕（0 = 沒有）')

    const fog = gui.addFolder('霧')
    add(fog, 'fogDensity', 0, 0.15, 0.001).name('濃度（0 = 沒有霧）')
    color(fog, 'fogColor').name('顏色')

    const sound = gui.addFolder('聲音')
    add(sound, 'reverb', 0, 1, 0.05).name('回音強度（0 = 沒有）') // 全部的聲音一起：腳步、物件、火

    const player = gui.addFolder('玩家')
    add(player, 'eyeHeight', 1, 2.2, 0.01).name('眼睛高度（m）')
    add(player, 'stepHeight', 0, 1.6, 0.05).name('可走上的石頭高度（m）')
    add(player, 'jumpHeight', 0, 2, 0.05).name('跳躍高度（m）')
    add(player, 'bobAmount', 0, 0.1, 0.005).name('走路上下晃動')
    add(player, 'swayAmount', 0, 0.12, 0.005).name('走路左右搖晃')
    add(player, 'stepVolume', 0, 2, 0.05).name('腳步聲總音量')

    // 三種移動狀態各自調整：速度、每秒步數（腳步聲與鏡頭晃動的節奏）、腳步音量（乘上總音量）
    const walk = player.addFolder('走路')
    add(walk, 'walkSpeed', 0.5, 6, 0.1).name('速度（m/s）')
    add(walk, 'walkStepRate', 0.5, 5, 0.05).name('每秒步數')
    add(walk, 'walkStepVolume', 0, 2, 0.05).name('腳步音量')
    const run = player.addFolder('跑步（Shift）')
    add(run, 'runSpeed', 1, 12, 0.1).name('速度（m/s）')
    add(run, 'runStepRate', 0.5, 8, 0.05).name('每秒步數')
    add(run, 'runStepVolume', 0, 2, 0.05).name('腳步音量')
    const crouch = player.addFolder('蹲走（C）')
    add(crouch, 'crouchSpeedScale', 0.2, 1, 0.05).name('速度（走路的倍率）')
    add(crouch, 'crouchStepRate', 0.3, 4, 0.05).name('每秒步數')
    add(crouch, 'crouchStepVolume', 0, 2, 0.05).name('腳步音量')
    add(crouch, 'crouchEyeHeight', 0.6, 1.6, 0.05).name('眼睛高度（m）')

    // 合成的腳步聲（footsteps.js 的 STEP_TUNE）
    const steps = player.addFolder('腳步聲微調')
    add(steps, 'stepThumpRun', 0, 2, 0.05).name('悶響：跑步時（走路的倍率）')
    add(steps, 'stepThumpCrouch', 0, 2, 0.05).name('悶響：蹲走時（走路的倍率）')
    const stone = steps.addFolder('石板（平時走路）')
    add(stone, 'stepStoneThump', 0, 2, 0.05).name('悶響音量')
    add(stone, 'stepStoneBody', 0, 1, 0.01).name('「咚」音量（震感）')
    add(stone, 'stepStonePitch', 30, 160, 1).name('「咚」音高（Hz）')
    add(stone, 'stepStoneTail', 1, 3, 0.05).name('尾音長度（倍）')
    // 試聽：照目前的走路節奏連踩 4 步（不用真的走）
    const preview = (surface, mode = 'walk') => () => {
      const { footsteps, settings } = game
      footsteps.ctx.resume()
      const rate = settings[`${mode}StepRate`]
      for (let k = 0; k < 4; k++) setTimeout(() => footsteps.step({ mode, surface }), (k * 1000) / rate)
    }
    const previews = (folder, surface) => [['walk', '走路'], ['run', '跑步'], ['crouch', '蹲走']].forEach(([mode, name]) => folder.add({ play: preview(surface, mode) }, 'play').name(`▶ 試聽${name}（4 步）`))
    previews(stone, 'stone')
    const soil = steps.addFolder('土（沙沙聲）')
    add(soil, 'stepSoilThump', 0, 2, 0.05).name('悶響音量')
    add(soil, 'stepSoilTail', 1, 3, 0.05).name('尾音長度（倍）')
    add(soil, 'stepSoilRustle', 0, 3, 0.05).name('沙沙聲音量（倍）')
    add(soil, 'stepSoilRustlePitch', 0.5, 2, 0.05).name('沙沙聲音高（倍）')
    previews(soil, 'soil')

    const dungeon = gui.addFolder('地下城')
    add(dungeon, 'tileSize', [20, 24, 28, 32]).name('圖塊大小（m，改了重新生成）').onFinishChange(() => game.regenerate(game.currentSeed))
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

    // 出口鐵柵欄（測試）：直接開、關，調速度、高度、延遲（開門聲先響，過多久柵欄才動）
    const gateFolder = gui.addFolder('出口鐵柵欄（測試）')
    add(gateFolder, 'gateRiseTime', 0.5, 10, 0.1).name('拉上去花幾秒')
    add(gateFolder, 'gateHeight', 1, 4.4, 0.05).name('升多高（m）')
    add(gateFolder, 'gateDelay', -1, 2, 0.01).name('延遲（+ 聲音先響、− 柵欄先動）')
    gateFolder.add({ open: () => game.quests.openGate() }, 'open').name('▲ 開門（含聲音）')
    gateFolder.add({ close: () => game.quests.closeGate() }, 'close').name('▼ 關門（放回地上）')

    // 史萊姆（測試）：在前方生一隻（不管亮度、距離、冷卻），跳到開始生怪的時間，冷卻歸零，拿一瓶聖水
    const slimeFolder = gui.addFolder('史萊姆（測試）')
    slimeFolder.add({ spawn: () => game.slimes.spawnInFront() }, 'spawn').name('▶ 在前方 5 m 生一隻')
    slimeFolder.add({ time: () => (game.timeLeft = Math.min(game.timeLeft, 7 * 60 - 1)) }, 'time').name('⏩ 倒數跳到 6:59（開始生怪）')
    slimeFolder.add({ cool: () => (game.slimes.cooldown = 0) }, 'cool').name('冷卻歸零（馬上找下一個位置）')
    slimeFolder.add(game.slimes, 'isShownOnMap').name('小地圖顯示史萊姆（綠點）')

    // 道具（測試）：每一種都可以直接拿（放進背包；背包滿了就放在面前的地上）
    const itemFolder = gui.addFolder('道具（測試）')
    Object.entries(ITEM_TYPES).forEach(([type, { name }]) => itemFolder.add({ give: () => game.itemManager.giveItem(type) }, 'give').name(`＋ ${name}`))

    // 倒數計時：總時間存在設定裡；現在剩多少只是測試用（不存）
    const timer = gui.addFolder('倒數計時')
    add(timer, 'timeLimit', 1, 30, 1).name('每座地下城（分鐘）')
    const clock = {
      get left() {
        return Math.round(game.timeLeft)
      },
      set left(value) {
        game.setTimeLeft(value)
      },
      warn: () => game.setTimeLeft(185),
      alarm: () => game.setTimeLeft(65),
      end: () => game.setTimeLeft(10),
      reset: () => game.setTimeLeft(game.settings.timeLimit * 60),
    }
    timer.add(clock, 'left', 0, 1800, 1).name('現在剩下（秒）').listen()
    timer.add(clock, 'warn').name('跳到剩 3:05（快變色）')
    timer.add(clock, 'alarm').name('跳到剩 1:05（快閃爍）')
    timer.add(clock, 'end').name('跳到剩 0:10')
    timer.add(clock, 'reset').name('重新倒數')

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
