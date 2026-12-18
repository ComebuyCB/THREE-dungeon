import GUI from 'three/addons/libs/lil-gui.module.min.js'

const STORAGE_KEY = 'dungeonMake.settings.2' // 以前的版本（沒有 .2）存了全部的值，會蓋掉新的預設值，所以不用了
const OLD_KEY = 'dungeonMake.settings'
const PERSONAL = ['quality', 'mouseSpeed', 'ambientIntensity', 'volume'] // 在選單裡調的，「全部重設」不動

/**
 * SettingsPanel：右側的設定面板（lil-gui）；給玩家的設定（畫質、滑鼠靈敏度、亮度、音量）在選單（menuSettings.js）
 * - 改了立刻套用（game.applySettings），並存在瀏覽器（localStorage），重新整理後還在
 * - 「複製設定」把目前的值複製成 JSON（可以貼給別人、或寫回 main.js 的預設值）；「全部重設」回到預設值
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
    add(view, 'fov', 50, 100, 1).name('視野角度')
    add(view, 'showMinimap').name('顯示小地圖')

    const moss = gui.addFolder('青苔 / 髒污')
    add(moss, 'mossAmount', 0, 2, 0.05).name('青苔多寡（0 = 沒有）')
    color(moss, 'mossColor').name('青苔顏色')
    add(moss, 'grimeAmount', 0, 2, 0.05).name('髒污、水痕（0 = 沒有）')

    const fog = gui.addFolder('霧')
    add(fog, 'fogDensity', 0, 0.15, 0.001).name('濃度（0 = 沒有霧）')
    color(fog, 'fogColor').name('顏色')

    const torch = gui.addFolder('火把')
    add(torch, 'torchIntensity', 0, 60, 0.5).name('亮度')
    add(torch, 'torchDistance', 2, 40, 0.5).name('照多遠（公尺）')
    add(torch, 'torchDecay', 0.5, 2.5, 0.05).name('衰減（越大越集中）')
    color(torch, 'torchColor').name('燈光顏色')
    add(torch, 'flameScale', 0.3, 3, 0.05).name('火焰大小')
    if (game.fireSoundUrl) add(torch, 'fireVolume', 0, 3, 0.05).name('火聲音量（倍率）')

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

    const dungeon = gui.addFolder('地下城')
    add(dungeon, 'tileSize', [16, 20, 24, 28, 32]).name('圖塊大小（m，改了重新生成）').onFinishChange(() => game.regenerate(game.currentSeed))
    add(dungeon, 'loopChance', 0, 1, 0.05).name('環路機率（改了重新生成）').onFinishChange(() => game.regenerate(game.currentSeed))
    const actions = {
      seed: game.currentSeed,
      regenerate: () => game.regenerate(Math.floor(Math.random() * 1e9) + 1),
      useSeed: () => game.regenerate(Math.max(1, Math.round(Number(actions.seed)) || 1)),
      copy: () => this._copy(),
      reset: () => this._reset(),
    }
    this.actions = actions
    this.seedController = dungeon.add(actions, 'seed').name('種子')
    dungeon.add(actions, 'useSeed').name('用這個種子生成')
    dungeon.add(actions, 'regenerate').name('隨機生成')

    const tools = gui.addFolder('儲存 / 重設')
    tools.add(actions, 'copy').name('複製設定（JSON）')
    tools.add(actions, 'reset').name('全部重設')
    tools.close()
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
